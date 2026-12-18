import { prisma } from '@fieldio/database';

const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);
const START_WORDS = new Set(['START', 'UNSTOP']);

export type OptKeyword = 'STOP' | 'START';

/** The whole message must be the keyword, so "please cancel my booking" is not an opt-out. */
export const parseOptKeyword = (body: unknown): OptKeyword | null => {
    if (typeof body !== 'string') return null;
    const word = body.trim().replace(/[.!]+$/, '').toUpperCase();
    if (STOP_WORDS.has(word)) return 'STOP';
    if (START_WORDS.has(word)) return 'START';
    return null;
};

const digits = (p: string) => p.replace(/^whatsapp:/, '').replace(/[^0-9]/g, '');

// Last 9 digits, so +27 82 123 4567 and 082-123-4567 are the same number.
export const samePhone = (a: string | null | undefined, b: string | null | undefined) => {
    const x = digits(a ?? '');
    const y = digits(b ?? '');
    return x.length >= 9 && y.length >= 9 && x.slice(-9) === y.slice(-9);
};

// The last 4 digits are contiguous in every stored format; used to narrow the scan.
const lastFour = (phone: string) => digits(phone).slice(-4);

/** Has any customer of this company with this number replied STOP? */
export const isPhoneOptedOut = async (companyId: string | undefined, phone: string): Promise<boolean> => {
    if (!companyId || digits(phone).length < 9) return false;
    const rows = await prisma.customer.findMany({
        where: { companyId, messagingOptOutAt: { not: null }, phone: { contains: lastFour(phone) } },
        select: { phone: true, messagingOptOutAt: true },
    });
    return rows.some((c) => !!c.messagingOptOutAt && samePhone(c.phone, phone));
};

/**
 * Opts every customer of the company with this number out (or back in).
 * Returns how many customers changed, so a retried webhook is a no-op.
 */
export const setPhoneOptOut = async (companyId: string, phone: string, optOut: boolean): Promise<number> => {
    if (digits(phone).length < 9) return 0;
    const rows = await prisma.customer.findMany({
        where: { companyId, phone: { contains: lastFour(phone) } },
        select: { id: true, phone: true, messagingOptOutAt: true },
    });
    const ids = rows
        .filter((c) => samePhone(c.phone, phone) && !!c.messagingOptOutAt !== optOut)
        .map((c) => c.id);
    if (ids.length === 0) return 0;
    await prisma.customer.updateMany({
        where: { companyId, id: { in: ids } },
        data: { messagingOptOutAt: optOut ? new Date() : null },
    });
    return ids.length;
};

export const OPT_OUT_FOOTER = 'Reply STOP to opt out.';

export const optOutConfirmation = (keyword: OptKeyword, companyName: string) =>
    keyword === 'STOP'
        ? `You will no longer receive SMS or WhatsApp messages from ${companyName}. Reply START to receive them again.`
        : `You will receive SMS and WhatsApp messages from ${companyName} again. ${OPT_OUT_FOOTER}`;
