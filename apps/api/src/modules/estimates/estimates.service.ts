import { fieldAccess } from '../jobs/field-access';
import { prisma } from '@fieldio/database';
import type { Prisma } from '@prisma/client';
import { assertSignatureSource } from '../../services/stored-file';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { portalService } from '../portal/portal.service';
import { notificationService, type CustomerDelivery } from '../../services/notifications/notification.service';
import { normalizeCompanySettings } from '../company/company-settings';
import { withUnitCosts } from '../jobs/jobs.service';
import { addTemplateChecklistToJob, findJobTemplateForCompany } from '../job-templates/job-templates.service';
import { quoteRef } from '../../utils/doc-numbers';
import { signStoredUrl } from '../../services/photo-urls';
import { companyValidUntil, defaultValidUntil, expiredMessage, isQuoteExpired, quoteEndsAt, renewedValidUntil } from './quote-expiry';
import { logger } from '../../utils/logger';
import { applyDiscount, assertDiscountFits, discountInputSchema, savedTerms, type DiscountTerms } from '../discounts/discount';

import { depositColumns, depositInputSchema, savedDepositTerms, type DepositTerms } from '../deposits/deposit-terms';
import { moveHeldDeposits } from '../deposits/deposit-ledger';
import { depositForQuote } from '../deposits/deposits.service';

type NormalizedSettings = ReturnType<typeof normalizeCompanySettings>;

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** Each line is rounded to cents before it is saved, so the saved lines add up to the saved subtotal. */
const roundQuoteLines = <T>(items: T[]): T[] =>
    items.map((i: any) => {
        if (!i || typeof i !== 'object') return i;
        const line = i.total != null ? Number(i.total) : Number(i.quantity ?? 1) * Number(i.unitPrice ?? 0);
        return { ...i, total: round2(Number.isFinite(line) ? line : 0) };
    });

/**
 * Sum of line totals, excl. VAT. Price-book unit prices (and therefore line
 * totals) are stored exclusive of VAT, so this is the quote subtotal.
 */
const sumLineTotals = (items: unknown): number => {
    if (!Array.isArray(items)) return 0;
    const raw = items.reduce((acc: number, i: any) => {
        const line =
            i?.total != null
                ? Number(i.total)
                : Number(i?.quantity ?? 1) * Number(i?.unitPrice ?? 0);
        return acc + (Number.isFinite(line) ? round2(line) : 0);
    }, 0);
    return round2(raw);
};

interface VatBreakdown {
    subtotal: number;
    tax: number;
    taxRate: number;
    taxLabel: string | null;
    total: number;
}

/**
 * Apply the company's VAT to a subtotal. A business that is not VAT-registered
 * (no billing.taxNumber) must not charge VAT: rate/tax collapse to 0 and the
 * total equals the subtotal. This mirrors the invoice VAT math so a quote total
 * reconciles with the invoice it becomes.
 */
const computeVat = (subtotal: number, settings: NormalizedSettings): VatBreakdown => {
    const sub = round2(subtotal);
    const registered = !!settings.billing.taxNumber && settings.billing.taxNumber.trim().length > 0;
    if (!registered) {
        return { subtotal: sub, tax: 0, taxRate: 0, taxLabel: null, total: sub };
    }
    const taxRate = settings.billing.taxRate;
    const tax = round2((sub * taxRate) / 100);
    return { subtotal: sub, tax, taxRate, taxLabel: settings.billing.taxLabel, total: round2(sub + tax) };
};

/** Every money column of a quote. The discount comes off before VAT, so `subtotal` is what VAT is charged on. */
const quoteMoney = (
    gross: number,
    settings: NormalizedSettings,
    discount: DiscountTerms | null | undefined,
    deposit: DepositTerms | null | undefined,
) => {
    assertDiscountFits(gross, discount);
    const { subtotal, ...discountColumns } = applyDiscount(gross, discount);
    const vat = computeVat(subtotal, settings);
    return { ...discountColumns, ...vat, ...depositColumns(vat.total, deposit) };
};

/** Extra work joins a job that already exists, so there is no invoice of its own to credit a deposit to. */
const assertDepositAllowed = (items: unknown, deposit: DepositTerms | null | undefined) => {
    if (deposit && fieldQuoteSourceJob(items)) {
        throw new AppError("A quote for extra work on an existing job can't ask for a deposit", StatusCodes.BAD_REQUEST);
    }
};

