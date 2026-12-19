import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/socket.service', () => ({
    socketService: { emitToCompany: vi.fn(), emitToUser: vi.fn() },
}));

import express from 'express';
import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';

const vanApp = buildTestApp();
const jobApp = express();
jobApp.use(express.json());
jobApp.use(deserializeUser);
jobApp.use('/jobs', jobRouter);
jobApp.use(errorHandler);

const COMPANY = 'company_1';
const TECH = 'user_test';
const PB_ID = '66666666-6666-4666-8666-666666666666';
const tech = authHeader({ role: 'TECHNICIAN' });

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.van.seed([{ id: 'van_1', companyId: COMPANY, name: 'Van 1', active: true }]);
    fakePrisma.vanMember.seed([{ id: 'vm_1', vanId: 'van_1', userId: TECH, role: 'MEMBER' }]);
    fakePrisma.inventoryItem.seed([
        { id: 'item_tape', companyId: COMPANY, vanId: 'van_1', name: 'PTFE Tape', sku: 'PTFE-01', quantity: 10, minLevel: 0, location: 'VAN' },
        { id: 'item_pipe', companyId: COMPANY, vanId: 'van_1', name: 'Copper Pipe 15mm ', sku: null, quantity: 5, minLevel: 0, location: 'VAN' },
        { id: 'item_other_van', companyId: COMPANY, vanId: 'van_2', name: 'Solder', sku: null, quantity: 5, minLevel: 0, location: 'VAN' },
    ]);
    fakePrisma.priceBookItem.seed([
        { id: PB_ID, companyId: COMPANY, name: 'PTFE Tape Roll', sku: 'ptfe-01 ', unitPrice: 25, active: true, type: 'MATERIAL' },
    ]);
    fakePrisma.job.seed([{ id: 'job_1', companyId: COMPANY, customerId: 'c1', techId: TECH, vanId: 'van_1', status: 'ON_SITE', title: 'Leak' }]);
});

const qty = (id: string) => fakePrisma.inventoryItem.rows.find((r: any) => r.id === id).quantity;
const addLine = (body: Record<string, unknown>) =>
    request(jobApp).post('/jobs/job_1/line-items').set('Authorization', tech).send({ type: 'MATERIAL', quantity: 1, ...body });

describe('van stock auto-deduction from a MATERIAL line', () => {
    it('matches the price-book SKU even when the names differ', async () => {
        expect((await addLine({ name: 'PTFE Tape Roll', priceBookItemId: PB_ID })).status).toBe(201);
        expect(qty('item_tape')).toBe(9);
    });

    it('matches a free-text name case-insensitively and trimmed', async () => {
        expect((await addLine({ name: '  copper pipe   15MM', quantity: 2 })).status).toBe(201);
        expect(qty('item_pipe')).toBe(3);
    });

    it('never draws from another van', async () => {
        expect((await addLine({ name: 'Solder' })).status).toBe(201);
        expect(qty('item_other_van')).toBe(5);
    });
});

describe('POST /vans/:id/inventory/:itemId/adjust reason', () => {
    const adjust = (auth: string, body: Record<string, unknown>) =>
        request(vanApp).post('/vans/van_1/inventory/item_tape/adjust').set('Authorization', auth).send(body);

    it('requires a technician to say where added stock came from', async () => {
        const res = await adjust(tech, { delta: 50 });
        expect(res.status).toBe(400);
        expect(qty('item_tape')).toBe(10);
    });

    it('stores the reason with the movement', async () => {
        const res = await adjust(tech, { delta: 5, reason: 'Collected from warehouse' });
        expect(res.status).toBe(200);
        expect(qty('item_tape')).toBe(15);
        const log = fakePrisma.auditLog.rows.find((r: any) => r.action === 'VAN_STOCK_ADJUSTED');
        expect(log.metadata).toMatchObject({ delta: 5, reason: 'Collected from warehouse' });
    });

    it('lets a technician remove stock and the office add stock without a reason', async () => {
        expect((await adjust(tech, { delta: -1 })).status).toBe(200);
        expect((await adjust(authHeader({ role: 'OFFICE' }), { delta: 3 })).status).toBe(200);
        expect(qty('item_tape')).toBe(12);
    });
});
