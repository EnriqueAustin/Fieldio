import { describe, expect, it } from 'vitest';
import { isQuoteExpired, renewedValidUntil } from '../src/modules/estimates/quote-expiry';

const DAY = 86_400_000;
const now = new Date('2026-12-03T10:00:00Z');

describe('quote expiry rule', () => {
    it('keeps the valid-until day itself valid', () => {
        expect(isQuoteExpired({ status: 'SENT', validUntil: new Date('2026-12-03T00:00:00Z') }, now)).toBe(false);
        expect(isQuoteExpired({ status: 'SENT', validUntil: new Date('2026-12-01T00:00:00Z') }, now)).toBe(true);
    });

    it('only expires sent quotes with a validity date', () => {
        const old = new Date('2026-01-01');
        expect(isQuoteExpired({ status: 'APPROVED', validUntil: old }, now)).toBe(false);
        expect(isQuoteExpired({ status: 'DRAFT', validUntil: old }, now)).toBe(false);
        expect(isQuoteExpired({ status: 'SENT', validUntil: null }, now)).toBe(false);
        expect(isQuoteExpired({ status: 'EXPIRED', validUntil: null }, now)).toBe(true);
    });

    it('renews for the same span the quote originally had, else the company default', () => {
        const sentAt = new Date('2026-11-01T00:00:00Z');
        const validUntil = new Date(sentAt.getTime() + 14 * DAY);
        expect(renewedValidUntil({ status: 'EXPIRED', validUntil, sentAt }, now).getTime()).toBe(now.getTime() + 14 * DAY);
        expect(renewedValidUntil({ status: 'EXPIRED', validUntil: null }, now)).toEqual(new Date('2027-01-02T00:00:00+02:00'));
    });
});
