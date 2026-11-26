import { describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { computeJobCosting } from '../src/modules/jobs/jobs.service';

describe('computeJobCosting', () => {
    it('uses material COST (not sell price), labour at hourly cost, and receipts', () => {
        const c = computeJobCosting({
            lineItems: [
                { type: 'MATERIAL', quantity: 2, total: 1000, unitCost: 300 }, // sells 1000, costs 600
                { type: 'LABOR', quantity: 2, total: 900, unitCost: null },
                { type: 'SERVICE', quantity: 1, total: 450, unitCost: null },
            ],
            expenses: [{ amount: 120 }],
            timeEntries: [
                { seconds: 2 * 3600, hourlyCost: 150 }, // R300
                { seconds: 1800, hourlyCost: 200 }, // R100
            ],
        });
        expect(c.totalRevenue).toBe(2350);
        expect(c.materialsCost).toBe(600);
        expect(c.labourHours).toBe(2.5);
        expect(c.labourCost).toBe(400);
        expect(c.totalExpenses).toBe(120);
        expect(c.totalCost).toBe(1120);
        expect(c.margin).toBe(1230);
        expect(c.marginPct).toBe(52.3);
        expect(c.complete).toBe(true);
    });

    it('flags unknown material costs and missing hourly rates instead of guessing', () => {
        const c = computeJobCosting({
            lineItems: [{ type: 'MATERIAL', quantity: 1, total: 500, unitCost: null }],
            expenses: [],
            timeEntries: [{ seconds: 3600, hourlyCost: null }],
        });
        expect(c.materialsCost).toBe(0);
        expect(c.materialsMissingCost).toBe(1);
        expect(c.labourMissingRate).toBe(true);
        expect(c.complete).toBe(false);
    });

    it('has no margin percentage without revenue', () => {
        const c = computeJobCosting({ lineItems: [], expenses: [{ amount: 50 }], timeEntries: [] });
        expect(c.marginPct).toBeNull();
        expect(c.margin).toBe(-50);
    });
});
