import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
    company: { findMany: vi.fn() },
    invoice: { findMany: vi.fn(), update: vi.fn() },
    dunningRule: { findMany: vi.fn() },
    dunningEvent: { create: vi.fn() },
}));
const sendRaw = vi.hoisted(() => vi.fn());

vi.mock('@fieldio/database', () => ({ prisma: db }));
vi.mock('../src/services/notifications/email.service', () => ({ emailService: { sendRaw } }));
vi.mock('../src/services/notifications/sms.service', () => ({ smsService: { sendText: vi.fn() } }));
vi.mock('../src/services/notifications/whatsapp.service', () => ({ whatsappService: { sendUpdate: vi.fn() } }));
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

beforeEach(() => {
    vi.clearAllMocks();
    db.dunningRule.findMany.mockResolvedValue([
        { id: 'r1', daysAfterDue: 3, channel: 'EMAIL', subject: 'Invoice {{invoice.number}}', body: 'Hi {{customer.name}}, {{invoice.total}} is due. {{oops}}' },
    ]);
});

describe('dunning sweep company toggle', () => {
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
});
