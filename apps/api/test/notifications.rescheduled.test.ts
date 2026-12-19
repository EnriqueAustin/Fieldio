import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { notificationService } from '../src/services/notifications/notification.service';
import { smsService } from '../src/services/notifications/sms.service';
import { whatsappService } from '../src/services/notifications/whatsapp.service';
import { emailService } from '../src/services/notifications/email.service';

const COMPANY = 'company_1';
const payload = { jobTitle: 'Burst geyser', when: 'Fri, 20 Nov, 14:00' };

const seed = (settings: Record<string, unknown>, customer: Record<string, unknown> = {}) => {
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings }]);
    fakePrisma.customer.seed([
        { id: 'cust_1', companyId: COMPANY, name: 'Thabo', phone: '+27821112222', email: 'thabo@example.test', ...customer },
    ]);
};

let smsText: ReturnType<typeof vi.spyOn>;
let emailRaw: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    fakePrisma.$reset();
    smsText = vi.spyOn(smsService, 'sendText').mockResolvedValue(undefined as never);
    emailRaw = vi.spyOn(emailService, 'sendRaw').mockResolvedValue(undefined as never);
    vi.spyOn(whatsappService, 'isConfigured').mockReturnValue(false);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('notifyCustomer JOB_RESCHEDULED', () => {
    it('sends an SMS naming the job and the new time', async () => {
        seed({});
        await notificationService.notifyCustomer('cust_1', COMPANY, 'JOB_RESCHEDULED', payload);

        expect(smsText).toHaveBeenCalledTimes(1);
        const body = smsText.mock.calls[0][1] as string;
        expect(body).toContain('Burst geyser');
        expect(body).toContain('Fri, 20 Nov, 14:00');
        expect(body).toContain('moved');
    });

    it('skips SMS for a customer who replied STOP and falls back to email', async () => {
        seed({}, { messagingOptOutAt: new Date('2026-11-01T00:00:00Z') });
        await notificationService.notifyCustomer('cust_1', COMPANY, 'JOB_RESCHEDULED', payload);

        expect(smsText).not.toHaveBeenCalled();
        expect(emailRaw).toHaveBeenCalledTimes(1);
    });

    it('sends nothing when the company switched customer notifications off', async () => {
        seed({ notifications: { enabled: false } });
        await notificationService.notifyCustomer('cust_1', COMPANY, 'JOB_RESCHEDULED', payload);

        expect(smsText).not.toHaveBeenCalled();
        expect(emailRaw).not.toHaveBeenCalled();
    });
});
