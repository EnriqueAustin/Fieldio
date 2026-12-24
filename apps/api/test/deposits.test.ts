import crypto from 'crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: {
        notifyCustomer: vi.fn(async () => ({ channels: ['EMAIL'] })),
        notifyUser: vi.fn(),
        notifyStaff: vi.fn(),
        notify: vi.fn(),
    },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { analyticsService } from '../src/modules/analytics/analytics.service';
import { depositColumns } from '../src/modules/deposits/deposit-terms';
import { recordDeposit } from '../src/modules/deposits/deposits.service';
import { payFastClient, paymentsService } from '../src/modules/payments/payments.service';
import { financeRouter } from '../src/routes/finance';
import { jobRouter } from '../src/routes/jobs';
import { paymentsRouter, publicPaymentsRouter } from '../src/routes/payments';
import { publicPortalRouter } from '../src/routes/portal';
import { sageExportRouter } from '../src/routes/sageExport';
import { statementsRouter } from '../src/routes/statements';
import { stripeService } from '../src/services/stripe.service';
import { notificationService } from '../src/services/notifications/notification.service';

const COMPANY = 'company_1';
const JOB = '11111111-1111-4111-8111-111111111111';
const TECH = 'tech_1';
const PAYFAST_IP = '197.97.145.144';
const PASSPHRASE = 'jt7NOE43FZPn';

const app = express();
app.use((req, _res, next) => {
    const ip = req.headers['x-test-remote-ip'];
    if (typeof ip === 'string') Object.defineProperty(req, 'ip', { value: ip, configurable: true });
    next();
});
app.use(express.json());
app.use('/public/payments', publicPaymentsRouter);
app.use('/public/portal', publicPortalRouter);
app.use(deserializeUser);
app.use('/finance', financeRouter);
app.use('/finance/export', sageExportRouter);
app.use('/statements', statementsRouter);
app.use('/payments', paymentsRouter);
app.use('/jobs', jobRouter);
app.use(errorHandler);

const settings = {
    billing: {
        taxRate: 0,
        paymentMethods: { cardEnabled: true, eftEnabled: true, payFastEnabled: true },
        eftDetails: { bankName: 'FNB', accountName: 'Mthembu Plumbing', accountNumber: '62000000000', branchCode: '250655' },
        payFast: { merchantId: '10000100', merchantKey: 'SECRET-KEY', passphrase: PASSPHRASE, sandbox: true },
    },
};

const as = (role = 'OFFICE', companyId = COMPANY) => authHeader({ role, userId: role === 'TECHNICIAN' ? TECH : 'office_1', companyId });
const post = (path: string, body: object = {}, auth = as()) => request(app).post(path).set('Authorization', auth).send(body);
const get = (path: string, auth = as()) => request(app).get(path).set('Authorization', auth);
const pay = (amount = 300, auth = as()) => post('/finance/estimates/est_1/deposits', { amount, method: 'EFT', reference: 'FNB 881' }, auth);
const quote = () => fakePrisma.estimate.rows[0];
const job = () => fakePrisma.job.rows[0];
const payments = () => fakePrisma.payment.rows;
const deposit = async () => (await get('/finance/estimates/est_1')).body.data.estimate.deposit;
const refund = (amount: number) => post(`/payments/${payments()[0].id}/refund`, { amount, method: 'EFT', reason: 'Work not going ahead' });

/** The invoice as the database would return it, with its job attached. */
const invoiceJob = async () => {
    const res = await post(`/finance/jobs/${JOB}/invoice`);
    expect(res.status).toBeLessThan(300);
    const invoice = fakePrisma.invoice.rows.at(-1);
    invoice.job = { ...job(), invoice: null };
    job().invoice = invoice;
    return invoice;
};

