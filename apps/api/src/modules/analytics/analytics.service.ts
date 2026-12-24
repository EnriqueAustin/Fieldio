import { FIELD_STAFF } from '../../utils/field-staff';
import { personName } from '../../utils/person-name';
import { prisma } from '@fieldio/database';
import { getCompanyTimezone, startOfWeekInTimeZone, zonedParts, zonedTimeToUtc } from '../../utils/timezone';
import { localDateString } from '../../utils/local-date';
import { appliedCredits, creditedByJob, REVENUE_STATUSES } from './applied-credits';
import { loadJobCostings, timeEntrySeconds } from './job-costing';
import { netLineTotals } from '../discounts/discount';

const round2 = (v: number) => Math.round(v * 100) / 100;

type InvoicedJob = { id: string; invoice: { subtotal: unknown; status: string } | null };

/** Ex-VAT income from a job's issued invoice, less credit notes applied to it. */
const jobRevenue = (job: InvoicedJob, credited: Map<string, number>) =>
    job.invoice && (REVENUE_STATUSES as readonly string[]).includes(job.invoice.status)
        ? Number(job.invoice.subtotal) - (credited.get(job.id) ?? 0)
        : 0;

// Job margins bill from the job's line items, so a completed job with no invoice or a DRAFT
// counts as work done, while a VOID invoice takes the job out of revenue and margin.
const countsTowardMargin = (job: { invoice: { status: string } | null }) => job.invoice?.status !== 'VOID';

// Start of the current month in the company's timezone (not the server's UTC).
const monthStartInTz = (tz: string): Date => {
    const p = zonedParts(new Date(), tz);
    return zonedTimeToUtc(p.year, p.month, 1, 0, 0, tz);
};

// Completed jobs in the period with the shared per-job costing. Everything that
// shows a job margin goes through here so the figures can never disagree.
const costCompletedJobs = async (companyId: string, from: Date, to: Date) => {
    const jobs = await prisma.job.findMany({
        where: { companyId, deletedAt: null, status: 'COMPLETED', actualEnd: { gte: from, lte: to } },
        include: {
            lineItems: true,
            discount: true,
            expenses: true,
            invoice: { select: { status: true } },
            customer: { select: { name: true } },
            tech: { select: { id: true, email: true, firstName: true, lastName: true } },
            van: { select: { name: true } },
        },
    });
    const costings = await loadJobCostings(companyId, jobs);
    return jobs.map((job) => ({ job, costing: costings.get(job.id)! }));
};

type CrewPerson = { id: string; email: string | null; firstName: string | null; lastName: string | null };

/** One person's clocked time on a job; `seconds` is null when the job has no time entries. */
type CrewShare = { person: CrewPerson; seconds: number | null; start: Date | null; end: Date | null };

/**
 * The people who worked each job, from their own time entries (crew clocking
 * writes one per person), so a later van reshuffle never rewrites history. A job
 * with no entries falls back to its assigned tech.
 */
const crewForJobs = async (
    companyId: string,
    jobs: Array<{ id: string; tech: CrewPerson | null }>,
): Promise<Map<string, CrewShare[]>> => {
    const entries = jobs.length
        ? await prisma.timeEntry.findMany({
              where: { companyId, jobId: { in: jobs.map((j) => j.id) } },
              select: {
                  jobId: true,
                  startTime: true,
                  endTime: true,
                  duration: true,
                  user: { select: { id: true, email: true, firstName: true, lastName: true } },
              },
          })
        : [];
    const now = Date.now();
    const byJob = new Map<string, Map<string, CrewShare>>();
    for (const t of entries) {
        if (!t.jobId || !t.user) continue;
        const people = byJob.get(t.jobId) ?? new Map<string, CrewShare>();
        const share = people.get(t.user.id) ?? { person: t.user, seconds: 0, start: null, end: null };
        const end = t.endTime ?? new Date(now);
        share.seconds = (share.seconds ?? 0) + Math.max(0, timeEntrySeconds(t, now));
        if (!share.start || t.startTime < share.start) share.start = t.startTime;
        if (!share.end || end > share.end) share.end = end;
        people.set(t.user.id, share);
        byJob.set(t.jobId, people);
    }

    const crew = new Map<string, CrewShare[]>();
    for (const job of jobs) {
        const clocked = byJob.get(job.id);
        if (clocked?.size) crew.set(job.id, [...clocked.values()]);
        else crew.set(job.id, job.tech ? [{ person: job.tech, seconds: null, start: null, end: null }] : []);
    }
    return crew;
};

