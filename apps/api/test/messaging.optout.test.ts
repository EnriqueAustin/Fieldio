import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';
import { config } from '../src/config/env';
import { parseOptKeyword } from '../src/services/notifications/opt-out';
import { smsService, withOptOutFooter } from '../src/services/notifications/sms.service';
import { logger } from '../src/utils/logger';
import { whatsappService } from '../src/services/notifications/whatsapp.service';
import { emailService } from '../src/services/notifications/email.service';
import { notificationService } from '../src/services/notifications/notification.service';
import { handleInboundOptKeyword } from '../src/modules/messaging/whatsapp-webhook';

const app = buildTestApp();
const INBOUND_PATH = '/public/messaging/twilio/inbound';
const COMPANY = 'company_1';
const originalEnv = process.env.NODE_ENV;
const originalToken = config.TWILIO_AUTH_TOKEN;
const originalFrom = config.TWILIO_FROM_NUMBER;
const originalWaId = config.WHATSAPP_PHONE_NUMBER_ID;
const PLATFORM_NUMBER = '+27215559999';

const inbound = (Body: string, From = '+27821112222', To = '+27215550000') =>
    request(app)
        .post(INBOUND_PATH)
        .type('form')
        .send({ From, To, Body, MessageSid: `SM${Math.random()}`, NumMedia: '0' });

const customer = (id: string) => fakePrisma.customer.rows.find((c: any) => c.id === id);

beforeEach(() => {
    fakePrisma.$reset();
    process.env.NODE_ENV = 'test';
    (config as any).TWILIO_AUTH_TOKEN = undefined;
    fakePrisma.company.seed([
        { id: COMPANY, name: 'Mthembu Plumbing', settings: { integrations: { twilio: { phoneNumber: '+27 21 555 0000' } } } },
        { id: 'company_2', name: 'Other Co', settings: {} },
    ]);
    fakePrisma.customer.seed([
        // Same person stored twice in different formats; both must opt out.
        { id: 'cust_1', companyId: COMPANY, name: 'Thabo Dlamini', phone: '082 111 2222', email: 'thabo@example.test', messagingOptOutAt: null },
        { id: 'cust_1b', companyId: COMPANY, name: 'Thabo (work)', phone: '+27-82-111-2222', email: null, messagingOptOutAt: null },
        { id: 'cust_2', companyId: COMPANY, name: 'Lindiwe Khumalo', phone: '+27823334444', email: null, messagingOptOutAt: null },
        // Same number at another company: never touched by a STOP sent to company_1.
        { id: 'cust_other', companyId: 'company_2', name: 'Thabo D', phone: '+27821112222', email: null, messagingOptOutAt: null },
    ]);
});

afterEach(() => {
    process.env.NODE_ENV = originalEnv;
    (config as any).TWILIO_AUTH_TOKEN = originalToken;
    (config as any).TWILIO_FROM_NUMBER = originalFrom;
    (config as any).WHATSAPP_PHONE_NUMBER_ID = originalWaId;
    vi.restoreAllMocks();
});

describe('parseOptKeyword', () => {
    it.each(['STOP', 'stop', '  Stop  ', 'STOPALL', 'unsubscribe', 'stop.'])(
        'reads %j as STOP',
        (body) => expect(parseOptKeyword(body)).toBe('STOP')
    );
    it.each(['START', 'unstop', ' Start '])('reads %j as START', (body) => expect(parseOptKeyword(body)).toBe('START'));
    // "Cancel" answers a reminder ("reply to confirm or reschedule"); it must not opt out.
    it.each(['Cancel', 'END', 'quit', 'please cancel my booking', 'stop by at 3', '', 'STOP STOP', null, undefined])(
        'ignores %j',
        (body) => expect(parseOptKeyword(body)).toBeNull()
    );
});