beforeEach(() => {
    fakePrisma.$reset();
    vi.clearAllMocks();
    vi.spyOn(payFastClient, 'validate').mockResolvedValue('VALID');
    const company = { id: COMPANY, name: 'Mthembu Plumbing', invoiceSequence: 0, settings };
    const customer = { id: 'cust_1', companyId: COMPANY, name: 'Thandi Nkosi', email: 'thandi@example.test', phone: null };
    const line = { id: 'line_1', jobId: JOB, companyId: COMPANY, name: 'Geyser', quantity: 1, unitPrice: 1000, total: 1000 };
    fakePrisma.company.seed([company, { id: 'company_2', name: 'Other', settings: {} }]);
    fakePrisma.customer.seed([customer]);
    fakePrisma.customerPortalToken.seed([
        { id: 't1', token: 'tok', customerId: 'cust_1', companyId: COMPANY, expiresAt: new Date(Date.now() + 86_400_000) },
        { id: 't2', token: 'other-tok', customerId: 'cust_2', companyId: 'company_2', expiresAt: new Date(Date.now() + 86_400_000) },
    ]);
    fakePrisma.customer.seed([{ id: 'cust_2', companyId: 'company_2', name: 'Someone else' }]);
    fakePrisma.jobLineItem.seed([line]);
    fakePrisma.job.seed([{
        id: JOB, companyId: COMPANY, customerId: 'cust_1', customer, techId: TECH, vanId: null, status: 'COMPLETED',
        title: 'Replace geyser', property: null, invoice: null, lineItems: [line], company,
        checklist: [], photos: [], signatures: [], expenses: [], purchaseOrders: [],
    }]);
    fakePrisma.estimate.seed([{
        id: 'est_1', number: 12, companyId: COMPANY, customerId: 'cust_1', customer, jobId: JOB, status: 'APPROVED',
        items: [{ name: 'Geyser', quantity: 1, unitPrice: 1000, total: 1000 }], options: [], subtotal: 1000, tax: 0, taxRate: 0, total: 1000,
        depositRequired: true, depositPercent: 30, depositAmount: 300, validUntil: null, createdAt: new Date(),
    }]);
});

describe('asking for a deposit', () => {
    const create = (deposit: unknown, extra: object = {}) =>
        post('/finance/estimates', { customerId: 'cust_1', items: [{ name: 'Geyser', quantity: 1, unitPrice: 1000, total: 1000 }], total: 1000, deposit, ...extra });

    it('works out a percentage of the total after the discount', async () => {
        const res = await create({ type: 'PERCENT', value: 30 }, { discount: { type: 'AMOUNT', value: 100 } });
        expect(res.status).toBe(201);
        expect(fakePrisma.estimate.rows.at(-1)).toMatchObject({ total: 900, depositRequired: true, depositPercent: 30, depositAmount: 270 });
    });

    it('includes VAT, and keeps a rand amount as typed', () => {
        expect(depositColumns(1150, { type: 'PERCENT', value: 50 })).toMatchObject({ depositAmount: 575 });
        expect(depositColumns(1150, { type: 'AMOUNT', value: 400 })).toMatchObject({ depositAmount: 400, depositPercent: null });
    });

    it.each([
        [{ type: 'PERCENT', value: 101 }], [{ type: 'AMOUNT', value: 1000.01 }], [{ type: 'AMOUNT', value: 0 }],
        [{ type: 'AMOUNT', value: -5 }], [{ type: 'AMOUNT', value: 10.005 }], [{ type: 'OTHER', value: 5 }],
    ])('refuses %j', async (terms) => {
        expect((await create(terms)).status).toBe(400);
    });

    it('follows the total when a draft is edited, and null removes it', async () => {
        Object.assign(quote(), { status: 'DRAFT', jobId: null });
        const patch = (body: object) => request(app).patch('/finance/estimates/est_1').set('Authorization', as()).send(body);
        expect((await patch({ items: [{ name: 'Geyser', quantity: 2, unitPrice: 1000 }] })).status).toBe(200);
        expect(quote()).toMatchObject({ total: 2000, depositAmount: 600 });
        expect((await patch({ items: [{ name: 'Geyser', quantity: 2, unitPrice: 1000 }], deposit: null })).status).toBe(200);
        expect(quote()).toMatchObject({ depositRequired: false, depositPercent: null, depositAmount: null });
    });

    it('is not possible on a quote for extra work', async () => {
        Object.assign(quote(), { status: 'DRAFT', jobId: null, depositRequired: false, depositPercent: null, depositAmount: null });
        quote().items = [{ name: 'Extra', quantity: 1, unitPrice: 100, total: 100, sourceJobId: JOB }];
        const res = await request(app).patch('/finance/estimates/est_1').set('Authorization', as())
            .send({ items: [{ name: 'Extra', quantity: 1, unitPrice: 100 }], deposit: { type: 'PERCENT', value: 10 } });
        expect(res.status).toBe(400);
        expect(quote().depositRequired).toBe(false);
    });

    it('makes the customer look again when only the deposit changed', async () => {
        quote().status = 'SENT';
        const revision = async () => (await request(app).get('/public/portal/tok')).body.data.estimates[0].revision;
        const before = await revision();
        Object.assign(quote(), { depositPercent: 50, depositAmount: 500 });
        expect(await revision()).not.toBe(before);
    });
});

