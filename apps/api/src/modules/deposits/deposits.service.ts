import type { Payment, Prisma } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { StatusCodes } from 'http-status-codes';
import { config } from '../../config/env';
import { AppError } from '../../middleware/error';
import { stripeService } from '../../services/stripe.service';
import { socketService } from '../../services/socket.service';
import { logger } from '../../utils/logger';
import { quoteRef } from '../../utils/doc-numbers';
import { resolveReceivedAt } from '../../utils/local-date';
import { getCompanyTimezone } from '../../utils/timezone';
import { isQuoteExpired } from '../estimates/quote-expiry';
import { normalizeCompanySettings } from '../company/company-settings';
import { BalanceConflictError, fromCents, toCents } from '../payments/invoice-money';
import {
    assertCardEnabled,
    assertPayFastReady,
    DuplicatePaymentError,
    isUniqueViolation,
    payFastCheckoutUrl,
} from '../payments/payments.service';
import { creditDeposits, lockQuote, netPaymentCents } from './deposit-ledger';

type QuoteRow = {
    id: string;
    status: string;
    jobId?: string | null;
    validUntil: Date | null;
    depositRequired?: boolean | null;
    depositPercent?: unknown;
    depositAmount?: unknown;
};

type DepositPayment = {
    id: string;
    amount: number;
    refunded: number;
    method: string;
    reference: string | null;
    paidAt: Date;
    /** The invoice it was credited to, once there is one. */
    invoiceId: string | null;
};

export interface QuoteDeposit {
    percent: number | null;
    amount: number;
    /** Received, less anything paid back. */
    paid: number;
    due: number;
    /** Signed, still going ahead and not invoiced yet: the customer can pay it now. */
    payable: boolean;
    /** Money to give back because the quote was declined or expired, or its job cancelled. */
    toRefund: number;
    payments: DepositPayment[];
}

const paymentReference = (metadata: unknown): string | null => {
    const reference = (metadata as { reference?: unknown } | null)?.reference;
    return typeof reference === 'string' && reference ? reference : null;
};

/** The deposit position of each quote that asks for one or has received one. */
export async function depositsForQuotes(companyId: string, quotes: QuoteRow[]): Promise<Map<string, QuoteDeposit>> {
    const result = new Map<string, QuoteDeposit>();
    if (quotes.length === 0) return result;
    const payments = await prisma.payment.findMany({
        where: { companyId, status: 'SUCCEEDED', estimateId: { in: quotes.map((q) => q.id) } },
        orderBy: { paidAt: 'asc' },
        select: { id: true, estimateId: true, invoiceId: true, amount: true, method: true, metadata: true, paidAt: true },
    });
    const relevant = quotes.filter((q) => q.depositRequired || payments.some((p) => p.estimateId === q.id));
    if (relevant.length === 0) return result;

    const net = await netPaymentCents(prisma, companyId, payments);
    const jobIds = relevant.map((q) => q.jobId).filter((id): id is string => !!id);
    const jobs = jobIds.length
        ? await prisma.job.findMany({ where: { companyId, id: { in: jobIds } }, select: { id: true, status: true, deletedAt: true } })
        : [];
    const invoices = jobIds.length
        ? await prisma.invoice.findMany({
              where: { companyId, jobId: { in: jobIds }, deletedAt: null, status: { not: 'VOID' } },
              select: { id: true, jobId: true, status: true },
          })
        : [];

    for (const quote of relevant) {
        const own = payments.filter((p) => p.estimateId === quote.id);
        const job = jobs.find((j) => j.id === quote.jobId);
        const invoice = invoices.find((i) => i.jobId === quote.jobId);
        const calledOff =
            quote.status === 'DECLINED' ||
            // An expired quote whose job is still live is work going ahead.
            (!job && isQuoteExpired(quote)) ||
            (!!job && (job.status === 'CANCELED' || !!job.deletedAt));
        const amountCents = quote.depositRequired ? toCents(quote.depositAmount) : 0;
        const paidCents = own.reduce((sum, p) => sum + net.get(p.id)!, 0);
        // Money on an invoice that went out pays for what that invoice bills.
        const notBilledCents = own
            .filter((p) => !p.invoiceId || invoice?.status === 'DRAFT')
            .reduce((sum, p) => sum + net.get(p.id)!, 0);
        result.set(quote.id, {
            percent: quote.depositPercent == null ? null : Number(quote.depositPercent),
            amount: fromCents(amountCents),
            paid: fromCents(paidCents),
            due: fromCents(Math.max(0, amountCents - paidCents)),
            payable: quote.status === 'APPROVED' && !calledOff && !invoice && amountCents > 0,
            toRefund: calledOff ? fromCents(Math.max(0, notBilledCents)) : 0,
            payments: own.map((p) => ({
                id: p.id,
                amount: Number(p.amount),
                refunded: fromCents(toCents(p.amount) - net.get(p.id)!),
                method: p.method,
                reference: paymentReference(p.metadata),
                paidAt: p.paidAt,
                invoiceId: p.invoiceId,
            })),
        });
    }
    return result;
}

