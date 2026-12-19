import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

vi.mock('../src/services/socket.service', () => ({
    socketService: { emitToCompany: vi.fn(), emitToUser: vi.fn() },
}));

vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: { notifyCustomer: vi.fn(), notifyUser: vi.fn(), notify: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { schedulingRouter } from '../src/routes/scheduling';

function buildApp(): Express {
    const app = express();
    app.use(express.json());
    app.use(deserializeUser);
    app.use('/schedule', schedulingRouter);
    app.use(errorHandler);
    return app;
}

const app = buildApp();
const COMPANY = 'company_1';

// A far-future Wednesday: not "today", so live pings never apply.
const DAY = '2030-01-02';
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00+02:00`);

// Sandton (job site), Midrand (~20 km north), Soweto (~25 km south-west).
const SANDTON = { geoLat: -26.1076, geoLng: 28.0567 };
const MIDRAND = { geoLat: -25.9992, geoLng: 28.1263 };
const SOWETO = { geoLat: -26.2678, geoLng: 27.8585 };

const asDispatcher = () => authHeader({ role: 'DISPATCHER', userId: 'disp_1', companyId: COMPANY });

const tech = (id: string, firstName: string, skills: string[] = []) => ({
    id, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', firstName, lastName: 'T', email: `${id}@x.test`, skills,
});

const job = (id: string, over: Record<string, unknown>) => ({
    id, companyId: COMPANY, deletedAt: null, status: 'ASSIGNED', title: id, vanId: null,
    scheduledStart: at('10:00'), scheduledEnd: at('11:00'), requiredSkills: [], ...over,
});

const suggest = () => request(app).get('/schedule/jobs/target/suggest-techs').set('Authorization', asDispatcher());

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.property.seed([
        { id: 'p_site', companyId: COMPANY, ...SANDTON },
        { id: 'p_midrand', companyId: COMPANY, ...MIDRAND },
        { id: 'p_soweto', companyId: COMPANY, ...SOWETO },
    ]);
});

describe('GET /schedule/jobs/:id/suggest-techs', () => {
    it('ranks the tech coming from the nearer previous job first and says why', async () => {
        fakePrisma.user.seed([tech('near', 'Near'), tech('far', 'Far')]);
        fakePrisma.job.seed([
            job('target', { status: 'REQUESTED', techId: null, propertyId: 'p_site' }),
            job('near_prev', { techId: 'near', propertyId: 'p_midrand', scheduledStart: at('08:00'), scheduledEnd: at('09:00') }),
            job('far_prev', { techId: 'far', propertyId: 'p_soweto', scheduledStart: at('08:00'), scheduledEnd: at('09:00') }),
        ]);
        const res = await suggest();

        expect(res.status).toBe(200);
        const [first, second] = res.body.data.candidates;
        expect([first.techId, second.techId]).toEqual(['near', 'far']);
        expect(first.score).toBeGreaterThan(second.score);
        expect(first.score).toBeLessThan(100);
        expect(first.distanceFrom).toBe('previous_job');
        expect(first.distanceKm).toBeLessThan(second.distanceKm);
        expect(first.reasons).toContain(`${first.distanceKm} km from previous job`);
        expect(first.reasons).toContain('Free 09:00–11:00');
        expect(first.reasons).toContain('1 other job that day');
    });

    it('penalises a time clash and names the clashing slot', async () => {
        fakePrisma.user.seed([tech('busy', 'Busy'), tech('free', 'Free')]);
        fakePrisma.job.seed([
            job('target', { status: 'REQUESTED', techId: null, propertyId: 'p_site' }),
            job('clash', { techId: 'busy', propertyId: 'p_midrand', scheduledStart: at('10:30'), scheduledEnd: at('12:00') }),
        ]);
        const res = await suggest();

        const [first, second] = res.body.data.candidates;
        expect(first.techId).toBe('free');
        expect(second).toMatchObject({ techId: 'busy', conflicts: 1 });
        expect(second.reasons).toContain('Already booked 10:30–12:00');
        expect(first.score - second.score).toBeGreaterThanOrEqual(50);
    });

    it('counts a van job against its crew', async () => {
        fakePrisma.user.seed([tech('crew', 'Crew'), tech('solo', 'Solo')]);
        fakePrisma.vanMember.seed([{ id: 'vm_1', userId: 'crew', vanId: 'van_1', van: { companyId: COMPANY, active: true } }]);
        fakePrisma.job.seed([
            job('target', { status: 'REQUESTED', techId: null, propertyId: 'p_site' }),
            job('van_job', { techId: null, vanId: 'van_1', propertyId: 'p_midrand' }),
        ]);
        const res = await suggest();

        const crew = res.body.data.candidates.find((c: { techId: string }) => c.techId === 'crew');
        expect(crew.conflicts).toBe(1);
        expect(res.body.data.candidates[0].techId).toBe('solo');
    });

    it('sinks a tech who is on leave and says so', async () => {
        fakePrisma.user.seed([tech('away', 'Away'), tech('here', 'Here')]);
        fakePrisma.job.seed([job('target', { status: 'REQUESTED', techId: null, propertyId: 'p_site' })]);
        fakePrisma.timeOff.seed([
            { id: 'off_1', companyId: COMPANY, userId: 'away', start: at('00:00'), end: at('23:00') },
        ]);
        const res = await suggest();

        const last = res.body.data.candidates.at(-1);
        expect(last).toMatchObject({ techId: 'away', onLeave: true });
        expect(last.reasons).toContain('On leave during this job');
    });

    it('scores missing skills down and lists them', async () => {
        fakePrisma.user.seed([tech('skilled', 'Skilled', ['gas']), tech('green', 'Green')]);
        fakePrisma.job.seed([
            job('target', { status: 'REQUESTED', techId: null, propertyId: 'p_site', requiredSkills: ['gas'] }),
        ]);
        const res = await suggest();

        const [first, second] = res.body.data.candidates;
        expect(first.techId).toBe('skilled');
        expect(first.reasons).toContain('Has all required skills');
        expect(second.reasons).toContain('Missing skills: gas');
        expect(first.score - second.score).toBe(60);
    });

    it('stays usable when the site or earlier jobs have no coordinates', async () => {
        fakePrisma.user.seed([tech('a', 'Alma')]);
        fakePrisma.property.seed([{ id: 'p_nogeo', companyId: COMPANY, geoLat: null, geoLng: null }]);
        fakePrisma.job.seed([job('target', { status: 'REQUESTED', techId: null, propertyId: 'p_nogeo' })]);
        const res = await suggest();

        const [only] = res.body.data.candidates;
        expect(only.distanceKm).toBeNull();
        expect(only.score).toBe(100);
        expect(only.reasons).toContain('Job address has no map location');
    });

    it('is deterministic: equal scores order by name', async () => {
        fakePrisma.user.seed([tech('t2', 'Zola'), tech('t1', 'Anele')]);
        fakePrisma.job.seed([job('target', { status: 'REQUESTED', techId: null, propertyId: 'p_site' })]);
        const res = await suggest();

        expect(res.body.data.candidates.map((c: { techId: string }) => c.techId)).toEqual(['t1', 't2']);
    });

    it('404s a job from another company', async () => {
        fakePrisma.job.seed([job('target', { companyId: 'company_2', propertyId: 'p_site' })]);
        const res = await suggest();

        expect(res.status).toBe(404);
    });
});