describe('a deposit received before the invoice', () => {
    it('is held on the quote, then paid off the invoice as the same payment', async () => {
        expect((await pay()).status).toBe(201);
        expect(payments()).toMatchObject([{ estimateId: 'est_1', amount: 300, status: 'SUCCEEDED' }]);
        expect(payments()[0].invoiceId ?? null).toBeNull();
        expect(await deposit()).toMatchObject({ amount: 300, paid: 300, due: 0, toRefund: 0 });

        const invoice = await invoiceJob();
        expect(invoice).toMatchObject({ status: 'DRAFT', total: 1000, balance: 700 });
        expect(payments()).toMatchObject([{ estimateId: 'est_1', invoiceId: invoice.id, amount: 300 }]);
        expect((await deposit()).payable).toBe(false);
    });

    it('is counted once in cash collected, on the statement and in Sage, before and after the invoice', async () => {
        await pay();
        payments()[0].estimate = quote();
        const check = async (paidLines: number) => {
            const range = { from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 86_400_000) };
            expect((await analyticsService.getPeriodSummary(COMPANY, range)).cashCollected).toBe(300);

            const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
            const statement = await post('/statements/build', { customerId: 'cust_1', periodStart: day(-2), periodEnd: day(1) });
            expect(statement.body.data.lines.payments).toMatchObject([{ amount: 300, depositQuote: 'Q-00012' }]);

            const sage = await get('/finance/export/sage/payments', as('ACCOUNTANT'));
            expect(sage.text.match(/Q-00012/g)).toHaveLength(paidLines);
            expect(sage.text).toContain('Thandi Nkosi');
        };
        await check(1);
        const invoice = await invoiceJob();
        payments()[0].invoice = invoice;
        await check(1);
    });

    it('keeps coming off when the draft is rebuilt from the job', async () => {
        await pay();
        const invoice = await invoiceJob();
        const line = { ...fakePrisma.jobLineItem.rows[0], unitPrice: 1500, total: 1500 };
        fakePrisma.jobLineItem.rows[0] = line;
        job().lineItems = [line];
        expect((await post(`/finance/invoices/${invoice.id}/resync-from-job`)).status).toBe(200);
        expect(invoice).toMatchObject({ total: 1500, balance: 1200 });
    });

    it('leaves the job lines and discount open on a draft, until other money is on it', async () => {
        await pay();
        const invoice = await invoiceJob();
        const discount = () => request(app).put(`/jobs/${JOB}/discount`).set('Authorization', as()).send({ discount: { type: 'AMOUNT', value: 100 } });
        const line = () => post(`/jobs/${JOB}/line-items`, { name: 'Valve', quantity: 1, unitPrice: 50, type: 'MATERIAL' });
        expect((await line()).status).toBe(201);
        expect((await discount()).status).toBe(200);

        fakePrisma.payment.seed([{ id: 'other', companyId: COMPANY, invoiceId: invoice.id, amount: 50, status: 'SUCCEEDED', method: 'CASH' }]);
        invoice.balance = 650;
        expect((await line()).status).toBe(409);
        expect((await discount()).status).toBe(409);
    });

    it('is on the overdue list like any other unpaid invoice', async () => {
        await pay();
        const invoice = await invoiceJob();
        await post(`/finance/invoices/${invoice.id}/send`);
        expect(invoice.status).toBe('PARTIAL');
        invoice.dueDate = new Date(Date.now() - 86_400_000);
        invoice.job = null;
        expect((await get('/finance/invoices/overdue')).body.data.invoices.map((i: any) => i.id)).toEqual([invoice.id]);
        expect(invoice.status).toBe('PARTIAL');
    });

    it('goes back to the quote when the invoice is voided, and onto the next invoice', async () => {
        await pay();
        const first = await invoiceJob();
        expect((await post(`/finance/invoices/${first.id}/void`, { reason: 'Wrong lines' })).status).toBe(200);
        expect(first.status).toBe('VOID');
        expect(payments()).toMatchObject([{ invoiceId: null, status: 'SUCCEEDED' }]);

        const next = await invoiceJob();
        expect(next.id).not.toBe(first.id);
        expect(next.balance).toBe(700);
        expect(payments()).toHaveLength(1);
    });

    it('still blocks a void when other money is on the invoice', async () => {
        await pay();
        const invoice = await invoiceJob();
        await post(`/finance/invoices/${invoice.id}/send`);
        expect((await post(`/payments/invoices/${invoice.id}/record`, { amount: 100, method: 'CASH' })).status).toBeLessThan(300);
        expect((await post(`/finance/invoices/${invoice.id}/void`, { reason: 'Wrong lines' })).status).toBe(400);
        expect(payments()[0].invoiceId).toBe(invoice.id);
    });

    it('credits only what was not refunded', async () => {
        await pay();
        expect((await refund(100)).status).toBe(201);
        const invoice = await invoiceJob();
        expect(invoice.balance).toBe(800);
        expect(fakePrisma.refund.rows).toMatchObject([{ amount: 100, invoiceId: invoice.id, customerId: 'cust_1' }]);
    });

    it('can be reversed when it was typed in by mistake', async () => {
        await pay();
        expect((await post(`/payments/${payments()[0].id}/reverse`, { reason: 'Wrong quote' })).status).toBe(200);
        expect(await deposit()).toMatchObject({ paid: 0, due: 300 });
        expect((await invoiceJob()).balance).toBe(1000);
    });
});

