import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { emailService, type OwnerMessage } from '../../services/notifications/email.service';
import { logger } from '../../utils/logger';
import { timezoneFromSettings } from '../../utils/timezone';
import { analyticsService } from '../analytics/analytics.service';
import { mergeCompanySettings, normalizeCompanySettings } from '../company/company-settings';
import { buildJobListWhere } from '../jobs/jobs.service';
import { writableCompany } from '../plans/plan';
import { activeOwners, greeting, sendOwnerEmailOnce } from './owner-email';
import { composeWeeklySummary, isSummaryTime, lastFullWeek, type WeekFigures } from './weekly-summary';

const KIND = 'weekly_summary';

const updateSchema = z.object({ enabled: z.boolean().optional(), sendToMe: z.boolean().optional() });

type Company = { id: string; name: string; settings: unknown };

async function weekFigures(companyId: string, now: Date, tz: string): Promise<WeekFigures> {
    const { week, before } = lastFullWeek(now, tz);
    const [summary, previous, notInvoiced] = await Promise.all([
        analyticsService.getPeriodSummary(companyId, week),
        analyticsService.getPeriodSummary(companyId, before),
        // The same filter as the "Ready to invoice" list.
        prisma.job.count({ where: buildJobListWhere(companyId, { status: 'TO_INVOICE' }) }),
    ]);
    return {
        moneyIn: summary.cashCollected,
        moneyInBefore: previous.cashCollected,
        unpaid: summary.outstanding,
        jobsDone: summary.jobsCompleted,
        notInvoiced,
    };
}

async function composeFor(company: Company, now: Date): Promise<OwnerMessage | null> {
    const tz = timezoneFromSettings(company.settings);
    const { currency } = normalizeCompanySettings(company.settings).regional;
    return composeWeeklySummary(await weekFigures(company.id, now, tz), { name: company.name, tz, currency }, lastFullWeek(now, tz).week);
}

const addressedTo = (firstName: string | null, message: OwnerMessage): OwnerMessage => ({
    ...message,
    paragraphs: [greeting(firstName), ...message.paragraphs],
});

export const weeklySummaryService = {
    getPreferences: async (companyId: string, userId: string) => {
        const [company, user] = await Promise.all([
            prisma.company.findUnique({ where: { id: companyId }, select: { settings: true } }),
            prisma.user.findFirst({ where: { id: userId, companyId }, select: { email: true, weeklySummaryEmail: true } }),
        ]);
        return {
            enabled: normalizeCompanySettings(company?.settings).ownerSummary.enabled,
            sendToMe: user?.weeklySummaryEmail ?? true,
            email: user?.email ?? null,
        };
    },

    updatePreferences: async (companyId: string, userId: string, raw: unknown) => {
        const { enabled, sendToMe } = updateSchema.parse(raw);
        if (enabled !== undefined) {
            const company = await prisma.company.findUnique({ where: { id: companyId }, select: { settings: true } });
            await prisma.company.update({
                where: { id: companyId },
                data: { settings: mergeCompanySettings(company?.settings, { ownerSummary: { enabled } }) as any },
            });
        }
        if (sendToMe !== undefined) {
            await prisma.user.updateMany({ where: { id: userId, companyId }, data: { weeklySummaryEmail: sendToMe } });
        }
        return weeklySummaryService.getPreferences(companyId, userId);
    },

    /** Last week's email to the owner who asked, whether or not the Monday email is on. */
    sendPreview: async (companyId: string, userId: string, now = new Date()) => {
        const [company, user] = await Promise.all([
            prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, settings: true } }),
            prisma.user.findFirst({ where: { id: userId, companyId, role: 'ADMIN' }, select: { email: true, firstName: true } }),
        ]);
        if (!company || !user?.email) throw new AppError('Add an email address to your own profile first', StatusCodes.BAD_REQUEST);
        const message = await composeFor(company, now);
        if (!message) return { sent: false as const, reason: 'Nothing happened last week and nobody owes you, so there is no email to send.' };
        const { ok } = await emailService.sendToOwner(
            user.email,
            addressedTo(user.firstName, { ...message, subject: `Preview: ${message.subject}` }),
            `${KIND}_preview`,
            companyId,
        );
        if (!ok) throw new AppError('The preview could not be sent. Try again later.', StatusCodes.BAD_GATEWAY);
        return { sent: true as const, email: user.email };
    },

    runSweep: async (now = new Date()) => {
        const companies = await prisma.company.findMany({
            where: { ...writableCompany(now), settings: { path: ['ownerSummary', 'enabled'], equals: true } },
            select: { id: true, name: true, settings: true },
        });
        let sent = 0;
        for (const company of companies) {
            const tz = timezoneFromSettings(company.settings);
            if (!isSummaryTime(now, tz)) continue;
            const { key } = lastFullWeek(now, tz);
            let message: Promise<OwnerMessage | null> | undefined;
            for (const owner of await activeOwners(company.id)) {
                if (!owner.email || !owner.weeklySummaryEmail) continue;
                try {
                    const delivered = await sendOwnerEmailOnce({ id: owner.id, email: owner.email, companyId: company.id }, KIND, key, async () => {
                        const shared = await (message ??= composeFor(company, now));
                        return shared && addressedTo(owner.firstName, shared);
                    });
                    if (delivered) sent++;
                } catch (err) {
                    logger.warn({ companyId: company.id, userId: owner.id, err: (err as Error).message }, 'Weekly summary failed');
                }
            }
        }
        if (sent > 0) logger.info({ sent }, 'Weekly summaries sent');
        return { sent };
    },
};

export const startWeeklySummaryScheduler = () => {
    const run = async () => {
        try { await weeklySummaryService.runSweep(); }
        catch (err: any) { logger.error({ err: err.message }, 'Weekly summary sweep crashed'); }
    };
    setInterval(run, 15 * 60 * 1000);
    setTimeout(run, 100_000);
};
