import { writableCompany } from '../plans/plan';
import { prisma } from '@fieldio/database';
import { logger } from '../../utils/logger';
import { notificationService } from '../../services/notifications/notification.service';
import { portalService } from '../portal/portal.service';
import { expireStaleQuotes } from './quote-expiry';
import { quoteRef } from '../../utils/doc-numbers';

const FOLLOWUP_INTERVAL_DAYS = [3, 7, 14]; // each followup tier

export const estimateFollowupsService = {
    runSweep: async () => {
        const now = new Date();
        const expired = await expireStaleQuotes(now);
        if (expired) logger.info({ expired }, 'Quotes past their validity marked EXPIRED');
        const candidates = await prisma.estimate.findMany({
            where: {
                status: 'SENT',
                sentAt: { not: null },
                // The next move is the office's, so the customer is not nudged.
                changesRequestedAt: null,
                company: writableCompany(now),
                followupCount: { lt: FOLLOWUP_INTERVAL_DAYS.length },
            },
            include: { customer: true, company: { select: { id: true } } },
            take: 200,
        });

        let sent = 0;
        for (const est of candidates) {
            const daysSinceLast = est.followupLastSentAt
                ? Math.floor((now.getTime() - new Date(est.followupLastSentAt).getTime()) / 86_400_000)
                : Math.floor((now.getTime() - new Date(est.sentAt!).getTime()) / 86_400_000);
            const nextThreshold = FOLLOWUP_INTERVAL_DAYS[est.followupCount];
            if (daysSinceLast < nextThreshold) continue;

            try {
                const { url: viewUrl } = await portalService.generatePortalLink(est.customerId, est.companyId, est.id);
                await notificationService.notifyCustomer(est.customerId, est.companyId, 'ESTIMATE_SENT', {
                    estimateId: est.id,
                    quoteNumber: quoteRef(est),
                    total: Number(est.total),
                    viewUrl,
                    reminder: true,
                });
                await prisma.estimate.update({
                    where: { id: est.id },
                    data: {
                        followupCount: est.followupCount + 1,
                        followupLastSentAt: now,
                    },
                });
                sent++;
            } catch (err) {
                logger.error({ err, estimateId: est.id }, 'Estimate followup failed');
            }
        }
        logger.info({ sent, scanned: candidates.length }, 'Estimate followup sweep complete');
        return { sent, scanned: candidates.length };
    },
};

export const startEstimateFollowupScheduler = () => {
    const interval = 6 * 60 * 60 * 1000; // every 6h
    const run = async () => {
        try { await estimateFollowupsService.runSweep(); }
        catch (err) { logger.error({ err }, 'Estimate followup sweep crashed'); }
    };
    setInterval(run, interval);
    setTimeout(run, 60_000);
};
