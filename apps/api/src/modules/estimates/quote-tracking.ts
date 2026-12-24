import { prisma } from '@fieldio/database';
import { z } from 'zod';
import { logger } from '../../utils/logger';

export const DECLINE_REASONS = ['TOO_EXPENSIVE', 'CHOSE_SOMEONE_ELSE', 'NOT_NEEDED', 'TIMING', 'OTHER'] as const;

export const declineBodySchema = z
    .object({
        reason: z.enum(DECLINE_REASONS).optional(),
        note: z.string().trim().max(500).optional(),
    })
    .default({});

export const changeRequestSchema = z.object({ note: z.string().trim().min(3, 'Tell us what you would like changed').max(1000) });

/** The customer opened a portal that shows these quotes; count it on the ones still awaiting a reply. */
export async function recordQuoteViews(companyId: string, estimateIds: string[], now = new Date()) {
    if (!estimateIds.length) return;
    const where = { companyId, id: { in: estimateIds }, status: 'SENT' as const };
    try {
        await prisma.estimate.updateMany({ where: { ...where, firstViewedAt: null }, data: { firstViewedAt: now } });
        await prisma.estimate.updateMany({ where, data: { lastViewedAt: now, viewCount: { increment: 1 } } });
    } catch (err) {
        logger.warn({ companyId, err: err instanceof Error ? err.message : String(err) }, 'Could not record quote views');
    }
}