const loadCompanySettings = async (companyId: string): Promise<NormalizedSettings> => {
    const company = await prisma.company.findFirst({ where: { id: companyId } });
    return normalizeCompanySettings(company?.settings);
};

const createEstimateSchema = z.object({
    projectId: z.string().uuid().optional().nullable(),
    customerId: z.string(),
    items: z.array(z.any()), // Simplified for now
    total: z.number(),
    discount: discountInputSchema.nullish(),
    deposit: depositInputSchema.nullish(),
    // Left out gives the company's default; null means no date.
    validUntil: z.string().nullish(),
    templateId: z.string().uuid().nullable().optional(),
});

const NEGATIVE_LINE = "A quote line can't have a negative price or quantity. Lower the price of the line instead.";

/** Lines are saved as sent on create, so amounts that would add up wrong are refused here. */
function assertQuoteLines(items: unknown[]) {
    for (const line of items as { quantity?: unknown; unitPrice?: unknown }[]) {
        if (Number(line?.quantity ?? 1) < 0 || Number(line?.unitPrice ?? 0) < 0) {
            throw new AppError(NEGATIVE_LINE, StatusCodes.BAD_REQUEST);
        }
    }
}

const assertNotPast = (validUntil?: string | null) => {
    if (validUntil && new Date(validUntil).getTime() < Date.now() - 86_400_000) {
        throw new AppError('Valid-until date is in the past', StatusCodes.BAD_REQUEST);
    }
};

const chosenOrDefaultDate = (chosen: string | null | undefined, settings: NormalizedSettings): Date | null => {
    if (chosen === undefined) return defaultValidUntil(settings);
    return chosen ? new Date(chosen) : null;
};

const EDITABLE_STATUSES = ['DRAFT', 'SENT', 'EXPIRED'] as const;

/** Lines and prices change only before the customer accepts and before a job exists. */
function assertQuoteEditable(estimate: { status: string; jobId: string | null }) {
    if (estimate.jobId || !(EDITABLE_STATUSES as readonly string[]).includes(estimate.status)) {
        throw new AppError(`A ${estimate.status.toLowerCase()} quote can't be changed`, StatusCodes.CONFLICT);
    }
}

/** A re-priced SENT quote goes back to DRAFT so the customer can't sign prices they never saw. */
const statusAfterEdit = (status: string) => (status === 'SENT' ? 'DRAFT' : status);

const updateEstimateSchema = z.object({
    items: z
        .array(
            z.object({
                name: z.string().trim().min(1).max(200),
                quantity: z.number().positive().max(100000),
                unitPrice: z.number().min(0, NEGATIVE_LINE).max(100_000_000),
                type: z.enum(['SERVICE', 'MATERIAL', 'LABOR']).default('SERVICE'),
                priceBookItemId: z.string().nullable().optional(),
            }),
        )
        .min(1)
        .max(200),
    // Left out keeps the quote's discount or deposit; null removes it.
    discount: discountInputSchema.nullish(),
    deposit: depositInputSchema.nullish(),
    validUntil: z.string().datetime().nullable().optional(),
    templateId: z.string().uuid().nullable().optional(),
});

// Field quote: a technician picks price-book items + quantities only. They never
// send (or see) prices — the server resolves the unit price from the price book
// and computes the total, consistent with the hide-pricing-from-techs rule.
const fieldEstimateSchema = z.object({
    jobId: z.string(),
    items: z.array(z.object({
        priceBookItemId: z.string().optional(),
        name: z.string().min(1),
        quantity: z.number().positive().default(1),
        type: z.enum(['SERVICE', 'MATERIAL', 'LABOR']).default('SERVICE'),
    })).min(1),
    validUntil: z.string().nullish(),
});

const approveEstimateSchema = z.object({
    signerName: z.string().min(2),
    signatureUrl: z.string().min(1),
});

const createEstimateOptionSchema = z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    items: z.array(z.any()),
    total: z.number(),
});

const LINE_ITEM_TYPES = ['SERVICE', 'MATERIAL', 'LABOR'] as const;
type LineItemType = (typeof LINE_ITEM_TYPES)[number];

const convertEstimateSchema = z.object({
    // Optional: which of the customer's properties the job is for. Quotes don't
    // store a property, so the office can pick one at conversion time.
    propertyId: z.string().min(1).optional(),
    // Job type for the new job; defaults to the one set on the quote.
    templateId: z.string().uuid().optional(),
});

