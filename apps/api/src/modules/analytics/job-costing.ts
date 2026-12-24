import { prisma } from '@fieldio/database';
import { creditedByJob } from './applied-credits';
import { discountOn, netLineTotals, type DiscountTerms } from '../discounts/discount';
import { MAX_OPEN_ENTRY_SECONDS } from '../time-tracking/timeTracking.service';

export interface JobCostingInput {
    lineItems: Array<{ type: string; quantity: number; total: unknown; unitCost?: unknown }>;
    expenses: Array<{ amount: unknown }>;
    timeEntries: Array<{ seconds: number; hourlyCost: unknown }>;
    /** The job's own discount; income is counted after it. */
    discount: DiscountTerms | null | undefined;
    /** Ex-VAT credit notes applied to the job's invoice. */
    credited?: number;
}

export type JobCosting = ReturnType<typeof computeJobCosting>;

/**
 * The single job-costing calculation: the job page, Reports > Job Costing, the
 * owner dashboard and the Sage job-costing export all use it so one job never
 * shows two margins. Revenue is what the job is billed at after its discount, less credit notes; costs are material
 * cost snapshots, labour (clocked time x each person's hourly cost) and receipt
 * expenses. Missing cost data is counted, never guessed, so the office can see
 * when the margin is incomplete.
 */
export function computeJobCosting(input: JobCostingInput) {
    const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
    const gross = input.lineItems.reduce((acc, li) => acc + n(li.total), 0);
    const discounted = discountOn(gross, input.discount);
    const net = netLineTotals(input.lineItems.map((li) => n(li.total)), input.discount);
    const sumBy = (type: string) => input.lineItems.reduce((acc, li, i) => acc + (li.type === type ? net[i] : 0), 0);
    const credited = n(input.credited);
    const totalRevenue = gross - discounted - credited;
    const materials = input.lineItems.filter((li) => li.type === 'MATERIAL');
    const materialsCost = materials.reduce(
        (acc, li) => acc + (li.unitCost == null ? 0 : n(li.unitCost) * li.quantity),
        0,
    );
    const materialsMissingCost = materials.filter((li) => li.unitCost == null).length;
    const labourSeconds = input.timeEntries.reduce((acc, t) => acc + Math.max(0, t.seconds), 0);
    const labourCost = input.timeEntries.reduce(
        (acc, t) => acc + (t.hourlyCost == null ? 0 : (Math.max(0, t.seconds) / 3600) * n(t.hourlyCost)),
        0,
    );
    const labourMissingRate = input.timeEntries.some((t) => t.hourlyCost == null && t.seconds > 0);
    const totalExpenses = input.expenses.reduce((acc, e) => acc + n(e.amount), 0);
    const totalCost = materialsCost + labourCost + totalExpenses;
    const margin = totalRevenue - totalCost;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    return {
        totalRevenue: r2(totalRevenue),
        discounted: r2(discounted),
        credited: r2(credited),
        materialsRevenue: r2(sumBy('MATERIAL')),
        laborRevenue: r2(sumBy('LABOR')),
        serviceRevenue: r2(sumBy('SERVICE')),
        materialsCost: r2(materialsCost),
        labourHours: r2(labourSeconds / 3600),
        labourCost: r2(labourCost),
        totalExpenses: r2(totalExpenses),
        totalCost: r2(totalCost),
        margin: r2(margin),
        marginPct: totalRevenue > 0 ? Math.round((margin / totalRevenue) * 1000) / 10 : null,
        // The margin is only trustworthy when nothing is unknown.
        materialsMissingCost,
        labourMissingRate,
        complete: materialsMissingCost === 0 && !labourMissingRate,
    };
}

/** Seconds a time entry counts for; a running clock counts up to `now`, at most the cap. */
export function timeEntrySeconds(
    t: { startTime: Date; endTime: Date | null; duration: number | null },
    now: number = Date.now(),
): number {
    if (t.duration !== null && t.duration !== undefined) return t.duration;
    if (t.endTime) return Math.round((t.endTime.getTime() - t.startTime.getTime()) / 1000);
    return Math.min(MAX_OPEN_ENTRY_SECONDS, Math.round((now - t.startTime.getTime()) / 1000));
}

/** Costing for many jobs with a single read of time entries and of credit notes. */
export async function loadJobCostings(
    companyId: string,
    jobs: Array<{
        id: string;
        lineItems: JobCostingInput['lineItems'];
        discount: JobCostingInput['discount'];
        expenses: JobCostingInput['expenses'];
    }>,
): Promise<Map<string, JobCosting>> {
    const result = new Map<string, JobCosting>();
    if (jobs.length === 0) return result;

    const entries = await prisma.timeEntry.findMany({
        where: { companyId, jobId: { in: jobs.map((j) => j.id) } },
        select: {
            jobId: true,
            startTime: true,
            endTime: true,
            duration: true,
            user: { select: { hourlyCost: true } },
        },
    });
    const credited = await creditedByJob(companyId, jobs.map((j) => j.id));
    const now = Date.now();
    const byJob = new Map<string, JobCostingInput['timeEntries']>();
    for (const t of entries) {
        if (!t.jobId) continue;
        const list = byJob.get(t.jobId) ?? [];
        list.push({ seconds: timeEntrySeconds(t, now), hourlyCost: t.user?.hourlyCost ?? null });
        byJob.set(t.jobId, list);
    }

    for (const job of jobs) {
        result.set(
            job.id,
            computeJobCosting({
                lineItems: job.lineItems,
                discount: job.discount,
                expenses: job.expenses,
                timeEntries: byJob.get(job.id) ?? [],
                credited: credited.get(job.id),
            }),
        );
    }
    return result;
}
