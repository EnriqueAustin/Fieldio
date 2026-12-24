import express from 'express';
import PDFDocument from 'pdfkit';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { creditNotesRouter } from '../src/routes/creditNotes';
import { invoicePdfService } from '../src/modules/invoices/invoice-pdf.service';

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/credit-notes', creditNotesRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
const LINES = [{ name: 'Geyser valve', quantity: 1, unitPrice: 1000, total: 1000 }];

const post = (path: string, body: object = {}) =>
    request(app).post(`/credit-notes${path}`).set('Authorization', authHeader({ role: 'OFFICE', companyId: COMPANY })).send(body);
const credit = (items: object[] = LINES) => post('', { customerId: 'cust_1', invoiceId: 'inv_1', taxRate: 15, items });
const line = (unitPrice: number, quantity = 1) => ({ name: 'Goodwill', quantity, unitPrice });
const seedInvoice = (over: object = {}) =>
    fakePrisma.invoice.seed([{
        id: 'inv_1', companyId: COMPANY, jobId: 'j1', invoiceNumber: 'INV-00001', status: 'PAID', items: LINES,
        subtotal: 1000, tax: 150, total: 1150, taxRate: 15, balance: 0, publicToken: 'tok', ...over,
    }]);

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Customer' }]);
});
afterEach(() => vi.restoreAllMocks());

describe('credit notes never exceed their invoice', () => {
    it('refuses a second full credit, even while the first is a draft', async () => {
        seedInvoice();
        expect((await credit()).status).toBe(201);
        const again = await credit();
        expect(again.status).toBe(409);
        expect(again.body.message).toContain('already credited in full');
        expect(again.body.message).toContain('Void the other credit note first');
        expect(fakePrisma.creditNote.rows).toHaveLength(1);
    });

    it('does not suggest voiding a note that was already applied', async () => {
        seedInvoice();
        await credit();
        fakePrisma.creditNote.rows[0].status = 'APPLIED';
        const again = await credit([line(10)]);
        expect(again.status).toBe(409);
        expect(again.body.message).toContain('already credited in full');
        expect(again.body.message).not.toContain('Void');
    });

    it('says how much can still be credited, and allows exactly that', async () => {
        seedInvoice();
        await credit([line(600)]);
        const over = await credit([line(500)]);
        expect(over.status).toBe(409);
        expect(over.body.message).toMatch(/At most R\s?460,00 can still be credited/);
        expect((await credit([line(400)])).status).toBe(201);
    });

    it('frees the amount again when a note is voided', async () => {
        seedInvoice();
        const first = (await credit()).body.data.note;
        fakePrisma.creditNote.rows.find((n: any) => n.id === first.id).status = 'VOID';
        expect((await credit()).status).toBe(201);
    });

    it('checks again when an older pair of full credits is issued or applied', async () => {
        seedInvoice();
        const note = { companyId: COMPANY, customerId: 'cust_1', invoiceId: 'inv_1', subtotal: 1000, tax: 150, total: 1150 };
        fakePrisma.creditNote.seed([
            { ...note, id: 'cn_applied', status: 'APPLIED' },
            { ...note, id: 'cn_draft', status: 'DRAFT' },
            { ...note, id: 'cn_issued', status: 'ISSUED' },
        ]);
        expect((await post('/cn_draft/issue')).status).toBe(409);
        expect((await post('/cn_issued/apply')).status).toBe(409);
    });

    it('will not credit a void invoice or bring it back as paid', async () => {
        seedInvoice({ status: 'VOID' });
        fakePrisma.creditNote.seed([{ id: 'cn_1', companyId: COMPANY, customerId: 'cust_1', invoiceId: 'inv_1', status: 'ISSUED', total: 10 }]);
        expect((await credit([line(10)])).status).toBe(409);
        expect((await post('/cn_1/apply')).status).toBe(409);
        expect(fakePrisma.invoice.rows[0].status).toBe('VOID');
    });

    it('refuses a negative credit, which would make room for more than the invoice', async () => {
        seedInvoice();
        expect((await credit([line(-500)])).status).toBe(400);
    });

    it("cannot reach another company's invoice", async () => {
        seedInvoice({ companyId: 'other' });
        expect((await credit()).status).toBeGreaterThanOrEqual(400);
        expect(fakePrisma.creditNote.rows).toHaveLength(0);
    });
});

describe('an invoice totalled before its lines were rounded', () => {
    const half = { name: 'Labour', quantity: 1.5, unitPrice: 33.33, total: 49.995 };
    const old = { items: [half, half], subtotal: 99.99, tax: 15, total: 114.99 };

    it('is credited in full for exactly what was invoiced, with lines that add up', async () => {
        seedInvoice(old);
        const res = await credit([half, half]);
        expect(res.status).toBe(201);
        const note = res.body.data.note;
        expect([note.subtotal, note.tax, note.total]).toEqual([99.99, 15, 114.99]);
        expect(note.items.map((i: any) => i.total)).toEqual([50, 49.99]);
    });

    it('takes the last part credit down to what is left', async () => {
        seedInvoice(old);
        expect((await credit([half])).body.data.note.total).toBe(57.5);
        const last = (await credit([half])).body.data.note;
        expect(last.total).toBe(57.49);
        expect(Math.round((last.subtotal + last.tax) * 100)).toBe(5749);
        expect((await credit([line(0.01)])).status).toBe(409);
    });
});

describe('the customer sees what was credited', () => {
    const seedPartPaid = (creditTotal: number, paid: number, balance: number) =>
        seedInvoice({
            status: 'PARTIAL', balance, company: { name: 'Mthembu', settings: {} }, branch: null,
            payments: [{ status: 'SUCCEEDED', amount: paid, method: 'EFT' }], refunds: [],
            creditNotes: creditTotal ? [{ status: 'APPLIED', total: creditTotal }, { status: 'ISSUED', total: 5 }] : [],
        });
    const payPage = async () => (await request(buildTestApp()).get('/public/payments/invoices/tok')).body.data.invoice;
    const pdfText = async () => {
        const text = vi.spyOn(PDFDocument.prototype, 'text');
        await invoicePdfService.renderByToken('tok');
        return text.mock.calls.map((c) => String(c[0]));
    };

    it('shows the credit on the pay page and the PDF, and the figures add up', async () => {
        seedPartPaid(109.25, 500, 540.75);
        const inv = await payPage();
        expect(inv).toMatchObject({ credited: 109.25, creditBalance: 0 });
        expect(inv.total - 500 - inv.credited + inv.creditBalance).toBeCloseTo(inv.balance, 2);
        const text = await pdfText();
        expect(text[text.indexOf('Credited') + 1]).toContain('109,25');
        expect(text).not.toContain('Credit in your favour');
    });

    it('explains money left over when a paid invoice is credited', async () => {
        seedPartPaid(1150, 1150, 0);
        expect(await payPage()).toMatchObject({ credited: 1150, creditBalance: 1150 });
        expect(await pdfText()).toContain('Credit in your favour');
    });

    it('leaves the line out when nothing was credited', async () => {
        seedPartPaid(0, 500, 650);
        expect((await payPage()).credited).toBe(0);
        expect(await pdfText()).not.toContain('Credited');
    });
});
