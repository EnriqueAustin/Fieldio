import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { schedulingRouter } from '../src/routes/scheduling';
import { computeFreeSlots } from '../src/modules/scheduling/free-slots';
import { jobDurationMin } from '../src/modules/scheduling/job-duration';

const COMPANY = 'company_1';
const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/schedule', schedulingRouter);
app.use(errorHandler);

const dispatcher = () => authHeader({ role: 'DISPATCHER', userId: 'disp_1', companyId: COMPANY });
const minutes = (s: { start: string; end: string }) => (+new Date(s.end) - +new Date(s.start)) / 60_000;

const weekday = { open: true, start: '08:00', end: '17:00' };
const closed = { open: false, start: '08:00', end: '17:00' };
const HOURS = { sun: closed, mon: weekday, tue: weekday, wed: weekday, thu: weekday, fri: weekday, sat: closed };

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.jobTemplate.seed([
        { id: 'tpl_long', companyId: COMPANY, defaultDurationMin: 360 },
        { id: 'tpl_other', companyId: 'company_2', defaultDurationMin: 480 },
    ]);
    fakePrisma.user.seed([
        { id: 'tech_1', companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Sipho', lastName: 'T', email: 't1@x.test', skills: [] },
    ]);
    fakePrisma.property.seed([{ id: 'p1', companyId: COMPANY, geoLat: null, geoLng: null }]);
});

describe('jobDurationMin', () => {
    const at = (h: number) => new Date(Date.UTC(2030, 0, 2, h));

    it('prefers the booked window, then the job type, then an hour', () => {
        expect(jobDurationMin({ scheduledStart: at(8), scheduledEnd: at(10) }, 360)).toBe(120);
        expect(jobDurationMin({ scheduledStart: null, scheduledEnd: null }, 360)).toBe(360);
        expect(jobDurationMin({ scheduledStart: null, scheduledEnd: null }, null)).toBe(60);
        expect(jobDurationMin({ scheduledStart: at(8), scheduledEnd: null }, 0)).toBe(60);
    });

    it('stays within what the slot search accepts', () => {
        expect(jobDurationMin({}, 5)).toBe(15);
        expect(jobDurationMin({}, 5000)).toBe(600);
    });
});

describe('unscheduled list and suggest tech use the job type length', () => {
    const seedJob = (over: Record<string, unknown> = {}) =>
        fakePrisma.job.seed([{
            id: 'job_1', companyId: COMPANY, deletedAt: null, status: 'REQUESTED', title: 'Rewire',
            priority: 'MEDIUM', techId: null, vanId: null, scheduledStart: null, scheduledEnd: null,
            requiredSkills: [], propertyId: 'p1', templateId: 'tpl_long', createdAt: new Date(),
            customer: { id: 'c', name: 'A', phone: '1' },
            property: { addressLine1: '1 St', city: 'JHB' },
            template: { defaultDurationMin: 360 },
            ...over,
        }]);

    it('reports each waiting job length so the board can drop it at full size', async () => {
        seedJob();
        const res = await request(app).get('/schedule/unscheduled').set('Authorization', dispatcher());

        expect(res.body.data.jobs[0].durationMin).toBe(360);
    });

    it('falls back to an hour when the job has no type', async () => {
        seedJob({ templateId: null, template: null });
        const res = await request(app).get('/schedule/unscheduled').set('Authorization', dispatcher());

        expect(res.body.data.jobs[0].durationMin).toBe(60);
    });

    it('searches for a gap as long as the job and offers a slot of that length', async () => {
        seedJob();
        const res = await request(app).get('/schedule/jobs/job_1/suggest-techs').set('Authorization', dispatcher());

        const slot = res.body.data.candidates[0].suggestedSlot;
        expect(slot.source).toBe('next_free');
        expect(minutes(slot)).toBe(360);
    });

    it('keeps the length of a job that is already booked', async () => {
        const start = new Date('2030-01-02T06:00:00Z');
        seedJob({ scheduledStart: start, scheduledEnd: new Date(start.getTime() + 2 * 3600_000), techId: 'tech_1', status: 'ASSIGNED' });
        const res = await request(app).get('/schedule/jobs/job_1/suggest-techs').set('Authorization', dispatcher());

        expect(minutes(res.body.data.candidates[0].suggestedSlot)).toBe(120);
    });
});