describe('recording a deposit by hand', () => {
    it.each([
        ['a declined quote', () => { quote().status = 'DECLINED'; }, 409],
        ['a cancelled job', () => { job().status = 'CANCELED'; }, 409],
        ['a quote without a deposit', () => { quote().depositRequired = false; }, 409],
        ['more than the quote', () => { quote().total = 200; }, 400],
    ])('is refused for %s', async (_what, change, status) => {
        change();
        expect((await pay()).status).toBe(status);
        expect(payments()).toEqual([]);
    });

    it('is refused once the job is invoiced', async () => {
        await invoiceJob();
        expect((await pay()).status).toBe(409);
        expect(payments()).toEqual([]);
    });

    it('is recorded once when the office taps twice', async () => {
        const tap = () => request(app).post('/finance/estimates/est_1/deposits')
            .set({ Authorization: as(), 'Idempotency-Key': 'one-tap-key' }).send({ amount: 300, method: 'CASH' });
        await tap();
        await tap();
        expect(payments()).toHaveLength(1);
    });
});

describe('a revised quote', () => {
    it('takes the held deposit with it', async () => {
        Object.assign(quote(), { status: 'SENT', jobId: null });
        await pay();
        quote().status = 'EXPIRED';
        const revised = (await post('/finance/estimates/est_1/revise')).body.data.estimate;
        expect(payments()).toMatchObject([{ estimateId: revised.id, amount: 300 }]);
        expect(await deposit()).toMatchObject({ paid: 0 });
    });
});

describe('importing a bank statement', () => {
    it('does not offer a deposit to another invoice that owes the same amount', async () => {
        fakePrisma.invoice.seed([{ id: 'inv_x', companyId: COMPANY, invoiceNumber: 'INV-00077', status: 'SENT', total: 300, balance: 300, job: null }]);
        const { matched, unmatched } = await paymentsService.bulkMatchEft(COMPANY, [
            { amount: 300, reference: 'FNB APP Q-00012 NKOSI' }, { amount: 300, reference: 'NKOSI' },
        ]);
        expect(unmatched).toMatchObject([{ index: 0, depositQuote: { id: 'est_1', number: 'Q-00012' } }]);
        expect(matched).toMatchObject([{ index: 1, invoice: { id: 'inv_x' } }]);
    });
});

