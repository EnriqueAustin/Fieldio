import { prisma } from '@fieldio/database';
import { normalizeCompanySettings } from '../company/company-settings';
import { startOfDayInTimeZone, timezoneFromSettings } from '../../utils/timezone';

const DAY_MS = 86_400_000;
// "Valid until 28 Nov" means all of the 28th, in any SA-or-nearby time zone.
const GRACE_MS = DAY_MS;

interface QuoteLike {
    status: string;
    validUntil: Date | null;
    sentAt?: Date | null;
    createdAt?: Date;
}

/** The date a new quote gets when the office doesn't choose one. */
export const defaultValidUntil = (settings: unknown, now = new Date()): Date =>
    startOfDayInTimeZone(now, timezoneFromSettings(settings), normalizeCompanySettings(settings).quoting.validityDays);

/** The same, for callers that haven't loaded the company. */
export async function companyValidUntil(companyId: string): Promise<Date> {
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { settings: true } });
    return defaultValidUntil(company?.settings);
}

/** The first moment a quote can no longer be accepted; null when it never runs out. */
export const quoteEndsAt = (validUntil: Date | null): Date | null =>
    validUntil ? new Date(validUntil.getTime() + GRACE_MS) : null;

/** A sent quote past its valid-until date can't be accepted at those prices. */
export function isQuoteExpired(quote: QuoteLike, now = new Date()): boolean {
    if (quote.status === 'EXPIRED') return true;
    if (quote.status !== 'SENT' || !quote.validUntil) return false;
    return now.getTime() > quote.validUntil.getTime() + GRACE_MS;
}

export function expiredMessage(quote: QuoteLike): string {
    const date = quote.validUntil
        ? quote.validUntil.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Johannesburg' })
        : null;
    return `This quote expired${date ? ` on ${date}` : ''}. Check the prices and re-send it to renew it.`;
}

/** New valid-until when a lapsed quote goes out: the same validity span it had, else the company's own. */
export function renewedValidUntil(quote: QuoteLike, now = new Date(), settings: unknown = {}): Date {
    const from = quote.sentAt ?? quote.createdAt;
    if (quote.validUntil && from && quote.validUntil.getTime() > from.getTime()) {
        return new Date(now.getTime() + quote.validUntil.getTime() - from.getTime());
    }
    return defaultValidUntil(settings, now);
}

/** Mark sent quotes past their validity as EXPIRED. Returns how many changed. */
export async function expireStaleQuotes(now = new Date()): Promise<number> {
    const result = await prisma.estimate.updateMany({
        where: { status: 'SENT', validUntil: { lt: new Date(now.getTime() - GRACE_MS) } },
        data: { status: 'EXPIRED' },
    });
    return result.count;
}
