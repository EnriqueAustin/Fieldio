import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';

const app = buildTestApp();
const COMPANY = 'company_1';
const D = (s: string) => new Date(s);
const office = () => authHeader({ role: 'OFFICE' });

const inv = (over: Record<string, any>) => ({
    companyId: COMPANY, jobId: `job_${over.id}`, status: 'SENT', taxRate: 15, taxLabel: 'VAT',
    taxNumber: '4123456789', customerName: 'Acme', customerVatNumber: null, paymentReference: null,
    createdAt: D('2026-12-05T10:00:00Z'), updatedAt: D('2026-12-05T10:00:00Z'), dueDate: D('2026-12-12T10:00:00Z'),
    voidedAt: null, exportedAt: null, exportBatchId: null,
    job: { title: 'Job', customer: { name: 'Acme', vatNumber: null } },
    ...over,
});

const rows = (csv: string) => csv.trim().split('\n').slice(1).map((l) => l.split(','));

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.invoice.seed([
        inv({
            id: 'i_sent', invoiceNumber: 'INV-00003', subtotal: 2220, tax: 333, total: 2553,
            items: [
                { name: 'Geyser valve', quantity: 1, unitPrice: 1220, total: 1220 },
                { name: 'Labour', quantity: 2, unitPrice: 500, total: 1000 },
            ],
        }),
        inv({ id: 'i_draft', invoiceNumber: 'INV-00009', status: 'DRAFT', subtotal: 100, tax: 15, total: 115, items: [] }),
        // Voided before ever reaching Sage: nothing to export.
        inv({ id: 'i_void_new', invoiceNumber: 'INV-00001', status: 'VOID', subtotal: 100, tax: 15, total: 115, items: [], voidedAt: D('2026-12-06T10:00:00Z') }),
        // Exported, then voided: needs a reversal.
        inv({
            id: 'i_void_exp', invoiceNumber: 'INV-00002', status: 'VOID', subtotal: 1000, tax: 150, total: 1150,
            items: [{ name: 'Callout', quantity: 1, unitPrice: 1000, total: 1000 }],
            createdAt: D('2026-11-20T10:00:00Z'), exportedAt: D('2026-11-30T10:00:00Z'), voidedAt: D('2026-12-08T10:00:00Z'),
        }),
        // Supplier not VAT-registered.
        inv({ id: 'i_novat', invoiceNumber: 'INV-00004', taxNumber: null, taxRate: 0, subtotal: 500, tax: 0, total: 500, items: [] }),
    ]);
    fakePrisma.creditNote.seed([
        {
            id: 'cn_1', companyId: COMPANY, customerId: 'c1', number: 'CN-00001', status: 'ISSUED', subtotal: 200, tax: 30, total: 230,
            taxRate: 15, items: [{ name: 'Goodwill', quantity: 1, unitPrice: 200, total: 200 }], reason: 'Goodwill',
            issuedAt: D('2026-12-10T10:00:00Z'), createdAt: D('2026-12-10T10:00:00Z'),
            customer: { name: 'Acme', vatNumber: '4999999999' }, invoice: { invoiceNumber: 'INV-00003', taxNumber: '4123456789' },
        },
        { id: 'cn_draft', companyId: COMPANY, customerId: 'c1', number: 'CN-00002', status: 'DRAFT', subtotal: 50, tax: 7.5, total: 57.5, taxRate: 15, createdAt: D('2026-12-10T10:00:00Z') },
    ]);
});

