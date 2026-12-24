import { fieldAccess } from '../jobs/field-access';
import type { Invoice, Prisma } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { invoiceMoney, settledState, toCents } from '../payments/invoice-money';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { notificationService, type CustomerDelivery } from '../../services/notifications/notification.service';
import { normalizeCompanySettings } from '../company/company-settings';
import { countUnpricedLines, unpricedMessage } from './unpriced-lines';
import { attachSitePayments, hasWaitingSitePayments } from '../payments/site-payments';
import { creditDeposits, releaseDeposits } from '../deposits/deposit-ledger';
import { applyDiscount, type DiscountTerms } from '../discounts/discount';

export const undeliveredText = (delivery: CustomerDelivery, what = 'This message'): string => {
    switch (delivery.skipped) {
        case 'disabled':
            return `${what} is switched off in Settings > Notifications.`;
        case 'opted_out':
            return 'The customer has opted out of messages. Phone them, or ask them to turn updates back on.';
        case 'failed':
            return 'The email or SMS provider did not accept the message. Try again in a few minutes.';
        default:
            return 'The customer has no email address or mobile number on file. Add one, then send again.';
    }
};

const notDeliveredMessage = (delivery: CustomerDelivery) => `Not sent: ${undeliveredText(delivery)}`;

/** Job line ids frozen into an invoice's items snapshot. */
export const snapshotLineIds = (items: unknown): string[] =>
    Array.isArray(items) ? items.map((i: any) => i?.id).filter((id): id is string => typeof id === 'string') : [];

/** Round a money amount to whole cents (no 30-decimal Decimal drift). */
export const round2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** True when the supplier has a VAT number (and therefore charges VAT). */
export const supplierChargesVat = (taxNumber: string | null | undefined) =>
    !!(taxNumber && String(taxNumber).trim());

/**
 * Document heading rule: a supplier with no VAT number may not issue a "Tax
 * Invoice" — the document is a plain "Invoice" and shows no VAT number. When a
 * VAT number is present we use the company's configured heading (default
 * "Tax Invoice"). Shared by the detail endpoint and the PDF.
 */
export const resolveInvoiceHeading = (
    taxNumber: string | null | undefined,
    configuredHeading?: string | null
) => (supplierChargesVat(taxNumber) ? configuredHeading || 'Tax Invoice' : 'Invoice');

/** Joins a property's address parts into a single line for the buyer snapshot. */
const propertyAddressLine = (property: any): string | null => {
    if (!property) return null;
    const line = [
        property.addressLine1,
        property.addressLine2,
        property.city,
        property.state,
        property.zip,
    ]
        .filter((p) => p && String(p).trim())
        .join(', ');
    return line || null;
};

/**
 * The one place invoice money is calculated from a job's line items. Used by
 * createFromJob and resyncFromJob so a refreshed draft can never disagree with a
 * freshly created one. A supplier with no VAT number charges no VAT at all
 * (rate 0, tax 0); everything is rounded to whole cents.
 */
export const buildInvoiceMoney = (
    lineItems: { total: unknown; unitCost?: unknown }[],
    billing: { taxNumber?: string | null; taxRate: number; taxLabel: string },
    discount: DiscountTerms | null | undefined
) => {
    const rate = supplierChargesVat(billing.taxNumber) ? billing.taxRate : 0;
    // Jobs priced before lines were rounded can still hold fractions of a cent.
    const items = lineItems.map(({ unitCost: _unitCost, ...item }) => ({ ...item, total: round2(Number(item.total)) }));
    const { subtotal, ...discountColumns } = applyDiscount(round2(items.reduce((acc, item) => acc + item.total, 0)), discount);
    const tax = round2((subtotal * rate) / 100);
    const total = round2(subtotal + tax);
    return {
        // The snapshot is shown to customers and office roles; cost stays on the job line.
        items,
        ...discountColumns,
        subtotal,
        tax,
        total,
        balance: total,
        taxRate: rate,
        taxLabel: billing.taxLabel,
        taxNumber: billing.taxNumber || null,
    };
};

