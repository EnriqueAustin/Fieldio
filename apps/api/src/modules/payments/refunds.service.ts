import { paymentOfCustomer } from '../invoices/of-customer';
import { StatusCodes } from 'http-status-codes';
import type { Payment, Prisma } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { socketService } from '../../services/socket.service';
import { BalanceConflictError, fromCents, invoiceMoney, isRetryableMoneyError, settledState, toCents } from './invoice-money';

export type RefundMethod = 'CASH' | 'EFT' | 'CARD';

export interface RefundInput {
    amount: number;
    method: RefundMethod;
    reason: string;
    reference?: string;
    refundedAt?: Date;
}

interface RefundTarget extends RefundInput {
    companyId: string;
    userId: string;
}

const MAX_ATTEMPTS = 5;

const rand = (cents: number) => `R ${fromCents(cents).toFixed(2)}`;

/**
 * Serializable, because a refund out of an overpayment or credit leaves the balance unchanged:
 * the balance check alone would let two of them through.
 */
async function inRefundTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await prisma.$transaction(work, { isolationLevel: 'Serializable' });
        } catch (e) {
            if (!isRetryableMoneyError(e)) throw e;
            if (attempt >= MAX_ATTEMPTS) {
                throw new AppError('This account is being updated, please retry', StatusCodes.CONFLICT);
            }
        }
    }
}

const refundedCents = async (tx: Prisma.TransactionClient, where: Prisma.RefundWhereInput) =>
    (await tx.refund.findMany({ where, select: { amount: true } })).reduce((sum, r) => sum + toCents(r.amount), 0);

/** Refuses anything above what is still refundable, and anything that is not a real amount. */
function assertRefundable(amountCents: number, availableCents: number) {
    if (!(amountCents > 0)) throw new AppError('Amount must be positive', StatusCodes.BAD_REQUEST);
    if (availableCents <= 0) throw new AppError('There is nothing left to refund here', StatusCodes.CONFLICT);
    if (amountCents > availableCents) {
        throw new AppError(`At most ${rand(availableCents)} can be refunded here`, StatusCodes.BAD_REQUEST);
    }
}

/** A date without a time arrives as UTC midnight, so anything within the source's own day passes. */
function assertNotBefore(refundedAt: Date | undefined, sourceDate: Date) {
    if (refundedAt && refundedAt.getTime() + 86_400_000 <= sourceDate.getTime()) {
        throw new AppError('The refund cannot be dated before the money it pays back', StatusCodes.BAD_REQUEST);
    }
}

async function writeRefund(
    tx: Prisma.TransactionClient,
    target: RefundTarget,
    links: { customerId: string; invoiceId: string | null; paymentId: string | null; creditNoteId: string | null },
) {
    const refund = await tx.refund.create({
        data: {
            ...links,
            companyId: target.companyId,
            amount: fromCents(toCents(target.amount)),
            method: target.method,
            reason: target.reason,
            reference: target.reference ?? null,
            refundedAt: target.refundedAt ?? new Date(),
            createdById: target.userId,
        },
    });
    await tx.auditLog.create({
        data: {
            companyId: target.companyId,
            userId: target.userId,
            action: 'REFUND_RECORDED',
            entityId: refund.id,
            entityType: 'REFUND',
            metadata: {
                ...links,
                amount: fromCents(toCents(target.amount)),
                method: target.method,
                reason: target.reason,
                reference: target.reference ?? null,
            },
        },
    });
    return refund;
}

/** Rewrites the invoice from its payments, credits and refunds, conditional on the balance read. */
async function resettleInvoice(
    tx: Prisma.TransactionClient,
    invoice: { id: string; companyId: string; status: string; total: unknown; balance: Prisma.Decimal; paidAt: Date | null },
) {
    const state = settledState(await invoiceMoney(tx, invoice), invoice);
    const written = await tx.invoice.updateMany({ where: { id: invoice.id, balance: invoice.balance }, data: state });
    if (written.count === 0) throw new BalanceConflictError();
    return tx.invoice.findUnique({ where: { id: invoice.id } });
}

/** A deposit still held on its quote: there is no invoice to settle again. */
async function refundHeldDeposit(tx: Prisma.TransactionClient, payment: Payment, target: RefundTarget) {
    const quote = await tx.estimate.findFirst({
        where: { id: payment.estimateId!, companyId: target.companyId },
        select: { customerId: true },
    });
    if (!quote) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
    assertNotBefore(target.refundedAt, payment.paidAt);
    // Written to even though nothing changes: a refund or an invoice taking this deposit at the same moment then conflicts.
    const claimed = await tx.payment.updateMany({
        where: { id: payment.id, invoiceId: null, status: 'SUCCEEDED' },
        data: { updatedAt: new Date() },
    });
    if (claimed.count === 0) throw new BalanceConflictError();
    assertRefundable(toCents(target.amount), toCents(payment.amount) - (await refundedCents(tx, { paymentId: payment.id })));
    return writeRefund(tx, target, { customerId: quote.customerId, invoiceId: null, paymentId: payment.id, creditNoteId: null });
}

