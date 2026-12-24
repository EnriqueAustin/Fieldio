import express from 'express';
import PDFDocument from 'pdfkit';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { paymentsRouter } from '../src/routes/payments';
import { statementsRouter } from '../src/routes/statements';
import { paymentsService } from '../src/modules/payments/payments.service';

const app = buildTestApp();
const money = express();
money.use(express.json(), deserializeUser);
money.use('/payments', paymentsRouter);
money.use('/statements', statementsRouter);
money.use(errorHandler);

const COMPANY = 'company_1';
const office = () => authHeader({ role: 'OFFICE', companyId: COMPANY });
// 14 January, 08:04 in Johannesburg.
const NOW = new Date('2027-01-14T06:04:00Z');

const record = (body: object = {}) =>
    request(money).post('/payments/invoices/inv_1/record').set('Authorization', office()).send({ amount: 500, method: 'EFT', ...body });
const get = (server: express.Express, url: string) => request(server).get(url).set('Authorization', office());
const receipts = async (day: string) => (await get(app, `/finance/export/sage/payments?from=${day}&to=${day}`)).text.split('\n').slice(1);

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    fakePrisma.$reset();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu', settings: { regional: { timezone: 'Africa/Johannesburg' } } }]);
    fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Greendale' }]);
    fakePrisma.invoice.seed([{
        id: 'inv_1', companyId: COMPANY, jobId: null, invoiceNumber: 'INV-00001', status: 'SENT', publicToken: 'tok',
        subtotal: 1000, tax: 150, total: 1150, balance: 1150, paidAt: null, createdAt: new Date('2027-01-13T10:00:00Z'),
    }]);
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('"Date received" decides when a payment counts', () => {
    it('is used by Sage, cash collected and the invoice', async () => {
        expect((await record({ amount: 1150, paidAt: '2027-01-13' })).status).toBe(201);

        expect(await receipts('2027-01-13')).toEqual([expect.stringMatching(/^RECEIPT,2027-01-13,.*1150\.00$/)]);
        expect(await receipts('2027-01-14')).toEqual([]);

        const cash = async (day: string) =>
            (await get(app, `/analytics/period-summary?from=${day}&to=${day}`)).body.data.summary.cashCollected;
        expect(await cash('2027-01-13')).toBe(1150);
        expect(await cash('2027-01-14')).toBe(0);
        expect(fakePrisma.invoice.rows[0].paidAt).toEqual(new Date('2027-01-12T22:00:00Z'));
    });

    it('is the date on the statement, listed after the invoice of the same day', async () => {
        await record({ paidAt: '2027-01-13' });
        const build = (periodStart: string, periodEnd: string) =>
            request(money).post('/statements/build').set('Authorization', office()).send({ customerId: 'cust_1', periodStart, periodEnd });

        const day = (await build('2027-01-13', '2027-01-13')).body.data;
        expect(day.lines.payments).toHaveLength(1);
        expect(day.paymentsTotal).toBe(500);
        const next = (await build('2027-01-14', '2027-01-14')).body.data;
        expect(next.lines.payments).toHaveLength(0);
        expect(next.openingBalance).toBe(650);

        const statement = fakePrisma.customerStatement.rows[0];
        statement.customer = { id: 'cust_1', name: 'Greendale' };
        const text = vi.spyOn(PDFDocument.prototype, 'text');
        await get(money, `/statements/${statement.id}/pdf`);
        const printed = text.mock.calls.map((c) => String(c[0]));
        expect(printed.indexOf('Invoice INV-00001')).toBeGreaterThan(-1);
        expect(printed.indexOf('Payment received (eft)')).toBeGreaterThan(printed.indexOf('Invoice INV-00001'));
    });

    it('is the date the customer sees on the pay page', async () => {
        await record({ paidAt: '2027-01-13' });
        fakePrisma.invoice.rows[0].payments = fakePrisma.payment.rows;
        const res = await request(app).get('/public/payments/invoices/tok');
        expect(res.body.data.invoice.payments[0].date).toBe('2027-01-12T22:00:00.000Z');
    });

    it("keeps the time for today's payments and for ones with no date", async () => {
        await record({ paidAt: '2027-01-14' });
        await record({ amount: 100 });
        expect(fakePrisma.payment.rows.map((p: any) => p.paidAt)).toEqual([NOW, NOW]);
    });

    it('refuses a future or impossible date and records nothing', async () => {
        for (const paidAt of ['2027-01-15', '2072-01-13', '2027-02-31', 'yesterday']) {
            expect((await record({ paidAt })).status).toBe(400);
        }
        expect(fakePrisma.payment.rows).toHaveLength(0);
    });

    it('takes the bank date from an imported statement line', async () => {
        const res = await request(app).post('/finance/payments/bulk-record').set('Authorization', office())
            .send({ matches: [{ invoiceId: 'inv_1', amount: 1150, date: '2027-01-12' }] });
        expect(res.body.data.recorded).toBe(1);
        expect(fakePrisma.payment.rows[0].paidAt).toEqual(new Date('2027-01-11T22:00:00Z'));
    });

    it('dates an online payment when it clears, not when the checkout was opened', async () => {
        fakePrisma.payment.seed([{ id: 'pend', companyId: COMPANY, invoiceId: 'inv_1', status: 'PENDING', method: 'PAYFAST', createdAt: new Date('2027-01-10T08:00:00Z') }]);
        await paymentsService._recordPayment({ invoiceId: 'inv_1', amount: 1150, paymentIntentId: 'pf_1', method: 'PAYFAST', pendingPaymentId: 'pend' });
        expect(fakePrisma.payment.rows[0].paidAt).toEqual(NOW);
    });
});

describe('early-morning work keeps its local date', () => {
    it('exports cash taken at 00:30 on the 15th as the 15th', async () => {
        vi.setSystemTime(new Date('2027-01-14T22:30:00Z'));
        await record({ method: 'CASH' });
        expect(await receipts('2027-01-15')).toEqual([expect.stringMatching(/^RECEIPT,2027-01-15,/)]);
    });

    it('dates Sage invoices by the local day', async () => {
        fakePrisma.invoice.rows[0].createdAt = new Date('2027-01-31T22:30:00Z');
        const res = await get(app, '/finance/export/sage/invoices?from=2027-02-01&to=2027-02-28');
        expect(res.text.split('\n')[1].split(',')[2]).toBe('2027-02-01');
    });

    it('puts a call-out from 00:30 on that day in the timesheet', async () => {
        fakePrisma.job.seed([{
            id: 'j1', companyId: COMPANY, title: 'Burst pipe', techId: 't1', status: 'COMPLETED', customer: { name: 'Greendale' },
            tech: { id: 't1', firstName: 'Sipho', lastName: null, email: null },
            actualStart: new Date('2027-01-14T22:30:00Z'), actualEnd: new Date('2027-01-14T23:30:00Z'),
        }]);
        const res = await get(app, '/analytics/timesheet?from=2027-01-15&to=2027-01-15');
        expect(res.body.data.report.technicians[0].entries[0].date).toBe('2027-01-15');
    });
});

it('still flags a backdated payment recorded after the invoice went to Sage', async () => {
    Object.assign(fakePrisma.invoice.rows[0], { exportedAt: new Date('2027-01-14T05:00:00Z'), updatedAt: new Date('2027-01-14T05:00:00Z') });
    await record({ amount: 1150, paidAt: '2027-01-13' });
    fakePrisma.payment.rows[0].createdAt = NOW;
    const res = await get(app, '/finance/export/sage/reconciliation');
    expect(res.body.data.summary.paidAfterExport).toBe(1);
});
