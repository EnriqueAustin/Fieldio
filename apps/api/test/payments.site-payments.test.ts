import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: { notifyCustomer: vi.fn(), notifyUser: vi.fn(), notifyStaff: vi.fn(), notify: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { financeRouter } from '../src/routes/finance';
import { jobRouter } from '../src/routes/jobs';
import { paymentsRouter } from '../src/routes/payments';
import { notificationService } from '../src/services/notifications/notification.service';

const app = express();
app.use(express.json(), deserializeUser);
app.use('/jobs', jobRouter);
app.use('/payments', paymentsRouter);
app.use('/finance', financeRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
const THEMBA = 'tech_themba';
const JOB = '11111111-1111-4111-8111-111111111111';
const LINE = '22222222-2222-4222-8222-222222222222';
const TAKEN = new Date(Date.now() - 3 * 3_600_000).toISOString();

const tech = (userId = THEMBA) => authHeader({ role: 'TECHNICIAN', userId, companyId: COMPANY });
const office = (role = 'OFFICE', companyId = COMPANY) => authHeader({ role, userId: 'office_1', companyId });
const pay = (body: object, key?: string) =>
    request(app).post(`/payments/jobs/${JOB}/field-payment`)
        .set({ Authorization: tech(), 'X-Tapped-At': TAKEN, ...(key ? { 'Idempotency-Key': key } : {}) }).send(body);
const listed = async () => (await request(app).get(`/payments/jobs/${JOB}/site-payments`).set('Authorization', office())).body.data.payments;
const act = (id: string, action: string, body: object, auth = office()) =>
    request(app).post(`/payments/jobs/${JOB}/site-payments/${id}/${action}`).set('Authorization', auth).send(body);
const priceLine = () => {
    const line = { ...fakePrisma.jobLineItem.rows[0], unitPrice: 1000, total: 1000 };
    fakePrisma.jobLineItem.rows[0] = line;
    fakePrisma.job.rows[0].lineItems = [line];
    fakePrisma.auditLog.rows.push({ id: 'priced', companyId: COMPANY, entityType: 'JOB', entityId: JOB, action: 'LINE_ITEM_PRICED', metadata: { lineItemId: LINE } });
};
const invoiceJob = () => request(app).post(`/finance/jobs/${JOB}/invoice`).set('Authorization', office());
const sitePayment = () => fakePrisma.sitePayment.rows[0];

beforeEach(() => {
    fakePrisma.$reset();
    vi.clearAllMocks();
    vi.mocked(notificationService.notifyCustomer).mockResolvedValue({ channels: ['EMAIL'] });
    const company = { id: COMPANY, name: 'Mthembu Plumbing', invoiceSequence: 0, settings: {} };
    const line = { id: LINE, jobId: JOB, name: 'Odd part', quantity: 1, unitPrice: 0, total: 0 };
    fakePrisma.company.seed([company]);
    fakePrisma.user.seed([{ id: THEMBA, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Themba', lastName: 'Nkosi', email: 't@example.test', permissions: {} }]);
    fakePrisma.jobLineItem.seed([line]);
    fakePrisma.job.seed([{
        id: JOB, companyId: COMPANY, customerId: 'cust_1', customer: { id: 'cust_1', name: 'Acme' }, techId: THEMBA, vanId: null,
        status: 'COMPLETED', title: 'Burst geyser', property: null, invoice: null, lineItems: [line], company,
    }]);
    fakePrisma.auditLog.seed([{ id: 'a1', companyId: COMPANY, entityType: 'JOB', entityId: JOB, action: 'LINE_ITEM_NEEDS_PRICING', metadata: { lineItemId: LINE } }]);
});

/** A priced job whose draft was already there when the money came in. */
const seedDraftWithWaiting = async (amount: number) => {
    await pay({ method: 'CASH', amount });
    priceLine();
    const items = [{ id: LINE, name: 'Odd part', quantity: 1, unitPrice: 990, total: 990 }];
    await fakePrisma.invoice.create({
        data: { id: 'inv_1', companyId: COMPANY, jobId: JOB, job: fakePrisma.job.rows[0], status: 'DRAFT', invoiceNumber: 'INV-1', items, subtotal: 990, tax: 0, total: 990, balance: 990 },
    });
};
const send = () => request(app).post('/finance/invoices/inv_1/send').set('Authorization', office());
const bulkSend = () => request(app).post('/finance/invoices/bulk-send').set('Authorization', office()).send({ ids: ['inv_1'] });
const customerWasBilled = (total: number) =>
    expect(notificationService.notifyCustomer).toHaveBeenCalledWith('cust_1', COMPANY, 'INVOICE_SENT', expect.objectContaining({ total }));

describe('a draft the technician was paid for in full', () => {
    const reverse = () => request(app).post(`/payments/${fakePrisma.payment.rows[0].id}/reverse`).set('Authorization', office('ADMIN')).send({ reason: 'EFT never arrived' });
    beforeEach(async () => {
        priceLine();
        expect((await pay({ method: 'EFT' })).body.data).toMatchObject({ settled: true });
        Object.assign(fakePrisma.invoice.rows[0], { id: 'inv_1', job: fakePrisma.job.rows[0] });
        fakePrisma.payment.rows[0].invoiceId = 'inv_1';
    });

    it('stays a draft, so sending all drafts still gets it to the customer, as paid', async () => {
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'DRAFT', balance: 0 });
        expect((await bulkSend()).body.data).toMatchObject({ issued: 1, failed: 0 });
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'PAID', balance: 0 });
        expect(fakePrisma.invoice.rows[0].paidAt.toISOString()).toBe(TAKEN);
        customerWasBilled(0);
    });

    it('is still an unsent draft, not a debt to chase, when the payment is reversed', async () => {
        expect((await reverse()).status).toBeLessThan(300);
        expect(fakePrisma.invoice.rows[0].status).toBe('DRAFT');
        expect(Number(fakePrisma.invoice.rows[0].balance)).toBe(Number(fakePrisma.invoice.rows[0].total));
    });
});

describe('sending a draft while money waits on its job', () => {
    it.each([['on its own', send], ['in bulk', bulkSend]])('bills only what is left, %s, and keeps the draft as the office wrote it', async (_how, act) => {
        await seedDraftWithWaiting(400);
        expect((await act()).status).toBe(200);
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'PARTIAL', total: 990, balance: 590 });
        expect(fakePrisma.payment.rows).toMatchObject([{ amount: 400, invoiceId: 'inv_1' }]);
        customerWasBilled(590);
    });

    it.each([['on its own', send], ['in bulk', bulkSend]])('is paid when nothing is left, %s, and the customer still gets it', async (_how, act) => {
        await seedDraftWithWaiting(990);
        expect((await act()).status).toBe(200);
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'PAID', balance: 0 });
        expect(fakePrisma.invoice.rows[0].paidAt.toISOString()).toBe(TAKEN);
        customerWasBilled(0);
    });

    it('does the same when the technician sends it', async () => {
        await seedDraftWithWaiting(400);
        const res = await request(app).post(`/finance/jobs/${JOB}/field-invoice`).set('Authorization', tech());
        expect(res.status).toBeLessThan(300);
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'PARTIAL', balance: 590 });
        customerWasBilled(590);
    });

    it('will not send a draft with a line that still needs a price', async () => {
        await seedDraftWithWaiting(400);
        fakePrisma.auditLog.rows = fakePrisma.auditLog.rows.filter((a: any) => a.action !== 'LINE_ITEM_PRICED');
        fakePrisma.jobLineItem.rows[0].unitPrice = 0;
        expect((await send()).status).toBe(409);
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'DRAFT', balance: 990 });
        expect(fakePrisma.payment.rows).toEqual([]);
        expect(notificationService.notifyCustomer).not.toHaveBeenCalled();
    });

    it('sends an invoice that already took the money while it was a draft', async () => {
        await pay({ method: 'CASH', amount: 400 });
        priceLine();
        await invoiceJob();
        const [invoice] = fakePrisma.invoice.rows;
        invoice.job = fakePrisma.job.rows[0];
        const res = await request(app).post('/finance/invoices/bulk-send').set('Authorization', office()).send({ ids: [invoice.id] });
        expect(res.body.data).toMatchObject({ issued: 1, failed: 0 });
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'PARTIAL', balance: 600 });
        expect(fakePrisma.payment.rows).toHaveLength(1);
        customerWasBilled(600);
    });
});

