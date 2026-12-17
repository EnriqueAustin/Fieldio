import { describe, expect, it, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({
    invoice: { findMany: vi.fn() },
    job: { groupBy: vi.fn() },
}));
vi.mock('@fieldio/database', () => ({ prisma: db }));

import { listMoneyAndActivity } from '../src/modules/customers/customers.service';

const NOW = new Date('2026-12-17T10:00:00Z');

beforeEach(() => {
    db.invoice.findMany.mockReset();
    db.job.groupBy.mockReset();
});

describe('customer list balances', () => {
    it('sums balance owed per customer and splits out the overdue part', async () => {
        db.invoice.findMany.mockResolvedValue([
            { balance: 1000, dueDate: new Date('2026-12-01'), job: { customerId: 'a' } },
            { balance: 250, dueDate: new Date('2026-12-30'), job: { customerId: 'a' } },
            { balance: 400, dueDate: null, job: { customerId: 'b' } },
        ]);
        db.job.groupBy.mockResolvedValue([
            { customerId: 'a', _max: { scheduledStart: new Date('2026-12-10'), createdAt: new Date('2026-11-01') } },
            { customerId: 'b', _max: { scheduledStart: null, createdAt: new Date('2026-10-05') } },
        ]);

        const out = await listMoneyAndActivity('co', ['a', 'b', 'c'], NOW);

        expect(out.get('a')).toEqual({ outstanding: 1250, overdue: 1000, lastJobAt: new Date('2026-12-10') });
        // No due date: owed, but not overdue. Unscheduled: falls back to when the job was logged.
        expect(out.get('b')).toEqual({ outstanding: 400, overdue: 0, lastJobAt: new Date('2026-10-05') });
        expect(out.get('c')).toEqual({ outstanding: 0, overdue: 0, lastJobAt: null });
    });

    it('only counts issued, unsettled invoices in this company', async () => {
        db.invoice.findMany.mockResolvedValue([]);
        db.job.groupBy.mockResolvedValue([]);
        await listMoneyAndActivity('co', ['a'], NOW);
        const where = db.invoice.findMany.mock.calls[0][0].where;
        expect(where.companyId).toBe('co');
        expect(where.deletedAt).toBeNull();
        expect(where.status.in.sort()).toEqual(['OVERDUE', 'PARTIAL', 'SENT']);
    });

    it('skips the queries for an empty page', async () => {
        const out = await listMoneyAndActivity('co', [], NOW);
        expect(out.size).toBe(0);
        expect(db.invoice.findMany).not.toHaveBeenCalled();
    });
});
