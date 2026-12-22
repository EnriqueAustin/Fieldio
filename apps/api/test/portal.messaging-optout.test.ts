import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp } from './helpers/app';
import { emailService } from '../src/services/notifications/email.service';
import { smsService } from '../src/services/notifications/sms.service';
import { notificationService } from '../src/services/notifications/notification.service';

const app = buildTestApp();
const COMPANY = 'company_1';
const customer = (id: string) => fakePrisma.customer.rows.find((c: any) => c.id === id);
const setMessaging = (token: string, body: Record<string, unknown>) =>
    request(app).put(`/public/portal/${token}/messaging`).send(body);

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.company.seed([
        { id: COMPANY, name: 'Mthembu Plumbing', settings: {} },
        { id: 'company_2', name: 'Other Co', settings: {} },
    ]);
    const contact = { phone: '+27821112222', email: 'thabo@example.test', messagingOptOutAt: null, emailOptOutAt: null };
    fakePrisma.customer.seed([
        { id: 'cust_1', companyId: COMPANY, name: 'Thabo', ...contact },
        { id: 'cust_2', companyId: COMPANY, name: 'Lindiwe', ...contact, phone: '+27823334444' },
        { id: 'cust_other', companyId: 'company_2', name: 'Thabo', ...contact },
    ]);
    const expiresAt = new Date(Date.now() + 86_400_000);
    fakePrisma.customerPortalToken.seed([
        { id: 't1', token: 'tok_1', companyId: COMPANY, customerId: 'cust_1', expiresAt },
        { id: 't2', token: 'tok_old', companyId: COMPANY, customerId: 'cust_1', expiresAt: new Date(0) },
    ]);
});

afterEach(() => vi.restoreAllMocks());

describe('PUT /public/portal/:token/messaging', () => {
    it('opts out only the customer the link belongs to, and audits it', async () => {
        const res = await setMessaging('tok_1', { optOut: true });
        expect(res.status).toBe(200);
        expect(res.body.data.messaging).toEqual({ smsStopped: true, emailStopped: true });
        expect(customer('cust_1').messagingOptOutAt).toBeInstanceOf(Date);
        expect(customer('cust_1').emailOptOutAt).toBeInstanceOf(Date);
        for (const id of ['cust_2', 'cust_other']) {
            expect(customer(id)).toMatchObject({ messagingOptOutAt: null, emailOptOutAt: null });
        }
        expect(fakePrisma.auditLog.rows).toHaveLength(1);
        expect(fakePrisma.auditLog.rows[0]).toMatchObject({
            companyId: COMPANY, userId: null, action: 'CUSTOMER_MESSAGING_OPT_OUT', entityId: 'cust_1', entityType: 'CUSTOMER',
        });
    });

    it('cannot name another customer in the body', async () => {
        expect((await setMessaging('tok_1', { optOut: true, customerId: 'cust_2' })).status).toBe(400);
        expect(fakePrisma.auditLog.rows).toHaveLength(0);
        expect(customer('cust_2').messagingOptOutAt).toBeNull();
    });

    it('can be undone, and repeating a choice writes nothing', async () => {
        await setMessaging('tok_1', { optOut: true });
        const since = customer('cust_1').messagingOptOutAt;
        await setMessaging('tok_1', { optOut: true });
        expect(customer('cust_1').messagingOptOutAt).toBe(since);
        const res = await setMessaging('tok_1', { optOut: false });
        expect(res.body.data.messaging).toEqual({ smsStopped: false, emailStopped: false });
        expect(customer('cust_1')).toMatchObject({ messagingOptOutAt: null, emailOptOutAt: null });
        expect(fakePrisma.auditLog.rows.map((r: any) => r.action)).toEqual([
            'CUSTOMER_MESSAGING_OPT_OUT',
            'CUSTOMER_MESSAGING_OPT_IN',
        ]);
    });

    it('refuses unknown, expired and deleted-customer links', async () => {
        expect((await setMessaging('nope', { optOut: true })).status).toBe(404);
        expect((await setMessaging('tok_old', { optOut: true })).status).toBe(410);
        customer('cust_1').deletedAt = new Date();
        expect((await setMessaging('tok_1', { optOut: true })).status).toBe(404);
        expect(customer('cust_1').messagingOptOutAt).toBeNull();
    });
});

describe('notifyCustomer after a portal opt-out', () => {
    const notify = () =>
        notificationService.notifyCustomer('cust_1', COMPANY, 'ESTIMATE_SENT', { estimateId: 'e1', total: 100, viewUrl: 'https://x.test' });

    it('sends nothing and reports opted_out, then sends again once undone', async () => {
        const email = vi.spyOn(emailService, 'sendEstimate').mockResolvedValue({ ok: true } as any);
        const sms = vi.spyOn(smsService, 'sendEstimate').mockResolvedValue({ ok: true } as any);

        await setMessaging('tok_1', { optOut: true });
        expect(await notify()).toEqual({ channels: [], skipped: 'opted_out' });
        expect(email).not.toHaveBeenCalled();
        expect(sms).not.toHaveBeenCalled();

        await setMessaging('tok_1', { optOut: false });
        expect((await notify()).channels).toContain('EMAIL');
    });

    it('a STOP reply alone still leaves email on', async () => {
        const email = vi.spyOn(emailService, 'sendEstimate').mockResolvedValue({ ok: true } as any);
        customer('cust_1').messagingOptOutAt = new Date();
        expect(await notify()).toEqual({ channels: ['EMAIL'] });
        expect(email).toHaveBeenCalledOnce();
    });
});
