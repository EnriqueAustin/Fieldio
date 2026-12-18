import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/socket.service', () => ({ socketService: { emitToCompany: vi.fn() } }));

import { fakePrisma } from './helpers/db';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { callsRouter } from '../src/routes/calls';
import { authHeader } from './helpers/app';

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/calls', callsRouter);
app.use(errorHandler);

const CO = 'company_1';
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
const call = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    companyId: CO,
    direction: 'INBOUND',
    fromNumber: '+27821234567',
    toNumber: '+27110000000',
    status: 'MISSED',
    startedAt: hoursAgo(1),
    callbackDoneAt: null,
    ...over,
});

beforeEach(() => {
    (fakePrisma as any).$reset();
    fakePrisma.callLog.seed([
        call('c1', { startedAt: hoursAgo(5) }),
        call('c2', { fromNumber: '0821234567', status: 'VOICEMAIL', startedAt: hoursAgo(2) }),
        call('c3', { fromNumber: '+27839990000', startedAt: hoursAgo(1) }),
        call('answered', { fromNumber: '+27830000001', status: 'COMPLETED' }),
        call('outbound', { fromNumber: '+27110000000', direction: 'OUTBOUND' }),
        call('old', { fromNumber: '+27830000002', startedAt: hoursAgo(24 * 20) }),
        call('done', { fromNumber: '+27830000003', callbackDoneAt: hoursAgo(1) }),
        call('otherco', { companyId: 'company_2', fromNumber: '+27830000004' }),
    ]);
});

describe('GET /calls/callbacks', () => {
    it('lists recent unanswered inbound calls once per caller, newest first', async () => {
        const res = await request(app).get('/calls/callbacks').set('Authorization', authHeader({ role: 'CSR' })).expect(200);
        const rows = res.body.data.callbacks;
        expect(rows.map((r: any) => r.id)).toEqual(['c3', 'c2']);
        expect(rows[1].attempts).toBe(2);
    });

    it('is not open to technicians', async () => {
        await request(app).get('/calls/callbacks').set('Authorization', authHeader({ role: 'TECHNICIAN' })).expect(403);
    });
});

describe('POST /calls/:id/callback-done', () => {
    it('clears every open missed call from the same number', async () => {
        const res = await request(app)
            .post('/calls/c2/callback-done')
            .set('Authorization', authHeader({ role: 'OFFICE' }))
            .expect(200);
        expect(res.body.data.cleared).toBe(2);
        const left = await request(app).get('/calls/callbacks').set('Authorization', authHeader({ role: 'OFFICE' }));
        expect(left.body.data.callbacks.map((r: any) => r.id)).toEqual(['c3']);
        const c1 = fakePrisma.callLog.rows.find((r: any) => r.id === 'c1');
        expect(c1.callbackDoneAt).toBeInstanceOf(Date);
        expect(c1.callbackDoneById).toBeTruthy();
    });

    it('404s on another company’s call', async () => {
        await request(app).post('/calls/otherco/callback-done').set('Authorization', authHeader({ role: 'OFFICE' })).expect(404);
        expect(fakePrisma.callLog.rows.find((r: any) => r.id === 'otherco').callbackDoneAt).toBeNull();
    });
});
