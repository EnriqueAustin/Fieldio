import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
const { notifyCustomer } = vi.hoisted(() => ({ notifyCustomer: vi.fn() }));
vi.mock('../src/services/notifications/notification.service', async (original) => {
    const actual = await original<typeof import('../src/services/notifications/notification.service')>();
    return { ...actual, notificationService: { ...actual.notificationService, notifyCustomer } };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';
import { customerService } from '../src/modules/customers/customers.service';
import { estimateFollowupsService } from '../src/modules/estimates/followups.service';

const app = buildTestApp();
const COMPANY = 'company_1';
const office = authHeader({ role: 'OFFICE' });
const line = { name: 'DB board', quantity: 1, unitPrice: 1000, total: 1000, type: 'SERVICE' };

beforeEach(() => {
    fakePrisma.$reset();
    notifyCustomer.mockReset().mockResolvedValue({ channels: ['EMAIL'] });
    fakePrisma.company.seed([{ id: COMPANY, name: 'Khumalo Electrical', billingStatus: 'PAID', settings: {} }]);
    fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Mrs Ebrahim', email: 'f@qa.test', phone: null }]);
    fakePrisma.estimate.seed([
        { id: 'est_1', companyId: COMPANY, customerId: 'cust_1', status: 'DRAFT', total: 500, sentAt: null, items: [line] },
    ]);
});

const post = (path: string, body?: object) => request(app).post(path).set('Authorization', office).send(body);

describe('sending a quote', () => {
    it('links the customer straight to that quote', async () => {
        const res = await post('/finance/estimates/est_1/send');
        expect(res.body.data.url).toMatch(/\/portal\/[0-9a-f]{64}\?quote=est_1$/);
        expect(notifyCustomer.mock.calls[0][3].viewUrl).toBe(res.body.data.url);
        expect(res.body.data.delivery).toMatchObject({ sent: true });
    });

    it('says so when the customer could not be reached', async () => {
        notifyCustomer.mockResolvedValue({ channels: [], skipped: 'no_contact' });
        const res = await post('/finance/estimates/est_1/send');
        expect(res.status).toBe(200);
        expect(res.body.data.delivery.sent).toBe(false);
        expect(res.body.data.delivery.notSentReason).toMatch(/no email address or mobile number/);
    });
});

describe('chasing an open quote', () => {
    it('sends the customer a link they can open, never an office page', async () => {
        const sentAt = new Date(Date.now() - 4 * 86_400_000);
        await fakePrisma.estimate.update({ where: { id: 'est_1' }, data: { status: 'SENT', sentAt, followupCount: 0, followupLastSentAt: null } });
        await estimateFollowupsService.runSweep();
        expect(notifyCustomer).toHaveBeenCalledTimes(1);
        const { viewUrl } = notifyCustomer.mock.calls[0][3];
        expect(viewUrl).toMatch(/\/portal\/[0-9a-f]{64}\?quote=est_1$/);
    });
});

describe('writing a quote', () => {
    const quote = (extra: object) => ({ customerId: 'cust_1', items: [line], total: 1000, ...extra });

    it('refuses a negative line with words the office can act on', async () => {
        const items = [line, { ...line, name: 'Discount', unitPrice: -500, total: -500 }];
        const res = await post('/finance/estimates', quote({ items }));
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/negative price/);
    });

    it('refuses a valid-until date in the past', async () => {
        const res = await post('/finance/estimates', quote({ validUntil: '2020-01-01' }));
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/in the past/);
    });

    it('names the field when the details are wrong', async () => {
        const res = await request(app)
            .patch('/finance/estimates/est_1')
            .set('Authorization', office)
            .send({ items: [{ ...line, quantity: 0 }] });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/quantity \(line 1\)/);
    });
});

describe('customer phone numbers', () => {
    it.each(['12', 'abc', '082 555'])('refuses %s', async (phone) => {
        await expect(customerService.create(COMPANY, { name: 'Test Person', phone })).rejects.toThrow(/full phone number/);
    });

    it.each(['082 555 0142', '+27 82 555 0142', '(033) 345-6789', ''])('accepts "%s"', async (phone) => {
        await expect(customerService.create(COMPANY, { name: 'Test Person', phone })).resolves.toBeTruthy();
    });
});