describe('GET /finance/export/sage/invoices — accountant-grade lines', () => {
    it('exports line-level rows with VAT codes, excludes drafts and unexported voids, reverses exported voids, includes credit notes', async () => {
        const res = await request(app).get('/finance/export/sage/invoices?from=2026-12-01&to=2026-12-31').set('Authorization', office());

        expect(res.status).toBe(200);
        expect(res.text.split('\n')[0]).toContain('DocumentType,DocumentNumber');
        expect(res.text).not.toContain('INV-00009');
        expect(res.text).not.toContain('INV-00001');
        expect(res.text).not.toContain('CN-00002');

        const r = rows(res.text);
        const sent = r.filter((x) => x[1] === '"INV-00003"');
        expect(sent).toHaveLength(2);
        expect(sent.map((x) => x[10])).toEqual(['1220.00', '1000.00']);
        expect(sent.every((x) => x[11] === 'S')).toBe(true);
        // Line VAT sums exactly to the document VAT.
        expect(sent.reduce((s, x) => s + Number(x[13]), 0)).toBeCloseTo(333, 2);

        const reversal = r.find((x) => x[1] === '"INV-00002"');
        expect(reversal?.[0]).toBe('VOID_REVERSAL');
        expect(reversal?.[2]).toBe('2026-12-08');
        expect(reversal?.slice(10, 15)).toEqual(['-1000.00', 'S', '15.00', '-150.00', '-1150.00']);

        const credit = r.find((x) => x[1] === '"CN-00001"');
        expect(credit?.[0]).toBe('CREDIT_NOTE');
        expect(credit?.slice(10, 15)).toEqual(['-200.00', 'S', '15.00', '-30.00', '-230.00']);

        expect(r.find((x) => x[1] === '"INV-00004"')?.[11]).toBe('N');
    });

    it('does not stamp exportedAt on a plain download', async () => {
        await request(app).get('/finance/export/sage/invoices').set('Authorization', office());
        expect(fakePrisma.invoice.rows.find((i: any) => i.id === 'i_sent').exportedAt).toBeNull();
    });

    it('marks exported only via the explicit action, never drafts', async () => {
        const res = await request(app)
            .post('/finance/export/sage/invoices/mark-exported')
            .set('Authorization', office())
            .send({ ids: ['i_sent', 'i_draft'] });

        expect(res.status).toBe(200);
        expect(res.body.data.exported).toBe(1);
        const find = (id: string) => fakePrisma.invoice.rows.find((i: any) => i.id === id);
        expect(find('i_sent').exportedAt).toBeInstanceOf(Date);
        expect(find('i_draft').exportedAt).toBeNull();
    });

    it('returns 400 for an invalid date instead of 500', async () => {
        const res = await request(app).get('/finance/export/sage/invoices?from=garbage').set('Authorization', office());
        expect(res.status).toBe(400);
    });
});

describe('period boundaries', () => {
    it('catches up an invoice drafted on 29 Nov and issued on 3 Dec into the December export, once', async () => {
        fakePrisma.invoice.seed([
            inv({ id: 'i_late_issue', invoiceNumber: 'INV-00010', subtotal: 100, tax: 15, total: 115, items: [], createdAt: D('2026-11-29T10:00:00Z') }),
            // Already exported in November: must not repeat.
            inv({ id: 'i_nov_done', invoiceNumber: 'INV-00011', subtotal: 100, tax: 15, total: 115, items: [], createdAt: D('2026-11-15T10:00:00Z'), exportedAt: D('2026-11-30T10:00:00Z') }),
        ]);
        const late = () => fakePrisma.invoice.rows.find((i: any) => i.id === 'i_late_issue');
        // November export while it was still a draft.
        late().status = 'DRAFT';
        const nov = await request(app).get('/finance/export/sage/invoices?from=2026-11-01&to=2026-11-30&markExported=true').set('Authorization', office());
        expect(nov.text).not.toContain('INV-00010');

        late().status = 'SENT';
        const dec = await request(app).get('/finance/export/sage/invoices?from=2026-12-01&to=2026-12-31&markExported=true').set('Authorization', office());
        expect(dec.text).toContain('INV-00010');
        expect(dec.text).not.toContain('INV-00011');
        expect(late().exportedAt).toBeInstanceOf(Date);

        const jan = await request(app).get('/finance/export/sage/invoices?from=2027-01-01&to=2027-01-31').set('Authorization', office());
        expect(jan.text).not.toContain('INV-00010');
    });

    it('dates credit notes on issue, falling back to created', async () => {
        fakePrisma.creditNote.seed([
            { id: 'cn_late', companyId: COMPANY, customerId: 'c1', number: 'CN-00003', status: 'ISSUED', subtotal: 10, tax: 1.5, total: 11.5, taxRate: 15, createdAt: D('2026-11-28T10:00:00Z'), issuedAt: D('2026-12-02T10:00:00Z') },
            { id: 'cn_legacy', companyId: COMPANY, customerId: 'c1', number: 'CN-00004', status: 'ISSUED', subtotal: 10, tax: 1.5, total: 11.5, taxRate: 15, createdAt: D('2026-12-03T10:00:00Z'), issuedAt: null },
        ]);
        const dec = await request(app).get('/finance/export/sage/invoices?from=2026-12-01&to=2026-12-31').set('Authorization', office());
        const nov = await request(app).get('/finance/export/sage/invoices?from=2026-11-01&to=2026-11-30').set('Authorization', office());
        expect(dec.text).toContain('CN-00003');
        expect(dec.text).toContain('CN-00004');
        expect(nov.text).not.toContain('CN-00003');
    });
});

