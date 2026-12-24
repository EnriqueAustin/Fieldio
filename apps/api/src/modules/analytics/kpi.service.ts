import { prisma } from '@fieldio/database';
import { getCompanyTimezone, startOfDayInTimeZone } from '../../utils/timezone';
import { appliedCredits } from './applied-credits';

// Midnight `offsetDays` ago in the company's zone (not the server's).
const startOf = (tz: string, offsetDays = 0) => startOfDayInTimeZone(new Date(), tz, -offsetDays);

export const kpiService = {
    /** Owner-view KPI snapshot. Accepts either a `days` preset or an explicit from/to range. */
    snapshot: async (
        companyId: string,
        opts: number | { days?: number; from?: Date; to?: Date } = 30
    ) => {
        const cfg = typeof opts === 'number' ? { days: opts } : opts;
        const days = cfg.days ?? 30;
        const tz = await getCompanyTimezone(companyId);
        const to = cfg.to ?? new Date();
        const since = cfg.from ?? startOf(tz, days);
        // Equal-length immediately-preceding window for vs-previous comparisons.
        const spanMs = Math.max(to.getTime() - since.getTime(), 86_400_000);
        const prevSince = new Date(since.getTime() - spanMs);

        // Revenue EX-VAT: sum the invoice subtotal, not the VAT-inclusive total,
        // less credit notes applied in the window, so KPI revenue reconciles with Sage.
        const [thisRevenue, prevRevenue, thisCredits, prevCredits] = await Promise.all([
            prisma.invoice.aggregate({
                _sum: { subtotal: true },
                _count: true,
                where: { companyId, deletedAt: null, createdAt: { gte: since, lte: to }, status: { in: ['SENT', 'PAID', 'PARTIAL', 'OVERDUE'] } },
            }),
            prisma.invoice.aggregate({
                _sum: { subtotal: true },
                _count: true,
                where: { companyId, deletedAt: null, createdAt: { gte: prevSince, lt: since }, status: { in: ['SENT', 'PAID', 'PARTIAL', 'OVERDUE'] } },
            }),
            appliedCredits(companyId, { gte: since, lte: to }),
            appliedCredits(companyId, { gte: prevSince, lt: since }),
        ]);

        const [estSent, estApproved, prevEstSent, prevEstApproved] = await Promise.all([
            prisma.estimate.count({ where: { companyId, createdAt: { gte: since, lte: to }, status: { in: ['SENT', 'APPROVED', 'DECLINED'] } } }),
            prisma.estimate.count({ where: { companyId, createdAt: { gte: since, lte: to }, status: 'APPROVED' } }),
            prisma.estimate.count({ where: { companyId, createdAt: { gte: prevSince, lt: since }, status: { in: ['SENT', 'APPROVED', 'DECLINED'] } } }),
            prisma.estimate.count({ where: { companyId, createdAt: { gte: prevSince, lt: since }, status: 'APPROVED' } }),
        ]);

        const [jobsCompleted, prevJobsCompleted] = await Promise.all([
            prisma.job.count({ where: { companyId, deletedAt: null, status: 'COMPLETED', actualEnd: { gte: since, lte: to } } }),
            prisma.job.count({ where: { companyId, deletedAt: null, status: 'COMPLETED', actualEnd: { gte: prevSince, lt: since } } }),
        ]);

        const arBuckets = await prisma.invoice.findMany({
            where: { companyId, deletedAt: null, balance: { gt: 0 }, status: { in: ['SENT', 'OVERDUE', 'PARTIAL'] } },
            select: { balance: true, dueDate: true },
        });
        const now = Date.now();
        let arOpen = 0, ar30 = 0, ar60 = 0, ar90 = 0;
        for (const inv of arBuckets) {
            const bal = Number(inv.balance);
            arOpen += bal;
            if (!inv.dueDate) continue;
            const days = Math.floor((now - new Date(inv.dueDate).getTime()) / 86_400_000);
            if (days > 90) ar90 += bal;
            else if (days > 60) ar60 += bal;
            else if (days > 30) ar30 += bal;
        }

        const membersActive = await prisma.membership.count({ where: { companyId, status: 'ACTIVE' } });
        const membersChurned = await prisma.membership.count({
            where: { companyId, canceledAt: { gte: since, lte: to } },
        });

        const pctChange = (curr: number, prev: number) => (prev > 0 ? (curr - prev) / prev : 0);

        const net = (gross: unknown, credited: number) => Math.round((Number(gross ?? 0) - credited) * 100) / 100;
        const totalRevenue = net(thisRevenue._sum.subtotal, thisCredits.exVat);
        const previousRevenue = net(prevRevenue._sum.subtotal, prevCredits.exVat);
        const invoiceCount = thisRevenue._count;
        const avgTicket = invoiceCount > 0 ? totalRevenue / invoiceCount : 0;
        const closeRate = estSent > 0 ? estApproved / estSent : 0;
        const revenueChange = pctChange(totalRevenue, previousRevenue);

        const prevInvoiceCount = prevRevenue._count;
        const prevAvgTicket = prevInvoiceCount > 0 ? previousRevenue / prevInvoiceCount : 0;
        const prevCloseRate = prevEstSent > 0 ? prevEstApproved / prevEstSent : 0;
        const avgTicketChange = pctChange(avgTicket, prevAvgTicket);
        const closeRateChange = pctChange(closeRate, prevCloseRate);
        const jobsCompletedChange = pctChange(jobsCompleted, prevJobsCompleted);

        // Sales by tech (top 5)
        const salesByTech = await prisma.$queryRaw<Array<{ techId: string; name: string; revenue: number; jobs: bigint }>>`
            SELECT j."techId" as "techId",
                   COALESCE(u."firstName" || ' ' || u."lastName", u."firstName", u.email) as name,
                   COALESCE(SUM(i.subtotal - COALESCE(c.credited, 0)), 0)::float as revenue,
                   COUNT(j.id) as jobs
            FROM "Job" j
            JOIN "User" u ON u.id = j."techId"
            LEFT JOIN "Invoice" i ON i."jobId" = j.id AND i.status IN ('PAID', 'PARTIAL', 'SENT', 'OVERDUE')
            LEFT JOIN (
                SELECT "invoiceId", SUM(subtotal) AS credited
                FROM "CreditNote"
                WHERE "companyId" = ${companyId} AND status = 'APPLIED'
                GROUP BY "invoiceId"
            ) c ON c."invoiceId" = i.id
            WHERE j."companyId" = ${companyId}
              AND j."deletedAt" IS NULL
              AND j."actualEnd" >= ${since}
              AND j."actualEnd" <= ${to}
              AND j."techId" IS NOT NULL
            GROUP BY j."techId", u."firstName", u."lastName", u.email
            ORDER BY revenue DESC
            LIMIT 5
        `;

        // Capture at most one snapshot per company per day. The KPI page refetches
        // every 60s, so a create-on-every-read floods the table; instead we upsert
        // today's row (keyed on the company-timezone day) in place.
        const snapshotData = {
            periodStart: since,
            periodEnd: to,
            revenue: totalRevenue,
            invoicesCount: invoiceCount,
            avgTicket,
            closeRate,
            arOpenTotal: arOpen,
            arOver30: ar30,
            arOver60: ar60,
            arOver90: ar90,
            membersActive,
            membersChurned,
            jobsCompleted,
        };
        await (async () => {
            const dayStart = startOfDayInTimeZone(new Date(), tz);
            const todays = await prisma.kpiSnapshot.findFirst({
                where: { companyId, capturedAt: { gte: dayStart } },
                orderBy: { capturedAt: 'desc' },
            });
            if (todays) {
                await prisma.kpiSnapshot.update({ where: { id: todays.id }, data: snapshotData });
            } else {
                await prisma.kpiSnapshot.create({ data: { companyId, capturedAt: new Date(), ...snapshotData } });
            }
        })().catch(() => undefined);

        return {
            periodDays: days,
            range: { from: since, to },
            revenue: totalRevenue,
            revenueChange,
            invoices: invoiceCount,
            avgTicket,
            avgTicketChange,
            closeRate,
            closeRateChange,
            estimatesSent: estSent,
            estimatesApproved: estApproved,
            jobsCompleted,
            jobsCompletedChange,
            ar: { open: arOpen, over30: ar30, over60: ar60, over90: ar90 },
            members: { active: membersActive, churned: membersChurned },
            topTechs: salesByTech.map((t) => ({ ...t, jobs: Number(t.jobs) })),
        };
    },

    history: (companyId: string, limit = 30) =>
        prisma.kpiSnapshot.findMany({
            where: { companyId },
            orderBy: { capturedAt: 'desc' },
            take: limit,
        }),
};
