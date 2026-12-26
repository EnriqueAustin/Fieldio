import crypto from 'crypto';
import { assertOwned } from '../../utils/ownership';
import { HIDDEN_FROM_CUSTOMER, isHiddenFromCustomer, publicPaymentOptions } from '../payments/payments.service';
import { depositForQuote, depositsForQuotes, depositsService, type QuoteDeposit } from '../deposits/deposits.service';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { config } from '../../config/env';
import { notificationService } from '../../services/notifications/notification.service';
import { jobPushLink } from '../../utils/push-link';
import { socketService } from '../../services/socket.service';
import type { ClosedDate } from '../company/closed-dates';
import { defaultCompanySettings, normalizeCompanySettings, type CompanySettings } from '../company/company-settings';
import { computeMonthlyPayment } from '../financing/financing.service';
import { isQuoteExpired, quoteEndsAt } from '../estimates/quote-expiry';
import { recordQuoteViews } from '../estimates/quote-tracking';
import { estimatePdfService } from '../estimates/estimate-pdf.service';
import { estimateService } from '../estimates/estimates.service';
import { signPhotoList, signStoredUrl } from '../../services/photo-urls';
import { ensurePublicLink, getJobCertificates } from '../digital-forms/coc-delivery.service';
import { logger } from '../../utils/logger';
import { quoteRef } from '../../utils/doc-numbers';
import {
    BUSY_STATUSES,
    checkEligibility,
    computeSlots,
    jobDurationMinutes,
    type RescheduleRules,
    type Slot,
} from './portal-reschedule';

const RESCHEDULE_EVENT = 'CUSTOMER_RESCHEDULED';

interface FinancingOffer {
    optionId: string;
    name: string;
    termMonths: number;
    interestRate: number;
    monthlyPayment: number;
}

const RESCHEDULE_REFUSALS: Record<string, string> = {
    DISABLED: 'Online rescheduling is not available. Please contact us to change your booking.',
    STATUS: 'This job can no longer be moved online. Please contact us.',
    NOT_SCHEDULED: 'This job has no booked time yet. We will be in touch to schedule it.',
    TOO_LATE: 'This appointment is too close to move online. Please contact us.',
    LIMIT_REACHED: 'This appointment has already been moved online. Please contact us to change it again.',
};

interface RescheduleContext {
    companyId: string;
    customer: { name: string };
    job: {
        id: string;
        title: string;
        status: string;
        techId: string | null;
        scheduledStart: Date | null;
        scheduledEnd: Date | null;
    };
    rules: RescheduleRules;
    timeZone: string;
    closedDates: ClosedDate[];
    contactPhone: string | null;
    prior: number;
}

// Everything the portal returns is an explicit whitelist: rows carry cost
// prices, internal ids and office-only fields the customer must never see.
const PORTAL_ESTIMATE_SELECT = {
    id: true,
    number: true,
    status: true,
    subtotal: true,
    tax: true,
    taxRate: true,
    taxLabel: true,
    total: true,
    discountType: true,
    discountValue: true,
    discountLabel: true,
    discountAmount: true,
    depositRequired: true,
    depositPercent: true,
    depositAmount: true,
    validUntil: true,
    createdAt: true,
    items: true,
    signerName: true,
    signedAt: true,
    approvedAt: true,
    declinedAt: true,
    changesRequestedAt: true,
    changeRequestNote: true,
    EstimateOption: {
        select: { id: true, name: true, description: true, items: true, total: true, accepted: true },
        orderBy: { createdAt: 'asc' },
    },
} as const;

const CUSTOMER_QUOTE_LINE_FIELDS = ['name', 'description', 'quantity', 'unitPrice', 'total', 'type'] as const;

/** Quote lines are free-form JSON, so strip anything (cost, margin, notes) the customer shouldn't see. */
function customerQuoteLines(items: unknown) {
    if (!Array.isArray(items)) return [];
    return items.map((item) => {
        const line: Record<string, unknown> = {};
        if (item && typeof item === 'object') {
            for (const field of CUSTOMER_QUOTE_LINE_FIELDS) {
                if (field in item) line[field] = (item as Record<string, unknown>)[field];
            }
        }
        return line;
    });
}

