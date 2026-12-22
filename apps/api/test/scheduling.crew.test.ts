import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader, buildTestApp } from './helpers/app';

const app = buildTestApp();
const COMPANY = 'company_1';
const WEEK = '?start=2026-12-21T00:00:00.000Z&end=2026-12-28T00:00:00.000Z';
const user = (id: string, firstName: string, companyId = COMPANY) => ({
    id, companyId, firstName, lastName: 'Zulu', email: `${id}@x.test`, role: 'TECHNICIAN', hourlyRate: 180, laborCostRate: 210,
});
const job = (id: string, over: Record<string, any> = {}) => ({
    id, companyId: COMPANY, customerId: 'c1', propertyId: 'p1', title: 'Geyser', priority: 'NORMAL', status: 'ASSIGNED',
    techId: null, vanId: null, tech: null, van: null,
    scheduledStart: new Date('2026-12-22T07:00:00Z'), scheduledEnd: new Date('2026-12-22T09:00:00Z'),
    customer: { name: 'Pillay', phone: '+27820000001' }, property: { addressLine1: '1 Main Rd', city: 'Durban' },
    ...over,
});
const clock = (id: string, jobId: string, userId: string, endTime: Date | null = new Date('2026-12-22T09:00:00Z')) => ({
    id, companyId: COMPANY, jobId, userId, type: 'WRENCH', startTime: new Date('2026-12-22T07:00:00Z'), endTime,
});
const events = async (role: 'DISPATCHER' | 'OFFICE' = 'DISPATCHER') =>
    (await request(app).get(`/schedule/events${WEEK}`).set('Authorization', authHeader({ role, companyId: COMPANY }))).body.data.events;
const myWeek = async (userId: string) =>
    (await request(app).get(`/schedule/my-week${WEEK}`).set('Authorization', authHeader({ role: 'TECHNICIAN', userId, companyId: COMPANY }))).body.data.events;

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.user.seed([user('t1', 'Bongani'), user('t2', 'Lerato'), user('t3', 'Themba'), user('x1', 'Outsider', 'company_2')]);
    fakePrisma.vanMember.seed([
        { id: 'm1', vanId: 'van_1', userId: 't1' },
        { id: 'm2', vanId: 'van_1', userId: 't2' },
    ]);
});

describe('crew on the dispatch board', () => {
    it('lists the assigned tech, the van crew and anyone who clocked time, once each', async () => {
        fakePrisma.job.seed([job('j1', { techId: 't2', vanId: 'van_1' })]);
        fakePrisma.timeEntry.seed([clock('e1', 'j1', 't3'), clock('e2', 'j1', 't3'), clock('e3', 'j1', 't1')]);
        const [event] = await events();
        expect(event.extendedProps.crew.map((c: { firstName: string }) => c.firstName)).toEqual(['Lerato', 'Bongani', 'Themba']);
    });

    it('sends names only: no rates, costs or contact details for the crew', async () => {
        fakePrisma.job.seed([job('j1', { vanId: 'van_1', totalCost: 900 })]);
        const list = await events();
        expect(Object.keys(list[0].extendedProps.crew[0]).sort()).toEqual(['firstName', 'id', 'name']);
        expect(JSON.stringify(list)).not.toMatch(/rate|cost|margin/i);
    });

    it('never names someone from another company', async () => {
        fakePrisma.job.seed([job('j1', { techId: 't1' })]);
        fakePrisma.timeEntry.seed([clock('e1', 'j1', 'x1')]);
        expect((await events())[0].extendedProps.crew).toHaveLength(1);
    });
});

describe('the other technician in my-schedule', () => {
    it('sees a job given to their van mate, with the mate named', async () => {
        fakePrisma.job.seed([job('j1', { techId: 't1', vanId: 'van_1' })]);
        const [event] = await myWeek('t2');
        expect(event.id).toBe('j1');
        expect(event.extendedProps).toMatchObject({ canOpen: true, customerPhone: '+27820000001' });
        expect(event.extendedProps.crew.map((c: { name: string }) => c.name)).toContain('Bongani Zulu');
    });

    it('sees jobs from every van they are on', async () => {
        fakePrisma.vanMember.seed([{ id: 'm3', vanId: 'van_2', userId: 't2' }]);
        fakePrisma.job.seed([job('j1', { vanId: 'van_1' }), job('j2', { vanId: 'van_2' })]);
        expect((await myWeek('t2')).map((e: { id: string }) => e.id)).toEqual(['j1', 'j2']);
    });

    it('keeps a finished job they helped on, without the customer number or a way to open it', async () => {
        fakePrisma.job.seed([job('done', { techId: 't1', status: 'COMPLETED' }), job('live', { techId: 't1', status: 'ON_SITE' })]);
        fakePrisma.timeEntry.seed([clock('e1', 'done', 't3'), clock('e2', 'live', 't3', null)]);
        const list = await myWeek('t3');
        expect(list.map((e: { id: string }) => e.id)).toEqual(['done', 'live']);
        for (const e of list) expect(e.extendedProps).toMatchObject({ canOpen: false, customerPhone: null });
    });

    it('drops an unfinished job once they have clocked off and are not on its crew', async () => {
        fakePrisma.job.seed([job('j1', { techId: 't1' })]);
        fakePrisma.timeEntry.seed([clock('e1', 'j1', 't3')]);
        expect(await myWeek('t3')).toEqual([]);
    });
});
