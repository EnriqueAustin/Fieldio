import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';

const app = buildTestApp();
const COMPANY = 'company_1';
const get = async (path: string) =>
    (await request(app).get(`/analytics/${path}`).set('Authorization', authHeader({ role: 'ADMIN', companyId: COMPANY }))).body.data;
const JANUARY = 'from=2027-01-01&to=2027-01-31';

const invoice = (id: string, subtotal: number, createdAt: string, over: object = {}) => ({
    id, companyId: COMPANY, jobId: `job_${id}`, status: 'PAID', subtotal, tax: subtotal * 0.15, total: subtotal * 1.15,
    balance: 0, createdAt: new Date(createdAt), ...over,
});
const creditFor = (inv: ReturnType<typeof invoice>, subtotal: number, over: object = {}) => ({
    id: `cn_${inv.id}`, companyId: COMPANY, invoiceId: inv.id, status: 'APPLIED', subtotal, tax: subtotal * 0.15, total: subtotal * 1.15,
    appliedAt: new Date('2027-01-14T08:00:00Z'), invoice: { status: inv.status, deletedAt: null, jobId: inv.jobId }, ...over,
});

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-16T08:00:00Z') });
    fakePrisma.$reset();
    const a = invoice('a', 1000, '2027-01-12T08:00:00Z');
    const b = invoice('b', 600, '2027-01-13T08:00:00Z');
    const voided = invoice('v', 900, '2027-01-13T08:00:00Z', { status: 'VOID' });
    fakePrisma.invoice.seed([a, b, voided]);
    fakePrisma.creditNote.seed([
        creditFor(a, 400),
        creditFor(voided, 900),
        creditFor(b, 50, { status: 'ISSUED', appliedAt: null }),
        creditFor(b, 70, { id: 'cn_feb', appliedAt: new Date('2027-02-02T08:00:00Z') }),
        creditFor(b, 80, { id: 'cn_other', companyId: 'other' }),
    ]);
});
afterEach(() => vi.useRealTimers());

describe('applied credit notes come off income', () => {
    it('on the dashboard, ex VAT', async () => {
        expect((await get(`dashboard?${JANUARY}`)).stats.revenue.total).toBe(1200);
    });

    it('in the period summary, with and without VAT, leaving cash to refunds', async () => {
        fakePrisma.payment.seed([{ id: 'p', companyId: COMPANY, status: 'SUCCEEDED', amount: 1840, createdAt: new Date('2027-01-13T08:00:00Z') }]);
        fakePrisma.refund.seed([{ id: 'r', companyId: COMPANY, amount: 460, refundedAt: new Date('2027-01-14T08:00:00Z') }]);
        const { summary } = await get(`period-summary?${JANUARY}`);
        expect(summary.invoiced).toEqual({ count: 2, exVat: 1200, vat: 180, total: 1380 });
        expect(summary.credited).toEqual({ count: 1, exVat: 400, total: 460 });
        expect(summary.cashCollected).toBe(1380);
    });

    it('in the KPI figure and its chart, which agree', async () => {
        const { snapshot } = await get(`kpi?${JANUARY}`);
        const { report } = await get(`timeseries?${JANUARY}`);
        expect(snapshot.revenue).toBe(1200);
        expect(snapshot.avgTicket).toBe(600);
        expect(report.weeks.reduce((s: number, w: any) => s + w.revenue, 0)).toBe(1200);
    });

    it("in each technician's earnings", async () => {
        fakePrisma.job.seed([{
            id: 'job_a', companyId: COMPANY, title: 'Geyser', status: 'COMPLETED', techId: 't1', lineItems: [],
            tech: { id: 't1', firstName: 'Sipho', lastName: null, email: null }, actualEnd: new Date('2027-01-12T10:00:00Z'),
            invoice: { subtotal: 1000, total: 1150, status: 'PAID' },
        }]);
        fakePrisma.creditNote.rows.splice(1);
        expect((await get(`tech-earnings?${JANUARY}`)).report.totals.revenue).toBe(600);
    });
});

it('buckets the monthly trend by the local month', async () => {
    fakePrisma.$reset();
    fakePrisma.invoice.seed([
        invoice('dec', 100, '2026-12-31T21:30:00Z'),
        invoice('jan', 200, '2026-12-31T22:30:00Z'),
        invoice('draft', 900, '2027-01-05T08:00:00Z', { status: 'DRAFT' }),
    ]);
    const { report } = await get('avg-ticket-trend?months=2');
    expect(report.trends.map((t: any) => [t.month, t.totalRevenue, t.invoiceCount])).toEqual([['2026-12', 100, 1], ['2027-01', 200, 1]]);
});
