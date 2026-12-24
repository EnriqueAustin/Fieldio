import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { inflateSync } from 'zlib';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';
import { estimateFollowupsService } from '../src/modules/estimates/followups.service';
import { notificationService } from '../src/services/notifications/notification.service';

const app = buildTestApp();
const COMPANY = 'company_1';
const PORTAL = '/public/portal/tok-A/estimates';
const FUTURE = new Date('2099-01-01T00:00:00Z');
const lines = [{ name: 'Geyser 150 l', quantity: 2, unitPrice: 500, total: 1000, type: 'MATERIAL', unitCost: 311 }];
const as = (role: string, companyId = COMPANY) => authHeader({ role: role as any, companyId });
const quote = (id: string, over: object = {}) => ({
    id, companyId: COMPANY, customerId: 'cust_1', number: 7, status: 'SENT', items: lines, subtotal: 1000, tax: 150, taxRate: 15, taxLabel: 'VAT', total: 1150,
    customer: { name: 'Acme' }, company: { name: 'Mthembu Plumbing', settings: {} }, EstimateOption: [], validUntil: FUTURE, sentAt: new Date('2026-12-01'),
    createdAt: new Date('2026-12-01'), followupCount: 0, followupLastSentAt: null, changesRequestedAt: null, changeRequestNote: null, ...over,
});
const row = (id: string) => fakePrisma.estimate.rows.find((e: any) => e.id === id);
const ask = (id: string, note: unknown = 'Two plugs, not three') => request(app).post(`${PORTAL}/${id}/request-changes`).send({ note });

const pdf = (req: request.Test) =>
    req.buffer(true).parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
    });
/** The words on the page: PDFKit writes them as hex runs inside compressed streams. */
const pdfText = (buffer: Buffer) => {
    const raw = buffer.toString('latin1');
    return [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(([, body]) => {
        let page: string;
        try { page = inflateSync(Buffer.from(body, 'latin1')).toString('latin1'); } catch { return ''; }
        return [...page.matchAll(/\[(.*?)\]\s*TJ/g)].map(([, run]) =>
            [...run.matchAll(/<([0-9a-f]+)>/g)].map(([, hex]) => Buffer.from(hex, 'hex').toString('latin1')).join('')).join('\n');
    }).join('\n');
};

beforeEach(() => {
    vi.restoreAllMocks();
    fakePrisma.$reset();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', billingStatus: 'PAID', settings: {} }]);
    fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Acme' }]);
    fakePrisma.customerPortalToken.seed([{ id: 't1', token: 'tok-A', customerId: 'cust_1', companyId: COMPANY, expiresAt: FUTURE }]);
    fakePrisma.estimate.seed([
        quote('sent'), quote('draft', { status: 'DRAFT' }), quote('approved', { status: 'APPROVED' }),
        quote('lapsed', { validUntil: new Date('2020-01-01') }), quote('neighbour', { customerId: 'cust_2' }), quote('foreign', { companyId: 'company_2' }),
    ]);
});

describe('a customer asking for a change to a quote', () => {
    it('keeps the quote open, saves what they want and tells the office', async () => {
        const told = vi.spyOn(notificationService, 'notifyStaffEstimateDecision').mockResolvedValue(undefined);
        const res = await ask('sent');
        expect(res.status).toBe(200);
        expect(res.body.data.estimate).toMatchObject({ status: 'SENT', changeRequestNote: 'Two plugs, not three' });
        expect(told).toHaveBeenCalledWith(COMPANY, 'CHANGES_REQUESTED', { estimateId: 'sent', customerName: 'Acme' });
    });

    it.each([['approved', 409], ['lapsed', 409], ['draft', 404], ['neighbour', 404], ['foreign', 404]])('refuses it on the %s quote', async (id, status) => {
        expect((await ask(id)).status).toBe(status);
        expect(row(id).changesRequestedAt).toBeNull();
    });

    it('needs to say what', async () => {
        expect((await ask('sent', '  ')).status).toBe(400);
    });

    it('pauses follow-ups until the office sends the quote again', async () => {
        const nudge = vi.spyOn(notificationService, 'notifyCustomer').mockResolvedValue({ channels: ['EMAIL'] } as any);
        vi.spyOn(notificationService, 'notifyStaffEstimateDecision').mockResolvedValue(undefined);
        fakePrisma.estimate.rows = [row('sent')];
        await ask('sent');
        await estimateFollowupsService.runSweep();
        expect(nudge).not.toHaveBeenCalled();

        await request(app).post('/finance/estimates/sent/send').set('Authorization', as('OFFICE'));
        expect(row('sent')).toMatchObject({ status: 'SENT', changesRequestedAt: null, changeRequestNote: null });
    });
});

describe('quote PDF', () => {
    it('gives the office the lines, VAT and total, without what the parts cost', async () => {
        const res = await pdf(request(app).get('/finance/estimates/sent/pdf').set('Authorization', as('OFFICE')));
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('application/pdf');
        const text = pdfText(res.body);
        for (const part of ['QUOTE', 'Q-00007', 'Acme', 'Geyser 150 l', 'VAT (15%)', '1 150,00']) expect(text).toContain(part);
        expect(text).not.toContain('311');
    });

    it('is refused to technicians and other companies', async () => {
        expect((await request(app).get('/finance/estimates/sent/pdf').set('Authorization', as('TECHNICIAN'))).status).toBe(403);
        expect((await request(app).get('/finance/estimates/sent/pdf').set('Authorization', as('OFFICE', 'company_2'))).status).toBe(404);
    });

    it.each([['sent', 200], ['approved', 200], ['draft', 404], ['neighbour', 404], ['foreign', 404]])('answers the customer about the %s quote with %i', async (id, status) => {
        expect((await request(app).get(`${PORTAL}/${id}/pdf`)).status).toBe(status);
    });

    it('moves long quotes onto more pages without splitting a line', async () => {
        const many = Array.from({ length: 60 }, (_, i) => ({ name: `Part ${i + 1}`, quantity: 1, unitPrice: 10, total: 10 }));
        Object.assign(row('sent'), { items: many });
        const res = await pdf(request(app).get('/finance/estimates/sent/pdf').set('Authorization', as('OFFICE')));
        const pages = res.body.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? [];
        expect(pages.length).toBeGreaterThan(1);
        expect(pages.length).toBeLessThan(5);
        expect(pdfText(res.body)).toContain('Part 60');
    });
});
