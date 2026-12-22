import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/socket.service', () => ({
    socketService: { emitToCompany: vi.fn(), emitToUser: vi.fn() },
}));
vi.mock('../src/services/stripe.service', () => ({
    isStripeConfigured: () => true,
    stripeService: new Proxy({}, { get: () => () => { throw new Error('A refund must not call Stripe'); } }),
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { paymentsRouter } from '../src/routes/payments';
import { creditNotesRouter } from '../src/routes/creditNotes';
import { invoiceService } from '../src/modules/invoices/invoices.service';
import { statementsService } from '../src/modules/statements/statements.service';

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/payments', paymentsRouter);
app.use('/credit-notes', creditNotesRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
type Role = 'ADMIN' | 'OFFICE' | 'ACCOUNTANT' | 'DISPATCHER' | 'CSR' | 'SALES' | 'TECHNICIAN';
const send = (path: string, body: Record<string, unknown>, role: Role = 'OFFICE', companyId = COMPANY) =>
    request(app)
        .post(path)
        .set('Authorization', authHeader({ role, userId: 'user_1', companyId }))
        .send({ method: 'EFT', reason: 'Charged twice', ...body });
const refundPayment = (body: Record<string, unknown>, role?: Role, companyId?: string) =>
    send('/payments/pay_1/refund', body, role, companyId);
const invoice = () => fakePrisma.invoice.rows[0];

const seedPaid = (paid = 1150, over: Record<string, any> = {}) => {
    fakePrisma.invoice.seed([{
        id: 'inv_1', companyId: COMPANY, jobId: 'job_1', invoiceNumber: 'INV-00001', total: 1150,
        balance: Math.max(0, 1150 - paid), status: paid >= 1150 ? 'PAID' : 'PARTIAL',
        paidAt: paid >= 1150 ? new Date('2026-12-01T08:00:00Z') : null, job: { customerId: 'cust_1' }, ...over,
    }]);
    fakePrisma.payment.seed([{
        id: 'pay_1', companyId: COMPANY, invoiceId: 'inv_1', amount: paid, method: 'EFT', status: 'SUCCEEDED',
        createdAt: new Date('2026-12-01T08:00:00Z'),
    }]);
};
const seedCredit = (over: Record<string, any> = {}) =>
    fakePrisma.creditNote.seed([{
        id: 'cn_1', companyId: COMPANY, customerId: 'cust_1', invoiceId: 'inv_1', number: 'CN-00001', total: 150, status: 'APPLIED', ...over,
    }]);

beforeEach(() => fakePrisma.$reset());

describe('POST /payments/:id/refund', () => {
    it('refunds in full: the invoice is owed again, the payment stays on record and the action is audited', async () => {
        seedPaid();
        const res = await refundPayment({ amount: 1150, reference: 'FNB 881' });
        expect(res.status).toBe(201);
        expect(invoice()).toMatchObject({ balance: 1150, status: 'SENT', paidAt: null });
        expect(fakePrisma.payment.rows[0].status).toBe('SUCCEEDED');
        expect(fakePrisma.refund.rows[0]).toMatchObject({
            companyId: COMPANY, customerId: 'cust_1', invoiceId: 'inv_1', paymentId: 'pay_1', amount: 1150, method: 'EFT', createdById: 'user_1',
        });
        expect(fakePrisma.auditLog.rows).toEqual([
            expect.objectContaining({
                action: 'REFUND_RECORDED', userId: 'user_1',
                metadata: expect.objectContaining({ amount: 1150, method: 'EFT', reason: 'Charged twice', reference: 'FNB 881' }),
            }),
        ]);
    });

    it('refunds in part and allows the rest later, but not a cent more', async () => {
        seedPaid();
        expect((await refundPayment({ amount: 400.1, method: 'CASH' })).status).toBe(201);
        expect(invoice()).toMatchObject({ balance: 400.1, status: 'PARTIAL', paidAt: null });

        expect((await refundPayment({ amount: 749.91 })).status).toBe(400);
        expect((await refundPayment({ amount: 749.9, method: 'CARD' })).status).toBe(201);
        expect(invoice()).toMatchObject({ balance: 1150, status: 'SENT' });
        expect((await refundPayment({ amount: 0.01 })).status).toBe(409);
        expect(fakePrisma.refund.rows).toHaveLength(2);
    });

    it('refuses more than was paid and changes nothing', async () => {
        seedPaid(500);
        const res = await refundPayment({ amount: 500.01 });
        expect(res.status).toBe(400);
        expect(res.body.message).toContain('500.00');
        expect(fakePrisma.refund.rows).toHaveLength(0);
        expect(invoice()).toMatchObject({ balance: 650, status: 'PARTIAL' });
    });

    it('takes an overpayment back without reopening the invoice', async () => {
        seedPaid(1200);
        expect((await refundPayment({ amount: 50 })).status).toBe(201);
        expect(invoice()).toMatchObject({ balance: 0, status: 'PAID', paidAt: new Date('2026-12-01T08:00:00Z') });
    });

    it.each(['DISPATCHER', 'CSR', 'SALES', 'TECHNICIAN'] as const)('refuses a %s', async (role) => {
        seedPaid();
        seedCredit();
        expect((await refundPayment({ amount: 10 }, role)).status).toBe(403);
        expect((await send('/credit-notes/cn_1/refund', { amount: 10 }, role)).status).toBe(403);
        expect(fakePrisma.refund.rows).toHaveLength(0);
    });

    it.each(['ADMIN', 'OFFICE', 'ACCOUNTANT'] as const)('allows an %s', async (role) => {
        seedPaid();
        expect((await refundPayment({ amount: 10 }, role)).status).toBe(201);
    });

    it('hides another company\'s payment', async () => {
        seedPaid();
        expect((await refundPayment({ amount: 10 }, 'ADMIN', 'company_2')).status).toBe(404);
        expect(fakePrisma.refund.rows).toHaveLength(0);
    });

    it.each([{ amount: 0 }, { amount: -5 }, { amount: 1.005 }, { amount: 5, method: 'PAYFAST' }, { amount: 5, reason: '' }])(
        'refuses bad input %j',
        async (body) => {
            seedPaid();
            expect((await refundPayment(body)).status).toBe(400);
        },
    );

    it('refuses a refund dated before the payment, but allows the same day', async () => {
        seedPaid();
        expect((await refundPayment({ amount: 10, refundedAt: '2026-11-30' })).status).toBe(400);
        expect((await refundPayment({ amount: 10, refundedAt: '2026-12-01' })).status).toBe(201);
    });

    it('refuses a payment that never cleared, and one already reversed', async () => {
        seedPaid();
        for (const status of ['PENDING', 'FAILED', 'REFUNDED']) {
            fakePrisma.payment.rows[0].status = status;
            expect((await refundPayment({ amount: 10 })).status).toBe(409);
        }
    });
});

describe('POST /credit-notes/:id/refund', () => {
    it('pays out credit given after the invoice was paid, and the invoice stays settled', async () => {
        seedPaid();
        seedCredit();
        expect((await send('/credit-notes/cn_1/refund', { amount: 150.01 })).status).toBe(400);
        expect((await send('/credit-notes/cn_1/refund', { amount: 150 })).status).toBe(201);
        expect(invoice()).toMatchObject({ balance: 0, status: 'PAID' });
        expect((await send('/credit-notes/cn_1/refund', { amount: 1 })).status).toBe(409);
    });

    it('never hands back more in total than the customer paid', async () => {
        seedPaid();
        seedCredit();
        await send('/credit-notes/cn_1/refund', { amount: 150 });
        expect((await refundPayment({ amount: 1150 })).status).toBe(400);
        expect((await refundPayment({ amount: 1000 })).status).toBe(201);
        // All the money is back with the customer, so they owe the invoice less its credit.
        expect(invoice()).toMatchObject({ balance: 1000, status: 'SENT' });
    });

    it('refuses credit that went towards the invoice', async () => {
        seedPaid(1000, { balance: 0, status: 'PAID' });
        seedCredit();
        expect((await send('/credit-notes/cn_1/refund', { amount: 1 })).status).toBe(409);
    });

    it('caps a credit note without an invoice at what the customer has paid', async () => {
        seedPaid(100);
        seedCredit({ invoiceId: null, status: 'ISSUED', total: 500 });
        expect((await send('/credit-notes/cn_1/refund', { amount: 100.01 })).status).toBe(400);
        expect((await send('/credit-notes/cn_1/refund', { amount: 100 })).status).toBe(201);
        expect(fakePrisma.refund.rows[0]).toMatchObject({ invoiceId: null, creditNoteId: 'cn_1' });
    });

    it('refuses a draft, a void note and one not applied to its invoice yet', async () => {
        seedPaid();
        seedCredit();
        for (const status of ['DRAFT', 'VOID', 'ISSUED']) {
            fakePrisma.creditNote.rows[0].status = status;
            expect((await send('/credit-notes/cn_1/refund', { amount: 10 })).status).toBe(409);
        }
    });

    it('cannot be voided once refunded', async () => {
        seedPaid();
        seedCredit();
        await send('/credit-notes/cn_1/refund', { amount: 10 });
        const res = await request(app).post('/credit-notes/cn_1/void').set('Authorization', authHeader({ role: 'ADMIN', companyId: COMPANY }));
        expect(res.status).toBe(409);
        expect(fakePrisma.creditNote.rows[0].status).toBe('APPLIED');
    });
});

describe('refunds and the rest of the books', () => {
    const reverse = () => send('/payments/pay_1/reverse', { reason: 'Wrong invoice' });

    it('a refunded payment cannot also be reversed', async () => {
        seedPaid();
        await refundPayment({ amount: 100 });
        expect((await reverse()).status).toBe(409);
        expect(fakePrisma.payment.rows[0].status).toBe('SUCCEEDED');
    });

    it('a payment cannot be reversed once its money went out through a credit note', async () => {
        seedPaid();
        seedCredit();
        await send('/credit-notes/cn_1/refund', { amount: 150 });
        expect((await reverse()).status).toBe(409);
        expect(fakePrisma.payment.rows[0].status).toBe('SUCCEEDED');
        expect(invoice()).toMatchObject({ balance: 0, status: 'PAID' });
    });

    it('a mis-keyed second payment can still be reversed after the first was refunded', async () => {
        seedPaid();
        fakePrisma.payment.seed([{ ...fakePrisma.payment.rows[0], id: 'pay_2' }]);
        expect((await send('/payments/pay_2/refund', { amount: 200 })).status).toBe(201);
        expect((await reverse()).status).toBe(200);
        expect(invoice()).toMatchObject({ balance: 200, status: 'PARTIAL' });
    });

    it('reversing a payment keeps the credit already applied to the invoice', async () => {
        seedPaid(1000, { balance: 0, status: 'PAID' });
        seedCredit();
        expect((await reverse()).status).toBe(200);
        expect(invoice()).toMatchObject({ balance: 1000, status: 'SENT' });
    });

    it('an invoice can be voided once everything paid is refunded, not before', async () => {
        seedPaid();
        await refundPayment({ amount: 1000 });
        await expect(invoiceService.void('inv_1', COMPANY, 'Duplicate')).rejects.toMatchObject({ statusCode: 400 });
        await refundPayment({ amount: 150 });
        expect((await invoiceService.void('inv_1', COMPANY, 'Duplicate')).status).toBe('VOID');
    });

    it('a statement shows the refund and the customer owes it again', async () => {
        seedPaid(1150, { createdAt: new Date('2026-12-01T07:00:00Z') });
        fakePrisma.company.seed([{ id: COMPANY, settings: {} }]);
        fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Pillay' }]);
        await refundPayment({ amount: 300, refundedAt: '2026-12-10' });
        const build = (from: string, to: string) => statementsService.build(COMPANY, 'cust_1', new Date(from), new Date(to));

        const december = await build('2026-12-01', '2026-12-31');
        expect(december).toMatchObject({ invoicedTotal: 1150, paymentsTotal: 850, closingBalance: 300 });
        expect(december.lines.refunds).toHaveLength(1);
        expect((await build('2027-01-01', '2027-01-31')).openingBalance).toBe(300);
    });
});
