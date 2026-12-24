import { prisma } from '@fieldio/database';

/** Invoices that count as income: not drafts (never issued) and not voids (cancelled). */
export const REVENUE_STATUSES = ['SENT', 'PAID', 'PARTIAL', 'OVERDUE'] as const;

const countsAsRevenue = (invoice: { status: string; deletedAt: Date | null } | null) =>
    !!invoice && !invoice.deletedAt && (REVENUE_STATUSES as readonly string[]).includes(invoice.status);

/**
 * Credit notes that lower income in a period, dated when they were applied. One on a void
 * invoice is left out: that invoice is not in the income figure to begin with. Refunds are
 * separate; they lower cash collected, never income.
 */
export async function appliedCredits(companyId: string, appliedAt: { gte: Date; lte?: Date; lt?: Date }) {
    const notes = await prisma.creditNote.findMany({
        where: { companyId, status: 'APPLIED', appliedAt },
        select: { subtotal: true, tax: true, total: true, appliedAt: true, invoice: { select: { status: true, deletedAt: true } } },
    });
    const rows = notes
        .filter((n) => countsAsRevenue(n.invoice))
        .map((n) => ({ exVat: Number(n.subtotal), vat: Number(n.tax), total: Number(n.total), appliedAt: n.appliedAt }));
    const sum = (key: 'exVat' | 'vat' | 'total') => rows.reduce((s, r) => s + r[key], 0);
    return { rows, exVat: sum('exVat'), vat: sum('vat'), total: sum('total') };
}

/** Ex-VAT credit applied to each job's invoice, for income shown per job or per technician. */
export async function creditedByJob(companyId: string, jobIds: string[]): Promise<Map<string, number>> {
    const byJob = new Map<string, number>();
    if (jobIds.length === 0) return byJob;
    const notes = await prisma.creditNote.findMany({
        where: { companyId, status: 'APPLIED', invoice: { jobId: { in: jobIds } } },
        select: { subtotal: true, invoice: { select: { jobId: true } } },
    });
    for (const n of notes) {
        const jobId = n.invoice?.jobId;
        if (jobId) byJob.set(jobId, (byJob.get(jobId) ?? 0) + Number(n.subtotal));
    }
    return byJob;
}
