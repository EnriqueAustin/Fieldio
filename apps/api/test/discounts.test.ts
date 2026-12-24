import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { inflateSync } from 'zlib';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';
import { creditNotesRouter } from '../src/routes/creditNotes';
import { applyDiscount, discountOn, netLineTotals } from '../src/modules/discounts/discount';
import { computeJobCosting } from '../src/modules/analytics/job-costing';
import { analyticsService } from '../src/modules/analytics/analytics.service';
import { stripPriceFields } from '../src/services/socket.service';

const app = express();
app.use(express.json());
app.use(['/jobs', '/credit-notes'], deserializeUser);
app.use('/jobs', jobRouter);
app.use('/credit-notes', creditNotesRouter);
app.use(errorHandler);
app.use(buildTestApp());
const COMPANY = 'company_1';
const FUTURE = new Date('2099-01-01T00:00:00Z');
const PORTAL = '/public/portal/tok-A';
const as = (role = 'OFFICE', companyId = COMPANY) => authHeader({ role: role as any, companyId });
const line = (name: string, quantity: number, unitPrice: number, type = 'SERVICE') => ({ name, quantity, unitPrice, total: Math.round(quantity * unitPrice * 100) / 100, type });
const LINES = [line('Call-out', 1, 100), line('Parts', 1, 233.33, 'MATERIAL'), line('Labour', 1, 166.67, 'LABOR')];
const TEN = { type: 'PERCENT', value: 10, label: 'Loyal customer' };

const seedCompany = (taxNumber: string) =>
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', billingStatus: 'PAID', invoiceSequence: 0, settings: { billing: { taxLabel: 'VAT', taxRate: 15, taxNumber } } }]);
const createQuote = (discount: unknown, items: unknown[] = LINES) =>
    request(app).post('/finance/estimates').set('Authorization', as()).send({ customerId: 'cust_1', items, total: 0, discount });
const patchQuote = (id: string, body: object) => request(app).patch(`/finance/estimates/${id}`).set('Authorization', as()).send(body);
const setDiscount = (discount: unknown, role = 'OFFICE', companyId = COMPANY, job = 'job_1') =>
    request(app).put(`/jobs/${job}/discount`).set('Authorization', as(role, companyId)).send({ discount });
const money = (row: any) => ({ subtotal: Number(row.subtotal), discount: Number(row.discountAmount), tax: Number(row.tax), total: Number(row.total) });

/** The fake database has no relations, so link a job to its rows the way Prisma's include would. */
const linkJob = (job: any) => {
    job.company = fakePrisma.company.rows[0];
    Object.defineProperties(job, {
        lineItems: { enumerable: true, configurable: true, get: () => fakePrisma.jobLineItem.rows.filter((l: any) => l.jobId === job.id) },
        discount: { enumerable: true, configurable: true, get: () => fakePrisma.jobDiscount.rows.find((d: any) => d.jobId === job.id) ?? null },
        invoice: { enumerable: true, configurable: true, get: () => fakePrisma.invoice.rows.find((i: any) => i.jobId === job.id) ?? null },
    });
    return job;
};
const seedJob = (over: object = {}) => {
    fakePrisma.job.seed([{ id: 'job_1', companyId: COMPANY, customerId: 'cust_1', techId: 'user_test', status: 'COMPLETED', title: 'Geyser', photos: [], expenses: [], purchaseOrders: [], signatures: [], checklist: [], actualEnd: new Date(), ...over }]);
    fakePrisma.jobLineItem.seed(LINES.map((l, i) => ({ id: `li_${i}`, jobId: 'job_1', unitCost: null, ...l })));
    return linkJob(fakePrisma.job.rows[0]);
};
const createInvoice = () => request(app).post('/finance/jobs/job_1/invoice').set('Authorization', as());