/** Quote lines -> job lines, rejecting an unknown line type with a 400 (not a DB 500). */
const toJobLineItems = (items: unknown, jobId: string) => {
    if (!Array.isArray(items)) return [];
    return items.map((item: any, index) => {
        const type = String(item?.type ?? 'SERVICE').toUpperCase();
        if (!(LINE_ITEM_TYPES as readonly string[]).includes(type)) {
            throw new AppError(
                `Line ${index + 1} has an invalid type "${item?.type}" (use ${LINE_ITEM_TYPES.join(', ')})`,
                StatusCodes.BAD_REQUEST
            );
        }
        const quantity = Number(item?.quantity ?? 1) || 1;
        const unitPrice = Number(item?.unitPrice ?? 0) || 0;
        return {
            jobId,
            name: String(item?.name || 'Service'),
            quantity,
            unitPrice,
            total: round2(quantity * unitPrice),
            type: type as LineItemType,
        };
    });
};

/** The job a field quote was raised on, if any (tagged on its lines by createFromField). */
const fieldQuoteSourceJob = (items: unknown): string | null => {
    if (!Array.isArray(items)) return null;
    const tagged = items.find((i: any) => typeof i?.sourceJobId === 'string' && i.sourceJobId);
    return tagged ? String((tagged as any).sourceJobId) : null;
};

/** Tells the office an approved quote still needs its job created by hand. Never throws. */
const notifyManualJobNeeded = async (companyId: string, estimateId: string, customerName: string | undefined, reason: string) => {
    try {
        const staff = await prisma.user.findMany({
            where: { companyId, status: 'ACTIVE', role: { in: ['ADMIN', 'OFFICE', 'DISPATCHER'] } },
            select: { id: true },
        });
        const quote = await prisma.estimate.findFirst({ where: { id: estimateId, companyId }, select: { id: true, number: true } });
        const message = `${customerName ?? 'A customer'} approved quote ${quoteRef(quote ?? { id: estimateId })} — create the job manually (${reason}).`;
        await Promise.all(
            staff.map((u) => notificationService.notifyUser(u.id, companyId, 'ALERT', 'Quote approved — no job created', message, { url: `/estimates/${estimateId}` }))
        );
    } catch (err) {
        logger.warn({ estimateId, err: (err as Error).message }, 'Manual-job notice failed');
    }
};

/** A readable job title for a converted quote: the job type, else its first line, else the quote number. */
const jobTitleFromEstimate = (
    estimate: { id: string; number?: number | null; items: unknown },
    jobTypeName?: string | null,
): string => {
    if (jobTypeName?.trim()) return jobTypeName.trim();
    const lines = Array.isArray(estimate.items) ? estimate.items : [];
    const first = String((lines[0] as any)?.name ?? '').trim();
    return first || `Quote ${quoteRef(estimate)}`;
};

/** 404 unless the customer (and project) belong to the caller's company. */
const assertEstimateRefsInCompany = async (
    companyId: string,
    refs: { customerId: string; projectId?: string | null }
) => {
    const customer = await prisma.customer.findFirst({
        where: { id: refs.customerId, companyId, deletedAt: null },
        select: { id: true },
    });
    if (!customer) throw new AppError('Customer not found', StatusCodes.NOT_FOUND);
    if (refs.projectId) {
        const project = await prisma.project.findFirst({
            where: { id: refs.projectId, companyId },
            select: { id: true },
        });
        if (!project) throw new AppError('Project not found', StatusCodes.NOT_FOUND);
    }
};