export const depositForQuote = async (companyId: string, quote: QuoteRow): Promise<QuoteDeposit | null> =>
    (await depositsForQuotes(companyId, [quote])).get(quote.id) ?? null;

interface DepositReceipt {
    estimateId: string;
    companyId: string;
    amount: number;
    method: Payment['method'];
    paidAt?: Date;
    metadata?: Record<string, unknown>;
    paymentIntentId?: string | null;
    /** The gateway attempt this money belongs to. */
    pendingPaymentId?: string;
    /** Set when the office types it in; gateway money is always recorded, whatever happened to the quote. */
    userId?: string;
}

const MAX_ATTEMPTS = 5;

/** What the office may type in: a mistake here is refused, because no money has moved through Fieldio. */
async function assertTakesDeposit(
    tx: Prisma.TransactionClient,
    quote: { id: string; status: string; jobId: string | null; depositRequired: boolean; total: unknown },
    companyId: string,
    amountCents: number,
) {
    if (!quote.depositRequired) throw new AppError('This quote does not ask for a deposit', StatusCodes.CONFLICT);
    if (quote.status !== 'SENT' && quote.status !== 'APPROVED') {
        throw new AppError(`A ${quote.status.toLowerCase()} quote can't take a deposit`, StatusCodes.CONFLICT);
    }
    if (quote.jobId) {
        const job = await tx.job.findFirst({ where: { id: quote.jobId, companyId }, select: { status: true, deletedAt: true } });
        if (!job || job.deletedAt || job.status === 'CANCELED') {
            throw new AppError('The job for this quote is cancelled, so it can\'t take a deposit', StatusCodes.CONFLICT);
        }
        const invoice = await tx.invoice.findFirst({
            where: { jobId: quote.jobId, companyId, deletedAt: null, status: { not: 'VOID' } },
            select: { id: true },
        });
        if (invoice) throw new AppError('This job is already invoiced. Record the payment on its invoice.', StatusCodes.CONFLICT);
    }
    const held = await tx.payment.findMany({
        where: { companyId, estimateId: quote.id, status: 'SUCCEEDED' },
        select: { id: true, amount: true },
    });
    const heldCents = [...(await netPaymentCents(tx, companyId, held)).values()].reduce((sum, cents) => sum + cents, 0);
    if (heldCents + amountCents > toCents(quote.total)) {
        throw new AppError('That is more than the whole quote. Check the amount.', StatusCodes.BAD_REQUEST);
    }
}