const pdfText = async (req: request.Test) => {
    const res = await req.buffer(true).parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    return [...res.body.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(([, body]) => {
        let page: string;
        try { page = inflateSync(Buffer.from(body, 'latin1')).toString('latin1'); } catch { return ''; }
        return [...page.matchAll(/\[(.*?)\]\s*TJ/g)].map(([, run]) =>
            [...run.matchAll(/<([0-9a-f]+)>/g)].map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1')).join('')).join('\n');
    }).join('\n').replace(/[\u00a0\u202f]/g, ' ');
};

beforeEach(() => {
    vi.restoreAllMocks();
    fakePrisma.$reset();
    seedCompany('4123456789');
    fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Acme', properties: [] }]);
    fakePrisma.property.seed([{ id: 'prop_1', companyId: COMPANY, customerId: 'cust_1', addressLine1: '1 Main' }]);
    fakePrisma.customerPortalToken.seed([{ id: 't1', token: 'tok-A', customerId: 'cust_1', companyId: COMPANY, expiresAt: FUTURE }]);
});

describe('discount maths', () => {
    it.each([
        [333.33, 'PERCENT', 10, 33.33],
        [0.05, 'PERCENT', 50, 0.03],
        [1.15, 'PERCENT', 50, 0.58],
        [1234.56, 'PERCENT', 12.5, 154.32],
        [99.99, 'PERCENT', 100, 99.99],
        [500, 'AMOUNT', 99.99, 99.99],
        [50, 'AMOUNT', 80, 50],
        [0, 'AMOUNT', 80, 0],
    ])('%d less %s %d takes off %d', (gross, type, value, off) => {
        expect(discountOn(gross, { type: type as any, value })).toBe(off);
        const net = applyDiscount(gross, { type: type as any, value });
        expect(Math.round((net.subtotal + net.discountAmount) * 100)).toBe(Math.round(gross * 100));
    });

    it('shares a discount over the lines without losing a cent or going below zero', () => {
        for (const value of [0.01, 1, 10, 33.33, 66.67, 99.99, 100]) {
            const totals = [0.01, 0.01, 33.33, 0, 66.67, 1234.56];
            const gross = totals.reduce((s, t) => s + t, 0);
            const net = netLineTotals(totals, { type: 'PERCENT', value });
            expect(Math.round(net.reduce((s, t) => s + t, 0) * 100)).toBe(Math.round(applyDiscount(gross, { type: 'PERCENT', value }).subtotal * 100));
            expect(Math.min(...net)).toBeGreaterThanOrEqual(0);
        }
    });
});

describe('a discount on a quote', () => {
    it('comes off before VAT', async () => {
        const res = await createQuote(TEN);
        expect(res.status).toBe(201);
        expect(money(res.body.data.estimate)).toEqual({ subtotal: 450, discount: 50, tax: 67.5, total: 517.5 });
        expect(res.body.data.estimate).toMatchObject({ discountType: 'PERCENT', discountValue: 10, discountLabel: 'Loyal customer' });
    });

    it('works without VAT', async () => {
        fakePrisma.company.rows = [];
        seedCompany('');
        expect(money((await createQuote({ type: 'AMOUNT', value: 99.99 })).body.data.estimate)).toEqual({ subtotal: 400.01, discount: 99.99, tax: 0, total: 400.01 });
    });

    it.each([
        ['more than the subtotal', { type: 'AMOUNT', value: 500.01 }],
        ['over 100%', { type: 'PERCENT', value: 100.01 }],
        ['negative', { type: 'AMOUNT', value: -5 }],
        ['zero', { type: 'PERCENT', value: 0 }],
        ['fractions of a cent', { type: 'AMOUNT', value: 1.005 }],
        ['an unknown type', { type: 'POINTS', value: 5 }],
    ])('refuses %s', async (_why, discount) => {
        expect((await createQuote(discount)).status).toBe(400);
        expect(fakePrisma.estimate.rows).toHaveLength(0);
    });

    it('still refuses negative lines', async () => {
        expect((await createQuote(null, [line('Discount', 1, -50)])).status).toBe(400);
    });

    it('is kept when only the lines are edited, and removed with null', async () => {
        const id = (await createQuote(TEN)).body.data.estimate.id;
        const items = [{ name: 'Geyser', quantity: 1, unitPrice: 1000 }];
        expect(money((await patchQuote(id, { items })).body.data.estimate)).toEqual({ subtotal: 900, discount: 100, tax: 135, total: 1035 });
        const cleared = (await patchQuote(id, { items, discount: null })).body.data.estimate;
        expect(money(cleared)).toEqual({ subtotal: 1000, discount: 0, tax: 150, total: 1150 });
        expect(cleared.discountType).toBeNull();
    });

    it('stops an edit or an option that would leave a rand discount bigger than the quote', async () => {
        const id = (await createQuote({ type: 'AMOUNT', value: 200 })).body.data.estimate.id;
        expect((await patchQuote(id, { items: [{ name: 'Tap', quantity: 1, unitPrice: 150 }] })).status).toBe(400);
        fakePrisma.estimateOption.seed([
            { id: 'small', estimateId: id, name: 'Basic', items: [line('Tap', 1, 150)], total: 150, accepted: false },
            { id: 'big', estimateId: id, name: 'Best', items: [line('Geyser', 1, 1000)], total: 1000, accepted: false },
        ]);
        const accept = (option: string) => request(app).post(`/finance/estimates/${id}/options/${option}/accept`).set('Authorization', as());
        expect((await accept('small')).status).toBe(400);
        expect(money(fakePrisma.estimate.rows[0])).toEqual({ subtotal: 300, discount: 200, tax: 45, total: 345 });
        expect(fakePrisma.estimateOption.rows.some((o: any) => o.accepted)).toBe(false);
        expect((await accept('big')).status).toBe(200);
        expect(money(fakePrisma.estimate.rows[0])).toEqual({ subtotal: 800, discount: 200, tax: 120, total: 920 });
    });

    it('survives a revision', async () => {
        const id = (await createQuote(TEN)).body.data.estimate.id;
        fakePrisma.estimate.rows[0].status = 'DECLINED';
        const res = await request(app).post(`/finance/estimates/${id}/revise`).set('Authorization', as());
        expect(res.status).toBe(201);
        expect(money(res.body.data.estimate)).toEqual({ subtotal: 450, discount: 50, tax: 67.5, total: 517.5 });
    });

    it('is shown on the PDF with the amount VAT is charged on', async () => {
        const id = (await createQuote(TEN)).body.data.estimate.id;
        fakePrisma.estimate.rows[0].company = fakePrisma.company.rows[0];
        const text = await pdfText(request(app).get(`/finance/estimates/${id}/pdf`).set('Authorization', as()));
        for (const part of ['500,00', 'Discount: Loyal customer (10%)', '50,00', 'Total excl. VAT', '450,00', '67,50', '517,50']) expect(text).toContain(part);
    });
});

describe('the customer portal', () => {
    const shown = async () => (await request(app).get(PORTAL)).body.data.estimates[0];

    it('shows the discount and refuses a signature for one that changed', async () => {
        await createQuote(TEN);
        const row = fakePrisma.estimate.rows[0];
        Object.assign(row, { status: 'SENT', validUntil: FUTURE });
        const before = await shown();
        expect(before).toMatchObject({ discountType: 'PERCENT', discountLabel: 'Loyal customer' });
        expect(money(before)).toEqual({ subtotal: 450, discount: 50, tax: 67.5, total: 517.5 });

        // Same totals, different terms: only the revision can tell them apart.
        Object.assign(row, { discountType: 'AMOUNT', discountValue: 50 });
        expect((await shown()).revision).not.toBe(before.revision);
        const res = await request(app).post(`${PORTAL}/estimates/${row.id}/approve`).send({ signerName: 'Jane D', signatureUrl: 'data:image/png;base64,iVBORw0KGgo=', revision: before.revision });
        expect(res.status).toBe(409);
        expect(row.status).toBe('SENT');
    });
});

describe('carry-over', () => {
    it.each([
        ['registered', '4123456789', { subtotal: 450, discount: 50, tax: 67.5, total: 517.5 }],
        ['not registered', '', { subtotal: 450, discount: 50, tax: 0, total: 450 }],
    ])('quote, job, invoice and pay page agree when the company is %s for VAT', async (_name, taxNumber, expected) => {
        fakePrisma.company.rows = [];
        seedCompany(taxNumber);
        const quote = (await createQuote(TEN)).body.data.estimate;
        expect(money(quote)).toEqual(expected);
        fakePrisma.estimate.rows[0].status = 'APPROVED';
        const converted = await request(app).post(`/finance/estimates/${quote.id}/convert`).set('Authorization', as()).send({});
        expect(converted.status).toBe(200);
        expect(JSON.stringify(converted.body)).not.toContain('Loyal customer');
        const job = linkJob(fakePrisma.job.rows[0]);
        expect(job.discount).toMatchObject({ type: 'PERCENT', value: 10, label: 'Loyal customer' });

        const res = await request(app).post(`/finance/jobs/${job.id}/invoice`).set('Authorization', as());
        expect(res.status).toBe(201);
        const invoice = fakePrisma.invoice.rows[0];
        expect(money(invoice)).toEqual(expected);
        expect(Number(invoice.balance)).toBe(expected.total);

        Object.assign(invoice, { status: 'SENT', publicToken: 'pay-1', company: fakePrisma.company.rows[0] });
        const pay = await request(app).get('/public/payments/invoices/pay-1');
        expect(pay.status).toBe(200);
        expect(money(pay.body.data.invoice)).toEqual(expected);
        expect(pay.body.data.invoice).toMatchObject({ discountType: 'PERCENT', discountValue: 10, discountLabel: 'Loyal customer' });
        const text = await pdfText(request(app).get('/public/payments/invoices/pay-1/pdf'));
        expect(text).toContain('Discount: Loyal customer (10%)');
        expect(text.includes('Total excl. VAT')).toBe(taxNumber !== '');
    });
});

describe('a discount on a job', () => {
    it('can be set, changed and removed, and is logged', async () => {
        seedJob();
        expect((await setDiscount(TEN)).status).toBe(200);
        expect((await setDiscount({ type: 'AMOUNT', value: 20 })).status).toBe(200);
        expect(fakePrisma.jobDiscount.rows).toHaveLength(1);
        expect(fakePrisma.jobDiscount.rows[0]).toMatchObject({ type: 'AMOUNT', value: 20, label: null });
        expect((await setDiscount(null)).status).toBe(200);
        expect(fakePrisma.jobDiscount.rows).toHaveLength(0);
        expect(fakePrisma.auditLog.rows.filter((a: any) => a.action === 'JOB_DISCOUNT_CHANGED')).toHaveLength(3);
    });

    it('updates a draft invoice at once', async () => {
        seedJob();
        await createInvoice();
        expect((await setDiscount(TEN)).status).toBe(200);
        expect(money(fakePrisma.invoice.rows[0])).toEqual({ subtotal: 450, discount: 50, tax: 67.5, total: 517.5 });
        await setDiscount(null);
        expect(money(fakePrisma.invoice.rows[0])).toEqual({ subtotal: 500, discount: 0, tax: 75, total: 575 });
    });

    it.each(['SENT', 'PARTIAL', 'PAID', 'OVERDUE'])('is locked once the invoice is %s', async (status) => {
        seedJob();
        await createInvoice();
        fakePrisma.invoice.rows[0].status = status;
        expect((await setDiscount(TEN)).status).toBe(409);
        expect(fakePrisma.jobDiscount.rows).toHaveLength(0);
    });

    it('is refused when it is more than the job, and stops at zero if lines are removed later', async () => {
        seedJob();
        expect((await setDiscount({ type: 'AMOUNT', value: 500.01 })).status).toBe(400);
        await setDiscount({ type: 'AMOUNT', value: 500 });
        fakePrisma.jobLineItem.rows.pop();
        await createInvoice();
        expect(money(fakePrisma.invoice.rows[0])).toEqual({ subtotal: 0, discount: 333.33, tax: 0, total: 0 });
    });

    it('is for the office of that company only', async () => {
        seedJob();
        for (const role of ['TECHNICIAN', 'CSR', 'SALES', 'ACCOUNTANT']) expect((await setDiscount(TEN, role)).status, role).toBe(403);
        expect((await setDiscount(TEN, 'OFFICE', 'company_2')).status).toBe(404);
        expect((await request(app).put('/jobs/job_1/discount').send({ discount: TEN })).status).toBe(401);
        expect(fakePrisma.jobDiscount.rows).toHaveLength(0);
        for (const role of ['ADMIN', 'DISPATCHER']) expect((await setDiscount(TEN, role)).status, role).toBe(200);
    });
});

describe('technicians', () => {
    it('never receive a discount from the job screens or live updates', async () => {
        const job = seedJob({ status: 'ON_SITE' });
        await setDiscount(TEN);
        const office = await request(app).get('/jobs/job_1').set('Authorization', as());
        expect(office.body.data.job.discount).toMatchObject({ type: 'PERCENT' });
        const opened = await request(app).get('/jobs/job_1').set('Authorization', as('TECHNICIAN'));
        expect(opened.status).toBe(200);
        expect(JSON.stringify(opened.body)).not.toMatch(/discount|Loyal customer/i);
        // The fake returns relations nobody asked for, so check that the list never asks for this one.
        const query = vi.spyOn(fakePrisma.job, 'findMany');
        expect((await request(app).get('/jobs/assigned/me').set('Authorization', as('TECHNICIAN'))).status).toBe(200);
        expect(query).toHaveBeenCalled();
        for (const [args] of query.mock.calls) expect(args.include).not.toHaveProperty('discount');
        expect(JSON.stringify(stripPriceFields({ ...job, discountAmount: 50, discountLabel: 'x', discountType: 'PERCENT', discountValue: 10 }))).not.toMatch(/discount/i);
    });
});

describe('reports, credit notes and Sage', () => {
    const discountedInvoice = async (discount: unknown = TEN) => {
        seedJob();
        await setDiscount(discount);
        await createInvoice();
        const invoice = fakePrisma.invoice.rows[0];
        invoice.status = 'SENT';
        return invoice;
    };
    const credit = (items: object[]) =>
        request(app).post('/credit-notes').set('Authorization', as()).send({ customerId: 'cust_1', invoiceId: fakePrisma.invoice.rows[0].id, taxRate: 15, items });

    it('counts profit after the discount', () => {
        const cost = computeJobCosting({ lineItems: LINES, discount: TEN as any, expenses: [{ amount: 100 }], timeEntries: [], credited: 50 });
        expect(cost).toMatchObject({ totalRevenue: 400, discounted: 50, credited: 50, margin: 300 });
        expect(Math.round((cost.materialsRevenue + cost.laborRevenue + cost.serviceRevenue) * 100) / 100).toBe(450);
    });

    it('reports the same income by job, by service type and on the Sage job costing', async () => {
        const job = await discountedInvoice().then(() => fakePrisma.job.rows[0]);
        job.customer = { name: 'Acme' };
        const costing = await analyticsService.getJobCostingReport(COMPANY);
        const byType = await analyticsService.getRevenueByServiceType(COMPANY);
        expect(costing.jobs[0].invoiceTotal).toBe(450);
        expect(byType.totalRevenue).toBe(450);
        const sage = await request(app).get('/finance/export/sage/job-costing').set('Authorization', as());
        expect(sage.status).toBe(200);
        expect(sage.text.split('\n')[1].split(',')[6]).toBe('450.00');
    });

    it('credits a whole invoice for what was billed, never the price before the discount', async () => {
        const invoice = await discountedInvoice();
        const res = await credit(LINES);
        expect(res.status).toBe(201);
        const note = res.body.data.note;
        expect({ subtotal: note.subtotal, tax: note.tax, total: note.total }).toEqual({ subtotal: 450, tax: 67.5, total: 517.5 });
        expect(note.items.at(-1)).toMatchObject({ name: 'Discount: Loyal customer (10%)', total: -50 });
        expect(note.items.reduce((s: number, i: any) => s + i.total, 0)).toBeCloseTo(450, 5);
        fakePrisma.creditNote.rows = [];
        expect((await credit([line('Geyser', 1, 451)])).status).toBe(409);
        expect(Number(invoice.total)).toBe(517.5);
    });

    it.each([
        ['a percentage', { type: 'PERCENT', value: 12.5 }, '4123456789'],
        ['a rand amount', { type: 'AMOUNT', value: 99.99, label: 'Sorry, we were late' }, '4123456789'],
        ['a percentage without VAT', { type: 'PERCENT', value: 33.33 }, ''],
    ])('exports %s to Sage as rows that add up to the invoice', async (_name, discount, taxNumber) => {
        fakePrisma.company.rows = [];
        seedCompany(taxNumber);
        const invoice = await discountedInvoice(discount);
        invoice.createdAt = new Date();
        const res = await request(app).get('/finance/export/sage/invoices').set('Authorization', as());
        expect(res.status).toBe(200);
        const rows = res.text.split('\n').slice(1).map((r) => r.replace(/"[^"]*"/g, 'text').split(','));
        expect(rows).toHaveLength(4);
        const sum = (col: number) => Math.round(rows.reduce((s, r) => s + Number(r[col]), 0) * 100) / 100;
        expect([sum(10), sum(13), sum(14)]).toEqual([Number(invoice.subtotal), Number(invoice.tax), Number(invoice.total)]);
        for (const r of rows) expect(Number(r[8]) * Number(r[9])).toBeCloseTo(Number(r[10]), 2);
    });
});
