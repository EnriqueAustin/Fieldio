import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    db: {
        job: { findFirst: vi.fn() },
        jobPhoto: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
        vanMember: { findFirst: vi.fn() },
        digitalFormSubmission: { findMany: vi.fn() },
    },
    upload: vi.fn(),
    configured: { value: true },
    emit: vi.fn(),
}));
vi.mock('@fieldio/database', () => ({ prisma: h.db }));
vi.mock('../src/services/storage.service', () => ({
    isStorageConfigured: () => h.configured.value,
    storageService: {
        uploadJobPhoto: h.upload,
        signedReadUrl: async (url: string) => `${url}?signed=1`,
    },
}));
vi.mock('../src/services/socket.service', () => ({ socketService: { emitToCompany: h.emit } }));

import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobPhotosRouter } from '../src/routes/jobPhotos';
import { authHeader } from './helpers/app';

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/media', jobPhotosRouter);
app.use(errorHandler);

const CO = 'company_1';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const as = (userId: string, role: 'TECHNICIAN' | 'OFFICE' | 'CSR' | 'ACCOUNTANT' = 'TECHNICIAN') =>
    authHeader({ role, userId, companyId: CO });
const JOB = { id: 'job1', companyId: CO, techId: 'lead_tech', vanId: 'van1' };
const PHOTO = {
    id: 'ph1', jobId: 'job1', companyId: CO, uploadedById: 'lead_tech', tag: null, caption: null,
    url: 'https://cdn/companies/company_1/jobs/job1/a.jpg', thumbnailUrl: 'https://cdn/companies/company_1/jobs/job1/a-thumb.jpg',
};

beforeEach(() => {
    vi.clearAllMocks();
    h.configured.value = true;
    h.db.job.findFirst.mockResolvedValue(JOB);
    h.db.vanMember.findFirst.mockImplementation(async ({ where }: { where: { userId: string } }) =>
        where.userId === 'crewmate' ? { id: 'vm1' } : null,
    );
    h.db.jobPhoto.findMany.mockResolvedValue([PHOTO]);
    h.db.jobPhoto.findFirst.mockResolvedValue(PHOTO);
    h.db.jobPhoto.delete.mockResolvedValue(PHOTO);
    h.db.digitalFormSubmission.findMany.mockResolvedValue([]);
    h.upload.mockResolvedValue({ url: 'https://cdn/companies/company_1/jobs/job1/n.jpg', thumbnailUrl: null });
    h.db.jobPhoto.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'ph2', ...data }));
});
afterEach(() => vi.unstubAllGlobals());

describe('GET /media/jobs/:jobId/photos', () => {
    it('lets the job’s tech list photos, with signed URLs', async () => {
        const res = await request(app).get('/media/jobs/job1/photos').set('Authorization', as('lead_tech')).expect(200);
        expect(res.body.data.photos[0].url).toBe(`${PHOTO.url}?signed=1`);
        expect(res.body.data.photos[0].thumbnailUrl).toBe(`${PHOTO.thumbnailUrl}?signed=1`);
    });

    it('lets a crewmate on the job’s van list photos', async () => {
        await request(app).get('/media/jobs/job1/photos').set('Authorization', as('crewmate')).expect(200);
    });

    it('refuses a tech who is not on the job', async () => {
        await request(app).get('/media/jobs/job1/photos').set('Authorization', as('stranger')).expect(403);
        expect(h.db.jobPhoto.findMany).not.toHaveBeenCalled();
    });

    it('lets office staff list any job’s photos', async () => {
        await request(app).get('/media/jobs/job1/photos').set('Authorization', as('office_1', 'OFFICE')).expect(200);
        expect(h.db.vanMember.findFirst).not.toHaveBeenCalled();
    });

    it('404s on a job in another company', async () => {
        h.db.job.findFirst.mockResolvedValue(null);
        await request(app).get('/media/jobs/job9/photos').set('Authorization', as('office_1', 'OFFICE')).expect(404);
    });
});

