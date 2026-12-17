import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

const db = vi.hoisted(() => ({
    markupRule: { findFirst: vi.fn(), findMany: vi.fn(), upsert: vi.fn() },
    priceBookItem: { findMany: vi.fn(), update: vi.fn((args: any) => args) },
    $transaction: vi.fn(async (ops: unknown[]) => ops),
}));
vi.mock('@fieldio/database', () => ({ prisma: db }));

import { markupRuleService, priceFromCost } from '../src/modules/markup-rules/markup-rules.service';
import { markupRuleRouter } from '../src/routes/markupRules';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { authHeader } from './helpers/app';

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/markup-rules', markupRuleRouter);
app.use(errorHandler);

beforeEach(() => {
    vi.clearAllMocks();
    db.markupRule.findMany.mockResolvedValue([]);
});

describe('priceFromCost', () => {
    it('applies a percentage or a flat markup, rounded to cents', () => {
        expect(priceFromCost(100, 'PERCENTAGE', 35)).toBe(135);
        expect(priceFromCost(19.99, 'PERCENTAGE', 33)).toBe(26.59);
        expect(priceFromCost(250, 'FLAT', 80)).toBe(330);
    });
});

describe('applyToCategory', () => {
    it('reprices only active items in the category that have a cost', async () => {
        db.markupRule.findFirst.mockResolvedValue({ id: 'r1', companyId: 'co', category: 'Geysers', markupType: 'PERCENTAGE', markupValue: 40 });
        db.priceBookItem.findMany.mockResolvedValue([
            { id: 'a', costPrice: 1000 },
            { id: 'b', costPrice: 2500.5 },
        ]);

        const out = await markupRuleService.applyToCategory('r1', 'co');

        expect(out).toEqual({ updated: 2 });
        expect(db.priceBookItem.findMany.mock.calls[0][0].where).toEqual({
            companyId: 'co',
            active: true,
            category: 'Geysers',
            costPrice: { not: null },
        });
        expect(db.priceBookItem.update.mock.calls.map((c: any[]) => c[0])).toEqual([
            { where: { id: 'a' }, data: { unitPrice: 1400 } },
            { where: { id: 'b' }, data: { unitPrice: 3500.7 } },
        ]);
    });

    it("refuses another company's rule", async () => {
        db.markupRule.findFirst.mockResolvedValue(null);
        await expect(markupRuleService.applyToCategory('r1', 'co')).rejects.toMatchObject({ statusCode: 404 });
        expect(db.priceBookItem.update).not.toHaveBeenCalled();
    });
});

describe('markup rule permissions', () => {
    it('lets office staff read the rules but not change or apply them', async () => {
        const office = authHeader({ role: 'OFFICE' });
        expect((await request(app).get('/markup-rules').set('Authorization', office)).status).toBe(200);
        expect((await request(app).post('/markup-rules').set('Authorization', office).send({ category: 'x', markupValue: 10 })).status).toBe(403);
        expect((await request(app).post('/markup-rules/r1/apply').set('Authorization', office)).status).toBe(403);
    });

    it('keeps technicians out entirely', async () => {
        const res = await request(app).get('/markup-rules').set('Authorization', authHeader({ role: 'TECHNICIAN' }));
        expect(res.status).toBe(403);
    });
});