/** What the customer sees of their deposit; bank details only while there is something to pay. */
function toPortalDeposit(deposit: QuoteDeposit | undefined, reference: string, settings: CompanySettings) {
    if (!deposit) return null;
    const { percent, amount, paid, due, payable, toRefund } = deposit;
    const options = payable && due > 0 ? publicPaymentOptions(settings, reference) : null;
    // The default wording asks for an invoice number, which a deposit doesn't have.
    if (options?.eft && options.eft.instructions === defaultCompanySettings.billing.eftDetails.paymentInstructions) {
        options.eft.instructions = null;
    }
    return { percent, amount, paid, due, payable, toRefund, paymentOptions: options };
}

interface PortalOptionRow {
    id: string;
    name: string;
    description: string | null;
    items: unknown;
    total: unknown;
    accepted: boolean;
}

/** Identifies exactly what the customer is looking at, so a signature can't land on a quote that has since changed. */
function quoteRevision(shown: { items: unknown; options: Array<{ id: string; name: string; description: string | null; items: unknown; total: unknown }> }) {
    const {
        total, subtotal, tax, discountType, discountValue, discountLabel, discountAmount, depositRequired, depositPercent, depositAmount,
    } = shown as Record<string, unknown>;
    const discount = discountType ? [discountType, String(discountValue), discountLabel, String(discountAmount)] : null;
    const deposit = depositRequired ? [String(depositPercent), String(depositAmount)] : null;
    const options = shown.options.map((o) => [o.id, o.name, o.description, o.items, String(o.total)]);
    const terms = JSON.stringify([String(total), String(subtotal), String(tax), discount, deposit, shown.items, options]);
    return crypto.createHash('sha256').update(terms).digest('hex').slice(0, 32);
}

const QUOTE_CHANGED = 'This quote was just updated. Please reload it to see the latest prices.';

function toPortalEstimate<T extends { items: unknown; EstimateOption?: PortalOptionRow[] }>(estimate: T) {
    const { EstimateOption, ...rest } = estimate;
    const shown = {
        ...rest,
        items: customerQuoteLines(rest.items),
        options: (EstimateOption ?? []).map((o) => ({ ...o, items: customerQuoteLines(o.items) })),
    };
    return { ...shown, revision: quoteRevision(shown) };
}

const PORTAL_FINANCING_APPLICATION_SELECT = {
    id: true,
    customerId: true,
    estimateId: true,
    financingOptionId: true,
    amount: true,
    monthlyPayment: true,
    status: true,
    createdAt: true,
} as const;

function formatWhen(date: Date | null, timeZone: string) {
    if (!date) return 'no set time';
    return new Intl.DateTimeFormat('en-ZA', {
        timeZone,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    }).format(date);
}

const toPortalMessaging = (c: { messagingOptOutAt: Date | null; emailOptOutAt: Date | null }) => ({
    smsStopped: !!c.messagingOptOutAt,
    emailStopped: !!c.emailOptOutAt,
});

const DAY_MS = 86_400_000;
const LINK_DAYS = 30;
const UNDATED_QUOTE_LINK_DAYS = 365;

/** A link lasts 30 days, or a day longer than the last open quote the customer can accept from it. */
async function linkExpiry(customerId: string, companyId: string, estimateId?: string): Promise<Date> {
    const now = Date.now();
    const quotes = await prisma.estimate.findMany({
        where: { customerId, companyId, status: 'SENT' },
        select: { id: true, validUntil: true },
    });
    const ends = quotes.map((q) => {
        const end = quoteEndsAt(q.validUntil);
        if (end) return end.getTime() + DAY_MS;
        // A quote without a date never runs out, but a link to a customer's records must.
        return q.id === estimateId ? now + UNDATED_QUOTE_LINK_DAYS * DAY_MS : 0;
    });
    return new Date(Math.max(now + LINK_DAYS * DAY_MS, ...ends));
}

