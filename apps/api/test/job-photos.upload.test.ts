import express from 'express';
import request from 'supertest';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    db: {
        job: { findFirst: vi.fn() },
        jobPhoto: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
        vanMember: { findFirst: vi.fn() },
    },
    upload: vi.fn(),
}));
vi.mock('@fieldio/database', () => ({ prisma: h.db }));
vi.mock('../src/services/storage.service', () => ({
    isStorageConfigured: () => true,
    storageService: { uploadJobPhoto: h.upload, signedReadUrl: async (url: string) => url },
}));
vi.mock('../src/services/socket.service', () => ({ socketService: { emitToCompany: vi.fn() } }));

import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobPhotosRouter } from '../src/routes/jobPhotos';
import { renderMarkup } from '../src/modules/jobs/photo-markup';
import { authHeader } from './helpers/app';

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/media', jobPhotosRouter);
app.use(errorHandler);

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const TECH = 'tech_1';
const tech = () => authHeader({ role: 'TECHNICIAN', userId: TECH });
const PHOTO = { id: 'ph1', jobId: 'job1', companyId: 'company_1', url: 'https://cdn/p.jpg', caption: 'Leak', tag: 'BEFORE' };
const STROKE = { strokes: [{ color: 'red', width: 0.01, points: [[0.1, 0.1], [0.9, 0.9]] }] };

beforeEach(() => {
    vi.clearAllMocks();
    h.db.job.findFirst.mockResolvedValue({ id: 'job1', companyId: 'company_1', techId: TECH, vanId: null });
    h.db.vanMember.findFirst.mockResolvedValue(null);
    h.db.jobPhoto.findFirst.mockResolvedValue(PHOTO);
    h.upload.mockResolvedValue({ url: 'https://cdn/p2.jpg', thumbnailUrl: 'https://cdn/t2.jpg' });
    h.db.jobPhoto.create.mockImplementation(async ({ data }: any) => ({ id: 'ph2', ...data }));
    h.db.jobPhoto.update.mockImplementation(async ({ data }: any) => ({ ...PHOTO, ...data }));
});
afterEach(() => vi.unstubAllGlobals());

describe('POST /media/jobs/:jobId/photos', () => {
    it('stores an uploaded JPEG with its caption and tag', async () => {
        const res = await request(app)
            .post('/media/jobs/job1/photos')
            .set('Authorization', tech())
            .field('caption', 'Burst pipe')
            .field('tag', 'AFTER')
            .attach('photo', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' });
        expect(res.status).toBe(201);
        expect(h.upload).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'job1', contentType: 'image/jpeg' }));
        expect(h.db.jobPhoto.create.mock.calls[0][0].data).toMatchObject({ caption: 'Burst pipe', jobId: 'job1', tag: 'AFTER' });
    });

    it('drops an unknown tag rather than failing the upload', async () => {
        await request(app)
            .post('/media/jobs/job1/photos')
            .set('Authorization', tech())
            .field('tag', 'SIDEWAYS')
            .attach('photo', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' })
            .expect(201);
        expect(h.db.jobPhoto.create.mock.calls[0][0].data.tag).toBeNull();
    });

    it('refuses a tech who is not on the job', async () => {
        const res = await request(app)
            .post('/media/jobs/job1/photos')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: 'other_tech' }))
            .attach('photo', JPEG, { filename: 'a.jpg', contentType: 'image/jpeg' });
        expect(res.status).toBe(403);
        expect(h.upload).not.toHaveBeenCalled();
    });

    it('rejects a file that is not really an image', async () => {
        const res = await request(app)
            .post('/media/jobs/job1/photos')
            .set('Authorization', tech())
            .attach('photo', Buffer.from('not an image'), { filename: 'a.jpg', contentType: 'image/jpeg' });
        expect(res.status).toBe(400);
        expect(h.upload).not.toHaveBeenCalled();
    });

    it('rejects a request with no file', async () => {
        const res = await request(app).post('/media/jobs/job1/photos').set('Authorization', tech()).field('caption', 'x');
        expect(res.status).toBe(400);
    });
});

describe('PATCH /media/photos/:photoId', () => {
    it('lets the assigned tech tag a photo, and clear it', async () => {
        await request(app).patch('/media/photos/ph1').set('Authorization', tech()).send({ tag: 'AFTER' }).expect(200);
        expect(h.db.jobPhoto.update).toHaveBeenCalledWith({ where: { id: 'ph1' }, data: { tag: 'AFTER' } });
        await request(app).patch('/media/photos/ph1').set('Authorization', tech()).send({ tag: null }).expect(200);
    });

    it('rejects an unknown tag', async () => {
        await request(app).patch('/media/photos/ph1').set('Authorization', tech()).send({ tag: 'DURING' }).expect(400);
    });

    it('refuses a tech on another job', async () => {
        await request(app)
            .patch('/media/photos/ph1')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: 'other_tech' }))
            .send({ tag: 'AFTER' })
            .expect(403);
        expect(h.db.jobPhoto.update).not.toHaveBeenCalled();
    });

    it('404s on another company’s photo', async () => {
        h.db.jobPhoto.findFirst.mockResolvedValue(null);
        await request(app).patch('/media/photos/ph9').set('Authorization', authHeader({ role: 'OFFICE' })).send({ tag: null }).expect(404);
    });
});

describe('POST /media/photos/:photoId/markup', () => {
    it('saves the drawing as a new photo linked to the original', async () => {
        const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#000000' } }).png().toBuffer();
        vi.stubGlobal('fetch', vi.fn(async () => new Response(png)));
        const res = await request(app).post('/media/photos/ph1/markup').set('Authorization', tech()).send(STROKE).expect(201);
        expect(res.body.data.photo).toMatchObject({ markedUpFromId: 'ph1', tag: 'BEFORE', caption: 'Leak', url: 'https://cdn/p2.jpg' });
        expect(h.upload.mock.calls[0][0].buffer.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    });

    it('rejects colours outside the palette', async () => {
        await request(app)
            .post('/media/photos/ph1/markup')
            .set('Authorization', tech())
            .send({ strokes: [{ color: '"/><script>', width: 0.01, points: [[0, 0]] }] })
            .expect(400);
    });
});

describe('renderMarkup', () => {
    it('draws the stroke where it was placed', async () => {
        const black = await sharp({ create: { width: 100, height: 50, channels: 3, background: '#000000' } }).png().toBuffer();
        const out = await renderMarkup(black, { strokes: [{ color: 'white', width: 0.05, points: [[0, 0.5], [1, 0.5]] }] });
        const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
        const px = (x: number, y: number) => data[(y * info.width + x) * info.channels];
        expect(info.width).toBe(100);
        expect(px(50, 25)).toBeGreaterThan(200);
        expect(px(50, 2)).toBeLessThan(30);
    });
});
