import { prisma } from '@fieldio/database';

// Mirrors the note action written by jobsService.addNote.
const JOB_NOTE_ACTION = 'JOB_NOTE_ADDED';
const LOOKBACK_MS = 90 * 24 * 60 * 60_000;
const MAX_NOTES = 200;

export interface OpenQuoteRequest {
    jobId: string;
    jobTitle: string;
    customerName: string;
    message: string;
    requestedAt: Date;
    requestedBy: string;
}

/**
 * Jobs where a technician asked the office for a quote and no quote has been
 * raised since, either from the job or for the same customer. Newest request per job; most recent first.
 */
export async function listOpenQuoteRequests(companyId: string, jobId?: string): Promise<OpenQuoteRequest[]> {
    const notes = await prisma.auditLog.findMany({
        where: {
            companyId,
            action: JOB_NOTE_ACTION,
            entityType: 'JOB',
            ...(jobId ? { entityId: jobId } : {}),
            createdAt: { gte: new Date(Date.now() - LOOKBACK_MS) },
            metadata: { path: ['kind'], equals: 'quote_request' },
        },
        orderBy: { createdAt: 'desc' },
        take: MAX_NOTES,
        include: { user: { select: { firstName: true, lastName: true, email: true } } },
    });
    const requests = notes;
    if (requests.length === 0) return [];

    const jobs = await prisma.job.findMany({
        where: {
            companyId,
            deletedAt: null,
            id: { in: [...new Set(requests.map((r) => r.entityId))] },
            status: { not: 'CANCELED' },
        },
        select: { id: true, title: true, customerId: true, customer: { select: { name: true } } },
    });
    const byId = new Map(jobs.map((j) => [j.id, j]));
    const oldest = requests.reduce((min, r) => (r.createdAt < min ? r.createdAt : min), requests[0].createdAt);
    // Office quotes aren't linked to a job, so a quote for the same customer after the request closes it;
    // field quotes carry sourceJobId on their items.
    const laterQuotes = await prisma.estimate.findMany({
        where: {
            companyId,
            createdAt: { gte: oldest },
            customerId: { in: [...new Set(jobs.map((j) => j.customerId).filter(Boolean) as string[])] },
        },
        select: { customerId: true, createdAt: true, items: true },
    });
    const answered = (job: { id: string; customerId: string | null }, requestedAt: Date) =>
        laterQuotes.some(
            (q) =>
                q.createdAt >= requestedAt &&
                (q.customerId === job.customerId ||
                    (Array.isArray(q.items) && q.items.some((i: any) => i?.sourceJobId === job.id))),
        );

    const seen = new Set<string>();
    const out: OpenQuoteRequest[] = [];
    for (const r of requests) {
        const job = byId.get(r.entityId);
        if (!job || seen.has(job.id)) continue;
        seen.add(job.id);
        if (answered(job, r.createdAt)) continue;
        out.push({
            jobId: job.id,
            jobTitle: job.title,
            customerName: job.customer?.name ?? '',
            message: String((r.metadata as { message?: string } | null)?.message ?? ''),
            requestedAt: r.createdAt,
            requestedBy: [r.user?.firstName, r.user?.lastName].filter(Boolean).join(' ') || (r.user?.email ?? ''),
        });
    }
    return out;
}