const announce = (companyId: string, invoice: { id: string; balance: unknown; status: string } | null) => {
    if (!invoice) return;
    socketService.emitToCompany(companyId, 'invoice:paid', {
        invoiceId: invoice.id,
        balance: invoice.balance,
        status: invoice.status,
        overpayment: 0,
    });
};

/** Bookkeeping only: records money the office has already handed back. No payment provider is called. */
export const refundsService = {
    /** The refunded amount goes back onto the invoice balance, unless it came out of an overpayment or credit. */
    refundPayment: async (paymentId: string, target: RefundTarget) => {
        const result = await inRefundTransaction(async (tx) => {
            const payment = await tx.payment.findFirst({ where: { id: paymentId, companyId: target.companyId } });
            if (!payment) throw new AppError('Payment not found', StatusCodes.NOT_FOUND);
            if (payment.status !== 'SUCCEEDED') {
                throw new AppError('Only a completed payment can be refunded', StatusCodes.CONFLICT);
            }
            if (!payment.invoiceId) return { refund: await refundHeldDeposit(tx, payment, target), invoice: null };
            const invoice = await tx.invoice.findFirst({
                where: { id: payment.invoiceId, companyId: target.companyId },
                include: { job: { select: { customerId: true } } },
            });
            if (!invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
            if (invoice.status === 'VOID' || !invoice.job) {
                throw new AppError('This invoice is void and cannot take a refund', StatusCodes.CONFLICT);
            }

            assertNotBefore(target.refundedAt, payment.paidAt);

            const { netPaidCents } = await invoiceMoney(tx, invoice);
            const leftOnPayment = toCents(payment.amount) - (await refundedCents(tx, { paymentId: payment.id }));
            assertRefundable(toCents(target.amount), Math.min(leftOnPayment, netPaidCents));

            const refund = await writeRefund(tx, target, {
                customerId: invoice.job.customerId,
                invoiceId: invoice.id,
                paymentId: payment.id,
                creditNoteId: null,
            });
            return { refund, invoice: await resettleInvoice(tx, invoice) };
        });
        announce(target.companyId, result.invoice);
        return result;
    },

    /** Pays out credit the customer has not used. Credit that settled an invoice is not refundable. */
    refundCreditNote: async (creditNoteId: string, target: RefundTarget) => {
        const result = await inRefundTransaction(async (tx) => {
            const note = await tx.creditNote.findFirst({ where: { id: creditNoteId, companyId: target.companyId } });
            if (!note) throw new AppError('Credit note not found', StatusCodes.NOT_FOUND);
            if (note.status === 'DRAFT' || note.status === 'VOID') {
                throw new AppError('Only an issued credit note can be refunded', StatusCodes.CONFLICT);
            }
            if (note.invoiceId && note.status !== 'APPLIED') {
                throw new AppError('Apply the credit note to its invoice first', StatusCodes.CONFLICT);
            }

            assertNotBefore(target.refundedAt, note.createdAt);

            const leftOnNote = toCents(note.total) - (await refundedCents(tx, { creditNoteId: note.id }));
            const invoice = note.invoiceId
                ? await tx.invoice.findFirst({ where: { id: note.invoiceId, companyId: target.companyId } })
                : null;
            if (note.invoiceId && !invoice) throw new AppError('Invoice not found', StatusCodes.NOT_FOUND);
            if (invoice?.status === 'VOID') {
                throw new AppError('This invoice is void and cannot take a refund', StatusCodes.CONFLICT);
            }

            let available: number;
            if (invoice) {
                const money = await invoiceMoney(tx, invoice);
                available = Math.min(leftOnNote, money.surplusCents, money.netPaidCents);
            } else {
                available = Math.min(leftOnNote, await customerNetPaidCents(tx, target.companyId, note.customerId));
            }
            assertRefundable(toCents(target.amount), available);

            const refund = await writeRefund(tx, target, {
                customerId: note.customerId,
                invoiceId: invoice?.id ?? null,
                paymentId: null,
                creditNoteId: note.id,
            });
            return { refund, invoice: invoice ? await resettleInvoice(tx, invoice) : null };
        });
        announce(target.companyId, result.invoice);
        return result;
    },
};

/** Everything this customer has paid us, less everything handed back. */
async function customerNetPaidCents(tx: Prisma.TransactionClient, companyId: string, customerId: string) {
    const payments = await tx.payment.findMany({
        where: { companyId, status: 'SUCCEEDED', ...paymentOfCustomer(customerId) },
        select: { amount: true },
    });
    const paid = payments.reduce((sum, p) => sum + toCents(p.amount), 0);
    return paid - (await refundedCents(tx, { companyId, customerId }));
}