describe('GET /finance/export/sage/payments', () => {
    it('exports receipts and negative reversals', async () => {
        fakePrisma.payment.seed([
            { id: 'p1', companyId: COMPANY, invoiceId: 'i_sent', amount: 1000, method: 'EFT', status: 'SUCCEEDED', createdAt: D('2026-12-06T10:00:00Z'), updatedAt: D('2026-12-06T10:00:00Z'), invoice: { invoiceNumber: 'INV-00003', customerName: 'Acme' } },
            { id: 'p2', companyId: COMPANY, invoiceId: 'i_sent', amount: 300, method: 'CASH', status: 'REFUNDED', createdAt: D('2026-12-07T10:00:00Z'), updatedAt: D('2026-12-09T10:00:00Z'), metadata: { reversal: { reversedAt: '2026-12-09T10:00:00.000Z' } }, invoice: { invoiceNumber: 'INV-00003', customerName: 'Acme' } },
            { id: 'p3', companyId: COMPANY, invoiceId: 'i_sent', amount: 50, method: 'CARD', status: 'FAILED', createdAt: D('2026-12-07T10:00:00Z'), updatedAt: D('2026-12-07T10:00:00Z') },
        ]);
        const res = await request(app).get('/finance/export/sage/payments?from=2026-12-01&to=2026-12-31').set('Authorization', office());

        expect(res.status).toBe(200);
        const r = rows(res.text);
        expect(r.map((x) => [x[0], x[1], x[6]])).toEqual([
            ['RECEIPT', '2026-12-06', '1000.00'],
            ['RECEIPT', '2026-12-07', '300.00'],
            ['REVERSAL', '2026-12-09', '-300.00'],
        ]);
    });

    it('exports a refund as a negative row on the day it was paid back', async () => {
        const refund = (over: Record<string, any>) => ({
            companyId: COMPANY, amount: 250, method: 'EFT', reference: 'FNB 881', refundedAt: D('2026-12-10T10:00:00Z'),
            customer: { name: 'Acme' }, invoice: { invoiceNumber: 'INV-00003', customerName: 'Acme' }, creditNote: null, ...over,
        });
        fakePrisma.refund.seed([
            refund({ id: 'r1' }),
            refund({ id: 'r2', refundedAt: D('2027-01-04T10:00:00Z') }),
            refund({ id: 'r3', companyId: 'company_2' }),
        ]);
        const res = await request(app).get('/finance/export/sage/payments?from=2026-12-01&to=2026-12-31').set('Authorization', office());
        expect(rows(res.text)).toHaveLength(1);
        expect(res.text).toContain('-250.00');
        expect(res.text).toMatch(/REFUND,2026-12-10,.*INV-00003.*FNB 881.*EFT/);
    });
});

describe('GET /finance/export/sage/expenses', () => {
    it('never writes a raw storage URL', async () => {
        fakePrisma.expense.seed([
            { id: 'e1', companyId: COMPANY, date: D('2026-12-05'), description: 'Fittings', amount: 120, category: 'MATERIALS', receiptUrl: 'https://bucket.s3.amazonaws.com/private/receipt.jpg', job: null },
        ]);
        const res = await request(app).get('/finance/export/sage/expenses').set('Authorization', office());

        expect(res.status).toBe(200);
        expect(res.text).not.toContain('amazonaws');
        expect(res.text).toContain('HasReceipt');
        expect(rows(res.text)[0].at(-1)).toBe('Yes');
    });
});

describe('GET /finance/export/sage/customers', () => {
    it('leaves archived customers out of the export', async () => {
        fakePrisma.customer.seed([
            { id: 'c_active', companyId: COMPANY, name: 'Acme', email: 'a@x.test', phone: null, status: 'ACTIVE', deletedAt: null, properties: [] },
            { id: 'c_old', companyId: COMPANY, name: 'Gone Ltd', email: 'g@x.test', phone: null, status: 'ARCHIVED', deletedAt: null, properties: [] },
        ]);
        const res = await request(app).get('/finance/export/sage/customers').set('Authorization', office());

        expect(res.status).toBe(200);
        expect(res.text).toContain('Acme');
        expect(res.text).not.toContain('Gone Ltd');
    });
});
