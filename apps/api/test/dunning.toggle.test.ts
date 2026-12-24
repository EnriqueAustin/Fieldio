import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
    company: { findMany: vi.fn() },
    invoice: { findMany: vi.fn(), update: vi.fn() },
    dunningRule: { findMany: vi.fn() },
    dunningEvent: { create: vi.fn() },
}));
const sendRaw = vi.hoisted(() => vi.fn());
const sendText = vi.hoisted(() => vi.fn());

vi.mock('@fieldio/database', () => ({ prisma: db }));
vi.mock('../src/services/notifications/email.service', () => ({ emailService: { sendRaw } }));
vi.mock('../src/services/notifications/sms.service', () => ({ smsService: { sendText } }));
vi.mock('../src/services/notifications/whatsapp.service', () => ({
    whatsappService: { sendUpdate: vi.fn(), isConfigured: () => false },
}));
vi.mock('../src/services/notifications/notification.service', () => ({
    moneyFormatter: () => (n: unknown) => `R ${Number(n).toFixed(2)}`,
}));
vi.mock('../src/modules/payments/payments.service', () => ({
    paymentsService: { getPayLinkForInvoice: vi.fn().mockResolvedValue('https://pay.test/x') },
}));
vi.mock('../src/services/socket.service', () => ({ socketService: { emitToCompany: vi.fn() } }));

import { dunningService } from '../src/modules/dunning/dunning.service';

const invoiceFor = (companyId: string, settings: unknown) => ({
    id: `inv_${companyId}`,
    companyId,
    status: 'OVERDUE',
    invoiceNumber: 'INV-1',
    total: 1150,
    dunningLevel: 0,
    dueDate: new Date(Date.now() - 10 * 86_400_000),
    job: { customer: { name: 'Sipho', email: 'sipho@example.com', phone: null } },
    company: { id: companyId, name: 'Mthembu Plumbing', settings },
});

let rows: ReturnType<typeof invoiceFor>[] = [];
const withInvoices = (r: typeof rows) => {
    rows = r;
    db.company.findMany.mockResolvedValue(r.map((i) => ({ id: i.companyId, settings: i.company.settings })));
    db.invoice.findMany.mockImplementation(async ({ where }: any) => rows.filter((i) => where.companyId.in.includes(i.companyId)));
};

// Tuesday 10:00 in Johannesburg.
const DAYTIME = new Date('2027-01-12T08:00:00Z');

afterEach(() => vi.useRealTimers());

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: DAYTIME });
    vi.clearAllMocks();
    sendRaw.mockResolvedValue({ ok: true });
    sendText.mockResolvedValue({ ok: true });
    db.dunningRule.findMany.mockResolvedValue([
        { id: 'r1', daysAfterDue: 3, channel: 'EMAIL', subject: 'Invoice {{invoice.number}}', body: 'Hi {{customer.name}}, {{invoice.total}} is due. {{oops}}' },
    ]);
});

