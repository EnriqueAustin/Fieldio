import { describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', () => ({ prisma: {} }));

import { bucketFor, summarizeAging } from '../src/modules/invoices/aging';

const NOW = new Date('2026-12-17T10:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
const cust = (id: string) => ({ id, name: id.toUpperCase(), phone: null, email: null });

describe('aged debtors', () => {
    it('buckets by whole days past due', () => {
        expect(bucketFor(null, NOW)).toBe('current');
        expect(bucketFor(daysAgo(-3), NOW)).toBe('current');
        expect(bucketFor(daysAgo(0.5), NOW)).toBe('current');
        expect(bucketFor(daysAgo(1), NOW)).toBe('d1_30');
        expect(bucketFor(daysAgo(30), NOW)).toBe('d1_30');
        expect(bucketFor(daysAgo(31), NOW)).toBe('d31_60');
        expect(bucketFor(daysAgo(61), NOW)).toBe('d61_90');
        expect(bucketFor(daysAgo(91), NOW)).toBe('d90_plus');
    });

    it('totals per bucket and ranks customers by overdue money', () => {
        const s = summarizeAging(
            [
                { balance: 100, dueDate: daysAgo(-5), customer: cust('a') },
                { balance: 1000, dueDate: null, customer: cust('a') },
                { balance: 250.5, dueDate: daysAgo(45), customer: cust('b') },
                { balance: 80, dueDate: daysAgo(120), customer: cust('c') },
                { balance: 20.25, dueDate: daysAgo(10), customer: cust('c') },
                { balance: 0, dueDate: daysAgo(200), customer: cust('d') },
            ],
            NOW,
        );
        expect(s.totals).toEqual({ current: 1100, d1_30: 20.25, d31_60: 250.5, d61_90: 0, d90_plus: 80 });
        expect(s.counts.current).toBe(2);
        expect(s.total).toBe(1450.75);
        expect(s.overdue).toBe(350.75);
        // b owes 250.50 overdue, c 100.25 overdue, a only current money.
        expect(s.customers.map((c) => c.customer.id)).toEqual(['b', 'c', 'a']);
        expect(s.customers[1]).toMatchObject({ total: 100.25, oldestDays: 120 });
    });
});
