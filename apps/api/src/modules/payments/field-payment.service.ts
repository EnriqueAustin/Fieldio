import { prisma } from '@fieldio/database';
import { StatusCodes } from 'http-status-codes';
import { AppError } from '../../middleware/error';
import { invoiceService } from '../invoices/invoices.service';
import { paymentsService } from './payments.service';
import { toCents } from './invoice-money';

export type FieldPaymentMethod = 'CASH' | 'EFT' | 'CARD_MACHINE';


/**
 * Money taken on site (cash, an EFT shown on the customer's phone, or the card
 * machine). Technicians never see invoice amounts, so the amount is optional and
 * defaults to the whole balance; a part payment must be typed in and may never
 * exceed what is owed. The job's invoice is created and issued if the tech has
 * not sent it yet, without messaging the customer.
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
        select: { id: true, techId: true, vanId: true },
    });
    if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

    if (actor.role === 'TECHNICIAN') {
        let allowed = job.techId === actor.userId;
        if (!allowed && job.vanId) {
            allowed = !!(await prisma.vanMember.findFirst({
                where: { userId: actor.userId, van: { id: job.vanId, companyId } },
            }));
        }
        if (!allowed) {
            throw new AppError('You can only record payments on jobs assigned to you or your van', StatusCodes.FORBIDDEN);
        }
    }

    if (params.amount !== undefined && !(toCents(params.amount) > 0)) {
        throw new AppError('Amount must be more than zero', StatusCodes.BAD_REQUEST);
    }

    const findInvoice = () => prisma.invoice.findFirst({ where: { jobId, companyId, deletedAt: null } });
    let invoice = await findInvoice();
    if (!invoice) {
        try {
            invoice = await invoiceService.createFromJob(jobId, companyId);
        } catch (e) {
            // A simultaneous tap may have created it first; the payment itself still only lands once.
            invoice = await findInvoice();
            if (!invoice) throw e;
        }
    }
    if (invoice.status === 'VOID') {
        throw new AppError('This job\'s invoice is void and cannot take a payment', StatusCodes.CONFLICT);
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

    return { ...result, settled: toCents(result.invoice.balance) <= 0 };
}