describe('a part payment on a draft nobody sent', () => {
    it('leaves it a draft, also when the payment is reversed', async () => {
        priceLine();
        expect((await pay({ method: 'CASH', amount: 400 })).body.data).toEqual({ recorded: true, settled: false });
        const [invoice] = fakePrisma.invoice.rows;
        expect(invoice).toMatchObject({ status: 'DRAFT', balance: 600 });

        const [payment] = fakePrisma.payment.rows;
        const reversed = await request(app).post(`/payments/${payment.id}/reverse`).set('Authorization', office('ADMIN')).send({ reason: 'Counted wrong' });
        expect(reversed.status).toBeLessThan(300);
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'DRAFT', balance: 1000 });
    });
});

describe('money taken on site that has no invoice to go to', () => {
    it('is kept when the job was cancelled, and the office is told what to do', async () => {
        fakePrisma.job.rows[0].status = 'CANCELED';
        priceLine();
        const res = await pay({ method: 'CASH', amount: 500 });
        expect(res.status).toBe(201);
        expect(res.body.data).toEqual({ recorded: true, settled: false, pending: true, pendingReason: 'JOB_CANCELED' });
        expect(sitePayment()).toMatchObject({ amount: 500, recordedById: THEMBA });
        expect(sitePayment().takenAt.toISOString()).toBe(TAKEN);
        expect(fakePrisma.invoice.rows).toEqual([]);
        expect(notificationService.notifyStaff).toHaveBeenCalledWith(COMPANY, 'Payment taken on site', expect.stringContaining('the job is cancelled'), expect.stringMatching(/^\/jobs\//));
    });

    it('is kept when the invoice was voided, and goes onto the new one', async () => {
        priceLine();
        await fakePrisma.invoice.create({ data: { id: 'inv_void', companyId: COMPANY, jobId: JOB, status: 'VOID', invoiceNumber: 'INV-1', items: [], total: 900, balance: 0 } });
        const res = await pay({ method: 'CASH', amount: 400 });
        expect(res.status).toBe(201);
        expect(res.body.data).toEqual({ recorded: true, settled: false, pending: true, pendingReason: 'INVOICE_VOID' });
        expect(notificationService.notifyStaff).toHaveBeenCalledWith(COMPANY, 'Payment taken on site', expect.stringContaining('invoice is void'), expect.stringMatching(/^\/jobs\//));

        fakePrisma.job.rows[0].invoice = fakePrisma.invoice.rows[0];
        expect((await invoiceJob()).status).toBeLessThan(300);
        const made = fakePrisma.invoice.rows.find((i: any) => i.id !== 'inv_void');
        expect(made).toMatchObject({ total: 1000, balance: 600 });
        expect(fakePrisma.payment.rows).toMatchObject([{ amount: 400, invoiceId: made.id }]);
    });

    it('is only taken from people allowed on the job, late work included', async () => {
        fakePrisma.job.rows[0].status = 'CANCELED';
        fakePrisma.job.rows[0].techId = 'tech_new';
        expect((await pay({ method: 'CASH', amount: 500 })).status).toBe(403);
        expect(fakePrisma.sitePayment.rows).toEqual([]);

        fakePrisma.auditLog.rows.push({ id: 'moved', companyId: COMPANY, entityType: 'JOB', entityId: JOB, action: 'JOB_CREW_REMOVED', metadata: { userIds: [THEMBA] }, createdAt: new Date(Date.now() - 3_600_000) });
        expect((await pay({ method: 'CASH', amount: 500 })).status).toBe(201);
        expect(fakePrisma.sitePayment.rows).toHaveLength(1);
    });
});

describe('money taken on site before the job can be invoiced', () => {
    it('is kept once with its real time, without a price hint, and the office is told', async () => {
        for (let i = 0; i < 2; i++) {
            const res = await pay({ method: 'CASH', amount: 500 }, 'tap-0000-0001');
            expect(res.status).toBe(201);
            expect(res.body.data).toEqual({ recorded: true, settled: false, pending: true, pendingReason: 'UNPRICED' });
        }
        expect(fakePrisma.sitePayment.rows).toHaveLength(1);
        expect(sitePayment()).toMatchObject({ companyId: COMPANY, jobId: JOB, amount: 500, method: 'CASH', recordedById: THEMBA });
        expect(sitePayment().takenAt.toISOString()).toBe(TAKEN);
        expect(fakePrisma.invoice.rows).toEqual([]);
        expect(notificationService.notifyStaff).toHaveBeenCalledTimes(1);
        expect(notificationService.notifyStaff).toHaveBeenCalledWith(COMPANY, 'Payment taken on site', expect.stringContaining('Themba Nkosi'), expect.stringMatching(/^\/jobs\//));
    });

    it('becomes a payment on the invoice, dated when it was taken, exactly once', async () => {
        await pay({ method: 'CARD_MACHINE', amount: 400, reference: 'slip 7' });
        priceLine();
        expect((await invoiceJob()).status).toBeLessThan(300);

        expect(fakePrisma.payment.rows).toHaveLength(1);
        const [payment] = fakePrisma.payment.rows;
        expect(payment).toMatchObject({ amount: 400, method: 'OTHER', status: 'SUCCEEDED', metadata: { source: 'field', channel: 'card-machine', recordedBy: THEMBA, reference: 'slip 7' } });
        expect(payment.paidAt.toISOString()).toBe(TAKEN);
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'DRAFT', total: 1000, balance: 600 });
        expect(sitePayment().paymentId).toBe(payment.id);
        expect(await listed()).toEqual([]);

        expect((await act(sitePayment().id, 'attach', {})).status).toBe(409);
        expect((await act(sitePayment().id, 'remove', { reason: 'mistake' })).status).toBe(409);
        expect(fakePrisma.payment.rows).toHaveLength(1);
    });

    it('is added when a draft that missed a price is refreshed', async () => {
        await fakePrisma.invoice.create({ data: { id: 'inv_1', companyId: COMPANY, jobId: JOB, customerId: 'cust_1', status: 'DRAFT', invoiceNumber: 'INV-1', items: [], subtotal: 0, tax: 0, total: 0, balance: 0 } });
        expect((await pay({ method: 'CASH', amount: 400 })).body.data.pending).toBe(true);
        priceLine();
        const res = await request(app).post('/finance/invoices/inv_1/resync-from-job').set('Authorization', office());
        expect(res.status).toBe(200);
        expect(fakePrisma.payment.rows).toMatchObject([{ amount: 400, invoiceId: 'inv_1' }]);
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'DRAFT', total: 1000, balance: 600 });
    });

    it('is added by the bulk run too', async () => {
        await pay({ method: 'CASH', amount: 1000 });
        priceLine();
        const res = await request(app).post('/finance/invoices/bulk-generate').set('Authorization', office()).send({ jobIds: [JOB] });
        expect(res.status).toBeLessThan(300);
        expect(fakePrisma.payment.rows).toHaveLength(1);
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'DRAFT', balance: 0 });
    });

    it('keeps more than was owed as an overpayment, and leaves a further payment waiting with a note', async () => {
        await pay({ method: 'CASH', amount: 1200 });
        await pay({ method: 'EFT', amount: 50 });
        fakePrisma.sitePayment.rows[1].takenAt = new Date();
        priceLine();
        await invoiceJob();
        expect(fakePrisma.payment.rows).toHaveLength(1);
        expect(fakePrisma.payment.rows[0]).toMatchObject({ amount: 1200, metadata: { overpayment: 200 } });
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'DRAFT', balance: 0 });
        expect(await listed()).toEqual([expect.objectContaining({ amount: 50, note: 'The invoice had nothing left to pay.' })]);
    });

    it('waits for the office when no amount was typed, and never blocks the invoice', async () => {
        await pay({ method: 'CASH' });
        priceLine();
        expect((await invoiceJob()).status).toBeLessThan(300);
        expect(fakePrisma.payment.rows).toEqual([]);
        sitePayment().recordedBy = fakePrisma.user.rows[0];
        const [waiting] = await listed();
        expect(waiting).toMatchObject({ amount: null, takenBy: 'Themba Nkosi', note: expect.stringContaining('amount was not typed in') });

        expect((await act(waiting.id, 'attach', {})).status).toBe(400);
        const added = await act(waiting.id, 'attach', { amount: 1000 });
        expect(added.body.data).toEqual({ attached: true });
        expect(fakePrisma.payment.rows[0].paidAt.toISOString()).toBe(TAKEN);
        expect(fakePrisma.invoice.rows[0]).toMatchObject({ status: 'DRAFT', balance: 0 });
    });

    it('can be removed by the office with a reason, and is then never invoiced', async () => {
        await pay({ method: 'CASH', amount: 500 });
        const { id } = sitePayment();
        expect((await act(id, 'remove', {})).status).toBe(400);
        expect((await act(id, 'remove', { reason: 'Recorded twice' })).status).toBe(200);
        expect(sitePayment()).toMatchObject({ removedById: 'office_1', removedReason: 'Recorded twice' });
        priceLine();
        await invoiceJob();
        expect(fakePrisma.payment.rows).toEqual([]);
        expect(fakePrisma.auditLog.rows.some((a: any) => a.action === 'SITE_PAYMENT_REMOVED')).toBe(true);
    });

    it('is closed to technicians, other roles and other companies', async () => {
        await pay({ method: 'CASH', amount: 500 });
        const { id } = sitePayment();
        const list = (auth: string) => request(app).get(`/payments/jobs/${JOB}/site-payments`).set('Authorization', auth);
        expect((await list(tech())).status).toBe(403);
        expect((await list(office('CSR'))).status).toBe(403);
        expect((await list(office('ADMIN', 'company_2'))).body.data.payments).toEqual([]);
        for (const [action, body] of [['attach', { amount: 5 }], ['remove', { reason: 'mistake' }]] as const) {
            expect((await act(id, action, body, tech())).status).toBe(403);
            expect((await act(id, action, body, office('DISPATCHER'))).status).toBe(403);
            expect((await act(id, action, body, office('ADMIN', 'company_2'))).status).toBe(404);
        }
        expect(sitePayment().paymentId ?? sitePayment().removedAt ?? null).toBeNull();

        const strangers = await request(app).post(`/payments/jobs/${JOB}/field-payment`).set('Authorization', tech('tech_other')).send({ method: 'CASH' });
        expect(strangers.status).toBe(403);
    });
});
