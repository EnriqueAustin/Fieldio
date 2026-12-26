import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { config, envSchema } from '../src/config/env';
import { emailService, type OwnerMessage } from '../src/services/notifications/email.service';
import { trialEnd } from '../src/modules/plans/plan';
import { composeTrialEnding, noticeDue, startTrialEndingScheduler, trialEndingService } from '../src/modules/owner-emails/trial-ending.service';

const db = fakePrisma as any;
const SA = 'Africa/Johannesburg';
const sa = (local: string) => new Date(`${local}+02:00`);
const settings = config as { TRIAL_ENDING_EMAILS: boolean };
const START = sa('2026-12-15T10:00:00');
const END = trialEnd(14, START); // 29 December
let send: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    db.$reset();
    settings.TRIAL_ENDING_EMAILS = true;
    send = vi.spyOn(emailService, 'sendToOwner').mockResolvedValue({ ok: true, id: 'x' });
    db.company.seed([
        { id: 'trial', name: 'Mthembu Plumbing', billingStatus: 'TRIAL', trialEndsAt: END, settings: {} },
        { id: 'paid', name: 'Paid Co', billingStatus: 'PAID', trialEndsAt: END, settings: {} },
        { id: 'unpaid', name: 'Unpaid Co', billingStatus: 'UNPAID', trialEndsAt: END, settings: {} },
    ]);
    db.user.seed(
        ['trial', 'paid', 'unpaid'].flatMap((companyId) => [
            { id: `${companyId}_owner`, companyId, role: 'ADMIN', status: 'ACTIVE', email: `${companyId}@qa.test`, firstName: 'Riaan' },
            { id: `${companyId}_office`, companyId, role: 'OFFICE', status: 'ACTIVE', email: `${companyId}.office@qa.test`, firstName: 'Ann' },
        ]),
    );
});
afterEach(() => {
    settings.TRIAL_ENDING_EMAILS = false;
    vi.restoreAllMocks();
});

describe('the switch', () => {
    it('is off unless it is set to true', () => {
        const flag = (value?: string) => envSchema.shape.TRIAL_ENDING_EMAILS.parse(value);
        expect([undefined, '', 'false', 'yes', 'true', '1'].map(flag)).toEqual([false, false, false, false, true, true]);
    });

    it('sends nothing and starts no timer while off', async () => {
        settings.TRIAL_ENDING_EMAILS = false;
        const timer = vi.spyOn(globalThis, 'setInterval');
        startTrialEndingScheduler();
        expect(timer).not.toHaveBeenCalled();
        expect(await trialEndingService.runSweep(sa('2026-12-26T09:00:00'))).toEqual({ sent: 0 });
        expect(send).not.toHaveBeenCalled();
    });
});

describe('who and when', () => {
    it('emails only the owner of a trial company, 3 days before and on the last day, once each', async () => {
        for (let day = 24; day <= 31; day++) {
            for (const hour of ['07:45', '08:00', '08:15', '17:45', '20:00']) await trialEndingService.runSweep(sa(`2026-12-${day}T${hour}:00`));
        }
        expect(send.mock.calls.map(([to, m]: any) => [to, m.subject])).toEqual([
            ['trial@qa.test', 'Your Fieldio trial ends on Tuesday 29 December'],
            ['trial@qa.test', 'Your Fieldio trial ends today'],
        ]);
    });

    it('starts again when the trial is extended', async () => {
        await trialEndingService.runSweep(sa('2026-12-26T09:00:00'));
        db.company.rows[0].trialEndsAt = trialEnd(21, START);
        await trialEndingService.runSweep(sa('2026-12-29T09:00:00'));
        await trialEndingService.runSweep(sa('2027-01-02T09:00:00'));
        expect(send).toHaveBeenCalledTimes(2);
        expect((send.mock.calls[1] as any)[1].subject).toBe('Your Fieldio trial ends on Tuesday 5 January');
    });

    it('counts calendar days, not hours', () => {
        const due = (local: string) => noticeDue(END, sa(local), SA);
        expect([due('2026-12-25T17:59:00'), due('2026-12-26T08:00:00'), due('2026-12-26T17:59:00'), due('2026-12-27T08:00:00'), due('2026-12-29T17:59:00'), due('2026-12-30T08:00:00')])
            .toEqual([null, 3, 3, null, 0, null]);
    });
});

describe('wording', () => {
    const compose = (days: 0 | 3, contact = { email: 'hello@example.test' } as { email?: string; phone?: string }): OwnerMessage =>
        composeTrialEnding(days, { name: 'Mthembu Plumbing', tz: SA, trialEndsAt: END }, contact, 'Riaan');
    const text = (m: OwnerMessage) => m.paragraphs.flat().map((l) => l.text).join('\n');

    it('says when it ends, what to do and what happens otherwise', () => {
        expect(text(compose(3))).toContain('ends on Tuesday 29 December. You can use everything until the end of that day.');
        expect(text(compose(0))).toContain('Today is the last day of the Fieldio trial for Mthembu Plumbing.');
        for (const m of [compose(3), compose(0)]) expect(text(m)).toMatch(/read-only.*nothing is deleted/);
    });

    it('gives whichever contact details there are', () => {
        expect(text(compose(3))).toContain('To carry on, email hello@example.test and tell us');
        expect(text(compose(3, { email: 'a@b.test', phone: '011 000 0000' }))).toContain('email a@b.test or call 011 000 0000 and');
        expect(text(compose(3, {}))).toContain('To carry on, contact Fieldio and');
    });
});
