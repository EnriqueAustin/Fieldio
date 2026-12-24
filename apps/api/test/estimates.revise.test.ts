import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';
import { config } from '../src/config/env';

const app = buildTestApp();
const COMPANY = 'company_1';
const office = authHeader({ role: 'OFFICE', companyId: COMPANY });
const lines = [{ name: 'Geyser', quantity: 1, unitPrice: 1000, total: 1000, type: 'MATERIAL' }];

const quote = (over: Record<string, unknown>) => ({
    companyId: COMPANY,
    customerId: 'cust_1',
    items: lines,
    subtotal: 1000,
    tax: 150,
    taxRate: 15,
    taxLabel: 'VAT',
    total: 1150,
    templateId: 'tpl_1',
    ...over,
});

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Acme' }]);
    fakePrisma.estimate.seed([
        quote({
            id: 'est_declined',
            status: 'DECLINED',
            declinedAt: new Date('2027-01-05'),
            declineReason: 'TOO_EXPENSIVE',
            declineNote: 'quote for two and we will accept',
            sentAt: new Date('2027-01-01'),
            publicToken: 'public-token',
            signerName: 'Old Signer',
            signatureUrl: 'data:image/png;base64,AAAA',
            signedAt: new Date('2027-01-04'),
            validUntil: new Date('2027-02-01'),
        }),
        quote({ id: 'est_sent', status: 'SENT', validUntil: new Date('2099-01-01') }),
        quote({ id: 'est_lapsed', status: 'EXPIRED', validUntil: new Date('2020-01-01') }),
        quote({ id: 'est_other', status: 'DECLINED', companyId: 'company_2' }),
    ]);
    fakePrisma.estimateOption.seed([
        { id: 'opt_1', estimateId: 'est_declined', name: 'Premium', description: null, items: lines, total: 1150, accepted: false },
    ]);
});

const revise = (id: string, auth = office) =>
    request(app).post(`/finance/estimates/${id}/revise`).set('Authorization', auth);

describe('POST /finance/estimates/:id/revise', () => {
    it('copies a declined quote into a fresh draft and leaves the original alone', async () => {
        const res = await revise('est_declined');
        expect(res.status).toBe(201);

        const draft = res.body.data.estimate;
        expect(draft.id).not.toBe('est_declined');
        expect(draft).toMatchObject({
            companyId: COMPANY,
            customerId: 'cust_1',
            status: 'DRAFT',
            templateId: 'tpl_1',
            subtotal: 1000,
            tax: 150,
            taxRate: 15,
            total: 1150,
            items: lines,
        });
        for (const carried of ['signerName', 'signatureUrl', 'signedAt', 'publicToken', 'sentAt', 'declinedAt', 'declineReason', 'validUntil', 'jobId']) {
            expect(draft[carried] ?? null).toBeNull();
        }

        const copiedOptions = fakePrisma.estimateOption.rows.filter((o: any) => o.estimateId === draft.id);
        expect(copiedOptions).toHaveLength(1);
        expect(copiedOptions[0]).toMatchObject({ name: 'Premium', total: 1150 });

        const original = fakePrisma.estimate.rows.find((e: any) => e.id === 'est_declined');
        expect(original).toMatchObject({ status: 'DECLINED', signerName: 'Old Signer', publicToken: 'public-token' });
        expect(fakePrisma.estimateOption.rows.find((o: any) => o.id === 'opt_1').estimateId).toBe('est_declined');
    });

    it('revises an expired quote too', async () => {
        const res = await revise('est_lapsed');
        expect(res.status).toBe(201);
        expect(res.body.data.estimate.status).toBe('DRAFT');
    });

    it('refuses a quote that is still open', async () => {
        const res = await revise('est_sent');
        expect(res.status).toBe(409);
        expect(fakePrisma.estimate.rows).toHaveLength(4);
    });

    it("404s another company's quote", async () => {
        const res = await revise('est_other');
        expect(res.status).toBe(404);
        expect(fakePrisma.estimate.rows).toHaveLength(4);
    });

    it('is closed to technicians and customer-service staff', async () => {
        expect((await revise('est_declined', authHeader({ role: 'TECHNICIAN', companyId: COMPANY }))).status).toBe(403);
        expect((await revise('est_declined', authHeader({ role: 'CSR', companyId: COMPANY }))).status).toBe(403);
        expect(fakePrisma.estimate.rows).toHaveLength(4);
    });
});

