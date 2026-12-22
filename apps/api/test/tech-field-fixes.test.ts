import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

vi.mock('../src/services/socket.service', () => ({
    socketService: { emitToCompany: vi.fn(), emitToUser: vi.fn() },
}));

const { notifyUser, notifyCustomer } = vi.hoisted(() => ({ notifyUser: vi.fn(), notifyCustomer: vi.fn() }));
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: { notifyCustomer, notifyUser, notify: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';
import { paymentsRouter } from '../src/routes/payments';
import { digitalFormsRouter } from '../src/routes/digitalForms';

const app: Express = (() => {
    const a = express();
    a.use(express.json());
    a.use(deserializeUser);
    a.use('/jobs', jobRouter);
    a.use('/payments', paymentsRouter);
    a.use('/digital-forms', digitalFormsRouter);
    a.use(errorHandler);
    return a;
})();

const COMPANY = 'company_1';
const BONGANI = 'user_bongani';
const LERATO = 'user_lerato';
const VAN = 'van_1';
const JOB = '11111111-1111-4111-8111-111111111111';

const as = (userId: string) => authHeader({ role: 'TECHNICIAN', userId });

const seedCrewJob = (over: Record<string, unknown> = {}) => {
    fakePrisma.job.seed([
        {
            id: JOB, companyId: COMPANY, techId: null, vanId: VAN, status: 'ASSIGNED', title: 'Burst pipe',
            customerId: 'cust_1', checklist: [], signatures: [{ id: 's1', signerName: 'C', signedAt: new Date() }], ...over,
        },
    ]);
    fakePrisma.vanMember.seed([
        { id: 'vm1', vanId: VAN, userId: BONGANI, van: { id: VAN, companyId: COMPANY } },
        { id: 'vm2', vanId: VAN, userId: LERATO, van: { id: VAN, companyId: COMPANY } },
    ]);
    fakePrisma.user.seed([
        { id: BONGANI, companyId: COMPANY, firstName: 'Bongani', lastName: 'Zulu' },
        { id: LERATO, companyId: COMPANY, firstName: 'Lerato', lastName: 'Mokoena' },
    ]);
};

beforeEach(() => {
    fakePrisma.$reset();
    notifyUser.mockClear();
    notifyCustomer.mockClear();
});

describe('crew job clocks every crew member (Q-17)', () => {
    it('clocks both people when one taps, and tells the other', async () => {
        seedCrewJob();
        const res = await request(app).patch(`/jobs/${JOB}/status`).set('Authorization', as(LERATO)).send({ status: 'EN_ROUTE' });
        expect(res.status).toBe(200);

        const open = fakePrisma.timeEntry.rows.filter((e: any) => !e.endTime);
        expect(open.map((e: any) => e.userId).sort()).toEqual([BONGANI, LERATO]);
        expect(open.every((e: any) => e.type === 'TRAVEL' && e.jobId === JOB)).toBe(true);

        await Promise.resolve();
        expect(notifyUser).toHaveBeenCalledWith(BONGANI, COMPANY, 'ALERT', expect.stringContaining('Lerato Mokoena'), 'Burst pipe', expect.anything());
        expect(notifyUser).not.toHaveBeenCalledWith(LERATO, expect.anything(), expect.anything(), expect.anything(), expect.anything(), expect.anything());
    });

    it('swaps travel for on-site time for the whole crew and stops them on completion', async () => {
        seedCrewJob();
        await request(app).patch(`/jobs/${JOB}/status`).set('Authorization', as(LERATO)).send({ status: 'EN_ROUTE' });
        await request(app).patch(`/jobs/${JOB}/status`).set('Authorization', as(LERATO)).send({ status: 'ON_SITE' });

        let open = fakePrisma.timeEntry.rows.filter((e: any) => !e.endTime);
        expect(open.map((e: any) => `${e.userId}:${e.type}`).sort()).toEqual([`${BONGANI}:WRENCH`, `${LERATO}:WRENCH`]);

        await request(app).patch(`/jobs/${JOB}/status`).set('Authorization', as(LERATO)).send({ status: 'COMPLETED' });
        open = fakePrisma.timeEntry.rows.filter((e: any) => !e.endTime);
        expect(open).toHaveLength(0);
        const forBongani = fakePrisma.timeEntry.rows.filter((e: any) => e.userId === BONGANI);
        expect(forBongani.length).toBe(2);
    });

    it('leaves a crew mate who is clocked in on another job alone', async () => {
        seedCrewJob();
        fakePrisma.timeEntry.seed([
            { id: 'te_other', companyId: COMPANY, userId: BONGANI, jobId: 'job_elsewhere', type: 'WRENCH', startTime: new Date(Date.now() - 3600_000), endTime: null },
        ]);
        await request(app).patch(`/jobs/${JOB}/status`).set('Authorization', as(LERATO)).send({ status: 'EN_ROUTE' });
        const other = fakePrisma.timeEntry.rows.find((e: any) => e.id === 'te_other');
        expect(other.endTime).toBeFalsy();
        expect(fakePrisma.timeEntry.rows.filter((e: any) => e.userId === BONGANI && e.jobId === JOB)).toHaveLength(0);
    });
});

describe('tech records a payment taken on site (Q-25)', () => {
    const seedInvoice = (over: Record<string, unknown> = {}) =>
        fakePrisma.invoice.seed([
            { id: 'inv_1', companyId: COMPANY, jobId: JOB, invoiceNumber: 'INV-1', status: 'SENT', total: 1150, subtotal: 1000, tax: 150, balance: 1150, ...over },
        ]);
    const pay = (userId: string, body: Record<string, unknown>) =>
        request(app).post(`/payments/jobs/${JOB}/field-payment`).set('Authorization', as(userId)).send(body);

    it('settles the whole balance when no amount is sent, without showing amounts to the tech', async () => {
        seedCrewJob();
        seedInvoice();
        const res = await pay(BONGANI, { method: 'CASH' });
        expect(res.status).toBe(201);
        expect(res.body.data).toEqual({ recorded: true, settled: true });
        const invoice = await fakePrisma.invoice.findFirst({ where: { id: 'inv_1' } });
        expect(invoice.status).toBe('PAID');
        expect(Number(invoice.balance)).toBe(0);
        const payment = fakePrisma.payment.rows[0];
        expect(payment.method).toBe('CASH');
        expect(payment.metadata).toMatchObject({ source: 'field', recordedBy: BONGANI });
    });

    it('records a part payment by card machine with a reference', async () => {
        seedCrewJob();
        seedInvoice();
        const res = await pay(LERATO, { method: 'CARD_MACHINE', amount: 400, reference: 'SLIP-77' });
        expect(res.status).toBe(201);
        expect(res.body.data.settled).toBe(false);
        const invoice = await fakePrisma.invoice.findFirst({ where: { id: 'inv_1' } });
        expect(invoice.status).toBe('PARTIAL');
        expect(Number(invoice.balance)).toBe(750);
        expect(fakePrisma.payment.rows[0].metadata).toMatchObject({ channel: 'card-machine', reference: 'SLIP-77' });
    });

    it('refuses more than the balance', async () => {
        seedCrewJob();
        seedInvoice();
        const res = await pay(BONGANI, { method: 'EFT', amount: 2000 });
        expect(res.status).toBe(400);
        expect(fakePrisma.payment.rows).toHaveLength(0);
    });

    it('refuses a tech who is not on the job or its van', async () => {
        seedCrewJob();
        seedInvoice();
        const res = await pay('user_stranger', { method: 'CASH' });
        expect(res.status).toBe(403);
        expect(fakePrisma.payment.rows).toHaveLength(0);
    });

    it('refuses an invoice that is already paid', async () => {
        seedCrewJob();
        seedInvoice({ status: 'PAID', balance: 0 });
        const res = await pay(BONGANI, { method: 'CASH' });
        expect(res.status).toBe(409);
    });
});

describe('a tech corrects a line item quantity (Q-41)', () => {
    const seedItem = () =>
        fakePrisma.jobLineItem.seed([{ id: 'li_1', jobId: JOB, name: 'Labour per hour', quantity: 4, unitPrice: 520, total: 2080, unitCost: 200, type: 'LABOR' }]);
    const patch = (userId: string, quantity: number) =>
        request(app).patch(`/jobs/${JOB}/line-items/li_1/quantity`).set('Authorization', as(userId)).send({ quantity });

    it('updates the quantity and returns no prices', async () => {
        seedCrewJob();
        seedItem();
        const res = await patch(BONGANI, 3);
        expect(res.status).toBe(200);
        expect(res.body.data.item.quantity).toBe(3);
        expect(res.body.data.item).not.toHaveProperty('unitPrice');
        expect(res.body.data.item).not.toHaveProperty('total');
        expect(res.body.data.item).not.toHaveProperty('unitCost');
        const row = await fakePrisma.jobLineItem.findFirst({ where: { id: 'li_1' } });
        expect(Number(row.total)).toBe(1560);
    });

    it('is locked once the job is invoiced', async () => {
        seedCrewJob();
        seedItem();
        fakePrisma.invoice.seed([{ id: 'inv_1', companyId: COMPANY, jobId: JOB, status: 'SENT', balance: 100 }]);
        expect((await patch(BONGANI, 3)).status).toBe(409);
    });

    it('rejects a tech who is not assigned and an invalid quantity', async () => {
        seedCrewJob();
        seedItem();
        expect((await patch('user_stranger', 3)).status).toBe(403);
        expect((await patch(BONGANI, 0)).status).toBeGreaterThanOrEqual(400);
    });
});

describe('a submitted form cannot be submitted twice by accident (Q-12)', () => {
    const TPL = '22222222-2222-4222-8222-222222222222';
    const submit = (data: Record<string, unknown> = { ok: true }) =>
        request(app).post('/digital-forms/submissions').set('Authorization', as(BONGANI)).send({ templateId: TPL, jobId: JOB, data });

    it('answers a repeat of the same answers with 409 and keeps one record', async () => {
        // fakePrisma stamps new rows with this fixed createdAt.
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-14T00:05:00.000Z') });
        seedCrewJob();
        fakePrisma.digitalFormTemplate.seed([{ id: TPL, companyId: COMPANY, name: 'Site check', active: true, schema: {} }]);
        expect((await submit()).status).toBe(201);
        const again = await submit();
        expect(again.status).toBe(409);
        expect(again.body.message).toMatch(/same answers/);
        expect(fakePrisma.digitalFormSubmission.rows).toHaveLength(1);
        vi.useRealTimers();
    });

    it('spots a repeat even when the stored answers come back reordered with delivery meta', async () => {
        seedCrewJob();
        fakePrisma.digitalFormTemplate.seed([{ id: TPL, companyId: COMPANY, name: 'Site check', active: true, schema: {} }]);
        fakePrisma.digitalFormSubmission.seed([
            {
                id: 'sub_stored', companyId: COMPANY, jobId: JOB, templateId: TPL, createdAt: new Date(),
                data: { pressure: 400, ok: true, __meta: { sentAt: new Date().toISOString(), sentChannels: ['EMAIL'] } },
            },
        ]);
        const again = await submit({ ok: true, pressure: 400 });
        expect(again.status).toBe(409);
    });

    it('accepts a corrected form for the same job', async () => {
        seedCrewJob();
        fakePrisma.digitalFormTemplate.seed([{ id: TPL, companyId: COMPANY, name: 'Site check', active: true, schema: {} }]);
        expect((await submit({ ok: true })).status).toBe(201);
        expect((await submit({ ok: false })).status).toBe(201);
        expect(fakePrisma.digitalFormSubmission.rows).toHaveLength(2);
    });

    it('returns the submitted answers and who can issue a CoC to a tech without the permission', async () => {
        seedCrewJob();
        const COC = '33333333-3333-4333-8333-333333333333';
        fakePrisma.digitalFormTemplate.seed([{ id: COC, companyId: COMPANY, name: 'Gas CoC', active: true, schema: { requiresCoc: true } }]);
        fakePrisma.user.seed([{ id: 'user_plumber', companyId: COMPANY, status: 'ACTIVE', firstName: 'Sipho', lastName: 'Dlamini', permissions: { canIssueCoC: true } }]);
        fakePrisma.digitalFormSubmission.seed([
            { id: 'sub_1', companyId: COMPANY, jobId: JOB, templateId: COC, userId: LERATO, createdAt: new Date(), data: { pressure: '2bar' }, signatureUrl: null },
        ]);
        const res = await request(app).get(`/digital-forms/jobs/${JOB}/forms`).set('Authorization', as(BONGANI));
        expect(res.status).toBe(200);
        expect(res.body.data.cocIssuers).toEqual(['Sipho Dlamini']);
        expect(res.body.data.submissions[0].answers).toEqual({ pressure: '2bar' });
        expect(res.body.data.submissions[0]).not.toHaveProperty('data');
    });
});

describe('payment receipt (Q-49)', () => {
    it('sends a receipt to the job customer after a payment, and not for bulk EFT', async () => {
        const { paymentsService } = await import('../src/modules/payments/payments.service');
        fakePrisma.job.seed([{ id: 'job_r', companyId: COMPANY, customerId: 'cust_9' }]);
        fakePrisma.invoice.seed([{ id: 'inv_r', companyId: COMPANY, jobId: 'job_r', invoiceNumber: 'INV-9', status: 'SENT', total: 500, balance: 500 }]);

        await paymentsService._recordPayment({ invoiceId: 'inv_r', amount: 200, paymentIntentId: null, method: 'CASH' });
        await vi.waitFor(() => expect(notifyCustomer).toHaveBeenCalledTimes(1));
        expect(notifyCustomer).toHaveBeenCalledWith('cust_9', COMPANY, 'PAYMENT_RECEIPT', {
            invoiceId: 'inv_r', invoiceNumber: 'INV-9', amount: 200, balance: 300,
        });

        await paymentsService._recordPayment({ invoiceId: 'inv_r', amount: 100, paymentIntentId: null, method: 'EFT', metadata: { source: 'bulk-eft' } });
        await new Promise((r) => setTimeout(r, 20));
        expect(notifyCustomer).toHaveBeenCalledTimes(1);
    });
});