describe('GET /schedule/free-slots for a job', () => {
    const DAY = '2030-01-02';
    const get = (query: string) => request(app).get(`/schedule/free-slots?${query}`).set('Authorization', dispatcher());

    beforeEach(() => {
        fakePrisma.job.seed([{ id: 'job_1', companyId: COMPANY, deletedAt: null, templateId: 'tpl_long', scheduledStart: null, scheduledEnd: null, priority: 'MEDIUM' }]);
    });

    it('sizes the slots from the job type when only the job is given', async () => {
        const res = await get(`jobId=job_1&date=${DAY}`);

        expect(res.status).toBe(200);
        expect(res.body.data.slots.length).toBeGreaterThan(0);
        expect(res.body.data.slots.every((s: { start: string; end: string }) => minutes(s) === 360)).toBe(true);
    });

    it('lets an explicit length win over the job type', async () => {
        const res = await get(`jobId=job_1&durationMin=60&date=${DAY}`);

        expect(minutes(res.body.data.slots[0])).toBe(60);
    });

    it('404s a job from another company', async () => {
        fakePrisma.job.seed([{ id: 'job_x', companyId: 'company_2', deletedAt: null, templateId: 'tpl_other', priority: 'LOW' }]);
        const res = await get(`jobId=job_x&date=${DAY}`);

        expect(res.status).toBe(404);
    });
});

describe('emergency notice', () => {
    // Mon 21 Dec 2026, 09:30 SAST
    const now = new Date('2026-12-21T07:30:00Z');
    const first = (priority?: string, nowAt = now) =>
        computeFreeSlots({
            businessHours: HOURS, timeZone: 'Africa/Johannesburg', now: nowAt, durationMin: 60,
            techIds: ['a', 'b'], busyByTech: new Map(), limit: 1, priority,
        })[0].start.toISOString();

    it('offers an emergency the slot starting right now', () => {
        expect(first('EMERGENCY')).toBe('2026-12-21T07:30:00.000Z');
    });

    it('still gives other priorities an hour of notice', () => {
        expect(first('HIGH')).toBe('2026-12-21T08:30:00.000Z');
        expect(first(undefined)).toBe('2026-12-21T08:30:00.000Z');
    });

    it('rounds an emergency up to the next quarter hour', () => {
        const at0941 = new Date('2026-12-21T07:41:00Z');
        expect(first('EMERGENCY', at0941)).toBe('2026-12-21T08:00:00.000Z');
    });

    it('applies through the free-slots endpoint', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(now);
        try {
            const day = '2026-12-21';
            const get = (p: string) => request(app).get(`/schedule/free-slots?date=${day}&durationMin=60${p}`).set('Authorization', dispatcher());
            const emergency = await get('&priority=EMERGENCY');
            const normal = await get('');
            expect(emergency.body.data.slots[0].start).toBe('2026-12-21T07:30:00.000Z');
            expect(normal.body.data.slots[0].start).toBe('2026-12-21T08:30:00.000Z');
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('unscheduled list assignee', () => {
    it('says whether a waiting job already has a technician or a van', async () => {
        const base = {
            companyId: COMPANY, deletedAt: null, status: 'REQUESTED', priority: 'MEDIUM', requiredSkills: [],
            scheduledStart: null, scheduledEnd: null, createdAt: new Date(),
            customer: { id: 'c', name: 'A', phone: '1' }, property: { addressLine1: '1 St', city: 'JHB' },
        };
        fakePrisma.job.seed([
            { ...base, id: 'has_tech', title: 'A', techId: 'tech_1', vanId: null },
            { ...base, id: 'has_van', title: 'B', techId: null, vanId: 'van_1' },
            { ...base, id: 'nobody', title: 'C', techId: null, vanId: null },
        ]);
        const res = await request(app).get('/schedule/unscheduled').set('Authorization', dispatcher());

        const byId = Object.fromEntries(res.body.data.jobs.map((j: { id: string; techId: string | null; vanId: string | null }) => [j.id, j]));
        expect(byId.has_tech.techId).toBe('tech_1');
        expect(byId.has_van.vanId).toBe('van_1');
        expect(byId.nobody.techId ?? byId.nobody.vanId).toBeNull();
    });
});
