import type { Invoice, Prisma, SitePayment } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { StatusCodes } from 'http-status-codes';
import { AppError } from '../../middleware/error';
import { notificationService } from '../../services/notifications/notification.service';
import { socketService } from '../../services/socket.service';
import { logger } from '../../utils/logger';
import { personName } from '../../utils/person-name';
import { resyncDraftInTx } from '../invoices/invoices.service';
import { countUnpricedLines, unpricedMessage } from '../invoices/unpriced-lines';
import { fromCents, toCents } from './invoice-money';

const WAITING = { paymentId: null, removedAt: null };
const NO_AMOUNT = 'The amount was not typed in. Ask how much was taken, then add it to the invoice.';
const NOTHING_OWED = 'The invoice had nothing left to pay.';

type SitePaymentMethod = SitePayment['method'];

/** Why money taken on site can't go onto an invoice now. Never says anything about prices. */
export type SitePaymentReason = 'UNPRICED' | 'JOB_CANCELED' | 'INVOICE_VOID';

const WHAT_NEXT: Record<SitePaymentReason, string> = {
    UNPRICED: "but the job can't be invoiced until every line has a price. Price the lines and make the invoice; the payment is added to it.",
    JOB_CANCELED: 'but the job is cancelled. Pay the customer back and remove the payment on the job, or reopen the job and invoice it.',
    INVOICE_VOID: "but the job's invoice is void. Make a new invoice and the payment is added to it, or pay the customer back and remove it.",
};

export const hasWaitingSitePayments = async (tx: Prisma.TransactionClient, companyId: string, jobId: string) =>
    !!(await tx.sitePayment.findFirst({ where: { companyId, jobId, ...WAITING }, select: { id: true } }));

/** Keeps money taken on a job that can't be invoiced yet, and tells the office who holds it. */
export async function recordSitePayment(params: {
    job: { id: string; title: string };
    companyId: string;
    userId: string;
    method: SitePaymentMethod;
    amount?: number;
    reference?: string;
    takenAt: Date;
    reason: SitePaymentReason;
}) {
    const { job, companyId, userId } = params;
    const payment = await prisma.$transaction(async (tx) => {
        const created = await tx.sitePayment.create({
            data: {
                companyId,
                jobId: job.id,
                amount: params.amount === undefined ? null : toCents(params.amount) / 100,
                method: params.method,
                reference: params.reference ?? null,
                takenAt: params.takenAt,
                recordedById: userId,
            },
        });
        await tx.auditLog.create({
            data: {
                companyId, userId,
                action: 'SITE_PAYMENT_RECORDED',
                entityId: job.id,
                entityType: 'JOB',
                metadata: { sitePaymentId: created.id, method: params.method, reason: params.reason },
            },
        });
        return created;
    });
    socketService.emitToCompany(companyId, 'job:site_payment', { jobId: job.id });
    try {
        const person = await prisma.user.findFirst({
            where: { id: userId, companyId },
            select: { firstName: true, lastName: true, email: true },
        });
        await notificationService.notifyStaff(
            companyId,
            'Payment taken on site',
            `${person ? personName(person) : 'A technician'} took a payment for "${job.title}", ${WHAT_NEXT[params.reason]}`,
            `/jobs/${job.id}`,
        );
    } catch (err) {
        logger.warn({ jobId: job.id, err: (err as Error).message }, 'Site payment alert failed');
    }
    return payment;
}

/**
 * Turns the money waiting on a job into payments on its invoice, inside the caller's
 * transaction. Like an office payment, more than is owed is kept as an overpayment.
 * What can't be added stays waiting with a note; it never stops the invoice.
 */
export async function attachSitePayments(tx: Prisma.TransactionClient, invoice: Invoice, onlyId?: string): Promise<Invoice> {
    if (!invoice.jobId) return invoice;
    const waiting = (
        await tx.sitePayment.findMany({
            where: { companyId: invoice.companyId, jobId: invoice.jobId, ...WAITING, ...(onlyId ? { id: onlyId } : {}) },
        })
    ).sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());

    let current = invoice;
    for (const sitePayment of waiting) {
        const balanceCents = Math.max(0, toCents(current.balance));
        const note = sitePayment.amount === null ? NO_AMOUNT : balanceCents <= 0 ? NOTHING_OWED : null;
        if (note) {
            await tx.sitePayment.update({ where: { id: sitePayment.id }, data: { note } });
            continue;
        }
        const amountCents = toCents(sitePayment.amount);
        // Claimed first, so two invoices or two clicks can never book it twice.
        const claimed = await tx.sitePayment.updateMany({
            where: { id: sitePayment.id, ...WAITING, attachedAt: null },
            data: { attachedAt: new Date(), note: null },
        });
        if (claimed.count === 0) continue;

        const left = Math.max(0, balanceCents - amountCents);
        const over = Math.max(0, amountCents - balanceCents);
        const payment = await tx.payment.create({
            data: {
                companyId: current.companyId,
                invoiceId: current.id,
                amount: fromCents(amountCents),
                method: sitePayment.method === 'CARD_MACHINE' ? 'OTHER' : sitePayment.method,
                status: 'SUCCEEDED',
                paidAt: sitePayment.takenAt,
                metadata: {
                    source: 'field',
                    recordedBy: sitePayment.recordedById,
                    ...(sitePayment.method === 'CARD_MACHINE' ? { channel: 'card-machine' } : {}),
                    ...(sitePayment.reference ? { reference: sitePayment.reference } : {}),
                    ...(over > 0 ? { overpayment: fromCents(over) } : {}),
                },
            },
        });
        const written = await tx.invoice.updateMany({
            where: { id: current.id, balance: current.balance },
            data: {
                balance: fromCents(left),
                // A draft stays one until it is sent, so the customer still gets it before being chased.
                status: current.status === 'DRAFT' ? 'DRAFT' : left === 0 ? 'PAID' : 'PARTIAL',
                paidAt: left === 0 ? current.paidAt ?? sitePayment.takenAt : current.paidAt,
            },
        });
        if (written.count === 0) throw new AppError('Invoice is being updated, please retry', StatusCodes.CONFLICT);
        await tx.sitePayment.update({ where: { id: sitePayment.id }, data: { paymentId: payment.id } });
        current = (await tx.invoice.findUnique({ where: { id: current.id } }))!;
    }
    return current;
}

