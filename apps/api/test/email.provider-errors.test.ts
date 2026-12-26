import { beforeEach, expect, it, vi } from 'vitest';

const { resendSend } = vi.hoisted(() => ({ resendSend: vi.fn() }));
vi.mock('resend', () => ({ Resend: class { emails = { send: resendSend }; } }));
vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/config/env', async (original) => {
    const actual = await original<typeof import('../src/config/env')>();
    return { ...actual, config: { ...actual.config, RESEND_API_KEY: 'test-only' } };
});

import { fakePrisma } from './helpers/db';
import { emailService } from '../src/services/notifications/email.service';

const db = fakePrisma as any;
const message = { subject: 'S', title: 'T', paragraphs: [[{ label: 'Money in:', text: '<b>R 1</b>' }]], button: { label: 'Open', path: '/statements' } };

beforeEach(() => {
    db.$reset();
    resendSend.mockReset();
});

it('an email Resend refuses is logged as failed, not sent', async () => {
    resendSend.mockResolvedValue({ data: null, error: { name: 'validation_error', message: 'Domain not verified' } });
    expect(await emailService.sendToOwner('a@qa.test', message, 'weekly_summary', 'c1')).toEqual({ ok: false, error: 'Domain not verified' });
    expect(db.notificationLog.rows).toMatchObject([{ status: 'FAILED', error: 'Domain not verified', template: 'weekly_summary' }]);
});

it('an accepted one is logged as sent, with its text escaped', async () => {
    resendSend.mockResolvedValue({ data: { id: 'r1' }, error: null });
    expect(await emailService.sendToOwner('a@qa.test', message, 'weekly_summary', 'c1')).toEqual({ ok: true, id: 'r1' });
    expect(db.notificationLog.rows).toMatchObject([{ status: 'SENT', providerId: 'r1' }]);
    const { html } = resendSend.mock.calls[0][0];
    expect(html).toContain('<strong>Money in:</strong> &lt;b&gt;R 1&lt;/b&gt;');
    expect(html).toMatch(/href="[^"]+\/statements"/);
});
