import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';

vi.mock('@fieldio/database', async () => {
    const { authFakePrisma } = await import('./helpers/authFakePrisma');
    return { prisma: authFakePrisma };
});
vi.mock('../src/modules/push/push.service', () => ({
    pushService: { removeAllForUser: vi.fn(async () => ({ removed: 0 })) },
}));
vi.mock('../src/services/notifications/email.service', () => ({ emailService: {} }));

import { authFakePrisma as db } from './helpers/authFakePrisma';
import { deserializeUser, invalidateSessionUser, restrictTo } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { authRouter } from '../src/routes/auth';
import { userRouter } from '../src/routes/users';

beforeAll(() => {
    vi.stubEnv('DISABLE_RATE_LIMIT', 'true');
    vi.stubEnv('FIELDIO_SESSION_CHECK', 'on');
});
afterAll(() => vi.unstubAllEnvs());

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(deserializeUser);
app.use('/auth', authRouter);
app.use('/users', userRouter);
app.get('/office-only', restrictTo('ADMIN'), (_req, res) => res.json({ ok: true }));
app.get('/field-only', restrictTo('TECHNICIAN'), (_req, res) => res.json({ ok: true }));
app.use(errorHandler);

const PASSWORD = 'Geyser2026!';
let agent: ReturnType<typeof request.agent>;
const owner = () => db.rows.user[0];
const signIn = async () => (await agent.post('/auth/login').send({ email: 'owner@example.test', password: PASSWORD })).body.data;
const switchTo = (view: string, token: string) => agent.post('/auth/switch-view').set('Authorization', `Bearer ${token}`).send({ view });
const get = (path: string, token: string) => request(app).get(path).set('Authorization', `Bearer ${token}`);

beforeEach(async () => {
    db.$reset();
    invalidateSessionUser('owner_1');
    agent = request.agent(app);
    db.rows.company.push({ id: 'company_1', name: 'Mthembu Plumbing' });
    db.rows.user.push({
        id: 'owner_1', email: 'owner@example.test', companyId: 'company_1', role: 'ADMIN',
        worksInField: true, status: 'ACTIVE', passwordHash: await bcrypt.hash(PASSWORD, 4),
    });
});

describe('one login for office and field', () => {
    it('starts in the office and offers the switch', async () => {
        const { user, accessToken } = await signIn();
        expect(user).toMatchObject({ role: 'ADMIN', homeRole: 'ADMIN', canSwitchView: true });
        expect((await get('/office-only', accessToken)).status).toBe(200);
        expect((await get('/field-only', accessToken)).status).toBe(403);
    });

    it('is a plain technician to the server while in the field view, and stays there on refresh', async () => {
        const { accessToken } = await signIn();
        const field = (await switchTo('field', accessToken)).body.data;
        expect(field.user).toMatchObject({ role: 'TECHNICIAN', homeRole: 'ADMIN', canSwitchView: true });
        expect((await get('/office-only', field.accessToken)).status).toBe(403);
        expect((await get('/field-only', field.accessToken)).status).toBe(200);
        const refreshed = (await agent.post('/auth/refresh')).body.data;
        expect(refreshed.user.role).toBe('TECHNICIAN');
        const office = (await switchTo('office', refreshed.accessToken)).body.data;
        expect(office.user.role).toBe('ADMIN');
        expect((await get('/office-only', office.accessToken)).status).toBe(200);
    });

    it('keeps the view after a password change', async () => {
        const field = (await switchTo('field', (await signIn()).accessToken)).body.data;
        const changed = await agent.post('/auth/change-password').set('Authorization', `Bearer ${field.accessToken}`)
            .send({ currentPassword: PASSWORD, newPassword: 'Geyser2027!' });
        expect((await get('/field-only', changed.body.data.accessToken)).status).toBe(200);
    });

    it('refuses the field view to someone who does not do jobs, and leaves them signed in', async () => {
        owner().worksInField = false;
        const { accessToken } = await signIn();
        expect((await switchTo('field', accessToken)).status).toBe(403);
        expect((await agent.post('/auth/refresh')).body.data.user.role).toBe('ADMIN');
    });

    it('never turns a technician into office staff', async () => {
        Object.assign(owner(), { role: 'TECHNICIAN', worksInField: false });
        const { accessToken } = await signIn();
        const res = await switchTo('office', accessToken);
        expect(res.body.data.user).toMatchObject({ role: 'TECHNICIAN', canSwitchView: false });
    });

    it('drops back to the office when field work is switched off', async () => {
        const { accessToken } = await signIn();
        const field = (await switchTo('field', accessToken)).body.data;
        const off = await request(app).patch('/users/owner_1').set('Authorization', `Bearer ${accessToken}`).send({ worksInField: false });
        expect(off.status).toBe(200);
        expect((await get('/field-only', field.accessToken)).status).toBe(403);
        expect((await agent.post('/auth/refresh')).body.data.user).toMatchObject({ role: 'ADMIN', canSwitchView: false });
    });
});
