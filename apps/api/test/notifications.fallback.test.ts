import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { notificationService } from '../src/services/notifications/notification.service';
import { smsService } from '../src/services/notifications/sms.service';
import { whatsappService } from '../src/services/notifications/whatsapp.service';
import { defaultNotificationTemplates } from '../src/modules/notifications/notification-templates';
import { emailService } from '../src/services/notifications/email.service';

const COMPANY = 'company_1';
const LANDLINE = '011 555 0100';

const seed = (customer: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => {
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings }]);
    fakePrisma.customer.seed([
        { id: 'cust_1', companyId: COMPANY, name: 'Thabo', phone: LANDLINE, email: 'thabo@example.test', ...customer },
    ]);
};

let sendStarted: ReturnType<typeof vi.spyOn>;
let sendReminder: ReturnType<typeof vi.spyOn>;
let sendText: ReturnType<typeof vi.spyOn>;
let emailRaw: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    fakePrisma.$reset();
    sendStarted = vi.spyOn(smsService, 'sendJobStarted').mockResolvedValue({ ok: false, notMobile: true } as never);
    sendReminder = vi.spyOn(smsService, 'sendAppointmentReminder').mockResolvedValue({ ok: false, notMobile: true } as never);
    sendText = vi.spyOn(smsService, 'sendText').mockResolvedValue({ ok: true } as never);
    emailRaw = vi.spyOn(emailService, 'sendRaw').mockResolvedValue({ ok: true } as never);
    vi.spyOn(whatsappService, 'isConfigured').mockReturnValue(false);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('reminder about an unanswered quote', () => {
    const payload = { quoteNumber: 'Q-00007', total: 4600, viewUrl: 'https://app.example.test/portal/abc', reminder: true };

    it('says it is a reminder and carries the link', async () => {
        seed({ phone: '082 555 0100' });
        const firstQuote = vi.spyOn(emailService, 'sendEstimate');
        const result = await notificationService.notifyCustomer('cust_1', COMPANY, 'ESTIMATE_SENT', payload);

        expect(firstQuote).not.toHaveBeenCalled();
        for (const text of [emailRaw.mock.calls[0][2], sendText.mock.calls[0][1]]) {
            expect(text).toMatch(/reminder from Mthembu Plumbing: quote Q-00007 .* still waiting for your answer/);
            expect(text).toContain(payload.viewUrl);
        }
        expect(result.channels).toEqual(['EMAIL', 'SMS']);
    });

    it('stays off when the company switched quote messages off', async () => {
        seed({}, { notifications: { templates: { QUOTE_SENT: { ...defaultNotificationTemplates.QUOTE_SENT, enabled: false } } } });
        await notificationService.notifyCustomer('cust_1', COMPANY, 'ESTIMATE_SENT', payload);
        expect(emailRaw).not.toHaveBeenCalled();
        expect(sendText).not.toHaveBeenCalled();
    });
});

describe('visit messages to a customer whose phone is a landline', () => {
    it('emails the appointment reminder once', async () => {
        seed();
        const result = await notificationService.notifyCustomer('cust_1', COMPANY, 'APPOINTMENT_REMINDER', { when: 'Fri, 20 Nov, 14:00' });

        expect(sendReminder).toHaveBeenCalledTimes(1);
        expect(emailRaw).toHaveBeenCalledTimes(1);
        expect(emailRaw.mock.calls[0][0]).toBe('thabo@example.test');
        expect(emailRaw.mock.calls[0][2]).toContain('Fri, 20 Nov, 14:00');
        expect(result.channels).toEqual(['EMAIL']);
    });

    it('emails the job-started message once', async () => {
        seed();
        const result = await notificationService.notifyCustomer('cust_1', COMPANY, 'JOB_STARTED', { techName: 'Sipho' });

        expect(emailRaw).toHaveBeenCalledTimes(1);
        expect(emailRaw.mock.calls[0][2]).toContain('Sipho');
        expect(result.channels).toEqual(['EMAIL']);
    });

    it('does not add an email when the SMS was delivered', async () => {
        seed({ phone: '082 555 0100' });
        sendStarted.mockResolvedValue({ ok: true } as never);
        sendReminder.mockResolvedValue({ ok: true } as never);

        await notificationService.notifyCustomer('cust_1', COMPANY, 'JOB_STARTED', { techName: 'Sipho' });
        await notificationService.notifyCustomer('cust_1', COMPANY, 'APPOINTMENT_REMINDER', { when: 'Friday' });
        expect(emailRaw).not.toHaveBeenCalled();
    });

    it('sends nothing to an email the customer opted out of', async () => {
        seed({ emailOptOutAt: new Date('2026-11-01T00:00:00Z') });
        const result = await notificationService.notifyCustomer('cust_1', COMPANY, 'APPOINTMENT_REMINDER', { when: 'Friday' });

        expect(emailRaw).not.toHaveBeenCalled();
        expect(result.channels).toEqual([]);
    });

    it('sends nothing when the company switched customer messages off', async () => {
        seed({}, { notifications: { enabled: false } });
        await notificationService.notifyCustomer('cust_1', COMPANY, 'JOB_STARTED', { techName: 'Sipho' });
        expect(emailRaw).not.toHaveBeenCalled();
    });
});

describe('notifyCustomer ESTIMATE_APPROVED', () => {
    const payload = { estimateId: 'est_1', quoteNumber: 'Q-00012', total: 1150, viewUrl: 'https://app.test/portal/tok?quote=est_1' };

    it('emails the quote number, total and link, without a second SMS', async () => {
        seed({ phone: '082 555 0100' });
        const result = await notificationService.notifyCustomer('cust_1', COMPANY, 'ESTIMATE_APPROVED', payload);

        expect(emailRaw).toHaveBeenCalledTimes(1);
        const body = emailRaw.mock.calls[0][2] as string;
        expect(body).toContain('Q-00012');
        expect(body).toContain('1 150,00');
        expect(body).toContain(payload.viewUrl);
        expect(sendText).not.toHaveBeenCalled();
        expect(result.channels).toEqual(['EMAIL']);
    });

    it('falls back to SMS when the customer has no email', async () => {
        seed({ phone: '082 555 0100', email: null });
        const result = await notificationService.notifyCustomer('cust_1', COMPANY, 'ESTIMATE_APPROVED', payload);

        expect(emailRaw).not.toHaveBeenCalled();
        expect(sendText).toHaveBeenCalledTimes(1);
        expect(sendText.mock.calls[0][1]).toContain('Q-00012');
        expect(result.channels).toEqual(['SMS']);
    });

    it('respects opt-outs and the company switch', async () => {
        seed({ emailOptOutAt: new Date('2026-11-01T00:00:00Z'), messagingOptOutAt: new Date('2026-11-01T00:00:00Z') });
        expect((await notificationService.notifyCustomer('cust_1', COMPANY, 'ESTIMATE_APPROVED', payload)).skipped).toBe('opted_out');

        fakePrisma.$reset();
        seed({}, { notifications: { enabled: false } });
        expect((await notificationService.notifyCustomer('cust_1', COMPANY, 'ESTIMATE_APPROVED', payload)).skipped).toBe('disabled');
        expect(emailRaw).not.toHaveBeenCalled();
        expect(sendText).not.toHaveBeenCalled();
    });
});
