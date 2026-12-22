import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import express from 'express';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { authFakePrisma } = await import('./helpers/authFakePrisma');
    return { prisma: authFakePrisma };
});
vi.mock('../src/modules/push/push.service', () => ({ pushService: { removeAllForUser: vi.fn() } }));

import { config } from '../src/config/env';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { matchTotp, totpCode, totpStep } from '../src/modules/auth/totp';
import { authRouter } from '../src/routes/auth';
import { socketService } from '../src/services/socket.service';
import { openSecret } from '../src/utils/secret-box';
import { authFakePrisma as db } from './helpers/authFakePrisma';

process.env.DISABLE_RATE_LIMIT = 'true';
const PASSWORD = 'GoodPassw0rd';
const app = express();
app.use(express.json(), cookieParser(), deserializeUser);
app.use('/auth', authRouter);
app.use(errorHandler);

const login = (extra: object = {}) => request(app).post('/auth/login').send({ email: 'a@example.test', password: PASSWORD, ...extra });
const user = () => db.rows.user[0];

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T10:00:00Z') });
    Object.assign(config, { DATA_ENCRYPTION_KEY: 'k'.repeat(40) });
    db.$reset();
    await db.company.create({ data: { id: 'c1', name: 'Co', settings: {} } });
    await db.user.create({
        data: {
            id: 'u1', companyId: 'c1', email: 'a@example.test', role: 'ADMIN', status: 'ACTIVE',
            passwordHash: await bcrypt.hash(PASSWORD, 4), twoFactorRecoveryCodes: [],
        },
    });
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.assign(config, { DATA_ENCRYPTION_KEY: undefined });
});

const call = async (path: string, body: object) =>
    request(app).post(`/auth/two-factor/${path}`).set('Authorization', `Bearer ${token}`).send(body);
let token = '';

const turnOn = async () => {
    token = (await login()).body.data.accessToken;
    const { secret } = (await call('setup', { password: PASSWORD })).body.data;
    const res = await call('enable', { code: totpCode(secret, totpStep()) });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    vi.advanceTimersByTime(30_000);
    return { secret, recoveryCodes: res.body.data.recoveryCodes as string[] };
};

describe('authenticator codes', () => {
    it('match the RFC 6238 test vectors', () => {
        const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
        expect(totpCode(secret, Math.floor(59 / 30))).toBe('287082');
        expect(totpCode(secret, Math.floor(1111111109 / 30))).toBe('081804');
        expect(totpCode(secret, Math.floor(20000000000 / 30))).toBe('353130');
        expect(matchTotp(secret, totpCode(secret, totpStep() - 3))).toBeNull();
    });
});

describe('two-step sign-in', () => {
    it('changes nothing until the setup is confirmed with a code', async () => {
        token = (await login()).body.data.accessToken;
        expect((await call('setup', { password: 'wrong' })).status).toBe(400);
        await call('setup', { password: PASSWORD });
        expect((await call('enable', { code: '000000' })).status).toBe(400);
        expect((await login()).body.data.accessToken).toBeTruthy();
    });

    it('stores the secret encrypted', async () => {
        const { secret } = await turnOn();
        expect(user().twoFactorSecret).not.toContain(secret);
        expect(openSecret(user().twoFactorSecret)).toBe(secret);
    });

    it('needs a code as well as the password, and each code works once', async () => {
        const { secret } = await turnOn();
        const first = await login();
        expect(first.body.data).toEqual({ twoFactorRequired: true });
        expect(first.headers['set-cookie']).toBeUndefined();
        expect((await login({ code: '000000' })).status).toBe(401);
        const code = totpCode(secret, totpStep());
        expect((await login({ code })).body.data.accessToken).toBeTruthy();
        expect((await login({ code })).status).toBe(401);
        expect((await login({ password: 'wrong', code })).body.data).toBeUndefined();
    });

    it('accepts each recovery code once', async () => {
        const { recoveryCodes } = await turnOn();
        expect(recoveryCodes).toHaveLength(8);
        expect((await login({ code: recoveryCodes[0].toUpperCase() })).body.data.accessToken).toBeTruthy();
        expect((await login({ code: recoveryCodes[0] })).status).toBe(401);
        expect(user().twoFactorRecoveryCodes).toHaveLength(7);
    });

    it('two recovery codes used at once never bring a used one back', async () => {
        const { recoveryCodes } = await turnOn();
        const tries = await Promise.all([login({ code: recoveryCodes[0] }), login({ code: recoveryCodes[1] })]);
        const accepted = tries.filter((r) => r.status === 200).length;
        expect(accepted).toBeGreaterThan(0);
        expect(user().twoFactorRecoveryCodes).toHaveLength(8 - accepted);
    });

    it('stays locked when the encryption key is missing', async () => {
        const { secret } = await turnOn();
        Object.assign(config, { DATA_ENCRYPTION_KEY: undefined });
        expect((await login({ code: totpCode(secret, totpStep()) })).status).toBe(401);
    });

    it('needs the password and a code to turn off', async () => {
        const { secret } = await turnOn();
        expect((await call('disable', { password: PASSWORD, code: '000000' })).status).toBe(400);
        expect((await call('disable', { password: PASSWORD, code: totpCode(secret, totpStep()) })).status).toBe(200);
        expect((await login()).body.data.accessToken).toBeTruthy();
    });
});

describe('sign-in and sign-out', () => {
    it('does the same password work for an unknown email', async () => {
        const compare = vi.spyOn(bcrypt, 'compare');
        expect((await login({ email: 'nobody@example.test' })).status).toBe(401);
        expect(compare).toHaveBeenCalledTimes(1);
        expect(String(compare.mock.calls[0][1])).toMatch(/^\$2[aby]\$12\$/);
    });

    it('closes only the signed-out session, even after its token was refreshed', async () => {
        const closed = vi.spyOn(socketService, 'disconnectSession').mockImplementation(() => {});
        const cookie = (res: request.Response) => String(res.headers['set-cookie']).split(';')[0];
        const sid = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()).sid;
        const phone = await login();
        const laptop = await login();
        const refreshed = await request(app).post('/auth/refresh').set('Cookie', cookie(phone));
        await request(app).post('/auth/logout').set('Cookie', cookie(refreshed));
        expect(closed.mock.calls).toEqual([[sid(phone.body.data.accessToken)]]);
        expect(sid(laptop.body.data.accessToken)).not.toBe(sid(phone.body.data.accessToken));
    });
});