export const estimateService = {
    create: async (companyId: string, rawInput: z.infer<typeof createEstimateSchema>) => {
        // Validate the body first so a missing customerId is a 400, not a 500.
        const input = createEstimateSchema.parse(rawInput);
        assertQuoteLines(input.items);
        assertNotPast(input.validUntil);
        assertDepositAllowed(input.items, input.deposit);
        await assertEstimateRefsInCompany(companyId, input);
        if (input.templateId) await findJobTemplateForCompany(prisma, companyId, input.templateId);
        const settings = await loadCompanySettings(companyId);
        // Server owns the money math: subtotal is the sum of (VAT-exclusive) line
        // totals, and VAT is applied from company settings. When no itemised lines
        // are supplied we fall back to the caller's figure as the subtotal.
        const items = roundQuoteLines(input.items);
        const lineSubtotal = sumLineTotals(items);
        const money = quoteMoney(lineSubtotal > 0 ? lineSubtotal : round2(input.total ?? 0), settings, input.discount, input.deposit);

        return prisma.estimate.create({
            data: {
                companyId,
                projectId: input.projectId,
                customerId: input.customerId,
                templateId: input.templateId ?? null,
                items,
                ...money,
                validUntil: chosenOrDefaultDate(input.validUntil, settings),
                status: 'DRAFT',
            },
        });
    },

    /**
     * Edit a quote's lines and validity before it's accepted. Totals and VAT are
     * recomputed here, never taken from the client. An expired quote stays
     * expired until it is re-sent, which renews it.
     */
    update: async (id: string, companyId: string, rawInput: unknown) => {
        const input = updateEstimateSchema.parse(rawInput);
        const estimate = await prisma.estimate.findFirst({ where: { id, companyId } });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        assertQuoteEditable(estimate);
        // A date that has lapsed since may stay as it was: sending the quote renews it.
        const sameDate = !!input.validUntil && !!estimate.validUntil
            && Math.abs(new Date(input.validUntil).getTime() - estimate.validUntil.getTime()) < 86_400_000;
        if (!sameDate) assertNotPast(input.validUntil);
        if (input.templateId && input.templateId !== estimate.templateId) {
            await findJobTemplateForCompany(prisma, companyId, input.templateId);
        }
        const settings = await loadCompanySettings(companyId);
        const items = input.items.map((l) => ({ ...l, total: round2(l.quantity * l.unitPrice) }));
        const deposit = input.deposit === undefined ? savedDepositTerms(estimate) : input.deposit;
        assertDepositAllowed(estimate.items, deposit);
        const money = quoteMoney(sumLineTotals(items), settings, input.discount === undefined ? savedTerms(estimate) : input.discount, deposit);
        // Conditional write: a customer approval landing mid-edit must not be re-priced.
        const written = await prisma.estimate.updateMany({
            where: { id: estimate.id, companyId, jobId: null, status: estimate.status },
            data: {
                status: statusAfterEdit(estimate.status) as any,
                items,
                ...money,
                ...(input.templateId !== undefined ? { templateId: input.templateId } : {}),
                ...(input.validUntil !== undefined
                    ? { validUntil: input.validUntil ? new Date(input.validUntil) : null }
                    : {}),
            },
        });
        if (written.count === 0) throw new AppError('This quote just changed. Reload and try again.', StatusCodes.CONFLICT);
        return prisma.estimate.findFirst({ where: { id: estimate.id, companyId } });
    },

    // Tech-safe creation from the field. Resolves prices server-side, marks the
    // quote SENT, and auto-sends the customer an approval link (best-effort).
    createFromField: async (
        companyId: string,
        role: string | undefined,
        input: z.infer<typeof fieldEstimateSchema>,
        userId?: string
    ) => {
        const parsed = fieldEstimateSchema.parse(input);

        const job = await prisma.job.findFirst({
            where: { id: parsed.jobId, companyId, deletedAt: null },
            select: { id: true, companyId: true, customerId: true, projectId: true, templateId: true, techId: true, vanId: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        const settings = await loadCompanySettings(companyId);

        // Field quoting is a company opt-in. Technicians may only quote on site when
        // the company has enabled it; office/dispatch/admin are never gated here.
        if (role === 'TECHNICIAN') {
            if (!settings.fieldQuoting.enabled) {
                throw new AppError(
                    'Field quoting is turned off for your company. Ask the office to enable it in company settings.',
                    StatusCodes.FORBIDDEN
                );
            }
            if (!userId || !(await fieldAccess(job, companyId, userId))) {
                throw new AppError('You can only quote on jobs assigned to you or your van', StatusCodes.FORBIDDEN);
            }
        }

        // Resolve unit prices from the price book — never trust the client.
        const pbIds = parsed.items.map((i) => i.priceBookItemId).filter(Boolean) as string[];
        const pbItems = pbIds.length
            ? await prisma.priceBookItem.findMany({ where: { id: { in: pbIds }, companyId } })
            : [];
        const priceMap = new Map(pbItems.map((p) => [p.id, p]));

        let subtotal = 0;
        const items = parsed.items.map((i) => {
            const pb = i.priceBookItemId ? priceMap.get(i.priceBookItemId) : undefined;
            const unitPrice = pb ? Number(pb.unitPrice) : 0;
            const lineTotal = round2(unitPrice * i.quantity);
            subtotal += lineTotal;
            return {
                name: i.name,
                quantity: i.quantity,
                unitPrice,
                total: lineTotal,
                type: i.type,
                priceBookItemId: i.priceBookItemId ?? null,
                // Marks the quote as extra work on an existing job, so approval never spawns a second job.
                sourceJobId: parsed.jobId,
            };
        });

        // Prices resolved above are VAT-exclusive, so the running sum is the
        // subtotal; VAT is applied from company settings.
        const vat = computeVat(subtotal, settings);

        const estimate = await prisma.estimate.create({
            data: {
                companyId,
                customerId: job.customerId,
                projectId: job.projectId,
                templateId: job.templateId,
                items,
                subtotal: vat.subtotal,
                tax: vat.tax,
                taxRate: vat.taxRate,
                taxLabel: vat.taxLabel,
                total: vat.total,
                status: 'SENT',
                sentAt: new Date(),
                validUntil: chosenOrDefaultDate(parsed.validUntil, settings),
            },
        });

        // Best-effort: hand the customer a portal link they can approve from.
        try {
            const link = await portalService.generatePortalLink(job.customerId, companyId, estimate.id);
            await notificationService.notifyCustomer(job.customerId, companyId, 'ESTIMATE_SENT', {
                estimateId: estimate.id,
                quoteNumber: quoteRef(estimate),
                total: vat.total,
                viewUrl: link.url,
            });
        } catch {
            /* notification is non-blocking — the quote is already saved */
        }

        // A technician must never receive pricing back in the response.
        if (role === 'TECHNICIAN') {
            return {
                id: estimate.id,
                number: estimate.number,
                status: estimate.status,
                createdAt: estimate.createdAt,
                itemCount: items.length,
            };
        }
        return estimate;
    },

    getAll: async (companyId: string, status?: string) => {
        const where: any = { companyId };
        if (status) where.status = status;
        return prisma.estimate.findMany({
            where,
            include: { customer: { select: { name: true } }, template: { select: { id: true, name: true } } },
            orderBy: { createdAt: 'desc' },
        });
    },

    // Office-side send: mark the quote SENT and hand the customer a portal link
    // they can review + e-sign from. Mirrors the auto-send done for field quotes.
    send: async (id: string, companyId: string) => {
        const estimate = await prisma.estimate.findFirst({ where: { id, companyId } });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        if (estimate.status === 'APPROVED' || estimate.status === 'DECLINED') {
            throw new AppError('Estimate can no longer be sent', StatusCodes.BAD_REQUEST);
        }

        const now = new Date();
        const expired = isQuoteExpired(estimate, now);
        const goingOut = estimate.status === 'DRAFT' || expired;
        // Renew only a validity that has lapsed, or is missing on an expired quote. A draft that
        // waited past its date would otherwise reach the customer already expired.
        const endsAt = quoteEndsAt(estimate.validUntil);
        const needsNewDate = endsAt ? goingOut && endsAt < now : expired;
        const settings = needsNewDate ? await loadCompanySettings(companyId) : null;
        const updated = await prisma.estimate.update({
            where: { id: estimate.id },
            data: {
                status: goingOut ? 'SENT' : estimate.status,
                changesRequestedAt: null,
                changeRequestNote: null,
                ...(goingOut
                    ? { sentAt: now, followupCount: 0, followupLastSentAt: null }
                    : { sentAt: estimate.sentAt ?? now }),
                ...(settings ? { validUntil: renewedValidUntil(estimate, now, settings) } : {}),
            },
        });

        // Best-effort notification — the quote status change is already persisted.
        let url: string | null = null;
        let delivery: CustomerDelivery = { channels: [], skipped: 'failed' };
        try {
            const link = await portalService.generatePortalLink(estimate.customerId, companyId, estimate.id);
            url = link.url;
            delivery = await notificationService.notifyCustomer(estimate.customerId, companyId, 'ESTIMATE_SENT', {
                estimateId: estimate.id,
                quoteNumber: quoteRef(estimate),
                total: Number(estimate.total),
                viewUrl: link.url,
            });
        } catch {
            /* non-blocking */
        }

        return { estimate: updated, url, delivery };
    },

    decline: async (id: string, companyId: string, why: { reason?: string; note?: string } = {}) => {
        const estimate = await prisma.estimate.findFirst({ where: { id, companyId } });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        if (estimate.status === 'APPROVED') {
            throw new AppError('Cannot decline an approved estimate', StatusCodes.BAD_REQUEST);
        }

        return prisma.estimate.update({
            where: { id: estimate.id },
            data: {
                status: 'DECLINED',
                declinedAt: new Date(),
                declineReason: why.reason ?? null,
                declineNote: why.note || null,
            },
        });
    },

    /** Only a quote the customer never received can go; anything sent stays on record. */
    deleteDraft: async (id: string, companyId: string, userId: string) => {
        const estimate = await prisma.estimate.findFirst({ where: { id, companyId } });
        if (!estimate) throw new AppError('Quote not found', StatusCodes.NOT_FOUND);
        const refusal = () => new AppError('Only a draft that was never sent can be deleted', StatusCodes.CONFLICT);
        if (estimate.status !== 'DRAFT' || estimate.sentAt || estimate.jobId) throw refusal();
        if (await prisma.payment.findFirst({ where: { companyId, estimateId: id }, select: { id: true } })) throw refusal();

        await prisma.$transaction(async (tx) => {
            await tx.estimateOption.deleteMany({ where: { estimateId: id } });
            // Repeats the check so a send that lands in between wins.
            const { count } = await tx.estimate.deleteMany({ where: { id, companyId, status: 'DRAFT', sentAt: null, jobId: null } });
            if (count === 0) throw refusal();
            await tx.auditLog.create({
                data: {
                    companyId, userId, action: 'ESTIMATE_DRAFT_DELETED', entityId: id, entityType: 'ESTIMATE',
                    metadata: { number: estimate.number, customerId: estimate.customerId, total: Number(estimate.total) },
                },
            });
        });
    },

    getOne: async (id: string, companyId: string) => {
        const estimate = await prisma.estimate.findFirst({
            where: { id, companyId },
            include: { customer: true, template: { select: { id: true, name: true, active: true } } }
        });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        return {
            ...estimate,
            signatureUrl: estimate.signatureUrl ? await signStoredUrl(estimate.signatureUrl, companyId) : null,
            deposit: await depositForQuote(companyId, estimate),
        };
    },

    /**
     * Copies a declined or expired quote into a new draft the office can edit and
     * re-send. The original stays as the record; signature, link and dates are not carried over
     * (the copy gets a fresh valid-until).
     */
    revise: async (id: string, companyId: string) => {
        const validUntil = await companyValidUntil(companyId);
        return prisma.$transaction(async (tx) => {
            const source = await tx.estimate.findFirst({ where: { id, companyId } });
            if (!source) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
            if (source.status !== 'DECLINED' && !isQuoteExpired(source)) {
                throw new AppError('Only a declined or expired quote can be revised', StatusCodes.CONFLICT);
            }

            const draft = await tx.estimate.create({
                data: {
                    companyId,
                    projectId: source.projectId,
                    customerId: source.customerId,
                    templateId: source.templateId,
                    items: source.items ?? [],
                    subtotal: source.subtotal,
                    tax: source.tax,
                    taxRate: source.taxRate,
                    taxLabel: source.taxLabel,
                    total: source.total,
                    discountType: source.discountType,
                    discountValue: source.discountValue,
                    discountLabel: source.discountLabel,
                    discountAmount: source.discountAmount,
                    depositRequired: source.depositRequired,
                    depositPercent: source.depositPercent,
                    depositAmount: source.depositAmount,
                    validUntil,
                    status: 'DRAFT',
                },
            });
            await moveHeldDeposits(tx, companyId, source.id, draft.id);
            const options = await tx.estimateOption.findMany({ where: { estimateId: source.id }, orderBy: { createdAt: 'asc' } });
            for (const option of options) {
                await tx.estimateOption.create({
                    data: {
                        estimateId: draft.id,
                        name: option.name,
                        description: option.description,
                        items: option.items as Prisma.InputJsonValue,
                        total: option.total,
                        accepted: option.accepted,
                    },
                });
            }
            return draft;
        });
    },

    approveWithSignature: async (
        id: string,
        companyId: string,
        input: z.infer<typeof approveEstimateSchema>
    ) => {
        const parsed = approveEstimateSchema.parse(input);
        const estimate = await prisma.estimate.findFirst({ where: { id, companyId } });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        if (estimate.status === 'DECLINED') {
            throw new AppError('This quote was declined. Revise it to send a new one.', StatusCodes.BAD_REQUEST);
        }
        if (isQuoteExpired(estimate)) throw new AppError(expiredMessage(estimate), StatusCodes.CONFLICT);

        const written = await prisma.estimate.updateMany({
            where: { id: estimate.id, companyId, status: { in: ['DRAFT', 'SENT'] } },
            data: {
                status: 'APPROVED',
                signerName: parsed.signerName,
                signatureUrl: parsed.signatureUrl.startsWith('data:text/plain')
                    ? parsed.signatureUrl
                    : assertSignatureSource(parsed.signatureUrl, companyId),
                signedAt: new Date(),
                approvedAt: new Date(),
            },
        });
        if (written.count === 0) throw new AppError('This quote just changed. Reload and try again.', StatusCodes.CONFLICT);
        await estimateService.createJobOnApproval(estimate.id, companyId);
        return prisma.estimate.findFirst({ where: { id: estimate.id, companyId } });
    },

    /**
     * An approved quote becomes a REQUESTED job automatically. Idempotent: an
     * already-linked quote keeps its job. Never fails the approval itself; a
     * multi-site or site-less customer is left for the office to convert by hand.
     */
    createJobOnApproval: async (
        id: string,
        companyId: string,
        opts: { notifyStaffIfManual?: boolean; customerName?: string } = {}
    ): Promise<{ jobId: string | null; created: boolean; manualReason?: string }> => {
        const existing = await prisma.estimate.findFirst({ where: { id, companyId }, select: { jobId: true, items: true } });
        if (!existing) return { jobId: null, created: false };
        if (existing.jobId) return { jobId: existing.jobId, created: false };

        const sourceJobId = fieldQuoteSourceJob(existing.items);
        let manualReason: string;
        if (sourceJobId) {
            manualReason = 'it is extra work quoted on site for an existing job — add it to that job';
        } else {
            try {
                const job = await estimateService.convertToJob(id, companyId);
                return { jobId: job.id, created: true };
            } catch (err) {
                // A concurrent approval may have converted it first; that job is the answer.
                const raced = await prisma.estimate.findFirst({ where: { id, companyId }, select: { jobId: true } });
                if (raced?.jobId) return { jobId: raced.jobId, created: false };
                logger.warn({ estimateId: id, err: (err as Error).message }, 'Approved quote not auto-converted to a job');
                manualReason = (err as Error).message;
            }
        }

        if (opts.notifyStaffIfManual) {
            await notifyManualJobNeeded(companyId, id, opts.customerName, manualReason);
        }
        return { jobId: null, created: false, manualReason };
    },

    convertToJob: async (id: string, companyId: string, input: z.infer<typeof convertEstimateSchema> = {}) => {
        const { propertyId, templateId: chosenTemplateId } = convertEstimateSchema.parse(input);
        return prisma.$transaction(async (tx) => {
            const estimate = await tx.estimate.findFirst({ where: { id, companyId } });

            if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
            if (estimate.jobId) throw new AppError('Estimate already converted', StatusCodes.CONFLICT);
            if (isQuoteExpired(estimate)) throw new AppError(expiredMessage(estimate), StatusCodes.CONFLICT);
            if (estimate.status !== 'SENT' && estimate.status !== 'APPROVED') {
                throw new AppError(
                    `A ${estimate.status.toLowerCase()} quote can't be converted to a job — only a sent or approved quote can be converted`,
                    StatusCodes.BAD_REQUEST
                );
            }

            // Validate the line types up front so a bad quote is a 400, not a DB error.
            const lineItems = toJobLineItems(estimate.items, '');

            // The office-chosen property if given (must be this customer's). With
            // no choice, only a single-site customer is unambiguous: guessing the
            // "first" site sent crews to the wrong address.
            if (!propertyId) {
                const siteCount = await tx.property.count({ where: { customerId: estimate.customerId, companyId } });
                if (siteCount > 1) {
                    throw new AppError('This customer has more than one site. Choose which site the job is at.', StatusCodes.CONFLICT);
                }
            }
            const property = await tx.property.findFirst({
                where: {
                    customerId: estimate.customerId,
                    companyId,
                    ...(propertyId ? { id: propertyId } : {}),
                },
            });
            if (propertyId && !property) throw new AppError('Property not found', StatusCodes.NOT_FOUND);
            if (!property) throw new AppError('Customer has no property to assign job to', StatusCodes.BAD_REQUEST);

            // The job type decides which forms (e.g. a CoC) and checklist gate completion.
            const jobType = chosenTemplateId
                ? await findJobTemplateForCompany(tx, companyId, chosenTemplateId)
                : estimate.templateId
                  ? await tx.jobTemplate.findFirst({ where: { id: estimate.templateId, companyId } })
                  : null;

            const job = await tx.job.create({
                data: {
                    companyId,
                    projectId: estimate.projectId,
                    customerId: estimate.customerId,
                    propertyId: property.id,
                    templateId: jobType?.id ?? null,
                    title: jobTitleFromEstimate(estimate, jobType?.name),
                    description: jobType?.defaultDescription ?? undefined,
                    priority: jobType?.defaultPriority ?? undefined,
                    requiredSkills: jobType?.requiredSkills ?? undefined,
                    status: 'REQUESTED',
                }
            });

            // Claim the quote atomically. The read above can't stop two concurrent
            // converts; this conditional update can — the loser matches 0 rows and
            // the throw rolls back its job, so exactly one job ever exists.
            const claimed = await tx.estimate.updateMany({
                where: { id: estimate.id, companyId, jobId: null },
                data: { jobId: job.id, status: 'APPROVED', ...(jobType ? { templateId: jobType.id } : {}) },
            });
            if (claimed.count === 0) {
                throw new AppError('Estimate already converted', StatusCodes.CONFLICT);
            }

            if (jobType) await addTemplateChecklistToJob(tx, job.id, jobType);

            const discount = savedTerms(estimate);
            if (discount) {
                await tx.jobDiscount.create({
                    data: { jobId: job.id, type: discount.type, value: Number(discount.value), label: discount.label },
                });
            }

            // Copy Line Items (Assuming items is array of objects)
            if (lineItems.length > 0) {
                const costed = await withUnitCosts(tx, companyId, lineItems);
                await tx.jobLineItem.createMany({
                    data: costed.map((line) => ({ ...line, jobId: job.id })),
                });
            }

            return job;
        });
    },

    addOption: async (estimateId: string, companyId: string, input: z.infer<typeof createEstimateOptionSchema>) => {
        const parsed = createEstimateOptionSchema.parse(input);
        assertQuoteLines(parsed.items);
        const estimate = await prisma.estimate.findFirst({ where: { id: estimateId, companyId } });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        assertQuoteEditable(estimate);

        const items = roundQuoteLines(parsed.items);
        return prisma.estimateOption.create({
            data: {
                estimateId,
                name: parsed.name,
                description: parsed.description,
                items,
                total: items.length > 0 ? sumLineTotals(items) : round2(parsed.total),
            },
        });
    },

    getOptions: async (estimateId: string, companyId: string) => {
        const estimate = await prisma.estimate.findFirst({ where: { id: estimateId, companyId } });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);

        return prisma.estimateOption.findMany({
            where: { estimateId },
            orderBy: { createdAt: 'asc' },
        });
    },

    acceptOption: async (optionId: string, estimateId: string, companyId: string) => {
        const estimate = await prisma.estimate.findFirst({ where: { id: estimateId, companyId } });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        assertQuoteEditable(estimate);

        const option = await prisma.estimateOption.findFirst({
            where: { id: optionId, estimateId },
        });
        if (!option) throw new AppError('Option not found', StatusCodes.NOT_FOUND);

        const settings = await loadCompanySettings(companyId);
        // Accepting an option re-prices the quote from the option's (VAT-exclusive) lines; the quote's discount and deposit stay on.
        const money = quoteMoney(sumLineTotals(option.items), settings, savedTerms(estimate), savedDepositTerms(estimate));

        return prisma.$transaction(async (tx) => {
            // Un-accept all other options
            await tx.estimateOption.updateMany({
                where: { estimateId },
                data: { accepted: false },
            });

            // Accept this option
            const acceptedOption = await tx.estimateOption.update({
                where: { id: optionId },
                data: { accepted: true },
            });

            const written = await tx.estimate.updateMany({
                where: { id: estimateId, companyId, jobId: null, status: estimate.status },
                data: {
                    status: statusAfterEdit(estimate.status) as any,
                    items: acceptedOption.items as any,
                    ...money,
                },
            });
            if (written.count === 0) throw new AppError('This quote just changed. Reload and try again.', StatusCodes.CONFLICT);

            return acceptedOption;
        });
    }
};
