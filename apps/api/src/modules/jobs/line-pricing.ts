import { prisma } from '@fieldio/database';

// JobLineItem has no "needs pricing" column, so a tech's free-text line is
// flagged with an audit entry and cleared by a later LINE_ITEM_PRICED entry.
export const LINE_ITEM_NEEDS_PRICING = 'LINE_ITEM_NEEDS_PRICING';
export const LINE_ITEM_PRICED = 'LINE_ITEM_PRICED';

/** Ids of a job's tech-added free-text lines that the office has not priced yet. */
export async function unpricedLineItemIds(companyId: string, jobId: string): Promise<Set<string>> {
    const entries = await prisma.auditLog.findMany({
        where: { companyId, entityType: 'JOB', entityId: jobId, action: { in: [LINE_ITEM_NEEDS_PRICING, LINE_ITEM_PRICED] } },
        select: { action: true, metadata: true },
    });
    const flagged = new Set<string>();
    const priced = new Set<string>();
    for (const e of entries) {
        const id = (e.metadata as Record<string, unknown> | null)?.lineItemId;
        if (typeof id !== 'string') continue;
        (e.action === LINE_ITEM_PRICED ? priced : flagged).add(id);
    }
    return new Set([...flagged].filter((id) => !priced.has(id)));
}