export const analyticsService = {
    getDashboardStats: async (
        companyId: string,
        range?: { from?: Date; to?: Date }
    ) => {
        const tz = await getCompanyTimezone(companyId);
        const now = new Date();
        const from = range?.from ?? monthStartInTz(tz);
        const to = range?.to ?? now;

        // Revenue EX-VAT: sum the invoice subtotal (not the VAT-inclusive total),
        // and never count DRAFT (not issued) or VOID (cancelled) invoices.
        const totalRevenue = await prisma.invoice.aggregate({
            where: {
                companyId,
                deletedAt: null,
                createdAt: { gte: from, lte: to },
                status: { in: [...REVENUE_STATUSES] },
            },
            _sum: { subtotal: true },
        });
        const credits = await appliedCredits(companyId, { gte: from, lte: to });

        // Outstanding = balances still owed on open invoices only (SENT / PARTIAL /
        // OVERDUE). `status != PAID` would wrongly fold in DRAFT and VOID.
        const outstandingRevenue = await prisma.invoice.aggregate({
            where: { companyId, deletedAt: null, status: { in: ['SENT', 'PARTIAL', 'OVERDUE'] } },
            _sum: { balance: true },
        });

        // Count jobs in JS so "active" can exclude both COMPLETED and CANCELED
        // (a canceled job is not active work).
        const rangeJobs = await prisma.job.findMany({
            where: { companyId, deletedAt: null, createdAt: { gte: from, lte: to } },
            select: { status: true },
        });
        const breakdownMap = new Map<string, number>();
        for (const j of rangeJobs) breakdownMap.set(j.status, (breakdownMap.get(j.status) ?? 0) + 1);
        const totalJobs = rangeJobs.length;
        const completedJobs = breakdownMap.get('COMPLETED') ?? 0;
        const canceledJobs = breakdownMap.get('CANCELED') ?? 0;
        const activeJobs = Math.max(0, totalJobs - completedJobs - canceledJobs);
        const jobsCount = Array.from(breakdownMap.entries()).map(([status, count]) => ({
            status,
            _count: { id: count },
        }));

        const totalCustomers = await prisma.customer.count({
            where: { companyId, deletedAt: null },
        });

        const recentJobs = await prisma.job.findMany({
            where: { companyId, deletedAt: null },
            take: 5,
            orderBy: { updatedAt: 'desc' },
            include: {
                customer: true,
                tech: { select: { id: true, email: true, firstName: true, lastName: true } },
            },
        });

        const activeTechs = await prisma.job.findMany({
            where: { companyId, deletedAt: null, status: { in: ['EN_ROUTE', 'ON_SITE', 'PAUSED'] } },
            select: {
                id: true,
                title: true,
                status: true,
                tech: { select: { id: true, email: true, firstName: true, lastName: true } },
            },
        });

        // Close rate: count ALL estimates in the sent-set, not just the first group.
        // The previous .find() on groupBy results read a single status bucket, so
        // the denominator could be smaller than the numerator and the rate >100%.
        const [sentEstimates, approvedEstimates, overdueInvoices, totalTechnicians, utilizedTechnicians] =
            await Promise.all([
                prisma.estimate.count({
                    where: {
                        companyId,
                        createdAt: { gte: from, lte: to },
                        status: { in: ['SENT', 'APPROVED', 'DECLINED'] },
                    },
                }),
                prisma.estimate.count({
                    where: { companyId, createdAt: { gte: from, lte: to }, status: 'APPROVED' },
                }),
                prisma.invoice.count({
                    where: {
                        companyId,
                        deletedAt: null,
                        status: { in: ['SENT', 'PARTIAL', 'OVERDUE'] },
                        dueDate: { lt: now },
                    },
                }),
                prisma.user.count({
                    where: { companyId, ...FIELD_STAFF, status: 'ACTIVE' },
                }),
                prisma.job.findMany({
                    where: {
                        companyId,
                        deletedAt: null,
                        techId: { not: null },
                        status: { in: ['ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'COMPLETED'] },
                        scheduledStart: { gte: from, lte: to },
                    },
                    select: { techId: true },
                    distinct: ['techId'],
                }),
            ]);

        const conversionRate = sentEstimates ? Math.round((approvedEstimates / sentEstimates) * 100) : 0;
        const utilizationRate = totalTechnicians
            ? Math.round((utilizedTechnicians.length / totalTechnicians) * 100)
            : 0;

        return {
            range: { from, to },
            revenue: {
                // EX-VAT (invoice subtotal). Label surfaced so the UI can say so.
                total: round2(Number(totalRevenue._sum.subtotal || 0) - credits.exVat),
                outstanding: Number(outstandingRevenue._sum.balance || 0),
                label: 'Revenue (ex VAT)',
            },
            jobs: {
                total: totalJobs,
                completed: completedJobs,
                active: activeJobs,
                canceled: canceledJobs,
                breakdown: jobsCount,
            },
            customers: { total: totalCustomers },
            estimates: { sent: sentEstimates, approved: approvedEstimates, conversionRate },
            technicians: { total: totalTechnicians, active: activeTechs.length, utilizationRate },
            invoices: { overdue: overdueInvoices },
            recentJobs,
            activeTechs,
        };
    },

    getJobCostingReport: async (companyId: string, range?: { from?: Date; to?: Date }) => {
        const tz = await getCompanyTimezone(companyId);
        const now = new Date();
        const from = range?.from ?? monthStartInTz(tz);
        const to = range?.to ?? now;

        const rows = (await costCompletedJobs(companyId, from, to)).filter(({ job }) => countsTowardMargin(job));

        const report = rows.map(({ job, costing }) => {
            const hasLabour = costing.labourCost > 0;
            return {
                jobId: job.id,
                title: job.title,
                customer: job.customer.name,
                tech: job.tech
                    ? personName(job.tech)
                    : (job.van?.name ?? null),
                completedAt: job.actualEnd,
                durationHours: costing.labourHours,
                costs: {
                    material: costing.materialsCost,
                    expenses: costing.totalExpenses,
                    labour: costing.labourCost,
                    labourCosted: hasLabour,
                    total: costing.totalCost,
                },
                // Billed value ex VAT less credit notes, the same revenue the job page uses.
                invoiceTotal: costing.totalRevenue,
                invoiceStatus: job.invoice?.status ?? null,
                profit: costing.margin,
                margin: costing.marginPct ?? 0,
                complete: costing.complete,
            };
        });

        const totalRevenue = round2(report.reduce((s, r) => s + r.invoiceTotal, 0));
        const totalCosts = round2(report.reduce((s, r) => s + r.costs.total, 0));
        const totalProfit = round2(totalRevenue - totalCosts);
        const summary = {
            totalJobs: report.length,
            totalRevenue,
            totalCosts,
            totalProfit,
            // Weighted across the period, so it matches the per-job margin definition.
            avgMargin: totalRevenue > 0 ? Math.round((totalProfit / totalRevenue) * 1000) / 10 : 0,
            avgDurationHours: report.length
                ? round2(report.reduce((s, r) => s + r.durationHours, 0) / report.length)
                : 0,
            incompleteJobs: report.filter((r) => !r.complete).length,
            revenueBasis: 'job_line_items_ex_vat',
            materialCostBasis: 'line_item_cost_prices_and_expenses',
            labourIncluded: report.some((r) => r.costs.labourCosted),
        };

        return { range: { from, to }, summary, jobs: report };
    },

    /**
     * "How did we do?" for a period: cash in, billed, still owed, jobs done and
     * margin. Margin uses the same per-job costing as the job page and the job
     * costing report, and is only returned when `includeMargin` is set.
     */
    getPeriodSummary: async (
        companyId: string,
        range?: { from?: Date; to?: Date },
        options: { includeMargin: boolean } = { includeMargin: false },
    ) => {
        const tz = await getCompanyTimezone(companyId);
        const now = new Date();
        const from = range?.from ?? startOfWeekInTimeZone(now, tz);
        const to = range?.to ?? now;

        const [payments, refunds, invoiced, credits, openInvoices, costed] = await Promise.all([
            prisma.payment.findMany({
                where: { companyId, status: 'SUCCEEDED', paidAt: { gte: from, lte: to } },
                select: { amount: true },
            }),
            prisma.refund.findMany({
                where: { companyId, refundedAt: { gte: from, lte: to } },
                select: { amount: true },
            }),
            prisma.invoice.findMany({
                where: {
                    companyId,
                    deletedAt: null,
                    createdAt: { gte: from, lte: to },
                    status: { in: [...REVENUE_STATUSES] },
                },
                select: { subtotal: true, tax: true, total: true },
            }),
            appliedCredits(companyId, { gte: from, lte: to }),
            prisma.invoice.findMany({
                where: { companyId, deletedAt: null, status: { in: ['SENT', 'PARTIAL', 'OVERDUE'] } },
                select: { balance: true, dueDate: true },
            }),
            costCompletedJobs(companyId, from, to),
        ]);

        const sum = (values: unknown[]) => values.reduce<number>((s, v) => s + Number(v ?? 0), 0);

        const overdueInvoices = openInvoices.filter((i) => i.dueDate && i.dueDate < now);

        const margin = options.includeMargin
            ? (() => {
                  const billable = costed.filter(({ job }) => countsTowardMargin(job));
                  const revenue = round2(sum(billable.map((c) => c.costing.totalRevenue)));
                  const cost = round2(sum(billable.map((c) => c.costing.totalCost)));
                  const profit = round2(revenue - cost);
                  return {
                      revenue,
                      cost,
                      profit,
                      marginPct: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : null,
                      incompleteJobs: billable.filter((c) => !c.costing.complete).length,
                  };
              })()
            : null;

        return {
            range: { from, to },
            cashCollected: round2(sum(payments.map((p) => p.amount)) - sum(refunds.map((r) => r.amount))),
            // Net of credit notes applied in the period.
            invoiced: {
                count: invoiced.length,
                exVat: round2(sum(invoiced.map((i) => i.subtotal)) - credits.exVat),
                vat: round2(sum(invoiced.map((i) => i.tax)) - credits.vat),
                total: round2(sum(invoiced.map((i) => i.total)) - credits.total),
            },
            credited: { count: credits.rows.length, exVat: round2(credits.exVat), total: round2(credits.total) },
            outstanding: {
                count: openInvoices.length,
                amount: round2(sum(openInvoices.map((i) => i.balance))),
                overdueCount: overdueInvoices.length,
                overdueAmount: round2(sum(overdueInvoices.map((i) => i.balance))),
            },
            jobsCompleted: costed.length,
            margin,
        };
    },

    getTimesheetReport: async (companyId: string, range?: { from?: Date; to?: Date }) => {
        const tz = await getCompanyTimezone(companyId);
        const now = new Date();
        const from = range?.from ?? monthStartInTz(tz);
        const to = range?.to ?? now;

        const jobs = await prisma.job.findMany({
            where: {
                companyId,
                deletedAt: null,
                OR: [{ techId: { not: null } }, { vanId: { not: null } }],
                actualStart: { not: null },
                actualEnd: { not: null, gte: from, lte: to },
            },
            select: {
                id: true,
                vanId: true,
                title: true,
                actualStart: true,
                actualEnd: true,
                scheduledStart: true,
                scheduledEnd: true,
                tech: { select: { id: true, email: true, firstName: true, lastName: true } },
                customer: { select: { name: true } },
            },
            orderBy: { actualStart: 'asc' },
        });

        const techMap = new Map<string, {
            tech: { id: string; name: string; email: string | null };
            entries: Array<{
                jobId: string;
                title: string;
                customer: string;
                date: string;
                startTime: string;
                endTime: string;
                hours: number;
            }>;
            totalHours: number;
        }>();

        const crewByJob = await crewForJobs(companyId, jobs);
        const rows = jobs.flatMap((job) => (crewByJob.get(job.id) ?? []).map((share) => ({ job, share })));

        for (const { job, share } of rows) {
            if (!job.actualStart || !job.actualEnd) continue;
            const { person } = share;
            const techId = person.id;
            const techName = personName(person);

            if (!techMap.has(techId)) {
                techMap.set(techId, {
                    tech: { id: techId, name: techName, email: person.email },
                    entries: [],
                    totalHours: 0,
                });
            }

            // Each person's own clocked time; the job's span only when nobody clocked it.
            const start = share.start ?? job.actualStart;
            const end = share.end ?? job.actualEnd;
            const hours = share.seconds !== null
                ? share.seconds / 3600
                : (job.actualEnd.getTime() - job.actualStart.getTime()) / (1000 * 60 * 60);
            const rounded = Math.round(hours * 100) / 100;

            const record = techMap.get(techId)!;
            record.entries.push({
                jobId: job.id,
                title: job.title,
                customer: job.customer.name,
                date: localDateString(start, tz),
                startTime: start.toISOString(),
                endTime: end.toISOString(),
                hours: rounded,
            });
            record.totalHours += rounded;
        }

        const technicians = Array.from(techMap.values()).map((t) => ({
            ...t,
            totalHours: Math.round(t.totalHours * 100) / 100,
        }));

        return {
            range: { from, to },
            technicians,
            totalHours: Math.round(technicians.reduce((s, t) => s + t.totalHours, 0) * 100) / 100,
            totalEntries: jobs.length,
        };
    },

    getTechEarningsReport: async (
        companyId: string,
        range?: { from?: Date; to?: Date }
    ) => {
        const tz = await getCompanyTimezone(companyId);
        const now = new Date();
        const from = range?.from ?? monthStartInTz(tz);
        const to = range?.to ?? now;

        const jobs = await prisma.job.findMany({
            where: {
                companyId,
                deletedAt: null,
                status: 'COMPLETED',
                OR: [{ techId: { not: null } }, { vanId: { not: null } }],
                actualEnd: { gte: from, lte: to },
            },
            include: {
                tech: { select: { id: true, email: true, firstName: true, lastName: true } },
                invoice: { select: { subtotal: true, total: true, status: true } },
                lineItems: true,
                discount: true,
            },
        });

        const techMap = new Map<string, {
            tech: { id: string; name: string; email: string | null };
            jobCount: number;
            totalRevenue: number;
            totalLaborValue: number;
            jobs: Array<{ id: string; title: string; revenue: number; laborValue: number; completedAt: Date | null }>;
        }>();

        const crewByJob = await crewForJobs(companyId, jobs);
        const credited = await creditedByJob(companyId, jobs.map((j) => j.id));

        for (const job of jobs) {
            const crew = crewByJob.get(job.id) ?? [];
            // A crew job's revenue is split by each person's clocked time (equally
            // when there is none), so company totals stay true.
            const crewSeconds = crew.reduce((s, c) => s + (c.seconds ?? 0), 0);
            const net = netLineTotals(job.lineItems.map((li) => Number(li.total)), job.discount);
            const jobLabour = job.lineItems.reduce((sum, li, i) => sum + (li.type === 'LABOR' ? net[i] : 0), 0);
            for (const { person, seconds } of crew) {
                const portion = crewSeconds > 0 ? (seconds ?? 0) / crewSeconds : 1 / crew.length;
                const techId = person.id;
                const techName = personName(person);

                if (!techMap.has(techId)) {
                    techMap.set(techId, {
                        tech: { id: techId, name: techName, email: person.email },
                        jobCount: 0,
                        totalRevenue: 0,
                        totalLaborValue: 0,
                        jobs: [],
                    });
                }

                const revenue = jobRevenue(job, credited) * portion;
                const laborValue = jobLabour * portion;

                const record = techMap.get(techId)!;
                record.jobCount++;
                record.totalRevenue += revenue;
                record.totalLaborValue += laborValue;
                record.jobs.push({
                    id: job.id,
                    title: job.title,
                    revenue,
                    laborValue,
                    completedAt: job.actualEnd,
                });
            }
        }

        return {
            range: { from, to },
            technicians: Array.from(techMap.values()),
            totals: {
                jobs: jobs.length,
                revenue: Array.from(techMap.values()).reduce((s, t) => s + t.totalRevenue, 0),
                laborValue: Array.from(techMap.values()).reduce((s, t) => s + t.totalLaborValue, 0),
            },
        };
    },

    getTechScorecards: async (companyId: string, range?: { from?: Date; to?: Date }) => {
        const now = new Date();
        const from = range?.from ?? monthStartInTz(await getCompanyTimezone(companyId));
        const to = range?.to ?? now;

        const technicians = await prisma.user.findMany({
            where: { companyId, ...FIELD_STAFF, status: 'ACTIVE' },
            select: { id: true, firstName: true, lastName: true, email: true },
        });

        const scorecards = [];

        for (const tech of technicians) {
            const [completedJobs, allAssigned, estimates, callbacks, timeEntries] = await Promise.all([
                prisma.job.findMany({
                    where: { companyId, techId: tech.id, status: 'COMPLETED', deletedAt: null, actualEnd: { gte: from, lte: to } },
                    include: {
                        invoice: { select: { subtotal: true, status: true } },
                        lineItems: true,
                    },
                }),
                prisma.job.count({
                    where: { companyId, techId: tech.id, deletedAt: null, createdAt: { gte: from, lte: to } },
                }),
                prisma.estimate.findMany({
                    where: { companyId, createdAt: { gte: from, lte: to }, job: { techId: tech.id } },
                    select: { status: true, total: true },
                }),
                prisma.job.count({
                    where: {
                        companyId, techId: tech.id, deletedAt: null,
                        createdAt: { gte: from, lte: to },
                        description: { contains: 'callback', mode: 'insensitive' },
                    },
                }),
                prisma.timeEntry.findMany({
                    where: { companyId, userId: tech.id, startTime: { gte: from, lte: to }, endTime: { not: null } },
                }),
            ]);

            const credited = await creditedByJob(companyId, completedJobs.map((j) => j.id));
            const revenue = completedJobs.reduce((sum, j) => sum + jobRevenue(j, credited), 0);
            const avgTicket = completedJobs.length > 0 ? revenue / completedJobs.length : 0;

            const sentEstimates = estimates.filter((e) => ['SENT', 'APPROVED', 'DECLINED'].includes(e.status));
            const approvedEstimates = estimates.filter((e) => e.status === 'APPROVED');
            const conversionRate = sentEstimates.length > 0
                ? Math.round((approvedEstimates.length / sentEstimates.length) * 100) : 0;

            const callbackRate = completedJobs.length > 0
                ? Math.round((callbacks / completedJobs.length) * 100) : 0;

            const onTimeJobs = completedJobs.filter((j) => {
                if (!j.scheduledStart || !j.actualStart) return false;
                const diff = (j.actualStart.getTime() - j.scheduledStart.getTime()) / 60000;
                return diff <= 15;
            });
            const onTimeRate = completedJobs.length > 0
                ? Math.round((onTimeJobs.length / completedJobs.length) * 100) : 0;

            const totalWrenchMinutes = timeEntries
                .filter((t) => t.type === 'WRENCH')
                .reduce((sum, t) => sum + (t.duration ?? 0), 0) / 60;
            const totalTravelMinutes = timeEntries
                .filter((t) => t.type === 'TRAVEL')
                .reduce((sum, t) => sum + (t.duration ?? 0), 0) / 60;
            const totalHours = timeEntries
                .reduce((sum, t) => sum + (t.duration ?? 0), 0) / 3600;

            scorecards.push({
                tech: {
                    id: tech.id,
                    name: personName(tech),
                },
                jobsCompleted: completedJobs.length,
                jobsAssigned: allAssigned,
                revenue: Math.round(revenue * 100) / 100,
                avgTicketSize: Math.round(avgTicket * 100) / 100,
                estimateConversionRate: conversionRate,
                callbackRate,
                onTimeArrivalRate: onTimeRate,
                totalHoursWorked: Math.round(totalHours * 100) / 100,
                wrenchTimeMinutes: Math.round(totalWrenchMinutes),
                travelTimeMinutes: Math.round(totalTravelMinutes),
                efficiency: totalHours > 0 ? Math.round((totalWrenchMinutes / 60 / totalHours) * 100) : 0,
            });
        }

        return { range: { from, to }, scorecards };
    },

    getRevenueByServiceType: async (companyId: string, range?: { from?: Date; to?: Date }) => {
        const now = new Date();
        const from = range?.from ?? monthStartInTz(await getCompanyTimezone(companyId));
        const to = range?.to ?? now;

        const jobs = await prisma.job.findMany({
            where: { companyId, deletedAt: null, status: 'COMPLETED', actualEnd: { gte: from, lte: to } },
            include: {
                lineItems: true,
                discount: true,
                invoice: { select: { total: true } },
            },
        });

        const byCategory = new Map<string, { revenue: number; jobCount: number; avgTicket: number }>();
        for (const job of jobs) {
            const net = netLineTotals(job.lineItems.map((li) => Number(li.total)), job.discount);
            for (const [i, item] of job.lineItems.entries()) {
                const cat = item.type || 'SERVICE';
                if (!byCategory.has(cat)) byCategory.set(cat, { revenue: 0, jobCount: 0, avgTicket: 0 });
                const entry = byCategory.get(cat)!;
                entry.revenue += net[i];
            }
        }

        const totalRevenue = Array.from(byCategory.values()).reduce((s, e) => s + e.revenue, 0);

        return {
            range: { from, to },
            categories: Array.from(byCategory.entries()).map(([type, data]) => ({
                type,
                revenue: Math.round(data.revenue * 100) / 100,
                percentage: totalRevenue > 0 ? Math.round((data.revenue / totalRevenue) * 100) : 0,
            })),
            totalRevenue: Math.round(totalRevenue * 100) / 100,
        };
    },

    getEstimateConversionReport: async (companyId: string, range?: { from?: Date; to?: Date }) => {
        const now = new Date();
        const from = range?.from ?? monthStartInTz(await getCompanyTimezone(companyId));
        const to = range?.to ?? now;

        const estimates = await prisma.estimate.findMany({
            where: { companyId, createdAt: { gte: from, lte: to } },
            include: {
                job: { select: { techId: true, tech: { select: { id: true, firstName: true, lastName: true, email: true } } } },
            },
        });

        const byEstimator = new Map<string, { name: string; total: number; approved: number; declined: number; pending: number; totalValue: number; approvedValue: number }>();

        for (const est of estimates) {
            const techId = est.job?.techId ?? 'unassigned';
            const techName = est.job?.tech
                ? personName(est.job.tech)
                : 'Unassigned';

            if (!byEstimator.has(techId)) {
                byEstimator.set(techId, { name: techName, total: 0, approved: 0, declined: 0, pending: 0, totalValue: 0, approvedValue: 0 });
            }

            const entry = byEstimator.get(techId)!;
            entry.total++;
            entry.totalValue += Number(est.total);
            if (est.status === 'APPROVED') { entry.approved++; entry.approvedValue += Number(est.total); }
            else if (est.status === 'DECLINED') entry.declined++;
            else if (['DRAFT', 'SENT'].includes(est.status)) entry.pending++;
        }

        return {
            range: { from, to },
            estimators: Array.from(byEstimator.entries()).map(([id, data]) => ({
                id,
                ...data,
                closeRate: data.total > 0 ? Math.round((data.approved / data.total) * 100) : 0,
            })),
        };
    },

    /**
     * Weekly time-series for the dashboard charts: revenue trend (ex VAT, net of credit notes), jobs-by-status
     * over time, and a quote funnel (sent -> approved -> converted). Built from
     * findMany + in-JS bucketing (no raw SQL) so it stays portable and testable.
     */
    getTimeseries: async (companyId: string, range?: { from?: Date; to?: Date; days?: number }) => {
        const now = new Date();
        const to = range?.to ?? now;
        const from = range?.from ?? new Date(now.getTime() - (range?.days ?? 30) * 86_400_000);
        const spanMs = Math.max(to.getTime() - from.getTime(), 86_400_000);
        const weekMs = 7 * 86_400_000;
        const weekCount = Math.max(1, Math.ceil(spanMs / weekMs));

        const weekIndex = (d: Date | string | null | undefined) => {
            if (!d) return -1;
            const t = new Date(d).getTime();
            if (t < from.getTime() || t > to.getTime()) return -1;
            return Math.min(weekCount - 1, Math.floor((t - from.getTime()) / weekMs));
        };

        const [invoices, credits, jobs, estimates] = await Promise.all([
            prisma.invoice.findMany({
                where: {
                    companyId,
                    deletedAt: null,
                    createdAt: { gte: from, lte: to },
                    status: { in: [...REVENUE_STATUSES] },
                },
                select: { subtotal: true, createdAt: true },
            }),
            appliedCredits(companyId, { gte: from, lte: to }),
            prisma.job.findMany({
                where: { companyId, deletedAt: null, createdAt: { gte: from, lte: to } },
                select: { status: true, createdAt: true },
            }),
            prisma.estimate.findMany({
                where: { companyId, createdAt: { gte: from, lte: to } },
                select: { status: true, total: true, jobId: true },
            }),
        ]);

        const statuses = ['REQUESTED', 'ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'COMPLETED', 'CANCELED'];
        const weeks = Array.from({ length: weekCount }, (_, i) => {
            const weekStart = new Date(from.getTime() + i * weekMs);
            const jobsByStatus: Record<string, number> = {};
            for (const s of statuses) jobsByStatus[s] = 0;
            return { weekStart: weekStart.toISOString(), revenue: 0, jobsTotal: 0, jobsByStatus };
        });

        for (const inv of invoices) {
            const i = weekIndex(inv.createdAt);
            if (i >= 0) weeks[i].revenue += Number(inv.subtotal);
        }
        for (const credit of credits.rows) {
            const i = weekIndex(credit.appliedAt);
            if (i >= 0) weeks[i].revenue -= credit.exVat;
        }
        for (const job of jobs) {
            const i = weekIndex(job.createdAt);
            if (i < 0) continue;
            weeks[i].jobsTotal += 1;
            const s = job.status ?? 'REQUESTED';
            weeks[i].jobsByStatus[s] = (weeks[i].jobsByStatus[s] ?? 0) + 1;
        }

        const funnel = {
            sent: { count: 0, value: 0 },
            approved: { count: 0, value: 0 },
            converted: { count: 0, value: 0 },
        };
        for (const est of estimates) {
            const value = Number(est.total);
            if (['SENT', 'APPROVED', 'DECLINED'].includes(est.status)) {
                funnel.sent.count += 1;
                funnel.sent.value += value;
            }
            if (est.status === 'APPROVED') {
                funnel.approved.count += 1;
                funnel.approved.value += value;
                if (est.jobId) {
                    funnel.converted.count += 1;
                    funnel.converted.value += value;
                }
            }
        }

        return {
            range: { from, to },
            weeks: weeks.map((w) => ({
                ...w,
                revenue: Math.round(w.revenue * 100) / 100,
            })),
            funnel,
        };
    },

    /**
     * Per-technician scoreboard for the selected range: jobs completed, revenue,
     * utilization (worked hours vs available working hours), average job duration,
     * and a first-time-fix rate derived from warranty claims linked to the job.
     */
    getTechScoreboard: async (companyId: string, range?: { from?: Date; to?: Date; days?: number }) => {
        const now = new Date();
        const to = range?.to ?? now;
        const from = range?.from ?? new Date(now.getTime() - (range?.days ?? 30) * 86_400_000);

        // Available working hours across the range: weekdays * 8h.
        const tz = await getCompanyTimezone(companyId);
        let workingDays = 0;
        for (let t = from.getTime(); t <= to.getTime(); t += 86_400_000) {
            const day = zonedParts(new Date(t), tz).weekday;
            if (day !== 0 && day !== 6) workingDays += 1;
        }
        const availableHours = Math.max(workingDays, 1) * 8;

        const [technicians, completedJobs, warrantyClaims] = await Promise.all([
            prisma.user.findMany({
                where: { companyId, ...FIELD_STAFF, status: 'ACTIVE' },
                select: { id: true, firstName: true, lastName: true, email: true },
            }),
            prisma.job.findMany({
                where: {
                    companyId,
                    deletedAt: null,
                    status: 'COMPLETED',
                    techId: { not: null },
                    actualEnd: { gte: from, lte: to },
                },
                select: {
                    id: true,
                    techId: true,
                    actualStart: true,
                    actualEnd: true,
                    invoice: { select: { subtotal: true, status: true } },
                },
            }),
            prisma.warrantyClaim.findMany({
                where: { companyId },
                select: { jobId: true },
            }),
        ]);

        const credited = await creditedByJob(companyId, completedJobs.map((j) => j.id));
        const claimedJobIds = new Set(
            warrantyClaims.map((c: { jobId: string | null }) => c.jobId).filter(Boolean)
        );

        type Acc = {
            jobsCompleted: number;
            revenue: number;
            workedHours: number;
            durationHours: number;
            durationSamples: number;
            firstTimeFix: number;
        };
        const byTech = new Map<string, Acc>();
        const ensure = (id: string) => {
            if (!byTech.has(id)) {
                byTech.set(id, {
                    jobsCompleted: 0,
                    revenue: 0,
                    workedHours: 0,
                    durationHours: 0,
                    durationSamples: 0,
                    firstTimeFix: 0,
                });
            }
            return byTech.get(id)!;
        };

        for (const job of completedJobs) {
            if (!job.techId) continue;
            const acc = ensure(job.techId);
            acc.jobsCompleted += 1;
            acc.revenue += jobRevenue(job, credited);
            if (job.actualStart && job.actualEnd) {
                const hours =
                    (new Date(job.actualEnd).getTime() - new Date(job.actualStart).getTime()) /
                    (1000 * 60 * 60);
                if (hours > 0) {
                    acc.workedHours += hours;
                    acc.durationHours += hours;
                    acc.durationSamples += 1;
                }
            }
            if (!claimedJobIds.has(job.id)) acc.firstTimeFix += 1;
        }

        const scoreboard = technicians.map((tech: { id: string; firstName: string | null; lastName: string | null; email: string | null }) => {
            const acc = byTech.get(tech.id);
            const jobsCompleted = acc?.jobsCompleted ?? 0;
            const revenue = acc?.revenue ?? 0;
            const workedHours = acc?.workedHours ?? 0;
            const avgDurationHours = acc && acc.durationSamples > 0 ? acc.durationHours / acc.durationSamples : 0;
            const utilizationRate = Math.min(100, Math.round((workedHours / availableHours) * 100));
            const firstTimeFixRate = jobsCompleted > 0 ? Math.round(((acc?.firstTimeFix ?? 0) / jobsCompleted) * 100) : 0;
            return {
                tech: {
                    id: tech.id,
                    name: personName(tech),
                },
                jobsCompleted,
                revenue: Math.round(revenue * 100) / 100,
                utilizationRate,
                avgDurationHours: Math.round(avgDurationHours * 100) / 100,
                firstTimeFixRate,
            };
        });

        scoreboard.sort((a, b) => b.revenue - a.revenue);

        return {
            range: { from, to },
            availableHours,
            totals: {
                technicians: technicians.length,
                jobsCompleted: scoreboard.reduce((s, t) => s + t.jobsCompleted, 0),
                revenue: Math.round(scoreboard.reduce((s, t) => s + t.revenue, 0) * 100) / 100,
            },
            scoreboard,
        };
    },

    getAvgTicketTrend: async (companyId: string, months = 6) => {
        const tz = await getCompanyTimezone(companyId);
        const today = zonedParts(new Date(), tz);
        const trends = [];

        for (let i = months - 1; i >= 0; i--) {
            const first = new Date(Date.UTC(today.year, today.month - 1 - i, 1));
            const month = first.toISOString().slice(0, 7);
            const monthStart = zonedTimeToUtc(first.getUTCFullYear(), first.getUTCMonth() + 1, 1, 0, 0, tz);
            const nextMonth = zonedTimeToUtc(first.getUTCFullYear(), first.getUTCMonth() + 2, 1, 0, 0, tz);

            const invoices = await prisma.invoice.aggregate({
                where: {
                    companyId,
                    deletedAt: null,
                    createdAt: { gte: monthStart, lt: nextMonth },
                    status: { in: [...REVENUE_STATUSES] },
                },
                _count: true,
                _sum: { subtotal: true },
            });
            const credits = await appliedCredits(companyId, { gte: monthStart, lt: nextMonth });
            const revenue = Number(invoices._sum.subtotal ?? 0) - credits.exVat;

            trends.push({
                month,
                avgTicket: invoices._count > 0 ? round2(revenue / invoices._count) : 0,
                totalRevenue: round2(revenue),
                invoiceCount: invoices._count,
            });
        }

        return { trends };
    },
};