/**
 * Rebuilds a DRAFT invoice from its job inside the caller's transaction, with the
 * same maths as createFromJob; the invoice number is kept. Refused once the draft
 * has a payment or applied credit, because a rebuild would reset the balance. Deposits
 * are the exception: they come off the new total.
 *
 * Returns null when a concurrent write changed the draft first. The caller must
 * re-read or give up: overwriting would reopen an invoice that was just paid.
 *
 * `forPayment`: a credited draft whose total still matches the job stays payable,
 * and an unchanged total is not audited.
 */
export const resyncDraftInTx = async (
    tx: Prisma.TransactionClient,
    invoice: Invoice,
    userId: string,
    opts: { forPayment?: boolean } = {}
): Promise<Invoice | null> => {
    const { companyId } = invoice;
    if (invoice.status !== 'DRAFT' || !invoice.jobId) {
        throw new AppError('Only a draft invoice can be refreshed from its job', StatusCodes.CONFLICT);
    }

    const job = await tx.job.findFirst({
        where: { id: invoice.jobId, companyId, deletedAt: null },
        include: { lineItems: true, discount: true, company: true },
    });
    if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

    const money = buildInvoiceMoney(job.lineItems, normalizeCompanySettings(job.company.settings).billing, job.discount);
    const previousTotal = Number(invoice.total);
    const sameTotal = round2(previousTotal) === money.total;

    const payment = await tx.payment.findFirst({ where: { invoiceId: invoice.id, companyId, estimateId: null } });
    const appliedCredit = await tx.creditNote.findFirst({
        where: { invoiceId: invoice.id, companyId, status: 'APPLIED' },
    });
    if (payment || appliedCredit) {
        // A draft made before lines were rounded can differ from its job by a cent or two.
        if (opts.forPayment && Math.abs(toCents(previousTotal) - toCents(money.total)) <= 2) return invoice;
        throw new AppError(
            payment
                ? 'This invoice has a payment recorded and can no longer be refreshed'
                : 'A credit note has been applied to this invoice and it can no longer be refreshed',
            StatusCodes.CONFLICT
        );
    }

    const { balance, paidAt } = settledState(await invoiceMoney(tx, { id: invoice.id, companyId, total: money.total }), invoice);
    const written = await tx.invoice.updateMany({
        where: { id: invoice.id, status: 'DRAFT', balance: invoice.balance },
        data: {
            items: money.items as any,
            discountType: money.discountType,
            discountValue: money.discountValue,
            discountLabel: money.discountLabel,
            discountAmount: money.discountAmount,
            subtotal: money.subtotal,
            tax: money.tax,
            total: money.total,
            balance,
            paidAt: money.total > 0 ? paidAt : null,
            taxLabel: money.taxLabel,
            taxRate: money.taxRate,
            taxNumber: money.taxNumber,
        },
    });
    if (written.count === 0) return null;

    if (!opts.forPayment || !sameTotal) {
        await tx.auditLog.create({
            data: {
                companyId,
                userId,
                action: 'INVOICE_RESYNCED_FROM_JOB',
                entityId: invoice.id,
                entityType: 'INVOICE',
                metadata: {
                    invoiceNumber: invoice.invoiceNumber,
                    jobId: invoice.jobId,
                    previousTotal,
                    newTotal: money.total,
                },
            },
        });
    }

    return tx.invoice.findUnique({ where: { id: invoice.id } });
};

/** What the "total due" in the customer's message must say once money was already taken. */
const amountDue = (invoice: { balance: unknown; total: unknown }) => Number(invoice.balance ?? invoice.total);

/**
 * Moves a DRAFT out of draft. Money waiting on its job is added first, so the customer is
 * never billed for what was already paid on site. The draft's lines are sent as they are.
 */
