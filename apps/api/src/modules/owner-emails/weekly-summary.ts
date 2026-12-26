import type { OwnerMessage } from '../../services/notifications/email.service';
import { moneyFormatter } from '../../services/notifications/notification.service';
import { endOfWeekInTimeZone, formatInTimeZone, startOfWeekInTimeZone, zonedParts } from '../../utils/timezone';

const SEND_FROM_HOUR = 7;
const SEND_UNTIL_HOUR = 12;

export interface WeekFigures {
    moneyIn: number;
    moneyInBefore: number;
    unpaid: { amount: number; count: number; overdueAmount: number; overdueCount: number };
    jobsDone: number;
    notInvoiced: number;
}

/** Monday 07:00 to noon in the company's zone: late enough after an outage is better than on Tuesday. */
export const isSummaryTime = (now: Date, tz: string): boolean => {
    const { weekday, hour } = zonedParts(now, tz);
    return weekday === 1 && hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR;
};

/** The last full Monday-to-Sunday week, and the one before it. */
export const lastFullWeek = (now: Date, tz: string) => {
    const weekBefore = (instant: Date) => {
        const inside = new Date(startOfWeekInTimeZone(instant, tz).getTime() - 1);
        return { from: startOfWeekInTimeZone(inside, tz), to: endOfWeekInTimeZone(inside, tz) };
    };
    const week = weekBefore(now);
    const { year, month, day } = zonedParts(week.from, tz);
    const pad = (n: number) => String(n).padStart(2, '0');
    return { week, before: weekBefore(week.from), key: `${year}-${pad(month)}-${pad(day)}` };
};

const weekText = ({ from, to }: { from: Date; to: Date }, tz: string) => {
    const dayMonth = (d: Date) => formatInTimeZone(d, tz, { day: 'numeric', month: 'long' });
    const sameMonth = zonedParts(from, tz).month === zonedParts(to, tz).month;
    return `${sameMonth ? zonedParts(from, tz).day : dayMonth(from)} to ${dayMonth(to)}`;
};

const invoices = (n: number) => `${n} invoice${n === 1 ? '' : 's'}`;

/** Null when the week was quiet and nobody owes anything. The greeting is added per owner. */
export function composeWeeklySummary(
    figures: WeekFigures,
    company: { name: string; tz: string; currency: string },
    week: { from: Date; to: Date },
): OwnerMessage | null {
    const format = moneyFormatter(company.currency);
    // "R -500,00", not "-R 500,00".
    const money = (n: number) => (n < 0 ? format(-n).replace(/\d/, '-$&') : format(n));
    const { moneyIn, moneyInBefore, unpaid, jobsDone, notInvoiced } = figures;
    const quiet = moneyIn === 0 && jobsDone === 0;
    if (quiet && unpaid.count === 0) return null;

    const before = moneyInBefore !== 0 ? ` (the week before: ${money(moneyInBefore)})` : '';
    const lines: OwnerMessage['paragraphs'][number] = [];
    if (!quiet) lines.push({ label: 'Money in:', text: `${money(moneyIn)}${moneyIn < 0 ? ' after refunds' : ''}${before}` });
    lines.push({
        label: 'Unpaid invoices:',
        text: unpaid.count > 0 ? `${money(unpaid.amount)} on ${invoices(unpaid.count)}` : 'none. Everyone has paid.',
    });
    if (unpaid.overdueCount > 0) {
        lines.push({ label: 'Overdue:', text: `${money(unpaid.overdueAmount)} on ${invoices(unpaid.overdueCount)}` });
    }
    if (!quiet) lines.push({ label: 'Jobs done:', text: String(jobsDone) });

    return {
        subject: `Your week at ${company.name}: ${money(moneyIn)} in${unpaid.overdueCount > 0 ? `, ${money(unpaid.overdueAmount)} overdue` : ''}`,
        title: 'Your week',
        paragraphs: [
            [{ text: `Here is your week, ${weekText(week, company.tz)}.` }],
            ...(quiet ? [[{ text: 'It was a quiet week: no payments and no finished jobs.' }]] : []),
            lines,
            ...(notInvoiced > 0
                ? [[{ text: notInvoiced === 1 ? '1 finished job still needs an invoice.' : `${notInvoiced} finished jobs still need an invoice.` }]]
                : []),
        ],
        ...(unpaid.count > 0 ? { button: { label: 'See who owes you', path: '/statements' } } : {}),
        footnote: `You get this every Monday because you own ${company.name} on Fieldio. Turn it off in Settings, under Notifications.`,
    };
}
