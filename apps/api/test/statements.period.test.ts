import express, { type Express } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { statementsRouter } from '../src/routes/statements';

function buildApp(): Express {
    const app = express();
    app.use(express.json());
    app.use(deserializeUser);
    app.use('/statements', statementsRouter);
    app.use(errorHandler);
    return app;
}

const app = buildApp();
const COMPANY = 'company_1';
const office = () => authHeader({ role: 'OFFICE' });

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Melrose Arch Gym' }]);
    fakePrisma.invoice.seed([
        // Opening balance: before the period.
        { id: 'i_prior', companyId: COMPANY, jobId: 'j0', status: 'SENT', total: 1000, balance: 1000, createdAt: new Date('2026-11-20T10:00:00Z') },
        { id: 'i_mid', companyId: COMPANY, jobId: 'j1', status: 'SENT', total: 2000, balance: 2000, createdAt: new Date('2026-12-05T10:00:00Z') },
        // Issued late afternoon SAST on the period end date — must be included.
        { id: 'i_end', companyId: COMPANY, jobId: 'j2', status: 'SENT', total: 1418, balance: 1418, createdAt: new Date('2026-12-17T14:30:00Z') },
        // 23:30 SAST on the end date is still that local day.
        { id: 'i_late', companyId: COMPANY, jobId: 'j3', status: 'SENT', total: 100, balance: 100, createdAt: new Date('2026-12-17T21:30:00Z') },
        // Next local day (00:30 SAST on the 18th) — outside.
        { id: 'i_next', companyId: COMPANY, jobId: 'j4', status: 'SENT', total: 999, balance: 999, createdAt: new Date('2026-12-17T22:30:00Z') },
        // Never owed: excluded from the figures.
        { id: 'i_draft', companyId: COMPANY, jobId: 'j5', status: 'DRAFT', total: 500, balance: 500, createdAt: new Date('2026-12-10T10:00:00Z') },
        { id: 'i_void', companyId: COMPANY, jobId: 'j6', status: 'VOID', total: 700, balance: 0, createdAt: new Date('2026-11-10T10:00:00Z') },
    ]);
    fakePrisma.creditNote.seed([
        { id: 'cn_prior', companyId: COMPANY, customerId: 'cust_1', status: 'ISSUED', total: 200, createdAt: new Date('2026-11-25T10:00:00Z') },
    ]);
});

describe('POST /statements/build — period boundaries', () => {
    it('includes invoices issued on periodEnd (whole local day) and excludes drafts/voids', async () => {
        const res = await request(app)
            .post('/statements/build')
            .set('Authorization', office())
            .send({ customerId: 'cust_1', periodStart: '2026-12-01', periodEnd: '2026-12-17' });

        expect(res.status).toBe(201);
        const d = res.body.data;
        expect(d.lines.invoices.map((i: any) => i.id).sort()).toEqual(['i_end', 'i_late', 'i_mid']);
        expect(d.openingBalance).toBe(800);
        expect(d.invoicedTotal).toBe(3518);
        expect(d.closingBalance).toBe(4318);

        const stored = fakePrisma.customerStatement.rows[0];
        expect(new Date(stored.periodEnd).toISOString()).toBe('2026-12-17T21:59:59.999Z');
        expect(new Date(stored.periodStart).toISOString()).toBe('2026-11-30T22:00:00.000Z');
    });

    it('leaves out payments on an invoice that was never sent', async () => {
        const payments = vi.spyOn(fakePrisma.payment, 'findMany');
        await request(app)
            .post('/statements/build')
            .set('Authorization', office())
            .send({ customerId: 'cust_1', periodStart: '2026-12-01', periodEnd: '2026-12-17' });
        expect(payments).toHaveBeenCalledTimes(2);
        for (const [args] of payments.mock.calls) {
            expect(args.where).toMatchObject({
                companyId: COMPANY,
                OR: [{ invoice: { status: { not: 'DRAFT' }, OR: expect.any(Array) } }, { estimate: { customerId: 'cust_1' } }],
            });
        }
        payments.mockRestore();
    });

    it.each([
        [{ customerId: 'cust_1', periodStart: 'not-a-date', periodEnd: '2026-12-17' }],
        [{ customerId: 'cust_1', periodStart: '2026-12-01' }],
        [{ customerId: 'cust_1', periodStart: '2026-02-30', periodEnd: '2026-03-01' }],
        [{ periodStart: '2026-12-01', periodEnd: '2026-12-17' }],
        [{ customerId: 'cust_1', periodStart: '2026-12-18', periodEnd: '2026-12-01' }],
    ])('returns 400 for invalid input %j', async (body) => {
        const res = await request(app).post('/statements/build').set('Authorization', office()).send(body);
        expect(res.status).toBe(400);
        expect(fakePrisma.customerStatement.rows).toHaveLength(0);
    });
});