describe('Twilio inbound STOP / START', () => {
    it('opts out every customer of that company with the number and confirms once by TwiML', async () => {
        const res = await inbound('Stop');

        expect(res.status).toBe(200);
        expect(res.text).toMatch(/^<Response><Message>.*Mthembu Plumbing.*Reply START.*<\/Message><\/Response>$/);
        expect(customer('cust_1').messagingOptOutAt).toBeInstanceOf(Date);
        expect(customer('cust_1b').messagingOptOutAt).toBeInstanceOf(Date);
        expect(customer('cust_2').messagingOptOutAt).toBeNull();
        expect(customer('cust_other').messagingOptOutAt).toBeNull();
        // The office still sees the STOP in the inbox.
        expect(fakePrisma.smsMessage.rows.map((m: any) => m.body)).toEqual(['Stop']);
    });

    it('does not confirm a second time when the STOP is retried', async () => {
        await inbound('STOP');
        const res = await inbound('STOP');
        expect(res.text).toBe('<Response/>');
    });

    it('START clears the opt-out and confirms', async () => {
        await inbound('STOP');
        const res = await inbound('start');

        expect(res.text).toMatch(/<Message>.*Reply STOP to opt out\.<\/Message>/);
        expect(customer('cust_1').messagingOptOutAt).toBeNull();
        expect(customer('cust_1b').messagingOptOutAt).toBeNull();
    });

    it('treats an ordinary message containing "cancel" as a message, not an opt-out', async () => {
        const res = await inbound('Please cancel my booking for tomorrow');
        expect(res.text).toBe('<Response/>');
        expect(customer('cust_1').messagingOptOutAt).toBeNull();
    });

    it('matches a number stored in pairs ("082 333 44 44")', async () => {
        fakePrisma.customer.rows.find((c: any) => c.id === 'cust_2').phone = '082 333 44 44';
        await inbound('STOP', '+27823334444');
        expect(customer('cust_2').messagingOptOutAt).toBeInstanceOf(Date);
    });

    it('does nothing for a number with no customer', async () => {
        const res = await inbound('STOP', '+27829998888');
        expect(res.status).toBe(200);
        expect(res.text).toBe('<Response/>');
    });
});

describe('STOP on the shared platform number', () => {
    beforeEach(() => {
        (config as any).TWILIO_FROM_NUMBER = PLATFORM_NUMBER;
    });

    it('opts the number out at every company that has it, and confirms once', async () => {
        const res = await inbound('STOP', '+27821112222', PLATFORM_NUMBER);

        expect(res.status).toBe(200);
        expect(res.text.match(/<Message>/g)).toHaveLength(1);
        expect(res.text).toMatch(/messages from us/);
        expect(customer('cust_1').messagingOptOutAt).toBeInstanceOf(Date);
        expect(customer('cust_other').messagingOptOutAt).toBeInstanceOf(Date);
        expect(customer('cust_2').messagingOptOutAt).toBeNull();
        // Unroutable with two companies: the opt-out lands, the message itself is not filed.
        expect(fakePrisma.smsMessage.rows).toHaveLength(0);
    });

    it('ignores a tenant who typed the platform number into their settings', async () => {
        fakePrisma.company.rows.find((c: any) => c.id === 'company_2').settings = {
            integrations: { whatsapp: { businessNumber: '021 555 9999' } },
        };
        const res = await inbound('Is the plumber coming?', '+27823334444', PLATFORM_NUMBER);
        expect(res.status).toBe(200);
        expect(fakePrisma.smsMessage.rows).toHaveLength(0);

        await inbound('STOP', '+27821112222', PLATFORM_NUMBER);
        expect(customer('cust_1').messagingOptOutAt).toBeInstanceOf(Date);
        expect(customer('cust_other').messagingOptOutAt).toBeInstanceOf(Date);
    });

    it('applies across companies for WhatsApp sent to the platform phone number id', async () => {
        (config as any).WHATSAPP_PHONE_NUMBER_ID = 'platform-wa-id';
        fakePrisma.company.rows.find((c: any) => c.id === 'company_2').settings = {
            integrations: { whatsapp: { businessNumber: '27215550001' } },
        };
        const confirm = vi.spyOn(whatsappService, 'sendOptOutConfirmation');
        await handleInboundOptKeyword(
            { from: '27821112222', type: 'text', text: { body: 'stop' } },
            { display: '27215550001', phoneNumberId: 'platform-wa-id' }
        );

        expect(customer('cust_1').messagingOptOutAt).toBeInstanceOf(Date);
        expect(customer('cust_other').messagingOptOutAt).toBeInstanceOf(Date);
        expect(confirm).toHaveBeenCalledTimes(1);
    });
});

describe('Meta WhatsApp inbound STOP', () => {
    it('opts the customer out and replies on WhatsApp, bypassing the block it just set', async () => {
        const confirm = vi.spyOn(whatsappService, 'sendOptOutConfirmation');
        await handleInboundOptKeyword({ from: '27821112222', type: 'text', text: { body: 'STOP' } }, { display: '27215550000' });

        expect(customer('cust_1').messagingOptOutAt).toBeInstanceOf(Date);
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(confirm.mock.calls[0][0]).toBe('27821112222');
        const log = fakePrisma.notificationLog.rows.find((r: any) => r.template === 'opt_out_confirmation');
        expect(log.status).toBe('SENT');
    });

    it('ignores non-keyword and non-text messages', async () => {
        const confirm = vi.spyOn(whatsappService, 'sendOptOutConfirmation');
        await handleInboundOptKeyword({ from: '27821112222', type: 'text', text: { body: 'Hi there' } }, { display: '27215550000' });
        await handleInboundOptKeyword({ from: '27821112222', type: 'image' }, { display: '27215550000' });

        expect(customer('cust_1').messagingOptOutAt).toBeNull();
        expect(confirm).not.toHaveBeenCalled();
    });
});

