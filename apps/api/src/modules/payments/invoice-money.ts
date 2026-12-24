import type { Prisma } from '@prisma/client';

export const toCents = (value: unknown) => Math.round(Number(value ?? 0) * 100);
export const fromCents = (cents: number) => cents / 100;

/** Another writer changed the invoice between our read and our write. */
export class BalanceConflictError extends Error {}

const sumCents = (rows: unknown[]) => rows.reduce<number>((sum, value) => sum + toCents(value), 0);

/**
 * What an invoice is worth right now, from its own payments, refunds and applied credits.
 * Every refund counts, including one made against a credit note: money handed back is money no longer paid.
 */
export async function invoiceMoney(
    tx: Prisma.TransactionClient,
    invoice: { id: string; companyId: string; total: unknown },
    opts: { excludePaymentId?: string } = {},
) {
    const scope = { companyId: invoice.companyId, invoiceId: invoice.id };
    const payments = await tx.payment.findMany({ where: { ...scope, status: 'SUCCEEDED' }, select: { id: true, amount: true } });
    const refunds = await tx.refund.findMany({ where: scope, select: { amount: true } });
    const credits = await tx.creditNote.findMany({ where: { ...scope, status: 'APPLIED' }, select: { total: true } });

    const paid = sumCents(payments.filter((p) => p.id !== opts.excludePaymentId).map((p) => p.amount));
    const netPaidCents = paid - sumCents(refunds.map((r) => r.amount));
    const creditedCents = sumCents(credits.map((c) => c.total));
    const owedCents = toCents(invoice.total) - creditedCents - netPaidCents;
    return {
        netPaidCents,
        /** Money held beyond what the invoice is worth (overpayment or credit after payment). */
        surplusCents: Math.max(0, -owedCents),
        balanceCents: Math.max(0, owedCents),
    };
}

/**
 * What the customer's invoice shows for credit notes: the amount credited, and anything paid or
 * credited beyond the total, so that total - paid + refunded - credited + creditBalance = balance.
 */
export function documentCredits(invoice: {
    total?: unknown;
    payments?: { status: string; amount: unknown }[] | null;
    refunds?: { amount: unknown }[] | null;
    creditNotes?: { status: string; total: unknown }[] | null;
}) {
    const paid = sumCents((invoice.payments ?? []).filter((p) => p.status === 'SUCCEEDED').map((p) => p.amount));
    const refunded = sumCents((invoice.refunds ?? []).map((r) => r.amount));
    const credited = sumCents((invoice.creditNotes ?? []).filter((c) => c.status === 'APPLIED').map((c) => c.total));
    return {
        credited: fromCents(credited),
        creditBalance: fromCents(Math.max(0, paid - refunded + credited - toCents(invoice.total))),
    };
}

/** Balance, status and paidAt for an invoice once `invoiceMoney` has been worked out. A draft stays one until it is sent. */
export function settledState(
    money: { netPaidCents: number; balanceCents: number },
    invoice: { status: string; paidAt: Date | null },
) {
    const settled = money.balanceCents === 0;
    const status = invoice.status === 'DRAFT'
        ? ('DRAFT' as const)
        : settled ? ('PAID' as const) : money.netPaidCents > 0 ? ('PARTIAL' as const) : ('SENT' as const);
    return { balance: fromCents(money.balanceCents), status, paidAt: settled ? invoice.paidAt ?? new Date() : null };
}

export const isRetryableMoneyError = (e: unknown): boolean =>
    e instanceof BalanceConflictError || (e as { code?: string } | null)?.code === 'P2034';
