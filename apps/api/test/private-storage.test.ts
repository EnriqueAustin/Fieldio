import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp } from './helpers/app';
import { config } from '../src/config/env';
import { documentsService } from '../src/modules/documents/documents.service';
import { loadCertificateImages } from '../src/modules/digital-forms/coc-pdf.service';
import { digitalFormsService } from '../src/modules/digital-forms/digital-forms.service';
import { expensesService } from '../src/modules/expenses/expenses.service';

const app = buildTestApp();

const CO = 'company_1';
const BUCKET_URL = 'https://fieldio-test.s3.af-south-1.amazonaws.com';
const S3_KEYS = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_REGION', 'S3_ENDPOINT', 'S3_PUBLIC_URL'] as const;
const savedS3 = Object.fromEntries(S3_KEYS.map((k) => [k, config[k]]));

beforeEach(() => {
    fakePrisma.$reset();
    Object.assign(config, {
        S3_BUCKET: 'fieldio-test',
        S3_ACCESS_KEY_ID: 'AKIATESTKEY',
        S3_SECRET_ACCESS_KEY: 'test-secret',
        S3_REGION: 'af-south-1',
        S3_ENDPOINT: undefined,
        S3_PUBLIC_URL: undefined,
    });
});

afterEach(() => {
    Object.assign(config, savedS3);
    vi.unstubAllGlobals();
});

describe('job documents', () => {
    it('lists job files with signed links', async () => {
        fakePrisma.job.seed([{ id: 'job1', companyId: CO, techId: 'tech_1', vanId: null }]);
        fakePrisma.documentFile.seed([
            {
                id: 'd1', companyId: CO, entityType: 'JOB', entityId: 'job1', name: 'Plan.pdf', visibleToTech: true,
                url: `${BUCKET_URL}/companies/${CO}/jobs/job1/documents/ab-Plan.pdf`,
            },
        ]);
        const docs = await documentsService.listForJob(CO, 'job1', { userId: 'tech_1', role: 'TECHNICIAN' });
        expect(docs[0].url).toContain(`/companies/${CO}/jobs/job1/documents/ab-Plan.pdf?`);
        expect(docs[0].url).toContain('X-Amz-Signature=');
    });
});

describe('expense receipts', () => {
    it('returns receipts as signed links', async () => {
        fakePrisma.expense.seed([
            { id: 'e1', companyId: CO, jobId: 'job1', amount: 50, date: new Date(), receiptUrl: `${BUCKET_URL}/companies/${CO}/receipts/r.jpg` },
            { id: 'e2', companyId: CO, jobId: 'job1', amount: 20, date: new Date(), receiptUrl: null },
        ]);
        const [withReceipt, without] = await expensesService.getByJob('job1', CO);
        expect(withReceipt.receiptUrl).toContain('X-Amz-Signature=');
        expect(without.receiptUrl).toBeNull();
    });
});

describe('form submissions', () => {
    it('signs photo answers without changing what is stored', async () => {
        const stored = `${BUCKET_URL}/companies/${CO}/jobs/job1/a.jpg`;
        fakePrisma.digitalFormSubmission.seed([
            {
                id: 's1', companyId: CO, jobId: 'job1', templateId: 't1', userId: 'tech_1',
                data: { notes: 'All good', board: [{ photoId: 'ph1', url: stored, thumbnailUrl: null }] },
            },
        ]);
        const view = await digitalFormsService.getSubmissionDetails('s1', CO);
        const [photo] = view.data.board as Array<{ photoId: string; url: string }>;
        expect(photo.photoId).toBe('ph1');
        expect(photo.url).toContain('X-Amz-Signature=');
        expect(view.data.notes).toBe('All good');
        expect(fakePrisma.digitalFormSubmission.rows[0].data.board[0].url).toBe(stored);
    });
});

describe('certificate PDF photos', () => {
    it('fetches each photo through a signed link', async () => {
        const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#000000' } }).png().toBuffer();
        const fetchMock = vi.fn(async () => new Response(png));
        vi.stubGlobal('fetch', fetchMock);
        fakePrisma.jobPhoto.seed([
            { id: 'ph1', jobId: 'job1', companyId: CO, url: `${BUCKET_URL}/companies/${CO}/jobs/job1/a.jpg`, thumbnailUrl: null },
        ]);

        const images = await loadCertificateImages(
            { data: { board: [{ photoId: 'ph1' }] }, jobId: 'job1', companyId: CO },
            { fields: [{ key: 'board', label: 'Distribution board', type: 'photo' }] },
        );

        expect(images.size).toBe(1);
        expect(String(fetchMock.mock.calls[0][0])).toContain('X-Amz-Signature=');
    });
});

describe('GET /public/payments/invoices/:token', () => {
    function seedInvoice(customerDeletedAt: Date | null) {
        fakePrisma.invoice.seed([
            {
                id: 'inv1', companyId: CO, publicToken: 'pay-tok', invoiceNumber: 'INV-1', status: 'SENT', total: 100, balance: 100,
                job: { title: 'Leak', customer: { name: 'Alice', deletedAt: customerDeletedAt }, property: null },
            },
        ]);
    }

    it('serves the pay page for a live customer', async () => {
        seedInvoice(null);
        const res = await request(app).get('/public/payments/invoices/pay-tok').expect(200);
        expect(res.body.data.invoice.customer).toEqual({ name: 'Alice' });
    });

    it('404s like an unknown link once the customer is deleted', async () => {
        seedInvoice(new Date('2026-12-01'));
        const gone = await request(app).get('/public/payments/invoices/pay-tok');
        const unknown = await request(app).get('/public/payments/invoices/nope');
        expect(gone.status).toBe(404);
        expect(gone.body.message).toBe(unknown.body.message);
    });

    it('closes the PDF and PayFast checkout for a deleted customer', async () => {
        seedInvoice(new Date('2026-12-01'));
        await request(app).get('/public/payments/invoices/pay-tok/pdf').expect(404);
        await request(app).post('/public/payments/invoices/pay-tok/payfast').expect(404);
    });
});