async function writeDeposit(receipt: DepositReceipt) {
    const { estimateId, companyId } = receipt;
    const amountCents = toCents(receipt.amount);
    if (!(amountCents > 0)) throw new AppError('Amount must be positive', StatusCodes.BAD_REQUEST);

    return prisma.$transaction(async (tx) => {
        await lockQuote(tx, estimateId, companyId);
        const quote = await tx.estimate.findFirst({ where: { id: estimateId, companyId } });
        if (!quote) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
        if (receipt.userId) await assertTakesDeposit(tx, quote, companyId, amountCents);

        const data = {
            amount: fromCents(amountCents),
            status: 'SUCCEEDED' as const,
            paidAt: receipt.paidAt ?? new Date(),
            stripePaymentIntentId: receipt.paymentIntentId ?? null,
        };
        let paymentId = receipt.pendingPaymentId;
        if (paymentId) {
            const pending = await tx.payment.findFirst({ where: { id: paymentId, companyId, estimateId } });
            const promoted = await tx.payment.updateMany({
                where: { id: paymentId, companyId, estimateId, status: 'PENDING' },
                data: { ...data, metadata: { ...((pending?.metadata as object | null) ?? {}), ...receipt.metadata } as Prisma.InputJsonObject },
            });
            if (promoted.count === 0) throw new DuplicatePaymentError();
        } else {
            const created = await tx.payment.create({
                data: {
                    ...data,
                    companyId,
                    estimateId,
                    method: receipt.method,
                    metadata: (receipt.metadata ?? {}) as Prisma.InputJsonObject,
                },
            });
            paymentId = created.id;
        }

        const invoice = quote.jobId
            ? await tx.invoice.findFirst({ where: { jobId: quote.jobId, companyId, deletedAt: null, status: { not: 'VOID' } } })
            : null;
        const credited = invoice ? await creditDeposits(tx, invoice) : null;

        await tx.auditLog.create({
            data: {
                companyId,
                userId: receipt.userId ?? null,
                action: 'DEPOSIT_RECORDED',
                entityId: estimateId,
                entityType: 'ESTIMATE',
                metadata: { paymentId, amount: data.amount, method: receipt.method, invoiceId: credited?.id ?? null },
            },
        });
        return { quote, invoice: credited, paymentId };
    });
}

/**
 * Money received as a deposit. It is held on the quote, or credited straight away when the job was
 * invoiced while the customer was paying. A repeated gateway notification throws DuplicatePaymentError.
 */
export async function recordDeposit(receipt: DepositReceipt) {
    let result!: Awaited<ReturnType<typeof writeDeposit>>;
    for (let attempt = 1; ; attempt++) {
        try {
            result = await writeDeposit(receipt);
            break;
        } catch (e) {
            if (e instanceof BalanceConflictError) {
                if (attempt < MAX_ATTEMPTS) continue;
                throw new AppError('Invoice is being updated, please retry', StatusCodes.CONFLICT);
            }
            if (isUniqueViolation(e) && receipt.paymentIntentId) throw new DuplicatePaymentError();
            throw e;
        }
    }

    const { quote, invoice, paymentId } = result;
    const { companyId } = receipt;
    socketService.emitToCompany(companyId, 'estimate:deposit', { estimateId: quote.id, jobId: quote.jobId });
    if (invoice) {
        socketService.emitToCompany(companyId, 'invoice:paid', {
            invoiceId: invoice.id, balance: invoice.balance, status: invoice.status, overpayment: 0,
        });
    }
    const deposit = await depositForQuote(companyId, quote);
    void announceDeposit(receipt, quote, deposit);
    return { paymentId, deposit };
}

/** Best effort: the money is already recorded. */
async function announceDeposit(
    receipt: DepositReceipt,
    quote: { id: string; number: number | null; customerId: string },
    deposit: QuoteDeposit | null,
) {
    const { companyId } = receipt;
    const ref = quoteRef(quote);
    try {
        const { notificationService } = await import('../../services/notifications/notification.service');
        await notificationService.notifyCustomer(quote.customerId, companyId, 'DEPOSIT_RECEIPT', {
            estimateId: quote.id, quoteNumber: ref, amount: receipt.amount, due: deposit?.payable ? deposit.due : 0,
            calledOff: !!deposit?.toRefund,
        });
        if (receipt.userId) return;
        await (deposit?.toRefund
            ? notificationService.notifyStaff(companyId, 'Deposit to refund', `A customer paid the deposit on quote ${ref}, but the work is not going ahead. Pay it back and record the refund on the quote.`, `/estimates/${quote.id}`)
            : notificationService.notifyStaff(companyId, 'Deposit received', `The customer paid the deposit on quote ${ref} online.`, `/estimates/${quote.id}`));
    } catch (err) {
        logger.warn({ estimateId: quote.id, err: (err as Error).message }, 'Deposit messages not sent');
    }
}

