import type { Invoice, Prisma } from '@prisma/client';
import { BalanceConflictError, invoiceMoney, settledState, toCents } from '../payments/invoice-money';

/**
 * Taken before looking for deposits or for the job's invoice, so a deposit that arrives while the
 * job is being invoiced is always seen by one side or the other.
 */
export const lockQuote = (tx: Prisma.TransactionClient, estimateId: string, companyId: string) =>
    tx.$queryRaw`SELECT "id" FROM "Estimate" WHERE "id" = ${estimateId} AND "companyId" = ${companyId} FOR UPDATE`;

/** What is left of each payment once its refunds are taken off, in cents. */
export async function netPaymentCents(
    tx: Prisma.TransactionClient,
    companyId: string,
    payments: { id: string; amount: unknown }[],
): Promise<Map<string, number>> {
    const net = new Map(payments.map((p) => [p.id, toCents(p.amount)]));
    if (payments.length === 0) return net;
    const refunds = await tx.refund.findMany({
        where: { companyId, paymentId: { in: payments.map((p) => p.id) } },
        select: { paymentId: true, amount: true },
    });
    for (const r of refunds) net.set(r.paymentId!, net.get(r.paymentId!)! - toCents(r.amount));
    return net;
}

const quoteOfJob = (tx: Prisma.TransactionClient, jobId: string, companyId: string) =>
    tx.estimate.findFirst({ where: { jobId, companyId }, select: { id: true } });

/**
 * Moves the deposits held on a job's quote onto its invoice, inside the caller's transaction.
 * The payment row itself moves, together with anything already refunded from it.
 */
export async function creditDeposits(tx: Prisma.TransactionClient, invoice: Invoice): Promise<Invoice> {
    const { companyId } = invoice;
    const quote = invoice.jobId ? await quoteOfJob(tx, invoice.jobId, companyId) : null;
    if (!quote) return invoice;
    await lockQuote(tx, quote.id, companyId);

    const held = await tx.payment.findMany({
        where: { companyId, estimateId: quote.id, invoiceId: null, status: 'SUCCEEDED' },
        select: { id: true, amount: true },
    });
    const net = await netPaymentCents(tx, companyId, held);
    let credited = false;
    for (const { id } of held) {
        if (net.get(id)! <= 0) continue;
        const claimed = await tx.payment.updateMany({
            where: { id, companyId, invoiceId: null, status: 'SUCCEEDED' },
            data: { invoiceId: invoice.id },
        });
        if (claimed.count === 0) continue;
        await tx.refund.updateMany({ where: { companyId, paymentId: id }, data: { invoiceId: invoice.id } });
        credited = true;
    }
    if (!credited) return invoice;

    const written = await tx.invoice.updateMany({
        where: { id: invoice.id, companyId, balance: invoice.balance },
        data: settledState(await invoiceMoney(tx, invoice), invoice),
    });
    if (written.count === 0) throw new BalanceConflictError();
    return (await tx.invoice.findUnique({ where: { id: invoice.id } }))!;
}

/** Money already held for a quote follows it to its revision, so the customer isn't asked for it twice. */
export async function moveHeldDeposits(tx: Prisma.TransactionClient, companyId: string, fromQuoteId: string, toQuoteId: string) {
    await lockQuote(tx, fromQuoteId, companyId);
    const held = await tx.payment.findMany({
        where: { companyId, estimateId: fromQuoteId, invoiceId: null, status: 'SUCCEEDED' },
        select: { id: true, amount: true },
    });
    const net = await netPaymentCents(tx, companyId, held);
    const ids = held.map((p) => p.id).filter((id) => net.get(id)! > 0);
    await tx.payment.updateMany({ where: { companyId, id: { in: ids }, invoiceId: null }, data: { estimateId: toQuoteId } });
}

/**
 * Puts an invoice's deposits back on the quote so the invoice can be voided and the next one can use
 * them. Returns false, changing nothing, when the invoice holds any other money.
 */
export async function releaseDeposits(tx: Prisma.TransactionClient, invoice: Invoice): Promise<boolean> {
    const { companyId } = invoice;
    const quote = invoice.jobId ? await quoteOfJob(tx, invoice.jobId, companyId) : null;
    if (quote) await lockQuote(tx, quote.id, companyId);

    const { netPaidCents } = await invoiceMoney(tx, invoice);
    if (netPaidCents === 0) return true;
    if (!quote) return false;

    const deposits = await tx.payment.findMany({
        where: { companyId, invoiceId: invoice.id, estimateId: quote.id, status: 'SUCCEEDED' },
        select: { id: true, amount: true },
    });
    const net = await netPaymentCents(tx, companyId, deposits);
    if ([...net.values()].reduce((sum, cents) => sum + cents, 0) !== netPaidCents) return false;

    const ids = deposits.map((p) => p.id);
    await tx.payment.updateMany({ where: { companyId, id: { in: ids } }, data: { invoiceId: null } });
    await tx.refund.updateMany({ where: { companyId, paymentId: { in: ids } }, data: { invoiceId: null } });
    return true;
}
