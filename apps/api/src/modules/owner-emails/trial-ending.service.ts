import { prisma } from '@fieldio/database';
import { config } from '../../config/env';
import type { OwnerMessage } from '../../services/notifications/email.service';
import { logger } from '../../utils/logger';
import { formatInTimeZone, timezoneFromSettings, zonedParts } from '../../utils/timezone';
import { activeOwners, greeting, sendOwnerEmailOnce } from './owner-email';

const SEND_FROM_HOUR = 8;
const SEND_UNTIL_HOUR = 18;
const NOTICE_DAYS = [3, 0] as const;
type NoticeDays = (typeof NOTICE_DAYS)[number];

const localDay = (date: Date, tz: string) => {
    const { year, month, day } = zonedParts(date, tz);
    return Date.UTC(year, month - 1, day);
};

/** Which notice is due now, by calendar days left in the company's zone; null for none. */
export function noticeDue(trialEndsAt: Date, now: Date, tz: string): NoticeDays | null {
    const { hour } = zonedParts(now, tz);
    if (trialEndsAt <= now || hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) return null;
    const daysLeft = (localDay(trialEndsAt, tz) - localDay(now, tz)) / 86_400_000;
    return NOTICE_DAYS.find((d) => d === daysLeft) ?? null;
}

export function composeTrialEnding(
    daysLeft: NoticeDays,
    company: { name: string; tz: string; trialEndsAt: Date },
    contact: { email?: string; phone?: string },
    firstName: string | null,
): OwnerMessage {
    // Formatted in two parts: together, en-ZA writes "Tuesday, 05 January".
    const part = (opts: Intl.DateTimeFormatOptions) => formatInTimeZone(company.trialEndsAt, company.tz, opts);
    const lastDay = `${part({ weekday: 'long' })} ${part({ day: 'numeric', month: 'long' })}`;
    const ways = [contact.email && `email ${contact.email}`, contact.phone && `call ${contact.phone}`].filter(Boolean).join(' or ');
    const today = daysLeft === 0;
    return {
        subject: today ? 'Your Fieldio trial ends today' : `Your Fieldio trial ends on ${lastDay}`,
        title: today ? 'Your trial ends today' : `Your trial ends in ${daysLeft} days`,
        paragraphs: [
            greeting(firstName),
            [{ text: today ? `Today is the last day of the Fieldio trial for ${company.name}.` : `The Fieldio trial for ${company.name} ends on ${lastDay}. You can use everything until the end of that day.` }],
            [{ text: `To carry on, ${ways || 'contact Fieldio'} and tell us which plan you want.` }],
            [{ text: `If you don't choose a plan, your account becomes read-only${today ? ' tomorrow' : ''}. You can still see everything and nothing is deleted, but you and your team can't add or change anything. Automatic messages to your customers and online bookings stop too. Your customers can still see and pay their invoices.` }],
        ],
        button: { label: 'See your plan', path: '/settings/company' },
        footnote: `You get this because you own ${company.name} on Fieldio.`,
    };
}

export const trialEndingService = {
    runSweep: async (now = new Date()) => {
        if (!config.TRIAL_ENDING_EMAILS) return { sent: 0 };
        const companies = await prisma.company.findMany({
            where: { billingStatus: 'TRIAL', trialEndsAt: { gt: now, lt: new Date(now.getTime() + 5 * 86_400_000) } },
            select: { id: true, name: true, settings: true, trialEndsAt: true },
        });
        let sent = 0;
        for (const { id, name, settings, trialEndsAt } of companies) {
            if (!trialEndsAt) continue;
            const tz = timezoneFromSettings(settings);
            const daysLeft = noticeDue(trialEndsAt, now, tz);
            if (daysLeft === null) continue;
            // Keyed on the end date, so an extended trial gets its own notices.
            const period = new Date(localDay(trialEndsAt, tz)).toISOString().slice(0, 10);
            const contact = { email: config.FIELDIO_CONTACT_EMAIL, phone: config.FIELDIO_CONTACT_PHONE };
            for (const owner of await activeOwners(id)) {
                if (!owner.email) continue;
                try {
                    const delivered = await sendOwnerEmailOnce(
                        { id: owner.id, email: owner.email, companyId: id },
                        daysLeft === 0 ? 'trial_last_day' : 'trial_ending_soon',
                        period,
                        async () => composeTrialEnding(daysLeft, { name, tz, trialEndsAt }, contact, owner.firstName),
                    );
                    if (delivered) sent++;
                } catch (err) {
                    logger.warn({ companyId: id, userId: owner.id, err: (err as Error).message }, 'Trial-ending notice failed');
                }
            }
        }
        if (sent > 0) logger.info({ sent }, 'Trial-ending notices sent');
        return { sent };
    },
};

export const startTrialEndingScheduler = () => {
    if (!config.TRIAL_ENDING_EMAILS) return;
    const run = async () => {
        try { await trialEndingService.runSweep(); }
        catch (err: any) { logger.error({ err: err.message }, 'Trial-ending sweep crashed'); }
    };
    setInterval(run, 15 * 60 * 1000);
    setTimeout(run, 110_000);
};
