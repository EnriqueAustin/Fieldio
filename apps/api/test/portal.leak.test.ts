import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp } from './helpers/app';
import { config } from '../src/config/env';

const app = buildTestApp();

const CO = 'company_A';
const FUTURE = new Date('2099-01-01T00:00:00.000Z');
const BUCKET_URL = 'https://fieldio-test.s3.af-south-1.amazonaws.com';
const S3_KEYS = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_REGION', 'S3_ENDPOINT', 'S3_PUBLIC_URL'] as const;
const savedS3 = Object.fromEntries(S3_KEYS.map((k) => [k, config[k]]));

function useStorage() {
    Object.assign(config, {
        S3_BUCKET: 'fieldio-test',
        S3_ACCESS_KEY_ID: 'AKIATESTKEY',
        S3_SECRET_ACCESS_KEY: 'test-secret',
        S3_REGION: 'af-south-1',
        S3_ENDPOINT: undefined,
        S3_PUBLIC_URL: undefined,
    });
}

// The fake doesn't resolve relations, so they ride on the rows.
function seed() {
    fakePrisma.company.seed([{ id: CO, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.customer.seed([
        { id: 'custA', companyId: CO, name: 'Alice', email: 'alice@example.test', phone: null },
        { id: 'custGone', companyId: CO, name: 'Gone', email: null, phone: null, deletedAt: new Date('2026-12-01') },
    ]);
    fakePrisma.customerPortalToken.seed([
        { id: 't1', token: 'tok-A', customerId: 'custA', companyId: CO, expiresAt: FUTURE },
        { id: 't2', token: 'tok-gone', customerId: 'custGone', companyId: CO, expiresAt: FUTURE },
    ]);
    fakePrisma.job.seed([
        {
            id: 'job1',
            companyId: CO,
            customerId: 'custA',
            techId: 'tech_1',
            vanId: 'van_1',
            title: 'Geyser replacement',
            description: 'Remarks typed by the office',
            status: 'COMPLETED',
            customerTrackingToken: 'secret-tracker',
            slaDueAt: FUTURE,
            summaryPdfUrl: `${BUCKET_URL}/companies/${CO}/summaries/s.pdf`,
            lineItems: [
                {
                    id: 'li1', jobId: 'job1', name: '150L geyser', description: null, quantity: 1,
                    unitPrice: 9500, total: 9500, type: 'MATERIAL', unitCost: 6100, priceBookItemId: 'pb1',
                },
            ],
            photos: [
                {
                    id: 'ph1', jobId: 'job1', companyId: CO, uploadedById: 'tech_1', tag: 'AFTER', caption: 'New geyser',
                    createdAt: new Date('2026-12-10'),
                    url: `${BUCKET_URL}/companies/${CO}/jobs/job1/abc.jpg`,
                    thumbnailUrl: `${BUCKET_URL}/companies/${CO}/jobs/job1/abc-thumb.jpg`,
                },
                {
                    id: 'ph2', jobId: 'job1', companyId: CO, caption: null, tag: null, createdAt: new Date('2026-12-09'),
                    url: `${BUCKET_URL}/companies/company_B/jobs/x/other.jpg`, thumbnailUrl: null,
                },
            ],
        },
    ]);
    fakePrisma.estimate.seed([
        {
            id: 'est1', companyId: CO, customerId: 'custA', status: 'SENT', total: 1150, viewCount: 3, followupCount: 2,
            items: [{ name: 'Valve', quantity: 2, unitPrice: 500, total: 1000, unitCost: 220, margin: 0.56, internalNote: 'cheap supplier' }],
            EstimateOption: [
                {
                    id: 'opt1', estimateId: 'est1', name: 'Premium', description: null, total: 2300, accepted: false,
                    items: [{ name: 'Brass valve', quantity: 2, unitPrice: 1000, total: 2000, unitCost: 700 }],
                },
            ],
        },
    ]);
}

beforeEach(() => {
    fakePrisma.$reset();
    seed();
});

afterEach(() => {
    Object.assign(config, savedS3);
});

describe('GET /public/portal/:token/jobs/:jobId', () => {
    it('returns only customer-facing fields, never cost prices or internal ids', async () => {
        const res = await request(app).get('/public/portal/tok-A/jobs/job1');
        expect(res.status).toBe(200);
        const job = res.body.data.job;

        expect(job.title).toBe('Geyser replacement');
        expect(job.lineItems).toEqual([
            { name: '150L geyser', description: null, quantity: 1, type: 'MATERIAL' },
        ]);
        for (const hidden of ['companyId', 'customerId', 'techId', 'vanId', 'customerTrackingToken', 'slaDueAt', 'summaryPdfUrl']) {
            expect(job).not.toHaveProperty(hidden);
        }
        expect(JSON.stringify(res.body)).not.toContain('6100');
        expect(job.photos[0]).not.toHaveProperty('uploadedById');
        expect(job.photos[0]).not.toHaveProperty('id');
        expect(job.photos[0].tag).toBe('AFTER');
    });

    it('portal jobs return only the fields the page shows', async () => {
        const res = await request(app).get('/public/portal/tok-A/jobs/job1');
        expect(res.body.data.job).not.toHaveProperty('description');
        expect(JSON.stringify(res.body)).not.toContain('Remarks typed by the office');

        const list = await request(app).get('/public/portal/tok-A');
        expect(JSON.stringify(list.body)).not.toContain('Remarks typed by the office');
    });

    it('signs photo URLs so they expire', async () => {
        useStorage();
        const res = await request(app).get('/public/portal/tok-A/jobs/job1');
        expect(res.status).toBe(200);
        const [own, foreign] = res.body.data.job.photos;

        expect(own.url).toContain(`/companies/${CO}/jobs/job1/abc.jpg?`);
        expect(own.url).toContain('X-Amz-Signature=');
        expect(own.url).toContain('X-Amz-Expires=3600');
        expect(own.thumbnailUrl).toContain('X-Amz-Signature=');
        // A key outside this company's prefix is never signed.
        expect(foreign.url).toBe(`${BUCKET_URL}/companies/company_B/jobs/x/other.jpg`);
    });

    it('returns the stored URL when storage is not configured', async () => {
        Object.assign(config, { S3_BUCKET: undefined, S3_ACCESS_KEY_ID: undefined, S3_SECRET_ACCESS_KEY: undefined });
        const res = await request(app).get('/public/portal/tok-A/jobs/job1');
        expect(res.body.data.job.photos[0].url).toBe(`${BUCKET_URL}/companies/${CO}/jobs/job1/abc.jpg`);
    });
});

describe('portal quote payloads', () => {
    it('strips cost, margin and notes from quote lines on the dashboard', async () => {
        const res = await request(app).get('/public/portal/tok-A');
        expect(res.status).toBe(200);
        const est = res.body.data.estimates.find((e: { id: string }) => e.id === 'est1');
        expect(est.items).toEqual([{ name: 'Valve', quantity: 2, unitPrice: 500, total: 1000 }]);
        expect(est).not.toHaveProperty('viewCount');
        expect(est).not.toHaveProperty('followupCount');
    });

    it('returns a whitelisted quote after approval', async () => {
        const res = await request(app)
            .post('/public/portal/tok-A/estimates/est1/approve')
            .send({ signerName: 'Alice', signatureUrl: 'data:image/png;base64,AAAA' });
        expect(res.status).toBe(200);
        const est = res.body.data.estimate;
        expect(est).toMatchObject({ id: 'est1', status: 'APPROVED', signerName: 'Alice' });
        expect(est.items).toEqual([{ name: 'Valve', quantity: 2, unitPrice: 500, total: 1000 }]);
        for (const hidden of ['companyId', 'customerId', 'viewCount', 'followupCount', 'signatureUrl', 'publicToken']) {
            expect(est).not.toHaveProperty(hidden);
        }
    });

    it('returns a whitelisted quote after a decline', async () => {
        const res = await request(app).post('/public/portal/tok-A/estimates/est1/decline').send({});
        expect(res.status).toBe(200);
        expect(res.body.data.estimate.status).toBe('DECLINED');
        expect(res.body.data.estimate).not.toHaveProperty('declineNote');
        expect(res.body.data.estimate.items[0]).not.toHaveProperty('unitCost');
    });
});

describe('portal quote options and job documents', () => {
    it('lists quote options with customer-safe lines', async () => {
        const res = await request(app).get('/public/portal/tok-A');
        const est = res.body.data.estimates.find((e: { id: string }) => e.id === 'est1');
        expect(est.options).toEqual([
            {
                id: 'opt1', name: 'Premium', description: null, total: 2300, accepted: false,
                items: [{ name: 'Brass valve', quantity: 2, unitPrice: 1000, total: 2000 }],
            },
        ]);
        expect(est).not.toHaveProperty('EstimateOption');
        expect(JSON.stringify(res.body)).not.toContain('700');
    });

    it('gives the job page the summary PDF and certificate links, never the stored paths', async () => {
        fakePrisma.digitalFormSubmission.seed([
            {
                id: 'sub1', companyId: CO, jobId: 'job1', createdAt: new Date('2026-12-10'), pdfUrl: null, data: {},
                template: { name: 'Gas CoC', schema: { customerFacing: true, certificateTitle: 'Gas Certificate of Compliance', sections: [] } },
                user: { firstName: 'Bongani', lastName: 'Dlamini' },
            },
        ]);
        const res = await request(app).get('/public/portal/tok-A/jobs/job1');
        const job = res.body.data.job;
        expect(job.summaryUrl).toContain('/summaries/s.pdf');
        expect(job).not.toHaveProperty('summaryPdfUrl');
        expect(job.documents).toHaveLength(1);
        for (const doc of job.documents) expect(doc.url).toMatch(/\/public\/certificates\/sub1\.[0-9a-f]{48}\/pdf$/);
    });

    it("never shows another customer's job", async () => {
        fakePrisma.customer.seed([{ id: 'custB', companyId: CO, name: 'Bob', email: null, phone: null }]);
        fakePrisma.job.seed([{ id: 'jobB', companyId: CO, customerId: 'custB', title: 'Bob job', status: 'COMPLETED' }]);
        await request(app).get('/public/portal/tok-A/jobs/jobB').expect(404);
    });
});

describe('expired link', () => {
    it('still tells the customer who to contact', async () => {
        fakePrisma.company.seed([{ id: 'coX', name: 'Expired Plumbing', settings: { contact: { phone: '011 555 0100', email: 'office@expired.test' } } }]);
        fakePrisma.customer.seed([{ id: 'custX', companyId: 'coX', name: 'Xavier', email: null, phone: null }]);
        fakePrisma.customerPortalToken.seed([{ id: 'tx', token: 'tok-old', customerId: 'custX', companyId: 'coX', expiresAt: new Date('2000-01-01') }]);
        const res = await request(app).get('/public/portal/tok-old');
        expect(res.status).toBe(410);
        expect(res.body.company).toEqual({ name: 'Expired Plumbing', phone: '011 555 0100', email: 'office@expired.test' });
    });

    it('reveals nothing for an unknown token', async () => {
        const res = await request(app).get('/public/portal/no-such');
        expect(res.status).toBe(404);
        expect(res.body.company).toBeUndefined();
    });
});

describe('deleted customer', () => {
    it('treats a deleted customer’s link exactly like an unknown one', async () => {
        const gone = await request(app).get('/public/portal/tok-gone');
        const unknown = await request(app).get('/public/portal/no-such-token');
        expect(gone.status).toBe(404);
        expect(gone.body.message).toBe(unknown.body.message);
    });

    it('blocks every portal action for a deleted customer', async () => {
        fakePrisma.job.seed([{ id: 'jobGone', companyId: CO, customerId: 'custGone', title: 'x', status: 'SCHEDULED' }]);
        fakePrisma.estimate.seed([{ id: 'estGone', companyId: CO, customerId: 'custGone', status: 'SENT', total: 10, items: [] }]);

        await request(app).get('/public/portal/tok-gone/jobs/jobGone').expect(404);
        await request(app)
            .post('/public/portal/tok-gone/estimates/estGone/approve')
            .send({ signerName: 'Gone', signatureUrl: 'data:image/png;base64,AAAA' })
            .expect(404);
        expect(fakePrisma.estimate.rows.find((e: { id: string }) => e.id === 'estGone').status).toBe('SENT');
    });
});
