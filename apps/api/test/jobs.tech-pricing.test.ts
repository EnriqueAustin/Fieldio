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

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';
import { jobsController } from '../src/modules/jobs/jobs.controller';
import { catchAsync } from '../src/utils/catchAsync';

// The PATCH route is mounted here directly until it is registered in routes/jobs.ts.
function buildApp(): Express {
    const app = express();
    app.use(express.json());
    app.use(deserializeUser);
    app.patch('/jobs/:id/line-items/:itemId', catchAsync(jobsController.updateLineItem));
    app.use('/jobs', jobRouter);
    app.use(errorHandler);
    return app;
}

const app = buildApp();
const COMPANY = 'company_1';
const TECH_ID = 'tech_1';
const PB_ID = '55555555-5555-4555-8555-555555555555';
const tech = authHeader({ role: 'TECHNICIAN', userId: TECH_ID });
const office = authHeader({ role: 'OFFICE', userId: 'office_1' });
const dispatcher = authHeader({ role: 'DISPATCHER', userId: 'disp_1' });

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.job.seed([
        { id: 'job_1', companyId: COMPANY, customerId: 'cust_1', techId: TECH_ID, vanId: null, title: 'Burst pipe', status: 'ON_SITE' },
    ]);
    fakePrisma.priceBookItem.seed([
        { id: PB_ID, companyId: COMPANY, name: 'Geyser valve', unitPrice: 450, costPrice: 210, active: true, type: 'MATERIAL' },
    ]);
});

const addLine = (auth: string, body: Record<string, unknown>) =>
    request(app).post('/jobs/job_1/line-items').set('Authorization', auth).send(body);

describe('technician line-item pricing', () => {
    it('ignores a client unitPrice on a free-text line and flags it for the office', async () => {
        const res = await addLine(tech, { name: 'Odd fitting', quantity: 2, unitPrice: 9999, type: 'MATERIAL' });
        expect(res.status).toBe(201);
        expect(res.body.data.item).not.toHaveProperty('unitPrice');
        expect(res.body.data.item).not.toHaveProperty('total');

        const stored = fakePrisma.jobLineItem.rows[0];
        expect(Number(stored.unitPrice)).toBe(0);
        expect(Number(stored.total)).toBe(0);
        expect(fakePrisma.auditLog.rows.some((r: any) => r.action === 'LINE_ITEM_NEEDS_PRICING' && r.metadata.lineItemId === stored.id)).toBe(true);
    });

    it('accepts a tech line with no unitPrice at all', async () => {
        const res = await addLine(tech, { name: 'Washer', quantity: 1, type: 'MATERIAL' });
        expect(res.status).toBe(201);
        expect(Number(fakePrisma.jobLineItem.rows[0].unitPrice)).toBe(0);
    });

    it('prices a price-book line from the book, not the client, and does not flag it', async () => {
        const res = await addLine(tech, { name: 'x', quantity: 1, unitPrice: 1, priceBookItemId: PB_ID });
        expect(res.status).toBe(201);
        expect(Number(fakePrisma.jobLineItem.rows[0].unitPrice)).toBe(450);
        expect(fakePrisma.auditLog.rows.some((r: any) => r.action === 'LINE_ITEM_NEEDS_PRICING')).toBe(false);
    });

    it('keeps the office price on an office free-text line', async () => {
        const res = await addLine(office, { name: 'Call-out', quantity: 1, unitPrice: 350, type: 'SERVICE' });
        expect(res.status).toBe(201);
        expect(Number(res.body.data.item.unitPrice)).toBe(350);
        expect(res.body.data.item.needsPricing).toBe(false);
    });

    it('shows the office the unpriced line, and pricing it clears the flag', async () => {
        await addLine(tech, { name: 'Odd fitting', quantity: 2, type: 'MATERIAL' });
        const id = fakePrisma.jobLineItem.rows[0].id;

        // The fake has no joins, so the job detail's relations are embedded on the row.
        Object.assign(fakePrisma.job.rows[0], {
            lineItems: fakePrisma.jobLineItem.rows, checklist: [], photos: [], signatures: [], expenses: [], purchaseOrders: [],
        });
        const before = await request(app).get('/jobs/job_1').set('Authorization', office);
        expect(before.status).toBe(200);
        expect(before.body.data.job.lineItems[0].needsPricing).toBe(true);

        const priced = await request(app).patch(`/jobs/job_1/line-items/${id}`).set('Authorization', office).send({ unitPrice: 120 });
        expect(priced.status).toBe(200);
        expect(Number(priced.body.data.item.total)).toBe(240);
        expect(priced.body.data.item.needsPricing).toBe(false);

        const after = await request(app).get('/jobs/job_1').set('Authorization', office);
        expect(after.body.data.job.lineItems[0].needsPricing).toBe(false);
    });

    it('keeps the cost off the line a dispatcher adds, but not off the office response', async () => {
        const byDispatcher = await addLine(dispatcher, { name: 'x', quantity: 1, priceBookItemId: PB_ID });
        expect(byDispatcher.status).toBe(201);
        expect(byDispatcher.body.data.item.unitPrice).toBe(450);
        expect(byDispatcher.body.data.item).not.toHaveProperty('unitCost');
        expect(Number(fakePrisma.jobLineItem.rows[0].unitCost)).toBe(210);

        const byOffice = await addLine(office, { name: 'x', quantity: 1, priceBookItemId: PB_ID });
        expect(byOffice.body.data.item.unitCost).toBe(210);
    });

    it('refuses line pricing by a technician and on another company job', async () => {
        await addLine(tech, { name: 'Odd fitting', quantity: 1, type: 'MATERIAL' });
        const id = fakePrisma.jobLineItem.rows[0].id;
        const byTech = await request(app).patch(`/jobs/job_1/line-items/${id}`).set('Authorization', tech).send({ unitPrice: 5 });
        expect(byTech.status).toBe(403);

        const foreign = await request(app)
            .patch(`/jobs/job_1/line-items/${id}`)
            .set('Authorization', authHeader({ role: 'OFFICE', companyId: 'company_2' }))
            .send({ unitPrice: 5 });
        expect(foreign.status).toBe(404);
        expect(Number(fakePrisma.jobLineItem.rows[0].unitPrice)).toBe(0);
    });
});