export const portalService = {
    /** With a quote id, the link opens straight on that quote. */
    generatePortalLink: async (customerId: string, companyId: string, estimateId?: string) => {
        const customer = await prisma.customer.findFirst({
            where: { id: customerId, companyId, deletedAt: null },
        });
        if (!customer) throw new AppError('Customer not found', StatusCodes.NOT_FOUND);

        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = await linkExpiry(customerId, companyId, estimateId);

        await prisma.customerPortalToken.create({
            data: { companyId, customerId, token, expiresAt },
        });

        const url = `${config.WEB_URL}/portal/${token}${estimateId ? `?quote=${estimateId}` : ''}`;
        return { url, token, expiresAt };
    },

    /** Ends every live link for this customer; opening one then shows the "expired" page with contact details. */
    revokePortalLinks: async (customerId: string, companyId: string) => {
        await assertOwned(companyId, { customerId });
        const now = new Date();
        const { count } = await prisma.customerPortalToken.updateMany({
            where: { customerId, companyId, expiresAt: { gt: now } },
            data: { expiresAt: now },
        });
        return { revoked: count };
    },

    validateToken: async (token: string) => {
        const record = await prisma.customerPortalToken.findUnique({ where: { token } });
        if (!record) throw new AppError('Invalid portal link', StatusCodes.NOT_FOUND);

        // A deleted customer's link must look exactly like a bad one (POPIA).
        const customer = await prisma.customer.findFirst({
            where: { id: record.customerId, companyId: record.companyId, deletedAt: null },
            select: { id: true, name: true, email: true, phone: true, messagingOptOutAt: true, emailOptOutAt: true },
        });
        if (!customer) throw new AppError('Invalid portal link', StatusCodes.NOT_FOUND);
        if (record.expiresAt <= new Date()) throw new AppError('Portal link expired', StatusCodes.GONE);

        return { customerId: record.customerId, companyId: record.companyId, customer };
    },

    /** Stops (or resumes) SMS, WhatsApp and email updates for the link's own customer. Repeating it changes nothing. */
    setMessagingOptOut: async (token: string, optOut: boolean) => {
        const { customerId, companyId, customer } = await portalService.validateToken(token);
        const now = new Date();
        const data = optOut
            ? { messagingOptOutAt: customer.messagingOptOutAt ?? now, emailOptOutAt: customer.emailOptOutAt ?? now }
            : { messagingOptOutAt: null, emailOptOutAt: null };
        const before = toPortalMessaging(customer);
        const after = toPortalMessaging(data);
        if (before.smsStopped === after.smsStopped && before.emailStopped === after.emailStopped) return after;

        await prisma.$transaction(async (tx) => {
            await tx.customer.updateMany({ where: { id: customerId, companyId }, data });
            await tx.auditLog.create({
                data: {
                    companyId,
                    userId: null,
                    action: optOut ? 'CUSTOMER_MESSAGING_OPT_OUT' : 'CUSTOMER_MESSAGING_OPT_IN',
                    entityId: customerId,
                    entityType: 'CUSTOMER',
                    metadata: { source: 'customer_portal', before, after },
                },
            });
        });
        return after;
    },

    /** Public contact details for an expired link, so the customer knows who to ask for a new one. */
    contactForToken: async (token: string) => {
        const record = await prisma.customerPortalToken.findUnique({ where: { token } });
        if (!record) return null;
        const company = await prisma.company.findFirst({
            where: { id: record.companyId },
            select: { name: true, settings: true },
        });
        if (!company) return null;
        const settings = normalizeCompanySettings(company.settings);
        return { name: company.name, phone: settings.contact.phone ?? null, email: settings.contact.email ?? null };
    },

    getPortalDashboard: async (token: string) => {
        const { customerId, companyId, customer } = await portalService.validateToken(token);

        const [company, jobs, estimates, invoices] = await Promise.all([
            prisma.company.findFirst({ where: { id: companyId }, select: { name: true, settings: true } }),
            prisma.job.findMany({
                where: { customerId, companyId, deletedAt: null },
                orderBy: { updatedAt: 'desc' },
                take: 20,
                select: {
                    id: true,
                    title: true,
                    status: true,
                    priority: true,
                    scheduledStart: true,
                    scheduledEnd: true,
                    actualStart: true,
                    actualEnd: true,
                    createdAt: true,
                    property: { select: { addressLine1: true, city: true } },
                    tech: { select: { firstName: true, lastName: true } },
                },
            }),
            prisma.estimate.findMany({
                where: { customerId, companyId, status: { not: 'DRAFT' } },
                orderBy: { createdAt: 'desc' },
                take: 10,
                select: { ...PORTAL_ESTIMATE_SELECT, jobId: true },
            }),
            prisma.invoice.findMany({
                where: { job: { customerId, companyId }, deletedAt: null, status: { notIn: [...HIDDEN_FROM_CUSTOMER] } },
                orderBy: { createdAt: 'desc' },
                take: 10,
                select: {
                    id: true,
                    invoiceNumber: true,
                    status: true,
                    total: true,
                    balance: true,
                    dueDate: true,
                    paidAt: true,
                    publicToken: true,
                    createdAt: true,
                },
            }),
        ]);

        await recordQuoteViews(companyId, estimates.filter((e) => e.status === 'SENT').map((e) => e.id));

        const settings = normalizeCompanySettings(company?.settings);
        const offers = await portalService.financingOffersFor(companyId, settings, estimates);
        const applications = estimates.length
            ? await prisma.financingApplication.findMany({
                  where: { companyId, customerId, estimateId: { in: estimates.map((e) => e.id) } },
                  select: { estimateId: true, status: true, monthlyPayment: true, financingOptionId: true },
              })
            : [];

        const deposits = await depositsForQuotes(companyId, estimates);

        const now = new Date();
        const rules = settings.portal.selfReschedule;

        return {
            company: {
                name: company?.name ?? null,
                phone: settings.contact.phone ?? null,
                email: settings.contact.email ?? null,
                logoDataUrl: settings.branding.logoDataUrl ?? null,
            },
            customer: {
                id: customer.id,
                name: customer.name,
                email: customer.email,
                phone: customer.phone,
            },
            messaging: toPortalMessaging(customer),
            // The per-job reschedule limit is checked when slots are requested;
            // this flag only decides whether to offer the button at all.
            jobs: jobs.map((j) => ({ ...j, canReschedule: checkEligibility(j, rules, 0, now) === null })),
            estimates: estimates.map(({ jobId: _jobId, ...e }) => ({
                ...toPortalEstimate(e),
                deposit: toPortalDeposit(deposits.get(e.id), quoteRef(e), settings),
                financingOffers: e.status === 'SENT' ? offers(Number(e.total)) : [],
                financingApplication:
                    applications.find((a) => a.estimateId === e.id && a.status !== 'DECLINED') ?? null,
            })),
            invoices,
        };
    },

    /**
     * Returns a function mapping a quote total to the plans it qualifies for.
     * Empty when the company hasn't switched financing on for quotes.
     */
    financingOffersFor: async (
        companyId: string,
        settings: ReturnType<typeof normalizeCompanySettings>,
        estimates: unknown[]
    ) => {
        if (!settings.financing.enabled || !settings.financing.showOnEstimates || estimates.length === 0) {
            return (_amount: number) => [] as FinancingOffer[];
        }
        const options = await prisma.financingOption.findMany({
            where: { companyId, active: true },
            orderBy: { termMonths: 'asc' },
        });
        return (amount: number): FinancingOffer[] =>
            options
                .filter((o) => amount > 0 && amount >= Number(o.minAmount ?? 0))
                .filter((o) => o.maxAmount == null || amount <= Number(o.maxAmount))
                .map((o) => ({
                    optionId: o.id,
                    name: o.name,
                    termMonths: o.termMonths,
                    interestRate: o.interestRate,
                    monthlyPayment: computeMonthlyPayment(amount, o.interestRate, o.termMonths),
                }));
    },

    /** Customer asks to pay a quote off monthly. Creates (or returns) the office's application. */
    requestFinancing: async (token: string, estimateId: string, financingOptionId: string) => {
        const { customerId, companyId, customer } = await portalService.validateToken(token);

        const [company, estimate] = await Promise.all([
            prisma.company.findFirst({ where: { id: companyId }, select: { settings: true } }),
            prisma.estimate.findFirst({ where: { id: estimateId, customerId, companyId } }),
        ]);
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        if (!['SENT', 'APPROVED'].includes(estimate.status)) {
            throw new AppError('Financing is not available for this quote', StatusCodes.BAD_REQUEST);
        }

        const settings = normalizeCompanySettings(company?.settings);
        const offers = (await portalService.financingOffersFor(companyId, settings, [estimate]))(Number(estimate.total));
        const offer = offers.find((o) => o.optionId === financingOptionId);
        if (!offer) throw new AppError('That payment plan is not available for this quote', StatusCodes.BAD_REQUEST);

        // One live application per quote: a double tap or a second visit returns it.
        const existing = await prisma.financingApplication.findFirst({
            where: { companyId, customerId, estimateId, status: { notIn: ['DECLINED'] } },
            select: PORTAL_FINANCING_APPLICATION_SELECT,
        });
        if (existing) return existing;

        const application = await prisma.financingApplication.create({
            data: {
                companyId,
                customerId,
                estimateId,
                financingOptionId,
                amount: Number(estimate.total),
                monthlyPayment: offer.monthlyPayment,
                status: 'APPLIED',
                notes: 'Requested by the customer from the portal.',
            },
            select: PORTAL_FINANCING_APPLICATION_SELECT,
        });

        try {
            const quote = await prisma.estimate.findFirst({
                where: { id: estimateId, companyId },
                select: { id: true, number: true },
            });
            await notificationService.notifyStaff(
                companyId,
                'Finance requested',
                `${customer.name} wants to pay quote ${quoteRef(quote ?? { id: estimateId })} over ${offer.termMonths} months (${offer.name}).`,
                `/estimates/${estimateId}`,
            );
        } catch {
            /* non-blocking */
        }

        return application;
    },

    /** Loads a job the token's customer owns, plus the company's reschedule rules. */
    loadReschedulable: async (token: string, jobId: string): Promise<RescheduleContext> => {
        const { customerId, companyId, customer } = await portalService.validateToken(token);
        const [company, job] = await Promise.all([
            prisma.company.findFirst({ where: { id: companyId }, select: { settings: true } }),
            prisma.job.findFirst({
                where: { id: jobId, customerId, companyId, deletedAt: null },
                select: {
                    id: true,
                    title: true,
                    status: true,
                    techId: true,
                    scheduledStart: true,
                    scheduledEnd: true,
                },
            }),
        ]);
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        const settings = normalizeCompanySettings(company?.settings);
        const prior = await prisma.jobTimelineEvent.count({ where: { jobId, type: RESCHEDULE_EVENT } });
        return {
            companyId,
            customer,
            job,
            rules: settings.portal.selfReschedule,
            timeZone: settings.regional.timezone,
            closedDates: settings.closedDates,
            contactPhone: settings.contact.phone ?? null,
            prior,
        };
    },

    openSlotsFor: async (ctx: RescheduleContext, now: Date): Promise<Slot[]> => {
        const { job, rules, timeZone, companyId, closedDates } = ctx;
        let busy: Slot[] = [];
        if (job.techId) {
            const horizonEnd = new Date(now.getTime() + (rules.horizonDays + 1) * 86400_000);
            const others = await prisma.job.findMany({
                where: {
                    companyId,
                    techId: job.techId,
                    deletedAt: null,
                    id: { not: job.id },
                    status: { in: [...BUSY_STATUSES] },
                    scheduledStart: { lt: horizonEnd },
                },
                select: { scheduledStart: true, scheduledEnd: true, status: true },
            });
            busy = others
                .filter((o) => o.scheduledStart)
                .map((o) => ({
                    start: o.scheduledStart as Date,
                    end: o.scheduledEnd ?? new Date((o.scheduledStart as Date).getTime() + jobDurationMinutes(o) * 60000),
                }))
                .filter((b) => b.end.getTime() > now.getTime());
        }
        return computeSlots({ job, rules, timeZone, busy, now, closedDates });
    },

    getRescheduleOptions: async (token: string, jobId: string) => {
        const ctx = await portalService.loadReschedulable(token, jobId);
        const now = new Date();
        const reason = checkEligibility(ctx.job, ctx.rules, ctx.prior, now);
        const slots = reason ? [] : await portalService.openSlotsFor(ctx, now);
        return {
            eligible: reason === null,
            reason,
            contactPhone: ctx.contactPhone,
            timeZone: ctx.timeZone,
            current: { start: ctx.job.scheduledStart, end: ctx.job.scheduledEnd },
            durationMinutes: jobDurationMinutes(ctx.job),
            slots,
        };
    },

    rescheduleJob: async (token: string, jobId: string, requestedStart: Date) => {
        const ctx = await portalService.loadReschedulable(token, jobId);
        const now = new Date();
        const reason = checkEligibility(ctx.job, ctx.rules, ctx.prior, now);
        if (reason) {
            throw new AppError(RESCHEDULE_REFUSALS[reason], StatusCodes.CONFLICT);
        }

        // The customer can only land on a slot we'd offer right now, so the
        // server — not the browser — decides business hours and conflicts.
        const slots = await portalService.openSlotsFor(ctx, now);
        const slot = slots.find((s) => s.start.getTime() === requestedStart.getTime());
        if (!slot) throw new AppError('That time is no longer available. Please pick another.', StatusCodes.CONFLICT);

        const previousStart = ctx.job.scheduledStart;
        const updated = await prisma.job.update({
            where: { id: jobId },
            data: { scheduledStart: slot.start, scheduledEnd: slot.end },
            select: { id: true, title: true, status: true, scheduledStart: true, scheduledEnd: true, techId: true },
        });

        await prisma.jobTimelineEvent.create({
            data: {
                companyId: ctx.companyId,
                jobId,
                type: RESCHEDULE_EVENT,
                message: `${ctx.customer.name} moved the appointment from ${formatWhen(previousStart, ctx.timeZone)} to ${formatWhen(slot.start, ctx.timeZone)} via the customer portal.`,
                metadata: { from: previousStart?.toISOString() ?? null, to: slot.start.toISOString() },
            },
        });

        socketService.emitToCompany(ctx.companyId, 'schedule:updated', updated);

        try {
            const message = `${ctx.customer.name} rescheduled "${ctx.job.title}" to ${formatWhen(slot.start, ctx.timeZone)}.`;
            await notificationService.notifyStaff(ctx.companyId, 'Customer rescheduled', message, `/jobs/${ctx.job.id}`);
            if (ctx.job.techId) {
                await notificationService.notifyUser(
                    ctx.job.techId, ctx.companyId, 'ALERT', 'Job moved', message, jobPushLink(ctx.job.id),
                );
            }
        } catch {
            /* non-blocking — the job has already moved */
        }

        const { techId: _techId, ...forCustomer } = updated;
        return forCustomer;
    },

    getPortalJobDetail: async (token: string, jobId: string) => {
        const { customerId, companyId } = await portalService.validateToken(token);

        const job = await prisma.job.findFirst({
            where: { id: jobId, customerId, companyId, deletedAt: null },
            select: {
                id: true,
                title: true,
                status: true,
                priority: true,
                scheduledStart: true,
                scheduledEnd: true,
                actualStart: true,
                actualEnd: true,
                createdAt: true,
                property: { select: { addressLine1: true, addressLine2: true, city: true, state: true, zip: true } },
                tech: { select: { firstName: true } },
                summaryPdfUrl: true,
                // No prices: the customer only sees those on a quote or invoice the office has sent.
                lineItems: { select: { name: true, description: true, quantity: true, type: true } },
                photos: {
                    select: { url: true, thumbnailUrl: true, caption: true, tag: true, createdAt: true },
                    orderBy: { createdAt: 'desc' },
                },
                invoice: { select: { id: true, invoiceNumber: true, status: true, total: true, balance: true, publicToken: true } },
            },
        });

        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        const { summaryPdfUrl, ...rest } = job;
        const [photos, summaryUrl, documents] = await Promise.all([
            signPhotoList(job.photos, companyId),
            summaryPdfUrl ? signStoredUrl(summaryPdfUrl, companyId) : null,
            portalService.certificateLinks(jobId, companyId),
        ]);
        const invoice = rest.invoice && !isHiddenFromCustomer(rest.invoice.status) ? rest.invoice : null;
        return { ...rest, invoice, photos, summaryUrl, documents };
    },

    /** Public PDF links for the customer-facing certificates on a job; a broken one never hides the job. */
    certificateLinks: async (jobId: string, companyId: string) => {
        try {
            const certificates = await getJobCertificates(jobId, companyId);
            return await Promise.all(
                certificates.map(async (c) => ({
                    title: c.title,
                    certificateNumber: c.certificateNumber,
                    issuedAt: c.issuedAt,
                    url: await ensurePublicLink({ id: c.id, pdfUrl: c.pdfUrl }),
                })),
            );
        } catch (err) {
            logger.warn({ jobId, err: (err as Error).message }, 'Could not load certificates for portal job');
            return [];
        }
    },

    approveEstimateViaPortal: async (token: string, estimateId: string, signerName: string, signatureUrl: string, revision?: string) => {
        const { customerId, companyId, customer } = await portalService.validateToken(token);

        const estimate = await prisma.estimate.findFirst({
            where: { id: estimateId, customerId, companyId },
            select: { ...PORTAL_ESTIMATE_SELECT, updatedAt: true },
        });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        if (isQuoteExpired(estimate)) {
            throw new AppError('This quote has expired. Please contact us for an updated quote.', StatusCodes.CONFLICT);
        }
        if (estimate.status !== 'SENT') {
            throw new AppError(
                estimate.status === 'APPROVED'
                    ? 'This quote has already been accepted.'
                    : 'This quote is no longer open for acceptance. Please contact us.',
                StatusCodes.BAD_REQUEST
            );
        }
        if (revision && revision !== toPortalEstimate(estimate).revision) {
            throw new AppError(QUOTE_CHANGED, StatusCodes.CONFLICT);
        }

        // Conditional: if the office re-priced it (back to DRAFT) since the page
        // loaded, the customer must not sign the new prices unseen.
        const written = await prisma.estimate.updateMany({
            where: { id: estimateId, companyId, status: 'SENT', updatedAt: estimate.updatedAt },
            data: {
                status: 'APPROVED',
                signerName,
                signatureUrl,
                signedAt: new Date(),
                approvedAt: new Date(),
            },
        });
        if (written.count === 0) {
            throw new AppError(QUOTE_CHANGED, StatusCodes.CONFLICT);
        }
        await estimateService.createJobOnApproval(estimateId, companyId, { notifyStaffIfManual: true, customerName: customer.name });
        const updated = await prisma.estimate.findFirst({
            where: { id: estimateId, companyId },
            select: PORTAL_ESTIMATE_SELECT,
        });

        // Best-effort: the customer's confirmation and the office alert never block the approval itself.
        try {
            await notificationService.notifyCustomer(customerId, companyId, 'ESTIMATE_APPROVED', {
                estimateId,
                quoteNumber: quoteRef(estimate),
                total: Number(estimate.total),
                deposit: estimate.depositRequired ? (await depositForQuote(companyId, { ...estimate, status: 'APPROVED' }))?.due ?? 0 : 0,
                viewUrl: `${config.WEB_URL}/portal/${token}?quote=${estimateId}`,
            });
        } catch (err) {
            logger.warn({ estimateId, err: (err as Error).message }, 'Quote approval confirmation not sent');
        }
        try {
            await notificationService.notifyStaffEstimateDecision(companyId, 'APPROVED', {
                estimateId,
                customerName: customer.name,
                total: Number(estimate.total),
                signerName,
            });
        } catch {
            /* non-blocking — the estimate is already approved */
        }

        return updated && toPortalEstimate(updated);
    },

    /** The quote stays open, so the customer can still accept it as it is. */
    requestQuoteChanges: async (token: string, estimateId: string, note: string) => {
        const { customerId, companyId, customer } = await portalService.validateToken(token);
        const estimate = await prisma.estimate.findFirst({ where: { id: estimateId, customerId, companyId, status: { not: 'DRAFT' } } });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        const written = isQuoteExpired(estimate)
            ? { count: 0 }
            : await prisma.estimate.updateMany({
                  where: { id: estimateId, companyId, status: 'SENT' },
                  data: { changesRequestedAt: new Date(), changeRequestNote: note },
              });
        if (written.count === 0) {
            throw new AppError('This quote is no longer open for changes. Please contact us.', StatusCodes.CONFLICT);
        }
        try {
            await notificationService.notifyStaffEstimateDecision(companyId, 'CHANGES_REQUESTED', { estimateId, customerName: customer.name });
        } catch (err) {
            logger.warn({ estimateId, err: (err as Error).message }, 'Quote change request alert not sent');
        }
        const updated = await prisma.estimate.findFirst({ where: { id: estimateId, companyId }, select: PORTAL_ESTIMATE_SELECT });
        return updated && toPortalEstimate(updated);
    },

    payDeposit: async (token: string, estimateId: string, gateway: 'payfast' | 'card') => {
        const { companyId, customer } = await portalService.validateToken(token);
        const checkout = gateway === 'payfast' ? depositsService.payFastCheckout : depositsService.cardCheckout;
        return checkout(token, customer, companyId, estimateId);
    },

    quotePdf: async (token: string, estimateId: string) => {
        const { customerId, companyId } = await portalService.validateToken(token);
        return estimatePdfService.renderForCustomer(estimateId, companyId, customerId);
    },

    declineEstimateViaPortal: async (
        token: string,
        estimateId: string,
        why: { reason?: string; note?: string } = {},
    ) => {
        const { customerId, companyId, customer } = await portalService.validateToken(token);

        const estimate = await prisma.estimate.findFirst({
            where: { id: estimateId, customerId, companyId },
        });
        if (!estimate) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        if (estimate.status !== 'SENT') {
            throw new AppError(
                estimate.status === 'DECLINED'
                    ? 'This quote has already been declined.'
                    : estimate.status === 'APPROVED'
                      ? 'This quote has already been accepted.'
                      : 'This quote is no longer open. Please contact us.',
                StatusCodes.BAD_REQUEST
            );
        }

        const updated = await prisma.estimate.update({
            where: { id: estimateId },
            data: {
                status: 'DECLINED',
                declinedAt: new Date(),
                declineReason: why.reason ?? null,
                declineNote: why.note || null,
            },
            select: PORTAL_ESTIMATE_SELECT,
        });

        // Best-effort: alert the office that the customer declined.
        try {
            await notificationService.notifyStaffEstimateDecision(companyId, 'DECLINED', {
                estimateId,
                customerName: customer.name,
                total: Number(estimate.total),
                declineReason: why.reason,
            });
        } catch {
            /* non-blocking — the estimate is already declined */
        }

        return toPortalEstimate(updated);
    },
};