describe('work that does not go ahead', () => {
    it.each([
        ['the job is cancelled', () => { job().status = 'CANCELED'; }],
        ['the job is deleted', () => { job().deletedAt = new Date(); }],
        ['the quote is declined', () => { Object.assign(quote(), { status: 'DECLINED', jobId: null }); }],
        ['the quote expires', () => { Object.assign(quote(), { status: 'EXPIRED', jobId: null }); }],
        ['a sent quote is past its date', () => { Object.assign(quote(), { status: 'SENT', jobId: null, validUntil: new Date(Date.now() - 3 * 86_400_000) }); }],
    ])('shows the office the deposit to refund when %s', async (_why, callOff) => {
        await pay();
        expect((await get('/finance/deposits/to-refund')).body.data.deposits).toEqual([]);
        callOff();
        expect(await deposit()).toMatchObject({ toRefund: 300, payable: false });
        expect((await get('/finance/deposits/to-refund')).body.data.deposits).toMatchObject([
            { estimateId: 'est_1', quoteNumber: 'Q-00012', customerName: 'Thandi Nkosi', amount: 300 },
        ]);

        expect((await refund(300)).status).toBe(201);
        expect((await get('/finance/deposits/to-refund')).body.data.deposits).toEqual([]);
        expect((await refund(1)).status).toBeGreaterThanOrEqual(400);
    });

    it.each([
        ['the job of an expired quote is still on', () => { quote().status = 'EXPIRED'; }],
        ['the quote is still open', () => { Object.assign(quote(), { status: 'SENT', jobId: null, validUntil: new Date(Date.now() + 86_400_000) }); }],
    ])('keeps the deposit off the refund list while %s', async (_why, change) => {
        await pay();
        change();
        expect(await deposit()).toMatchObject({ toRefund: 0 });
        expect((await get('/finance/deposits/to-refund')).body.data.deposits).toEqual([]);
    });
});

