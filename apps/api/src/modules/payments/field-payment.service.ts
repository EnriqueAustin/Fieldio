import { fieldAccess } from '../jobs/field-access';
import { prisma } from '@fieldio/database';
import { StatusCodes } from 'http-status-codes';
import { AppError } from '../../middleware/error';
import { invoiceService } from '../invoices/invoices.service';
import { tappedAt } from '../../middleware/tap-time';
import { countUnpricedLines } from '../invoices/unpriced-lines';
import { paymentsService } from './payments.service';
import { recordSitePayment, type SitePaymentReason } from './site-payments';
import { toCents } from './invoice-money';

export type FieldPaymentMethod = 'CASH' | 'EFT' | 'CARD_MACHINE';

// As long as a phone keeps unsent work; an older tap time is not trusted.
const TRUSTED_TAP_AGE_MS = 7 * 24 * 60 * 60 * 1000;

async function whyNotPayable(
    job: { id: string; status: string; lineItems?: { id: string }[] },
    companyId: string,
    invoice: { status: string } | null,
): Promise<SitePaymentReason | null> {
    if (invoice && invoice.status !== 'DRAFT' && invoice.status !== 'VOID') return null;
    if (job.status === 'CANCELED') return 'JOB_CANCELED';
    if (invoice?.status === 'VOID') return 'INVOICE_VOID';
    const unpriced = await countUnpricedLines(companyId, job.id, (job.lineItems ?? []).map((li) => li.id));
    return unpriced > 0 ? 'UNPRICED' : null;
}

/**
 * Money taken on site (cash, an EFT shown on the customer's phone, or the card
 * machine). Technicians never see invoice amounts, so the amount is optional and
 * defaults to the whole balance; a part payment must be typed in and may never
 * exceed what is owed. The job's invoice is created if there is none, without
 * messaging the customer; part-paid, it stays a draft for the office to send.
 *
 * While a line has no price, or the job is cancelled or its invoice void, there is no
 * invoice to pay: the money is then kept on the job (`pending`) for the office.
 */
export async function recordFieldPayment(params: {
    jobId: string;
    companyId: string;
    actor: { userId: string; role: string };
    method: FieldPaymentMethod;
    amount?: number;
    reference?: string;
}) {
    const { jobId, companyId, actor } = params;
    const job = await prisma.job.findFirst({
        where: { id: jobId, companyId, deletedAt: null },
        select: { id: true, title: true, techId: true, vanId: true, status: true, lineItems: { select: { id: true } } },
    });
    if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

    if (actor.role === 'TECHNICIAN') {
        if (!(await fieldAccess(job, companyId, actor.userId))) {
            throw new AppError('You can only record payments on jobs assigned to you or your van', StatusCodes.FORBIDDEN);
        }
    }

    if (params.amount !== undefined && !(toCents(params.amount) > 0)) {
        throw new AppError('Amount must be more than zero', StatusCodes.BAD_REQUEST);
    }

    const findInvoice = () => prisma.invoice.findFirst({ where: { jobId, companyId, deletedAt: null } });
    const tap = tappedAt();
    const takenAt = tap && Date.now() - tap.getTime() <= TRUSTED_TAP_AGE_MS ? tap : new Date();
    let invoice = await findInvoice();
    const reason = await whyNotPayable(job, companyId, invoice);
    if (reason) {
        await recordSitePayment({
            job, companyId, userId: actor.userId, method: params.method, amount: params.amount, reference: params.reference, takenAt, reason,
        });
        return { pending: true as const, pendingReason: reason, settled: false, payment: null, invoice: null };
    }
    if (!invoice) {
        try {
            invoice = await invoiceService.createFromJob(jobId, companyId);
        } catch (e) {
            // A simultaneous tap may have created it first; the payment itself still only lands once.
            invoice = await findInvoice();
            if (!invoice) throw e;
        }
    }

    // The DRAFT refresh, the balance check, the DRAFT issue and the payment row share one transaction,
    // so a refused amount leaves a DRAFT editable and concurrent taps can't both pay.
    const result = await paymentsService._recordPayment({
        invoiceId: invoice.id,
        amount: params.amount === undefined ? 'BALANCE' : toCents(params.amount) / 100,
        rejectOverpayment: true,
        allowDraft: true,
        resyncDraftBy: actor.userId,
        paymentIntentId: null,
        paidAt: takenAt,
        method: params.method === 'CARD_MACHINE' ? 'OTHER' : params.method,
        metadata: {
            source: 'field',
            recordedBy: actor.userId,
            ...(params.method === 'CARD_MACHINE' ? { channel: 'card-machine' } : {}),
            ...(params.reference ? { reference: params.reference } : {}),
        },
    });

    await prisma.auditLog.create({
        data: {
            companyId,
            userId: actor.userId,
            action: 'FIELD_PAYMENT_RECORDED',
            entityId: jobId,
            entityType: 'JOB',
            metadata: { invoiceId: invoice.id, paymentId: result.payment?.id ?? null, method: params.method },
        },
    }).catch(() => undefined);

    return { ...result, pending: false as const, settled: toCents(result.invoice.balance) <= 0 };
}