const issueInvoice = async (invoice: Invoice): Promise<Invoice> => {
    if (invoice.status !== 'DRAFT') return invoice;
    return prisma.$transaction(async (tx) => {
        const draft = await tx.invoice.findFirst({ where: { id: invoice.id, companyId: invoice.companyId } });
        if (!draft) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
        if (draft.status !== 'DRAFT') return draft;
        if (draft.jobId && (await hasWaitingSitePayments(tx, draft.companyId, draft.jobId))) {
            const unpriced = await countUnpricedLines(draft.companyId, draft.jobId, snapshotLineIds(draft.items));
            if (unpriced > 0) {
                throw new AppError(`${unpricedMessage(unpriced)}. The customer already paid something on site, so price it and refresh the draft before sending.`, StatusCodes.CONFLICT);
            }
        }
        const current = await attachSitePayments(tx, draft);
        const paidCents = (await invoiceMoney(tx, current)).netPaidCents;
        const settled = toCents(current.balance) <= 0 && toCents(current.total) > 0;
        const status = settled ? 'PAID' : paidCents > 0 ? 'PARTIAL' : 'SENT';
        const written = await tx.invoice.updateMany({
            where: { id: draft.id, status: 'DRAFT', balance: current.balance },
            data: { status, ...(status === 'PAID' ? { paidAt: current.paidAt ?? new Date() } : {}) },
        });
        const issued = (await tx.invoice.findUnique({ where: { id: draft.id } }))!;
        // Someone else sending it at the same moment is fine; a changed draft is not.
        if (written.count === 0 && (issued.status === 'DRAFT' || issued.status === 'VOID')) {
            throw new AppError('Invoice is being updated, please retry', StatusCodes.CONFLICT);
        }
        return issued;
    });
};

/** Money across every invoice matching the list filters. A draft is neither billed nor owed yet. */
const listTotals = async (where: Prisma.InvoiceWhereInput) => {
    const during = (status: Prisma.InvoiceWhereInput): Prisma.InvoiceWhereInput => ({ AND: [where, status] });
    const [billed, outstanding, drafts] = await Promise.all([
        prisma.invoice.aggregate({ where: during({ status: { notIn: ['DRAFT', 'VOID'] } }), _sum: { total: true } }),
        prisma.invoice.aggregate({ where: during({ status: { in: ['SENT', 'PARTIAL', 'OVERDUE'] } }), _sum: { balance: true } }),
        prisma.invoice.aggregate({ where: during({ status: 'DRAFT' }), _sum: { total: true } }),
    ]);
    return {
        billed: round2(Number(billed._sum.total ?? 0)),
        outstanding: round2(Number(outstanding._sum.balance ?? 0)),
        drafts: round2(Number(drafts._sum.total ?? 0)),
    };
};