describe('dunning sweep company toggle', () => {
    it('never looks at drafts, even part-paid ones', async () => {
        withInvoices([invoiceFor('c_on', { modules: { dunning: true } })]);
        await dunningService.runSweep();
        const { where } = db.invoice.findMany.mock.calls[0][0];
        expect(where.status.in).toEqual(expect.arrayContaining(['SENT', 'OVERDUE', 'PARTIAL']));
        expect(where.status.in).not.toContain('DRAFT');
    });

    it('sends nothing for a company with the dunning module off', async () => {
        withInvoices([invoiceFor('c_off', { modules: { dunning: false } })]);
        const res = await dunningService.runSweep();
        expect(res.sent).toBe(0);
        expect(sendRaw).not.toHaveBeenCalled();
        expect(db.dunningEvent.create).not.toHaveBeenCalled();
    });

    it('sends nothing for a company that never configured settings', async () => {
        withInvoices([invoiceFor('c_none', null)]);
        expect((await dunningService.runSweep()).sent).toBe(0);
    });

    it('queries only enabled companies so disabled ones cannot starve the batch', async () => {
        withInvoices([invoiceFor('c_off', { modules: { dunning: false } }), invoiceFor('c_on', { modules: { dunning: true } })]);
        await dunningService.runSweep();
        const arg = db.invoice.findMany.mock.calls[0][0];
        expect(arg.where.companyId).toEqual({ in: ['c_on'] });
        expect(arg.orderBy).toBeDefined();
    });

    it('sends only for the companies that switched it on, with tags filled', async () => {
        withInvoices([
            invoiceFor('c_off', { modules: { dunning: false } }),
            invoiceFor('c_on', { modules: { dunning: true } }),
        ]);
        const res = await dunningService.runSweep();
        expect(res.sent).toBe(1);
        expect(sendRaw).toHaveBeenCalledTimes(1);
        const [, subject, body, companyId] = sendRaw.mock.calls[0];
        expect(companyId).toBe('c_on');
        expect(subject).toBe('Invoice INV-1');
        expect(body).toBe('Hi Sipho, R 1150.00 is due. ');
    });

    it('escalates one step at a time instead of jumping to the last rule', async () => {
        const inv = { ...invoiceFor('c_on', { modules: { dunning: true } }), dueDate: new Date(Date.now() - 45 * 86_400_000) };
        withInvoices([inv]);
        db.dunningRule.findMany.mockResolvedValue([
            { id: 'r3', daysAfterDue: 3, channel: 'EMAIL', subject: 'First', body: 'Friendly reminder {{number}}' },
            { id: 'r7', daysAfterDue: 7, channel: 'SMS', body: 'Second {{number}}' },
            { id: 'r14', daysAfterDue: 14, channel: 'WHATSAPP', body: 'Final notice {{number}}' },
        ]);
        await dunningService.runSweep();
        expect(sendRaw).toHaveBeenCalledTimes(1);
        expect(sendRaw.mock.calls[0][1]).toBe('First');
        expect(db.invoice.update.mock.calls[0][0].data.dunningLevel).toBe(3);
    });

    it('waits between reminders', async () => {
        const inv = { ...invoiceFor('c_on', { modules: { dunning: true } }), dunningLastSentAt: new Date(Date.now() - 86_400_000) };
        withInvoices([inv]);
        expect((await dunningService.runSweep()).sent).toBe(0);
        expect(sendRaw).not.toHaveBeenCalled();
    });

    it('falls back to SMS when an email rule meets a customer with no email', async () => {
        const inv = invoiceFor('c_on', { modules: { dunning: true } });
        inv.job.customer = { name: 'Thabo', email: null, phone: '+27821230404' } as any;
        withInvoices([inv]);
        const res = await dunningService.runSweep();
        expect(res.sent).toBe(1);
        expect(sendText).toHaveBeenCalledTimes(1);
        expect(sendText.mock.calls[0][1]).toMatch(/^Mthembu Plumbing: /);
    });

    it('records a failure instead of a send when the customer cannot be reached', async () => {
        const inv = invoiceFor('c_on', { modules: { dunning: true } });
        inv.job.customer = { name: 'Body Corp', email: null, phone: null } as any;
        withInvoices([inv]);
        const res = await dunningService.runSweep();
        expect(res.sent).toBe(0);
        expect(res.failed).toBe(1);
        expect(db.dunningEvent.create.mock.calls[0][0].data.status).toBe('FAILED');
    });

    it('limits a manual run to the caller company', async () => {
        withInvoices([invoiceFor('c_on', { modules: { dunning: true } })]);
        await dunningService.runSweep('c_on');
        expect(db.company.findMany.mock.calls[0][0].where).toEqual({ id: 'c_on', OR: expect.any(Array) });
    });
});

describe('dunning sending hours', () => {
    const at = (iso: string) => vi.setSystemTime(new Date(iso));
    const overdue = (settings: object = {}) => ({
        ...invoiceFor('c_on', { modules: { dunning: true }, ...settings }),
        dueDate: new Date('2027-01-01T08:00:00Z'),
    });

    it.each([
        ['02:00 on a weekday', '2027-01-12T00:00:00Z'],
        ['07:59', '2027-01-12T05:59:00Z'],
        ['18:00', '2027-01-12T16:00:00Z'],
        ['midday on a Sunday', '2027-01-17T10:00:00Z'],
    ])('sends nothing at %s and leaves the invoice untouched', async (_when, iso) => {
        at(iso);
        withInvoices([overdue()]);
        expect(await dunningService.runSweep()).toMatchObject({ sent: 0, failed: 0, enabled: true, quietHours: true });
        expect(sendRaw).not.toHaveBeenCalled();
        expect(db.invoice.update).not.toHaveBeenCalled();
        expect(db.dunningEvent.create).not.toHaveBeenCalled();
    });

    it('sends a held reminder once, one step, on the first sweep of the morning', async () => {
        const inv = overdue();
        withInvoices([inv]);
        db.invoice.update.mockImplementation(async ({ data }: any) => Object.assign(inv, data));
        db.dunningRule.findMany.mockResolvedValue([
            { id: 'r3', daysAfterDue: 3, channel: 'EMAIL', subject: 'First', body: 'Friendly reminder' },
            { id: 'r7', daysAfterDue: 7, channel: 'EMAIL', subject: 'Second', body: 'Second reminder' },
        ]);
        for (const iso of ['2027-01-17T20:00:00Z', '2027-01-18T05:00:00Z', '2027-01-18T06:00:00Z', '2027-01-18T07:00:00Z', '2027-01-18T08:00:00Z']) {
            at(iso);
            await dunningService.runSweep();
        }
        expect(sendRaw.mock.calls.map((c) => c[1])).toEqual(['First']);
    });

    it("uses the company's own timezone", async () => {
        at('2027-01-12T17:00:00Z');
        withInvoices([overdue({ regional: { timezone: 'America/New_York' } })]);
        expect((await dunningService.runSweep()).sent).toBe(1);
    });
});
