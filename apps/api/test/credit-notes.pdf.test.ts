import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

const sendWithAttachments = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
vi.mock('../src/services/notifications/email.service', () => ({
    emailService: { sendRaw: vi.fn(async () => ({ ok: true })), sendRawWithAttachments: sendWithAttachments },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { creditNotesRouter } from '../src/routes/creditNotes';
import { statementsRouter } from '../src/routes/statements';

const app: Express = (() => {
    const a = express();
    a.use(express.json());
    a.use(deserializeUser);
    a.use('/credit-notes', creditNotesRouter);
    a.use('/statements', statementsRouter);
    a.use(errorHandler);
    return a;
})();

const COMPANY = 'company_1';
const office = () => authHeader({ role: 'OFFICE', companyId: COMPANY });
const settings = {
    contact: { phone: '031 555 0100', email: 'office@example.co.za', address: '1 Main Rd, Durban' },
    billing: {
        taxNumber: '4123456789',
        eftDetails: { bankName: 'FNB', accountNumber: '62000000001', branchCode: '250655' },
    },
};
const customer = { id: 'c1', name: 'Mrs Naidoo', email: 'priya@example.com', phone: null };

const note = (over: Record<string, unknown> = {}) => ({
    id: 'cn1', companyId: COMPANY, customerId: 'c1', invoiceId: 'inv1', number: 'CN-00001', status: 'ISSUED',
    reason: 'Unused washer kit', items: [{ name: 'Washer kit', quantity: 1, unitPrice: 85, total: 85 }],
    subtotal: 85, tax: 12.75, total: 97.75, taxRate: 15, taxLabel: 'VAT',
    createdAt: new Date('2026-12-19T08:00:00Z'), issuedAt: new Date('2026-12-19T09:00:00Z'),
    company: { name: 'Mthembu Plumbing', settings }, customer, invoice: { invoiceNumber: 'INV-00001' },
    ...over,
});

const binary = (r: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, Buffer.concat(chunks)));
};

beforeEach(() => {
    fakePrisma.$reset();
    sendWithAttachments.mockClear();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings }]);
});

describe('credit note PDF and sending', () => {
    it('renders a PDF', async () => {
        fakePrisma.creditNote.seed([note()]);
        const res = await request(app).get('/credit-notes/cn1/pdf').set('Authorization', office()).buffer(true).parse(binary);
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('application/pdf');
        expect((res.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    });

    it("404s another company's credit note", async () => {
        fakePrisma.creditNote.seed([note({ companyId: 'other' })]);
        const res = await request(app).get('/credit-notes/cn1/pdf').set('Authorization', office());
        expect(res.status).toBe(404);
    });

    it('emails an issued credit note with the PDF attached', async () => {
        fakePrisma.creditNote.seed([note()]);
        const res = await request(app).post('/credit-notes/cn1/send').set('Authorization', office());
        expect(res.status).toBe(200);
        expect(sendWithAttachments).toHaveBeenCalledOnce();
        const [to, , , attachments] = sendWithAttachments.mock.calls[0] as unknown as [string, string, string, Array<{ filename: string }>];
        expect(to).toBe('priya@example.com');
        expect(attachments[0].filename).toBe('CN-00001.pdf');
    });

    it('refuses to send a draft', async () => {
        fakePrisma.creditNote.seed([note({ status: 'DRAFT' })]);
        const res = await request(app).post('/credit-notes/cn1/send').set('Authorization', office());
        expect(res.status).toBe(400);
        expect(sendWithAttachments).not.toHaveBeenCalled();
    });

    it('lists the credit notes of one invoice', async () => {
        fakePrisma.creditNote.seed([note(), note({ id: 'cn2', invoiceId: 'other_inv' })]);
        const res = await request(app).get('/credit-notes?invoiceId=inv1').set('Authorization', office());
        expect(res.body.data.notes.map((n: { id: string }) => n.id)).toEqual(['cn1']);
    });
});

describe('statement PDF', () => {
    it('renders a PDF for a stored statement', async () => {
        fakePrisma.customerStatement.seed([
            {
                id: 's1', companyId: COMPANY, customerId: 'c1', customer,
                periodStart: new Date('2026-12-01T00:00:00Z'), periodEnd: new Date('2026-12-31T00:00:00Z'),
                openingBalance: 0, invoicedTotal: 0, paymentsTotal: 0, creditsTotal: 0, closingBalance: 0,
            },
        ]);
        const res = await request(app).get('/statements/s1/pdf').set('Authorization', office()).buffer(true).parse(binary);
        expect(res.status).toBe(200);
        expect((res.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    });
});
