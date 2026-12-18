import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    db: {
        job: { findFirst: vi.fn() },
        vanMember: { findFirst: vi.fn() },
        documentFile: { findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn() },
    },
    uploadBuffer: vi.fn(),
}));
vi.mock('@fieldio/database', () => ({ prisma: h.db }));
vi.mock('../src/services/storage.service', () => ({
    isStorageConfigured: () => true,
    storageService: { uploadBuffer: h.uploadBuffer, signedReadUrl: async (url: string) => url },
}));

import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { documentsRouter } from '../src/routes/documents';
import { authHeader } from './helpers/app';

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/documents', documentsRouter);
app.use(errorHandler);

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(32)]);
const TECH = 'tech_1';

beforeEach(() => {
    vi.clearAllMocks();
    h.db.job.findFirst.mockResolvedValue({ id: 'job1', companyId: 'company_1', customerId: 'cust1', techId: TECH, vanId: null });
    h.db.vanMember.findFirst.mockResolvedValue(null);
    h.db.documentFile.findMany.mockResolvedValue([]);
    h.db.documentFile.create.mockImplementation(async ({ data }: any) => ({ id: 'doc1', ...data }));
    h.uploadBuffer.mockResolvedValue({ url: 'https://cdn/x.pdf', key: 'k' });
});

describe('GET /documents/jobs/:jobId', () => {
    it('gives the assigned tech only the files marked visible', async () => {
        await request(app).get('/documents/jobs/job1').set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH })).expect(200);
        expect(h.db.documentFile.findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'company_1', entityId: 'job1', visibleToTech: true });
    });

    it('refuses a tech who is not on the job', async () => {
        await request(app).get('/documents/jobs/job1').set('Authorization', authHeader({ role: 'TECHNICIAN', userId: 'someone_else' })).expect(403);
        expect(h.db.documentFile.findMany).not.toHaveBeenCalled();
    });

    it('shows the office every file', async () => {
        await request(app).get('/documents/jobs/job1').set('Authorization', authHeader({ role: 'OFFICE' })).expect(200);
        expect(h.db.documentFile.findMany.mock.calls[0][0].where).not.toHaveProperty('visibleToTech');
    });

    it('404s on a job from another company', async () => {
        h.db.job.findFirst.mockResolvedValue(null);
        await request(app).get('/documents/jobs/job1').set('Authorization', authHeader({ role: 'OFFICE' })).expect(404);
    });
});

describe('POST /documents/jobs/:jobId', () => {
    it('stores a PDF with the type read from its bytes', async () => {
        const res = await request(app)
            .post('/documents/jobs/job1')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .field('visibleToTech', 'false')
            .attach('file', PDF, { filename: 'site plan (v2).pdf', contentType: 'application/octet-stream' })
            .expect(201);
        expect(h.uploadBuffer).toHaveBeenCalledWith(expect.objectContaining({ contentType: 'application/pdf', fileName: 'site_plan_v2_.pdf' }));
        expect(res.body.data.document).toMatchObject({ contentType: 'application/pdf', visibleToTech: false, name: 'site plan (v2).pdf', customerId: 'cust1' });
    });

    it('rejects a file that only claims to be a PDF', async () => {
        await request(app)
            .post('/documents/jobs/job1')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .attach('file', Buffer.from('<html><script>alert(1)</script></html>'), { filename: 'x.pdf', contentType: 'application/pdf' })
            .expect(400);
        expect(h.uploadBuffer).not.toHaveBeenCalled();
    });

    it('rejects files over 20 MB with a 413', async () => {
        await request(app)
            .post('/documents/jobs/job1')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .attach('file', Buffer.concat([PDF, Buffer.alloc(21 * 1024 * 1024)]), { filename: 'big.pdf' })
            .expect(413);
    });

    it('is office-only', async () => {
        await request(app)
            .post('/documents/jobs/job1')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
            .attach('file', PDF, { filename: 'a.pdf' })
            .expect(403);
    });
});

describe('PATCH /documents/:id', () => {
    it('hides a file from techs', async () => {
        h.db.documentFile.updateMany.mockResolvedValue({ count: 1 });
        h.db.documentFile.findFirst.mockResolvedValue({ id: 'doc1', visibleToTech: false });
        await request(app).patch('/documents/doc1').set('Authorization', authHeader({ role: 'OFFICE' })).send({ visibleToTech: false }).expect(200);
        expect(h.db.documentFile.updateMany).toHaveBeenCalledWith({ where: { id: 'doc1', companyId: 'company_1' }, data: { visibleToTech: false } });
    });

    it('404s on another company’s file', async () => {
        h.db.documentFile.updateMany.mockResolvedValue({ count: 0 });
        await request(app).patch('/documents/doc9').set('Authorization', authHeader({ role: 'OFFICE' })).send({ visibleToTech: true }).expect(404);
    });
});
