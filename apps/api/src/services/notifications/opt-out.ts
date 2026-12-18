import { prisma } from '@fieldio/database';

// No CANCEL/END/QUIT: reminders invite replies, and "Cancel" there means the booking.
const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE']);
const START_WORDS = new Set(['START', 'UNSTOP']);

export type OptKeyword = 'STOP' | 'START';

/** The whole message must be the keyword, so "please stop by at 3" is not an opt-out. */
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

// Narrows the scan in SQL; the last 2 digits stay contiguous even in "082 123 45 67".
const lastTwo = (phone: string) => digits(phone).slice(-2);

/** Has any customer of this company with this number replied STOP? */
export const isPhoneOptedOut = async (companyId: string | undefined, phone: string): Promise<boolean> => {
    if (!companyId || digits(phone).length < 9) return false;
    const rows = await prisma.customer.findMany({
        where: { companyId, messagingOptOutAt: { not: null }, phone: { contains: lastTwo(phone) } },
        select: { phone: true, messagingOptOutAt: true },
    });
    return rows.some((c) => !!c.messagingOptOutAt && samePhone(c.phone, phone));
};

/**
 * Opts every customer with this number out (or back in): within one company, or
 * across all companies when `companyId` is null (the shared platform number).
 * Returns the companies where a customer changed, so a retried webhook is a no-op.
 */
export const setPhoneOptOut = async (companyId: string | null, phone: string, optOut: boolean): Promise<string[]> => {
    if (digits(phone).length < 9) return [];
    const rows = await prisma.customer.findMany({
        where: { ...(companyId ? { companyId } : {}), phone: { contains: lastTwo(phone) } },
        select: { id: true, companyId: true, phone: true, messagingOptOutAt: true },
    });
    const changed = rows.filter(
        (c) => (!companyId || c.companyId === companyId) && samePhone(c.phone, phone) && !!c.messagingOptOutAt !== optOut
    );
    if (changed.length === 0) return [];
    await prisma.customer.updateMany({
        where: { id: { in: changed.map((c) => c.id) } },
        data: { messagingOptOutAt: optOut ? new Date() : null },
    });
    return [...new Set(changed.map((c) => c.companyId))];
};

export const OPT_OUT_FOOTER = 'Reply STOP to opt out.';

export const optOutConfirmation = (keyword: OptKeyword, companyName: string) =>
    keyword === 'STOP'
        ? `You will no longer receive SMS or WhatsApp messages from ${companyName}. Reply START to receive them again.`
        : `You will receive SMS and WhatsApp messages from ${companyName} again. ${OPT_OUT_FOOTER}`;