describe('DELETE /media/photos/:photoId', () => {
    it('lets a tech delete a photo they took', async () => {
        await request(app).delete('/media/photos/ph1').set('Authorization', as('lead_tech')).expect(204);
        expect(h.db.jobPhoto.delete).toHaveBeenCalledWith({ where: { id: 'ph1' } });
    });

    it('stops a crewmate deleting a photo someone else took', async () => {
        await request(app).delete('/media/photos/ph1').set('Authorization', as('crewmate')).expect(403);
        expect(h.db.jobPhoto.delete).not.toHaveBeenCalled();
    });

    it('stops a tech who is not on the job', async () => {
        h.db.jobPhoto.findFirst.mockResolvedValue({ ...PHOTO, uploadedById: 'stranger' });
        await request(app).delete('/media/photos/ph1').set('Authorization', as('stranger')).expect(403);
        expect(h.db.jobPhoto.delete).not.toHaveBeenCalled();
    });

    it('lets office staff delete any photo', async () => {
        await request(app).delete('/media/photos/ph1').set('Authorization', as('office_1', 'OFFICE')).expect(204);
    });

    it('refuses CSR and accountant roles', async () => {
        await request(app).delete('/media/photos/ph1').set('Authorization', as('csr_1', 'CSR')).expect(403);
        await request(app).delete('/media/photos/ph1').set('Authorization', as('acc_1', 'ACCOUNTANT')).expect(403);
        await request(app)
            .post('/media/photos/ph1/markup')
            .set('Authorization', as('csr_1', 'CSR'))
            .send({ strokes: [{ color: 'red', width: 0.01, points: [[0.1, 0.1]] }] })
            .expect(403);
        expect(h.db.jobPhoto.delete).not.toHaveBeenCalled();
    });

    it('keeps a photo that a submitted form or CoC cites', async () => {
        h.db.digitalFormSubmission.findMany.mockResolvedValue([
            { data: { notes: 'ok', board: [{ photoId: 'other' }] } },
            { data: { board: [{ photoId: 'ph1', url: PHOTO.url }], __meta: { template: {} } } },
        ]);
        await request(app).delete('/media/photos/ph1').set('Authorization', as('office_1', 'OFFICE')).expect(409);
        expect(h.db.jobPhoto.delete).not.toHaveBeenCalled();
    });
});

describe('POST /media/jobs/:jobId/photos', () => {
    it('checks the assignment before reporting missing storage', async () => {
        h.configured.value = false;
        await request(app)
            .post('/media/jobs/job1/photos')
            .set('Authorization', as('stranger'))
            .attach('photo', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
            .expect(403);
        await request(app)
            .post('/media/jobs/job1/photos')
            .set('Authorization', as('lead_tech'))
            .attach('photo', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
            .expect(503);
    });

    it('stores the tag and returns and broadcasts signed URLs', async () => {
        const res = await request(app)
            .post('/media/jobs/job1/photos')
            .set('Authorization', as('crewmate'))
            .field('tag', 'BEFORE')
            .attach('photo', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
            .expect(201);
        expect(h.db.jobPhoto.create.mock.calls[0][0].data).toMatchObject({ tag: 'BEFORE', uploadedById: 'crewmate' });
        expect(res.body.data.photo.url).toBe('https://cdn/companies/company_1/jobs/job1/n.jpg?signed=1');
        expect(h.emit.mock.calls[0][2].photo.url).toBe('https://cdn/companies/company_1/jobs/job1/n.jpg?signed=1');
    });
});

describe('POST /media/photos/:photoId/markup', () => {
    it('reads the original through a signed URL', async () => {
        const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#000000' } }).png().toBuffer();
        const fetchMock = vi.fn(async () => new Response(png));
        vi.stubGlobal('fetch', fetchMock);
        await request(app)
            .post('/media/photos/ph1/markup')
            .set('Authorization', as('lead_tech'))
            .send({ strokes: [{ color: 'red', width: 0.01, points: [[0.1, 0.1]] }] })
            .expect(201);
        expect(fetchMock.mock.calls[0][0]).toBe(`${PHOTO.url}?signed=1`);
    });
});