/** The quote behind a customer's portal link, refused unless its deposit can be paid right now. */
async function payableQuote(customerId: string, companyId: string, estimateId: string) {
    const quote = await prisma.estimate.findFirst({
        where: { id: estimateId, customerId, companyId, status: { not: 'DRAFT' } },
    });
    if (!quote) throw new AppError('Estimate not found', StatusCodes.NOT_FOUND);
    const deposit = await depositForQuote(companyId, quote);
    if (!deposit?.payable) {
        throw new AppError('This deposit can no longer be paid here. Please contact us.', StatusCodes.CONFLICT);
    }
    if (deposit.due <= 0) throw new AppError('This deposit is already paid', StatusCodes.CONFLICT);
    const company = await prisma.company.findFirst({ where: { id: companyId }, select: { settings: true } });
    return { quote, due: deposit.due, settings: normalizeCompanySettings(company?.settings) };
}

type PortalCustomer = { id: string; name: string; email: string | null };

const returnUrl = (token: string, estimateId: string, status: 'success' | 'cancel') =>
    `${config.WEB_URL}/portal/${token}?quote=${estimateId}&deposit=${status}`;

export const depositsService = {
    recordManual: async (
        estimateId: string,
        companyId: string,
        userId: string,
        input: { amount: number; method: 'CASH' | 'CHECK' | 'EFT' | 'OTHER'; reference?: string; note?: string; paidAt?: string },
    ) =>
        recordDeposit({
            estimateId,
            companyId,
            userId,
            amount: input.amount,
            method: input.method,
            paidAt: resolveReceivedAt(input.paidAt, await getCompanyTimezone(companyId)),
            metadata: {
                recordedBy: userId,
                ...(input.reference ? { reference: input.reference } : {}),
                ...(input.note ? { note: input.note } : {}),
            },
        }),

    /** The deposit behind a job, for the office's job page. */
    forJob: async (jobId: string, companyId: string) => {
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null }, select: { id: true } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        const quote = await prisma.estimate.findFirst({ where: { jobId, companyId } });
        const deposit = quote && (await depositForQuote(companyId, quote));
        return quote && deposit ? { estimateId: quote.id, quoteNumber: quoteRef(quote), ...deposit } : null;
    },

    /** Deposits held for work that was declined, cancelled or whose quote expired. */
    toRefund: async (companyId: string) => {
        const quotes = await prisma.estimate.findMany({
            where: {
                companyId,
                payments: { some: { status: 'SUCCEEDED' } },
                OR: [{ status: { in: ['DECLINED', 'EXPIRED', 'SENT'] } }, { job: { OR: [{ status: 'CANCELED' }, { deletedAt: { not: null } }] } }],
            },
            include: { customer: { select: { name: true } } },
            orderBy: { updatedAt: 'desc' },
        });
        const deposits = await depositsForQuotes(companyId, quotes);
        return quotes.flatMap((q) => {
            const toRefund = deposits.get(q.id)?.toRefund ?? 0;
            return toRefund > 0
                ? [{ estimateId: q.id, quoteNumber: quoteRef(q), jobId: q.jobId, customerName: q.customer?.name ?? null, amount: toRefund }]
                : [];
        });
    },

    payFastCheckout: async (token: string, customer: PortalCustomer, companyId: string, estimateId: string) => {
        const { quote, due, settings } = await payableQuote(customer.id, companyId, estimateId);
        const payFast = assertPayFastReady(settings);
        const amount = due.toFixed(2);
        const pending = await prisma.payment.create({
            data: { companyId, estimateId, amount, method: 'PAYFAST', status: 'PENDING', metadata: { amount } },
        });
        return {
            url: payFastCheckoutUrl(payFast, {
                paymentId: pending.id,
                amount,
                customer,
                itemName: `Deposit for quote ${quoteRef(quote)}`,
                subjectId: estimateId,
                returnUrl: returnUrl(token, estimateId, 'success'),
                cancelUrl: returnUrl(token, estimateId, 'cancel'),
            }),
        };
    },

    cardCheckout: async (token: string, customer: PortalCustomer, companyId: string, estimateId: string) => {
        const { quote, due, settings } = await payableQuote(customer.id, companyId, estimateId);
        assertCardEnabled(settings);
        const session = await stripeService.createCheckout({
            metadata: { depositEstimateId: estimateId, companyId },
            amount: due,
            currency: settings.regional.currency,
            description: `Deposit for quote ${quoteRef(quote)}`,
            customerEmail: customer.email ?? undefined,
            successUrl: returnUrl(token, estimateId, 'success'),
            cancelUrl: returnUrl(token, estimateId, 'cancel'),
        });
        return { url: session.url };
    },
};