describe('outbound to an opted-out number', () => {
    beforeEach(async () => {
        await inbound('STOP');
        fakePrisma.notificationLog.rows = [];
    });

    it('skips SMS in any stored format and logs it as SKIPPED', async () => {
        const result: any = await smsService.sendText('+27 82 111 2222', 'Your invoice is overdue', COMPANY);

        expect(result).toMatchObject({ ok: false, optedOut: true });
        expect(fakePrisma.notificationLog.rows).toHaveLength(1);
        expect(fakePrisma.notificationLog.rows[0]).toMatchObject({ channel: 'SMS', status: 'SKIPPED' });
    });

    it('skips WhatsApp without falling back to SMS', async () => {
        const sms = vi.spyOn(smsService, 'sendText');
        const result = await whatsappService.sendUpdate('+27821112222', {
            companyName: 'Mthembu Plumbing', body: 'Reminder', companyId: COMPANY, template: 'dunning_reminder',
        });

        expect(result).toMatchObject({ ok: false, optedOut: true });
        expect(sms).not.toHaveBeenCalled();
        expect(fakePrisma.notificationLog.rows.map((r: any) => r.status)).toEqual(['SKIPPED']);
    });

    it('still texts the same number for a company it did not opt out of', async () => {
        const result: any = await smsService.sendText('+27821112222', 'hello', 'company_2');
        expect(result.ok).toBe(true);
    });

    it('an office inbox reply is recorded as FAILED with the reason', async () => {
        const res = await request(app)
            .post('/messaging/send')
            .set('Authorization', authHeader({ role: 'OFFICE', userId: 'office_1', companyId: COMPANY }))
            .send({ phone: '+27821112222', body: 'Are you home?' });

        expect(res.status).toBe(201);
        expect(res.body.data.message).toMatchObject({ status: 'FAILED' });
        expect(res.body.data.message.errorReason).toMatch(/opted out/);
    });

    it('notifyCustomer drops phone channels but still emails', async () => {
        vi.spyOn(whatsappService, 'isConfigured').mockReturnValue(false);
        const sms = vi.spyOn(smsService, 'sendEstimate');
        const email = vi.spyOn(emailService, 'sendEstimate');
        await notificationService.notifyCustomer('cust_1', COMPANY, 'ESTIMATE_SENT', {
            estimateId: 'est_1', total: 1500, viewUrl: 'https://app.example.test/q/1',
        });

        expect(sms).not.toHaveBeenCalled();
        expect(email).toHaveBeenCalledTimes(1);
    });

    it('a cancellation goes by email instead of SMS', async () => {
        vi.spyOn(whatsappService, 'isConfigured').mockReturnValue(false);
        const sms = vi.spyOn(smsService, 'sendText');
        const email = vi.spyOn(emailService, 'sendRaw');
        await notificationService.notifyCustomer('cust_1', COMPANY, 'JOB_CANCELED', { jobTitle: 'Geyser', when: 'Mon 09:00' });

        expect(sms).not.toHaveBeenCalled();
        expect(email).toHaveBeenCalledTimes(1);
        expect(email.mock.calls[0][1]).toBe('Appointment cancelled');
    });
});

describe('opt-out footer', () => {
    it('is added to reminders and chasers, not to replies', async () => {
        const devLog = vi.spyOn(logger, 'info');
        await smsService.sendAppointmentReminder('+27823334444', 'Mon 09:00', COMPANY);
        await smsService.sendText('+27823334444', 'On our way', COMPANY);
        const sent = devLog.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('[SMS:DEV]'));
        expect(sent).toHaveLength(2);
        expect(sent[0]).toMatch(/Mon 09:00\. Reply STOP to opt out\.$/);
        expect(sent[1]).toMatch(/On our way$/);

        expect(withOptOutFooter('dunning_reminder', 'Invoice 12 is overdue.')).toBe('Invoice 12 is overdue. Reply STOP to opt out.');
        expect(withOptOutFooter('dunning_reminder', 'Overdue. Reply STOP to opt out.')).toBe('Overdue. Reply STOP to opt out.');
        expect(withOptOutFooter('inbox_reply', 'On our way')).toBe('On our way');
    });
});
