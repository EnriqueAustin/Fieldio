import { prisma } from '@fieldio/database';

const DAY_MS = 86_400_000;
// "Valid until 28 Nov" means all of the 28th, in any SA-or-nearby time zone.
const GRACE_MS = DAY_MS;
const DEFAULT_VALIDITY_DAYS = 30;

interface QuoteLike {
    status: string;
    validUntil: Date | null;
    sentAt?: Date | null;
    createdAt?: Date;
}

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

/** New valid-until when an expired quote is re-sent: the same validity span it had. */
export function renewedValidUntil(quote: QuoteLike, now = new Date()): Date {
    const from = quote.sentAt ?? quote.createdAt;
    const span =
        quote.validUntil && from && quote.validUntil.getTime() > from.getTime()
            ? quote.validUntil.getTime() - from.getTime()
            : DEFAULT_VALIDITY_DAYS * DAY_MS;
    return new Date(now.getTime() + span);
}

/** Mark sent quotes past their validity as EXPIRED. Returns how many changed. */
export async function expireStaleQuotes(now = new Date()): Promise<number> {
    const result = await prisma.estimate.updateMany({
        where: { status: 'SENT', validUntil: { lt: new Date(now.getTime() - GRACE_MS) } },
        data: { status: 'EXPIRED' },
    });
    return result.count;
}