describe('paying online', () => {
    const encode = (v: string) => encodeURIComponent(v.trim()).replace(/%20/g, '+');
    const itn = (paymentId: string, amount = '300.00', gatewayId = '555') => {
        const body = [
            ['m_payment_id', paymentId], ['pf_payment_id', gatewayId], ['payment_status', 'COMPLETE'],
            ['amount_gross', amount], ['merchant_id', '10000100'],
        ].map(([k, v]) => `${k}=${encode(v)}`).join('&');
        const signature = crypto.createHash('md5').update(`${body}&passphrase=${encode(PASSPHRASE)}`).digest('hex');
        return request(app).post('/public/payments/payfast/notify').set('x-test-remote-ip', PAYFAST_IP).type('form').send(`${body}&signature=${signature}`);
    };
    const checkout = (token = 'tok', gateway = 'payfast') => request(app).post(`/public/portal/${token}/estimates/est_1/deposit/${gateway}`);
    const stripePaid = () => {
        vi.spyOn(stripeService, 'constructWebhookEvent').mockReturnValue({
            type: 'checkout.session.completed',
            data: { object: { metadata: { depositEstimateId: 'est_1', companyId: COMPANY }, payment_status: 'paid', payment_intent: 'pi_1', amount_total: 30_000 } },
        } as any);
        return paymentsService.handleStripeWebhook(Buffer.from(''), 'sig');
    };

    it('opens PayFast for the deposit and tells the customer how to pay by EFT', async () => {
        const shown = (await request(app).get('/public/portal/tok')).body.data.estimates[0];
        expect(shown.deposit).toMatchObject({ amount: 300, due: 300, payable: true, paymentOptions: { payFast: true, eft: { bankName: 'FNB', reference: 'Q-00012', instructions: null } } });
        expect(shown.jobId).toBeUndefined();
        expect(JSON.stringify(shown)).not.toContain('SECRET-KEY');

        const url = new URL((await checkout()).body.data.session.url);
        expect(url.hostname).toBe('sandbox.payfast.co.za');
        expect(url.searchParams.get('amount')).toBe('300.00');
        expect(url.searchParams.get('item_name')).toBe('Deposit for quote Q-00012');
        expect(payments()).toMatchObject([{ status: 'PENDING', estimateId: 'est_1' }]);
        expect(await deposit()).toMatchObject({ paid: 0, due: 300 });
    });

    it('records one payment however often PayFast notifies', async () => {
        await checkout();
        const id = payments()[0].id;
        for (let i = 0; i < 3; i++) expect((await itn(id)).status).toBe(200);
        expect(payments()).toMatchObject([{ id, status: 'SUCCEEDED', amount: 300, stripePaymentIntentId: '555' }]);
        expect(await deposit()).toMatchObject({ paid: 300, due: 0 });
        expect((await checkout()).status).toBe(409);
    });

    it('ignores a notification for the wrong amount', async () => {
        await checkout();
        await itn(payments()[0].id, '3.00');
        expect(payments()[0].status).toBe('PENDING');
    });

    it('records one payment when the card webhook is repeated', async () => {
        await stripePaid();
        await stripePaid();
        expect(payments()).toMatchObject([{ method: 'CARD', amount: 300, estimateId: 'est_1' }]);
    });

    it('goes straight onto the invoice when the job was invoiced while the customer was paying', async () => {
        await checkout();
        const invoice = await invoiceJob();
        expect(invoice.balance).toBe(1000);
        await itn(payments()[0].id);
        expect(payments()).toMatchObject([{ invoiceId: invoice.id, status: 'SUCCEEDED' }]);
        expect(invoice.balance).toBe(700);
    });

    it('still records money for work that was called off, and flags it to refund', async () => {
        await checkout();
        job().status = 'CANCELED';
        await itn(payments()[0].id);
        expect(await deposit()).toMatchObject({ paid: 300, toRefund: 300 });
        await vi.waitFor(() => expect(notificationService.notifyCustomer).toHaveBeenCalledWith('cust_1', COMPANY, 'DEPOSIT_RECEIPT', expect.objectContaining({ calledOff: true, due: 0 })));
        await vi.waitFor(() => expect(notificationService.notifyStaff).toHaveBeenCalledWith(COMPANY, 'Deposit to refund', expect.not.stringMatching(/R\s?\d/), expect.stringMatching(/^\/estimates\//)));
    });

    it.each([
        ['before it is signed', () => { quote().status = 'SENT'; }],
        ['after it is declined', () => { quote().status = 'DECLINED'; }],
        ['once the job is cancelled', () => { job().status = 'CANCELED'; }],
    ])('is not offered %s', async (_when, change) => {
        change();
        expect((await checkout()).status).toBe(409);
        expect(payments()).toEqual([]);
    });

    it('does not open a card page while cards are not set up, or an unknown gateway', async () => {
        const create = vi.spyOn(stripeService, 'createCheckout').mockResolvedValue({ id: 'cs_1', url: 'https://card.example.test' } as any);
        expect((await checkout('tok', 'card')).status).toBe(503);
        expect(create).not.toHaveBeenCalled();
        expect((await checkout('tok', 'bitcoin')).status).toBe(400);
    });
});

describe('who can see a deposit', () => {
    const reads = ['/finance/estimates/est_1', `/finance/jobs/${JOB}/deposit`, '/finance/deposits/to-refund'];

    it('keeps technicians out, and off the job they are sent', async () => {
        await pay();
        for (const path of reads) expect((await get(path, as('TECHNICIAN'))).status).toBe(403);
        expect((await pay(10, as('TECHNICIAN'))).status).toBe(403);

        Object.assign(job(), { estimate: quote() });
        const seen = await get(`/jobs/${JOB}`, as('TECHNICIAN'));
        expect(seen.status).toBe(200);
        expect(JSON.stringify(seen.body)).not.toMatch(/deposit|"estimate"|300/i);
    });

    it('lets only the office record one', async () => {
        for (const role of ['DISPATCHER', 'CSR', 'SALES', 'ACCOUNTANT']) expect((await pay(10, as(role))).status).toBe(403);
    });

    it("gives another company nothing", async () => {
        await pay();
        const other = as('ADMIN', 'company_2');
        expect((await get(reads[0], other)).status).toBe(404);
        expect((await get(reads[1], other)).status).toBe(404);
        expect((await get(reads[2], other)).body.data.deposits).toEqual([]);
        expect((await pay(10, other)).status).toBe(404);
        expect((await post(`/payments/${payments()[0].id}/refund`, { amount: 10, method: 'EFT', reason: 'Not mine' }, other)).status).toBe(404);
        expect((await post(`/payments/${payments()[0].id}/reverse`, { reason: 'Not mine' }, other)).status).toBe(404);
        expect((await request(app).post('/public/portal/other-tok/estimates/est_1/deposit/payfast')).status).toBe(404);
        await expect(recordDeposit({ estimateId: 'est_1', companyId: 'company_2', amount: 10, method: 'CARD' })).rejects.toThrow('not found');
        expect(payments()).toHaveLength(1);
    });
});