export const invoiceService = {
    createFromJob: async (jobId: string, companyId: string) => {
        const create = () => prisma.$transaction(async (tx) => {
            const job = await tx.job.findFirst({
                where: { id: jobId, companyId, deletedAt: null },
                include: { lineItems: true, discount: true, invoice: true, customer: true, company: true, property: true },
            });

            if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
            // A cancelled job has nothing to bill. (Not restricted to COMPLETED:
            // techs send the field invoice + pay link on site before closing out.)
            if (job.status === 'CANCELED') {
                throw new AppError('A cancelled job cannot be invoiced', StatusCodes.BAD_REQUEST);
            }
            if (job.invoice && job.invoice.status !== 'VOID') {
                throw new AppError('Job already invoiced', StatusCodes.BAD_REQUEST);
            }
            const unpriced = await countUnpricedLines(companyId, job.id, job.lineItems.map((li) => li.id));
            if (unpriced > 0) throw new AppError(`${unpricedMessage(unpriced)} before this job can be invoiced`, StatusCodes.CONFLICT);

            // A job has one live invoice; the voided one steps aside and keeps its number and history.
            if (job.invoice) {
                await tx.invoice.updateMany({
                    where: { id: job.invoice.id, companyId, jobId: job.id, status: 'VOID' },
                    data: { jobId: null, voidedJobId: job.id },
                });
            }

            const settings = normalizeCompanySettings(job.company.settings);
            const money = buildInvoiceMoney(job.lineItems, settings.billing, job.discount);

            // Atomic, gap-free sequential numbering: bump the company counter inside
            // the same transaction so concurrent invoices never collide or reuse a number.
            const counter = await tx.company.update({
                where: { id: companyId },
                data: { invoiceSequence: { increment: 1 } },
                select: { invoiceSequence: true },
            });
            const prefix = (settings.billing as any).invoicePrefix || 'INV';
            const invoiceNumber = `${prefix}-${String(counter.invoiceSequence).padStart(5, '0')}`;

            // Buyer snapshot frozen at issue time (customer may later change details).
            const customerAddress =
                job.customer?.billingAddress || propertyAddressLine(job.property) || null;

            const invoice = await tx.invoice.create({
                data: {
                    companyId,
                    projectId: job.projectId,
                    jobId: job.id,
                    invoiceNumber,
                    items: money.items as any,
                    discountType: money.discountType,
                    discountValue: money.discountValue,
                    discountLabel: money.discountLabel,
                    discountAmount: money.discountAmount,
                    subtotal: money.subtotal,
                    tax: money.tax,
                    total: money.total,
                    balance: money.balance,
                    taxLabel: money.taxLabel,
                    taxRate: money.taxRate,
                    taxNumber: money.taxNumber,
                    supplierName: job.company.name,
                    supplierCompanyRegistration: settings.billing.companyRegistrationNumber || null,
                    customerName: job.customer?.name || null,
                    customerVatNumber: job.customer?.vatNumber || null,
                    customerAddress,
                    paymentReference: invoiceNumber,
                    status: 'DRAFT',
                    dueDate: new Date(
                        Date.now() + (job.customer?.paymentTermsDays ?? settings.billing.paymentTermsDays) * 24 * 60 * 60 * 1000
                    ),
                },
            });

            return attachSitePayments(tx, await creditDeposits(tx, invoice));
        });
        try {
            return await create();
        } catch (e) {
            // Two clicks at once: the other request invoiced this job first.
            const clash = e as { code?: string; meta?: { target?: unknown } } | null;
            if (clash?.code === 'P2002' && String(clash.meta?.target ?? 'jobId').includes('jobId')) {
                throw new AppError('Job already invoiced', StatusCodes.BAD_REQUEST);
            }
            throw e;
        }
    },

    /** The office fixed the job after the draft was generated: rebuild the draft from it. */
    resyncFromJob: async (id: string, companyId: string, userId: string) => {
        return prisma.$transaction(async (tx) => {
            const invoice = await tx.invoice.findFirst({ where: { id, companyId, deletedAt: null } });
            if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
            const updated = await resyncDraftInTx(tx, invoice, userId);
            if (!updated) throw new AppError('Invoice is being updated, please retry', StatusCodes.CONFLICT);
            const unpriced = updated.jobId ? await countUnpricedLines(companyId, updated.jobId, snapshotLineIds(updated.items)) : 0;
            return unpriced > 0 ? updated : attachSitePayments(tx, updated);
        });
    },

    /**
     * Field closeout money step: a technician (or office) closes the loop on site
     * by turning the job's line items into an invoice and sending the customer the
     * public pay link. Idempotent — if the job is already invoiced we resend the
     * link instead of creating a duplicate. Returns the customer contact so the
     * caller can surface a masked "sent to" indicator; NO amounts are returned to
     * technicians (the controller strips them).
     */
    sendFieldInvoice: async (
        jobId: string,
        companyId: string,
        actor: { userId?: string; role?: string } = {}
    ) => {
        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId, deletedAt: null },
            include: { customer: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        // A technician may only invoice a job assigned to them (or their van) —
        // mirrors the assignment guard used for field line-item mutations.
        if (actor.role === 'TECHNICIAN' && actor.userId) {
            if (!(await fieldAccess(job, companyId, actor.userId))) {
                throw new AppError('You can only invoice jobs assigned to you or your van', StatusCodes.FORBIDDEN);
            }
        }

        // Idempotent: look up an existing (non-voided) invoice for this job rather
        // than relying on the include, so a resend never duplicates.
        const existing = await prisma.invoice.findFirst({
            where: { jobId, companyId, deletedAt: null, status: { not: 'VOID' } },
        });
        if (!existing && actor.role === 'TECHNICIAN' && (await prisma.invoice.findFirst({ where: { jobId, companyId, status: 'VOID' } }))) {
            throw new AppError("The office voided this job's invoice. Ask them to make the new one.", StatusCodes.CONFLICT);
        }
        const alreadyInvoiced = !!existing;
        const invoice = existing ?? (await invoiceService.createFromJob(jobId, companyId));

        // Move a fresh draft to SENT, then fire the INVOICE_SENT notification — the
        // same path invoiceService.send uses — which generates/attaches the public
        // pay link and delivers it to the customer (email + WhatsApp).
        const sent = await issueInvoice(invoice);

        const delivery = await notificationService.notifyCustomer(job.customerId, companyId, 'INVOICE_SENT', {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            total: amountDue(sent),
        });

        return { alreadyInvoiced, invoice: sent, customer: job.customer, delivery };
    },

    /**
     * Bulk invoice generation: create an invoice for each selected completed-
     * uninvoiced job in one call, reusing createFromJob per job. Failures are
     * isolated per job (already-invoiced, no line items, etc.) so a partial
     * batch still succeeds; returns per-job success/failure.
     */
    bulkGenerateFromJobs: async (jobIds: string[], companyId: string) => {
        const results: {
            jobId: string;
            ok: boolean;
            invoiceId?: string;
            invoiceNumber?: string | null;
            error?: string;
        }[] = [];

        for (const jobId of jobIds) {
            try {
                const invoice = await invoiceService.createFromJob(jobId, companyId);
                results.push({
                    jobId,
                    ok: true,
                    invoiceId: invoice.id,
                    invoiceNumber: invoice.invoiceNumber,
                });
            } catch (e: any) {
                results.push({ jobId, ok: false, error: e instanceof AppError ? e.message : 'Could not create invoice' });
            }
        }

        const created = results.filter((r) => r.ok).length;
        return { results, created, failed: results.length - created };
    },

    send: async (id: string, companyId: string) => {
        const invoice = await prisma.invoice.findFirst({
            where: { id, companyId, deletedAt: null },
            include: { job: { include: { customer: true } } },
        });
        if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
        if (invoice.status === 'VOID' || !invoice.job) {
            throw new AppError('A void invoice cannot be sent', StatusCodes.CONFLICT);
        }

        const updated = await issueInvoice(invoice);

        const delivery = await notificationService.notifyCustomer(
            invoice.job.customerId,
            companyId,
            'INVOICE_SENT',
            {
                invoiceId: invoice.id,
                invoiceNumber: invoice.invoiceNumber,
                total: amountDue(updated),
            }
        );

        return { invoice: updated, delivery, customer: invoice.job.customer };
    },

    /**
     * Issue selected DRAFT invoices through the single-invoice send path. Each
     * invoice succeeds or fails on its own. "issued" means the invoice left
     * DRAFT; customer delivery can still be skipped by notification settings.
     */
    bulkSend: async (ids: string[], companyId: string) => {
        const results: { id: string; invoiceNumber: string | null; issued: boolean; error?: string }[] = [];

        for (const id of ids) {
            const invoice = await prisma.invoice.findFirst({
                where: { id, companyId, deletedAt: null },
                select: { id: true, invoiceNumber: true, status: true, jobId: true, items: true },
            });
            if (!invoice) {
                results.push({ id, invoiceNumber: null, issued: false, error: 'Invoice not found' });
                continue;
            }
            const fail = (error: string) => results.push({ id, invoiceNumber: invoice.invoiceNumber, issued: false, error });
            if (invoice.status !== 'DRAFT' || !invoice.jobId) {
                fail(`Only draft invoices can be issued (this one is ${invoice.status.toLowerCase()})`);
                continue;
            }
            const unpriced = await countUnpricedLines(companyId, invoice.jobId, snapshotLineIds(invoice.items));
            if (unpriced > 0) {
                fail(unpricedMessage(unpriced));
                continue;
            }
            try {
                const { delivery } = await invoiceService.send(id, companyId);
                results.push({
                    id,
                    invoiceNumber: invoice.invoiceNumber,
                    issued: true,
                    ...(delivery.channels.length === 0 ? { error: notDeliveredMessage(delivery) } : {}),
                });
            } catch (e) {
                const after = await prisma.invoice.findFirst({ where: { id, companyId }, select: { status: true } });
                const issued = !!after && after.status !== 'DRAFT';
                const why = (e as Error).message || 'Could not send invoice';
                results.push({
                    id,
                    invoiceNumber: invoice.invoiceNumber,
                    issued,
                    error: issued ? `Issued, but the customer could not be notified: ${why}` : why,
                });
            }
        }

        return {
            results,
            issued: results.filter((r) => r.issued).length,
            failed: results.filter((r) => !r.issued).length,
        };
    },

    getOne: async (id: string, companyId: string) => {
        const invoice = await prisma.invoice.findFirst({
            where: { id, companyId, deletedAt: null },
            include: {
                company: { select: { settings: true } },
                voidedJob: { include: { customer: true } },
                job: {
                    include: {
                        customer: true,
                        property: true,
                        tech: { select: { id: true, firstName: true, lastName: true, email: true } },
                    },
                },
                payments: { orderBy: { paidAt: 'desc' } },
                refunds: { orderBy: { refundedAt: 'desc' } },
            },
        });
        if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);

        const settings = normalizeCompanySettings((invoice as any).company?.settings);
        const heading = resolveInvoiceHeading(invoice.taxNumber, settings.billing.invoiceHeading);
        const items = Array.isArray(invoice.items) ? (invoice.items as any[]) : [];
        const payments = (((invoice as any).payments ?? []) as any[]).map((p) => ({
            id: p.id,
            amount: Number(p.amount ?? 0),
            method: p.method as string,
            status: p.status as string,
            createdAt: p.createdAt ?? null,
            paidAt: p.paidAt ?? null,
            reference: (p.metadata as any)?.reference ?? null,
            deposit: !!p.estimateId,
            note: (p.metadata as any)?.note ?? null,
            overpayment: Number((p.metadata as any)?.overpayment ?? 0),
            reversal: (p.metadata as any)?.reversal ?? null,
        }));
        const refunds = (((invoice as any).refunds ?? []) as any[]).map((r) => ({
            id: r.id as string,
            paymentId: (r.paymentId ?? null) as string | null,
            creditNoteId: (r.creditNoteId ?? null) as string | null,
            amount: Number(r.amount ?? 0),
            method: r.method as string,
            reference: (r.reference ?? null) as string | null,
            reason: r.reason as string,
            refundedAt: r.refundedAt,
        }));

        const job = (invoice as any).job ?? (invoice as any).voidedJob;

        // Office-only detail payload: everything a detail page needs, incl. the
        // buyer snapshot, heading and whether a public pay link exists.
        return {
            id: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
            status: invoice.status,
            heading,
            jobId: invoice.jobId ?? invoice.voidedJobId,
            projectId: invoice.projectId,
            items: items.map((line) => ({
                name: String(line?.name ?? ''),
                description: line?.description ?? null,
                quantity: Number(line?.quantity ?? 0),
                unitPrice: Number(line?.unitPrice ?? 0),
                total: Number(line?.total ?? 0),
            })),
            subtotal: Number(invoice.subtotal ?? 0),
            discountType: invoice.discountType,
            discountValue: invoice.discountValue == null ? null : Number(invoice.discountValue),
            discountLabel: invoice.discountLabel,
            discountAmount: Number(invoice.discountAmount ?? 0),
            tax: Number(invoice.tax ?? 0),
            total: Number(invoice.total ?? 0),
            balance: Number(invoice.balance ?? 0),
            taxLabel: invoice.taxLabel,
            taxRate: Number(invoice.taxRate ?? 0),
            // Supplier snapshot.
            supplierName: invoice.supplierName ?? null,
            supplierCompanyRegistration: invoice.supplierCompanyRegistration ?? null,
            taxNumber: invoice.taxNumber ?? null,
            // Buyer snapshot.
            customerName: invoice.customerName ?? null,
            customerVatNumber: invoice.customerVatNumber ?? null,
            customerAddress: invoice.customerAddress ?? null,
            paymentReference: invoice.paymentReference ?? null,
            dueDate: invoice.dueDate ?? null,
            paidAt: invoice.paidAt ?? null,
            voidedAt: invoice.voidedAt ?? null,
            voidReason: invoice.voidReason ?? null,
            createdAt: invoice.createdAt ?? null,
            payments,
            refunds,
            job: { id: job?.id ?? invoice.jobId ?? invoice.voidedJobId, title: job?.title ?? null },
            customer: {
                id: job?.customer?.id ?? null,
                name: job?.customer?.name ?? invoice.customerName ?? null,
            },
            payLink: { hasToken: !!(invoice as any).publicToken },
        };
    },

    /**
     * Void an invoice. The number is kept (never reused) and the record stays on
     * file. Refused while any payment has not been refunded or reversed, or when
     * the invoice is already void. Clears the public token so the pay link dies.
     */
    updateDueDate: async (id: string, companyId: string, userId: string, dueDate: Date) => {
        return prisma.$transaction(async (tx) => {
            const invoice = await tx.invoice.findFirst({ where: { id, companyId, deletedAt: null } });
            if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
            if (invoice.status === 'VOID' || invoice.status === 'PAID') {
                throw new AppError(`A ${invoice.status.toLowerCase()} invoice's due date can't be changed`, StatusCodes.CONFLICT);
            }
            const stillOverdue = dueDate.getTime() < Date.now() && Number(invoice.balance) > 0;
            const updated = await tx.invoice.update({
                where: { id: invoice.id },
                data: {
                    dueDate,
                    ...(invoice.status === 'OVERDUE' && !stillOverdue ? { status: 'SENT' as const } : {}),
                },
            });
            await tx.auditLog.create({
                data: {
                    companyId,
                    userId,
                    action: 'INVOICE_DUE_DATE_CHANGED',
                    entityId: invoice.id,
                    entityType: 'INVOICE',
                    metadata: {
                        invoiceNumber: invoice.invoiceNumber,
                        previousDueDate: invoice.dueDate?.toISOString() ?? null,
                        newDueDate: dueDate.toISOString(),
                    },
                },
            });
            return updated;
        });
    },

    void: async (id: string, companyId: string, reason: string) => {
        return prisma.$transaction(async (tx) => {
            const invoice = await tx.invoice.findFirst({ where: { id, companyId, deletedAt: null } });
            if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
            if (invoice.status === 'VOID') {
                throw new AppError('Invoice is already void', StatusCodes.BAD_REQUEST);
            }
            if (!(await releaseDeposits(tx, invoice))) {
                throw new AppError(
                    'This invoice has a recorded payment — refund or credit it first',
                    StatusCodes.BAD_REQUEST
                );
            }

            return tx.invoice.update({
                where: { id: invoice.id },
                data: {
                    status: 'VOID',
                    voidedAt: new Date(),
                    voidReason: reason,
                    balance: 0,
                    // Kill the pay link: a voided invoice must not be payable.
                    publicToken: null,
                },
            });
        });
    },

    getAll: async (companyId: string, page = 1, limit = 20, status?: string, search?: string) => {
        const skip = (page - 1) * limit;
        const where: any = { companyId, deletedAt: null };
        if (status) where.status = status;

        // Server-side search across invoice number, customer name and job title so
        // the list is not capped at a client-filtered first page.
        const q = search?.trim();
        if (q) {
            where.OR = [
                { invoiceNumber: { contains: q, mode: 'insensitive' } },
                { customerName: { contains: q, mode: 'insensitive' } },
                { job: { is: { title: { contains: q, mode: 'insensitive' } } } },
                { job: { is: { customer: { is: { name: { contains: q, mode: 'insensitive' } } } } } },
                { voidedJob: { is: { title: { contains: q, mode: 'insensitive' } } } },
            ];
        }

        const [items, total, totals] = await Promise.all([
            prisma.invoice.findMany({
                where,
                skip,
                take: limit,
                include: {
                    job: { include: { customer: { select: { name: true } } } },
                    voidedJob: { include: { customer: { select: { name: true } } } },
                },
                orderBy: { createdAt: 'desc' },
            }),
            prisma.invoice.count({ where }),
            listTotals(where),
        ]);

        // Invoices issued before unitCost was dropped from the snapshot still carry it.
        const listed = items.map(({ voidedJob, ...inv }) => ({
            ...inv,
            job: inv.job ?? voidedJob,
            items: Array.isArray(inv.items)
                ? inv.items.map((i: any) => {
                      if (!i || typeof i !== 'object') return i;
                      const { unitCost: _unitCost, ...rest } = i;
                      return rest;
                  })
                : inv.items,
        }));
        return { items: listed, total, page, totalPages: Math.ceil(total / limit), totals };
    },

    // Completed jobs that have not been invoiced yet — powers the office
    // "create invoice from job" picker (invoices are only ever job-derived).
    getUninvoicedJobs: async (companyId: string) => {
        return prisma.job.findMany({
            where: {
                companyId,
                deletedAt: null,
                status: 'COMPLETED',
                OR: [{ invoice: { is: null } }, { invoice: { is: { status: 'VOID' } } }],
            },
            include: {
                customer: { select: { id: true, name: true } },
                lineItems: { select: { total: true } },
                discount: { select: { type: true, value: true, label: true } },
            },
            orderBy: { actualEnd: 'desc' },
        });
    },

    getOverdue: async (companyId: string) => {
        const invoices = await prisma.invoice.findMany({
            where: {
                companyId,
                deletedAt: null,
                status: { in: ['SENT', 'PARTIAL', 'OVERDUE'] },
                dueDate: { lt: new Date() },
                balance: { gt: 0 },
            },
            include: {
                job: {
                    include: {
                        customer: { select: { id: true, name: true, email: true, phone: true } },
                    },
                },
            },
            orderBy: { dueDate: 'asc' },
        });

        await prisma.invoice.updateMany({
            where: {
                id: { in: invoices.filter(i => i.status === 'SENT').map(i => i.id) },
            },
            data: { status: 'OVERDUE' },
        });

        return invoices;
    },

    sendReminder: async (id: string, companyId: string) => {
        const invoice = await prisma.invoice.findFirst({
            where: { id, companyId, deletedAt: null },
            include: { job: { include: { customer: true } } },
        });
        if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
        if (!invoice.job || ['DRAFT', 'VOID', 'PAID'].includes(invoice.status) || Number(invoice.balance) <= 0) {
            throw new AppError(
                `Nothing to chase: this invoice is ${invoice.status === 'DRAFT' ? 'not sent yet' : invoice.status.toLowerCase()}`,
                StatusCodes.CONFLICT
            );
        }

        const delivery = await notificationService.notifyCustomer(
            invoice.job.customerId,
            companyId,
            'INVOICE_REMINDER',
            {
                invoiceId: invoice.id,
                invoiceNumber: invoice.invoiceNumber,
                balance: Number(invoice.balance),
                dueDate: invoice.dueDate,
            }
        );
        const sent = delivery.channels.length > 0;

        return {
            sent,
            channels: delivery.channels,
            ...(sent ? {} : { error: notDeliveredMessage(delivery) }),
        };
    },

    sendBulkReminders: async (ids: string[], companyId: string) => {
        const results: { id: string; sent: boolean; error?: string }[] = [];
        for (const id of ids) {
            try {
                const r = await invoiceService.sendReminder(id, companyId);
                results.push({ id, sent: r.sent, ...(r.error ? { error: r.error } : {}) });
            } catch (e: any) {
                results.push({ id, sent: false, error: e.message });
            }
        }
        return results;
    },
};
