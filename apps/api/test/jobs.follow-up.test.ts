import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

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
import { jobRouter } from '../src/routes/jobs';

const COMPANY = 'company_1';
const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/jobs', jobRouter);
app.use(errorHandler);

const office = authHeader({ role: 'OFFICE', companyId: COMPANY, userId: 'office_1' });

beforeEach(() => {
    fakePrisma.job.rows = [
        {
            id: 'job_src_123456',
            companyId: COMPANY,
            customerId: 'cust_1',
            propertyId: 'prop_1',
            branchId: null,
            projectId: null,
            templateId: 'jt_geyser',
            requiredSkills: ['plumbing'],
            priority: 'HIGH',
            title: 'Replace geyser',
            status: 'COMPLETED',
            techId: 'tech_1',
            scheduledStart: new Date('2026-11-20T08:00:00Z'),
            deletedAt: null,
        },
        { id: 'job_other_co', companyId: 'company_2', customerId: 'c', propertyId: 'p', title: 'Theirs', status: 'COMPLETED', deletedAt: null },
    ];
    fakePrisma.jobLineItem.rows = [];
    fakePrisma.jobTimelineEvent.rows = [];
});

describe('POST /jobs/:id/follow-up', () => {
    it('creates an unscheduled job for the same customer and site, pointing back to the original', async () => {
        const res = await request(app).post('/jobs/job_src_123456/follow-up').set('Authorization', office).send({ note: 'Bring the 150L element' });
        expect(res.status).toBe(201);
        const created = fakePrisma.job.rows.find((r: any) => r.id === res.body.data.job.id);
        expect(created).toMatchObject({
            companyId: COMPANY,
            customerId: 'cust_1',
            propertyId: 'prop_1',
            templateId: 'jt_geyser',
            priority: 'HIGH',
            title: 'Follow-up: Replace geyser',
            status: 'REQUESTED',
        });
        // Nothing from the first visit's schedule or assignment carries over.
        expect(created.techId ?? null).toBeNull();
        expect(created.scheduledStart ?? null).toBeNull();
        expect(created.description).toContain('#job_src_');
        expect(created.description).toContain('Bring the 150L element');
        expect(fakePrisma.jobLineItem.rows).toHaveLength(0);
    });

    it('404s for another company job and refuses technicians', async () => {
        const foreign = await request(app).post('/jobs/job_other_co/follow-up').set('Authorization', office).send({});
        expect(foreign.status).toBe(404);
        const tech = await request(app)
            .post('/jobs/job_src_123456/follow-up')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', companyId: COMPANY, userId: 'tech_1' }))
            .send({});
        expect(tech.status).toBe(403);
    });
});