describe('quote lines are rounded to cents', () => {
    it('saves each line to 2 decimals and a subtotal that equals the saved lines', async () => {
        const res = await request(app)
            .post('/finance/estimates')
            .set('Authorization', office)
            .send({
                customerId: 'cust_1',
                total: 0,
                items: [
                    { name: 'Pipe', quantity: 1, unitPrice: 10.004, type: 'MATERIAL' },
                    { name: 'Pipe', quantity: 1, unitPrice: 10.004, type: 'MATERIAL' },
                ],
            });
        expect(res.status).toBe(201);
        const saved = res.body.data.estimate;
        expect(saved.items.map((i: any) => i.total)).toEqual([10, 10]);
        expect(saved.subtotal).toBe(20);
    });
});

describe('GET /finance/estimates/:id signature', () => {
    it('returns the drawn signature to the office', async () => {
        const res = await request(app).get('/finance/estimates/est_declined').set('Authorization', office);
        expect(res.status).toBe(200);
        expect(res.body.data.estimate.signatureUrl).toBe('data:image/png;base64,AAAA');
    });

    it('signs a stored signature image so the link expires', async () => {
        const saved = Object.fromEntries(['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_REGION'].map((k) => [k, (config as any)[k]]));
        Object.assign(config, { S3_BUCKET: 'fieldio-test', S3_ACCESS_KEY_ID: 'AKIATESTKEY', S3_SECRET_ACCESS_KEY: 'test-secret', S3_REGION: 'af-south-1' });
        try {
            fakePrisma.estimate.rows.find((e: any) => e.id === 'est_declined').signatureUrl =
                `https://fieldio-test.s3.af-south-1.amazonaws.com/companies/${COMPANY}/signatures/estimate/est_declined/sig.png`;
            const res = await request(app).get('/finance/estimates/est_declined').set('Authorization', office);
            expect(res.body.data.estimate.signatureUrl).toContain('X-Amz-Signature=');
        } finally {
            Object.assign(config, saved);
        }
    });

    it('never returns it to a technician', async () => {
        const res = await request(app)
            .get('/finance/estimates/est_declined')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', companyId: COMPANY }));
        expect(res.status).toBe(403);
    });
});

describe('deleting a draft quote', () => {
    const remove = (id: string, auth = office) => request(app).delete(`/finance/estimates/${id}`).set('Authorization', auth);
    const exists = (id: string) => fakePrisma.estimate.rows.some((e: any) => e.id === id);

    beforeEach(() => {
        fakePrisma.estimate.seed([
            quote({ id: 'd_clean', status: 'DRAFT', sentAt: null, jobId: null }),
            quote({ id: 'd_sent_before', status: 'DRAFT', sentAt: new Date('2027-01-01'), jobId: null }),
            quote({ id: 'd_paid', status: 'DRAFT', sentAt: null, jobId: null }),
            quote({ id: 'q_sent', status: 'SENT', sentAt: new Date('2027-01-01'), jobId: null }),
            quote({ id: 'd_other', companyId: 'company_2', status: 'DRAFT', sentAt: null, jobId: null }),
        ]);
        fakePrisma.estimateOption.seed([{ id: 'opt_1', estimateId: 'd_clean', name: 'Basic', items: [], total: 1 }]);
        fakePrisma.payment.seed([{ id: 'pay_1', companyId: COMPANY, estimateId: 'd_paid', amount: 100 }]);
    });

    it('removes the draft with its options and records who did it', async () => {
        expect((await remove('d_clean')).status).toBe(200);
        expect(exists('d_clean')).toBe(false);
        expect(fakePrisma.estimateOption.rows.filter((o: any) => o.estimateId === 'd_clean')).toEqual([]);
        expect(fakePrisma.auditLog.rows).toContainEqual(expect.objectContaining({ action: 'ESTIMATE_DRAFT_DELETED', entityId: 'd_clean', companyId: COMPANY }));
    });

    it.each(['d_sent_before', 'd_paid', 'q_sent'])('refuses %s', async (id) => {
        expect((await remove(id)).status).toBe(409);
        expect(exists(id)).toBe(true);
    });

    it("refuses another company's draft and technicians", async () => {
        expect((await remove('d_other')).status).toBe(404);
        expect((await remove('d_clean', authHeader({ role: 'TECHNICIAN', companyId: COMPANY }))).status).toBe(403);
        expect(exists('d_other') && exists('d_clean')).toBe(true);
    });
});