async function findWaiting(tx: Prisma.TransactionClient, id: string, jobId: string, companyId: string) {
    const payment = await tx.sitePayment.findFirst({ where: { id, jobId, companyId, removedAt: null } });
    if (!payment) throw new AppError('Payment not found', StatusCodes.NOT_FOUND);
    if (payment.paymentId) throw new AppError('This payment is already on the invoice', StatusCodes.CONFLICT);
    return payment;
}

export const sitePaymentsService = {
    /** Money still waiting for an invoice on this job. */
    list: async (jobId: string, companyId: string) => {
        const rows = await prisma.sitePayment.findMany({
            where: { companyId, jobId, ...WAITING },
            orderBy: { takenAt: 'asc' },
            include: { recordedBy: { select: { firstName: true, lastName: true, email: true } } },
        });
        return rows.map(({ recordedBy, ...p }) => ({
            id: p.id,
            amount: p.amount === null ? null : Number(p.amount),
            method: p.method,
            reference: p.reference,
            takenAt: p.takenAt,
            note: p.note,
            takenBy: personName(recordedBy),
        }));
    },

    /** The office adds one waiting payment to the job's invoice, with the amount when it was not typed on site. */
    attach: async (id: string, jobId: string, companyId: string, userId: string, amount?: number) => {
        const attached = await prisma.$transaction(async (tx) => {
            const payment = await findWaiting(tx, id, jobId, companyId);
            if (payment.amount === null && amount === undefined) {
                throw new AppError('Type how much was taken', StatusCodes.BAD_REQUEST);
            }
            const audit = (action: string, metadata: Prisma.InputJsonObject) => tx.auditLog.create({
                data: { companyId, userId, action, entityId: jobId, entityType: 'JOB', metadata: { sitePaymentId: id, ...metadata } },
            });
            if (payment.amount === null) {
                await tx.sitePayment.update({ where: { id }, data: { amount: toCents(amount) / 100, note: null } });
                await audit('SITE_PAYMENT_AMOUNT_SET', { amount: toCents(amount) / 100 });
            }
            const invoice = await tx.invoice.findFirst({ where: { jobId, companyId, deletedAt: null, status: { not: 'VOID' } } });
            if (!invoice) return false;

            let target: Invoice | null = invoice;
            if (invoice.status === 'DRAFT') {
                const lines = await tx.jobLineItem.findMany({ where: { jobId }, select: { id: true } });
                const unpriced = await countUnpricedLines(companyId, jobId, lines.map((li) => li.id));
                if (unpriced > 0) throw new AppError(`${unpricedMessage(unpriced)} before a payment can be added`, StatusCodes.CONFLICT);
                target = await resyncDraftInTx(tx, invoice, userId, { forPayment: true });
                if (!target) throw new AppError('Invoice is being updated, please retry', StatusCodes.CONFLICT);
            }
            if (toCents(target.balance) <= 0) {
                throw new AppError('This invoice has nothing left to pay. Remove the payment here if it was recorded another way.', StatusCodes.CONFLICT);
            }
            const paid = await attachSitePayments(tx, target, id);
            if (toCents(paid.balance) === toCents(target.balance)) {
                throw new AppError('Someone else just handled this payment. Reload the job.', StatusCodes.CONFLICT);
            }
            await audit('SITE_PAYMENT_ATTACHED', { invoiceId: target.id });
            return true;
        });
        socketService.emitToCompany(companyId, 'job:site_payment', { jobId });
        return { attached };
    },

    /** Recorded by mistake, or settled another way. The row stays for the record. */
    remove: async (id: string, jobId: string, companyId: string, userId: string, reason: string) => {
        await prisma.$transaction(async (tx) => {
            await findWaiting(tx, id, jobId, companyId);
            const removed = await tx.sitePayment.updateMany({
                where: { id, ...WAITING, attachedAt: null },
                data: { removedAt: new Date(), removedById: userId, removedReason: reason },
            });
            if (removed.count === 0) throw new AppError('This payment is already on the invoice', StatusCodes.CONFLICT);
            await tx.auditLog.create({
                data: {
                    companyId, userId,
                    action: 'SITE_PAYMENT_REMOVED',
                    entityId: jobId,
                    entityType: 'JOB',
                    metadata: { sitePaymentId: id, reason },
                },
            });
        });
        socketService.emitToCompany(companyId, 'job:site_payment', { jobId });
    },
};
