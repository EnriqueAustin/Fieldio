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

const TZ = 'Africa/Johannesburg';
const weekday = { open: true, start: '08:00', end: '17:00' };
const closed = { open: false, start: '08:00', end: '17:00' };
const HOURS = { sun: closed, mon: weekday, tue: weekday, wed: weekday, thu: weekday, fri: weekday, sat: closed };
// Mon 21 Dec 2026, 06:00 SAST
const NOW = new Date('2026-12-21T04:00:00Z');
const sast = (iso: string) => new Date(`${iso}+02:00`);

const run = (busyByTech: Map<string, { start: Date; end: Date }[]>, extra: Partial<Parameters<typeof computeFreeSlots>[0]> = {}) =>
    computeFreeSlots({ businessHours: HOURS, timeZone: TZ, now: NOW, durationMin: 60, techIds: ['a', 'b'], busyByTech, ...extra });

describe('computeFreeSlots', () => {
    it('starts at opening time, two spaced slots a day, skipping closed days', () => {
        const slots = run(new Map(), { limit: 6 });
        expect(slots.map((s) => s.start.toISOString())).toEqual([
            sast('2026-12-21T08:00:00').toISOString(),
            sast('2026-12-21T09:00:00').toISOString(),
            sast('2026-12-22T08:00:00').toISOString(),
            sast('2026-12-22T09:00:00').toISOString(),
            sast('2026-12-23T08:00:00').toISOString(),
            sast('2026-12-23T09:00:00').toISOString(),
        ]);
    });

    it('skips company closed dates', () => {
        const slots = run(new Map(), { limit: 2, closedDates: [{ date: '2026-12-21' }, { date: '2026-12-22' }] });
        expect(slots.map((s) => s.start.toISOString())).toEqual([
            sast('2026-12-23T08:00:00').toISOString(),
            sast('2026-12-23T09:00:00').toISOString(),
        ]);
    });

    it('skips times when every tech is booked and names who is free', () => {
        const busy = new Map([
            ['a', [{ start: sast('2026-12-21T08:00:00'), end: sast('2026-12-21T12:00:00') }]],
            ['b', [{ start: sast('2026-12-21T07:00:00'), end: sast('2026-12-21T10:30:00') }]],
        ]);
        const [first] = run(busy, { limit: 1 });
        expect(first.start.toISOString()).toBe(sast('2026-12-21T10:30:00').toISOString());
        expect(first.techIds).toEqual(['b']);
    });

    it('puts the tech with the lighter day first', () => {
        const busy = new Map([
            ['a', [{ start: sast('2026-12-21T14:00:00'), end: sast('2026-12-21T15:00:00') }]],
            ['b', []],
        ]);
        const [first] = run(busy, { limit: 1 });
        expect(first.techIds).toEqual(['b', 'a']);
    });

    it('needs room for the whole job before closing and respects notice', () => {
        const late = new Date('2026-12-21T13:30:00Z'); // 15:30 SAST
        const slots = run(new Map(), { now: late, durationMin: 120, limit: 1 });
        // Today only has 15:30–17:00 left after notice; a 2h job goes to tomorrow.
        expect(slots[0].start.toISOString()).toBe(sast('2026-12-22T08:00:00').toISOString());
    });

    it('returns nothing without techs', () => {
        expect(run(new Map(), { techIds: [] })).toEqual([]);
    });
});

describe('computeFreeSlots for one chosen day', () => {
    it('lists every slot on that day only, ignoring today', () => {
        const slots = run(new Map(), {
            startDay: { y: 2026, m: 11, d: 23 },
            horizonDays: 0,
            perDay: 48,
            limit: 48,
            durationMin: 120,
        });
        expect(slots.map((s) => s.start.toISOString())).toEqual(
            ['08:00', '10:00', '12:00', '14:00'].map((t) => sast(`2026-12-23T${t}:00`).toISOString()),
        );
    });
});

describe('GET /schedule/free-slots date and techId', () => {
    const app = express();
    app.use(express.json());
    app.use(deserializeUser);
    app.use('/schedule', schedulingRouter);
    app.use(errorHandler);

    const COMPANY = 'company_1';
    const auth = () => authHeader({ role: 'DISPATCHER', userId: 'disp_1', companyId: COMPANY });
    // A Wednesday far enough ahead that it is never "in the past".
    const DAY = '2030-01-02';
    const get = (query: string) => request(app).get(`/schedule/free-slots?${query}`).set('Authorization', auth());

    beforeEach(() => {
        fakePrisma.$reset();
        fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
        fakePrisma.user.seed([
            { id: 'tech_1', companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Sipho', lastName: 'N', email: 's@x.test' },
            { id: 'tech_2', companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Thabo', lastName: 'M', email: 't@x.test' },
            { id: 'tech_other', companyId: 'company_2', role: 'TECHNICIAN', status: 'ACTIVE', firstName: 'Far', lastName: 'Away', email: 'f@x.test' },
        ]);
    });

    it('returns slots only on the requested day', async () => {
        const res = await get(`date=${DAY}&durationMin=60`);

        expect(res.status).toBe(200);
        const { slots, timeZone } = res.body.data;
        expect(slots.length).toBeGreaterThan(4);
        const days = new Set(
            slots.map((s: { start: string }) =>
                new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(s.start)),
            ),
        );
        expect([...days]).toEqual([DAY]);
    });

    it('narrows to one technician and drops slots where they are busy', async () => {
        fakePrisma.job.seed([
            {
                id: 'job_1', companyId: COMPANY, techId: 'tech_1', vanId: null, status: 'ASSIGNED',
                scheduledStart: new Date(`${DAY}T06:00:00Z`), scheduledEnd: new Date(`${DAY}T10:00:00Z`),
            },
        ]);
        const res = await get(`date=${DAY}&techId=tech_1&durationMin=60`);

        expect(res.status).toBe(200);
        const { slots } = res.body.data;
        expect(slots.every((s: { techs: { id: string }[] }) => s.techs.length === 1 && s.techs[0].id === 'tech_1')).toBe(true);
        // 08:00-12:00 SAST is blocked for tech_1.
        expect(slots[0].start).toBe(`${DAY}T10:00:00.000Z`);
    });

    it('lets a CSR read free slots but not suggest techs or write the schedule', async () => {
        const csr = authHeader({ role: 'CSR', userId: 'csr_1', companyId: COMPANY });

        const slots = await request(app).get(`/schedule/free-slots?date=${DAY}`).set('Authorization', csr);
        const suggest = await request(app).get('/schedule/jobs/job_1/suggest-techs').set('Authorization', csr);
        const move = await request(app).patch('/schedule/jobs/job_1').set('Authorization', csr).send({});

        expect(slots.status).toBe(200);
        expect(suggest.status).toBe(403);
        expect(move.status).toBe(403);
    });

    it('404s a technician who is not in this company', async () => {
        const res = await get(`date=${DAY}&techId=tech_other`);

        expect(res.status).toBe(404);
    });

    it.each(['date=2030-13-45', 'date=02-01-2030', 'date=tomorrow', 'date=2030-02-31'])(
        '400s a bad date (%s)',
        async (query) => {
            const res = await get(query);

            expect(res.status).toBe(400);
        },
    );
});
