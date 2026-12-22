import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import express from 'express';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { authFakePrisma } = await import('./helpers/authFakePrisma');
    return { prisma: authFakePrisma };
});
vi.mock('../src/modules/push/push.service', () => ({ pushService: { removeAllForUser: vi.fn(async () => ({ removed: 0 })) } }));

import { authFakePrisma as db } from './helpers/authFakePrisma';
import { deserializeUser, invalidateSessionUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { authService } from '../src/modules/auth/auth.service';
import { socketService } from '../src/services/socket.service';
import { authRouter } from '../src/routes/auth';

const OLD = 'OldPassw0rd';
const NEW = 'NewPassw0rd';

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(deserializeUser);
app.use('/auth', authRouter);
app.use(errorHandler);

const signIn = async () => {
    const tokens = authService.createSessionTokens(authService.buildSessionPayload(db.rows.user[0]));
    await authService.storeRefreshToken('u1', 'c1', tokens.refreshToken);
    return tokens;
};
const refresh = (token: string) => request(app).post('/auth/refresh').set('Cookie', `refreshToken=${token}`);
const cookieToken = (res: request.Response) =>
    /refreshToken=([^;]+)/.exec(String(res.headers['set-cookie']))?.[1] ?? '';

beforeEach(async () => {
    process.env.FIELDIO_SESSION_CHECK = 'on';
    invalidateSessionUser('u1');
    vi.restoreAllMocks();
    db.$reset();
    await db.company.create({ data: { id: 'c1', name: 'Co', settings: {} } });
    await db.user.create({ data: { id: 'u1', companyId: 'c1', email: 'a@example.test', role: 'ADMIN', status: 'ACTIVE', passwordHash: await bcrypt.hash(OLD, 4) } });
});

afterEach(() => {
    delete process.env.FIELDIO_SESSION_CHECK;
});

/** 400 = signed in but the body is empty; 401 = the access token no longer works. */
const accessWorks = async (token: string) =>
    (await request(app).post('/auth/change-password').set('Authorization', `Bearer ${token}`).send({})).status !== 401;

describe('ending sessions', () => {
    it('keeps the grace window for a token that was only rotated', async () => {
        const { refreshToken } = await signIn();
        const burst = await Promise.all([1, 2, 3].map(() => refresh(refreshToken)));
        expect(burst.map((r) => r.status)).toEqual([200, 200, 200]);
        expect((await refresh(refreshToken)).status).toBe(200);
    });

    it('logout ends the session at once', async () => {
        const { refreshToken } = await signIn();
        await request(app).post('/auth/logout').set('Cookie', `refreshToken=${refreshToken}`);
        expect((await refresh(refreshToken)).status).toBe(401);
    });

    it('a password reset ends every session, including one rotated moments ago', async () => {
        const phone = await signIn();
        const stolen = await signIn();
        const rotated = cookieToken(await refresh(stolen.refreshToken));
        const raw = 'r'.repeat(64);
        await db.passwordResetToken.create({
            data: { userId: 'u1', tokenHash: crypto.createHash('sha256').update(raw).digest('hex'), expiresAt: new Date(Date.now() + 60_000), usedAt: null },
        });
        const disconnect = vi.spyOn(socketService, 'disconnectUser');
        expect(await accessWorks(stolen.accessToken)).toBe(true);

        expect((await request(app).post('/auth/reset-password').send({ token: raw, password: NEW })).status).toBe(200);

        for (const token of [phone.refreshToken, stolen.refreshToken, rotated]) {
            expect((await refresh(token)).status).toBe(401);
        }
        expect(await accessWorks(stolen.accessToken)).toBe(false);
        expect(disconnect).toHaveBeenCalledWith('u1');
    });

    it('a password change signs out other devices but keeps this one', async () => {
        const here = await signIn();
        const other = await signIn();
        await db.passwordResetToken.create({ data: { userId: 'u1', tokenHash: 'h', expiresAt: new Date(Date.now() + 60_000), usedAt: null } });

        const res = await request(app)
            .post('/auth/change-password')
            .set('Authorization', `Bearer ${here.accessToken}`)
            .set('Cookie', `refreshToken=${here.refreshToken}`)
            .send({ currentPassword: OLD, newPassword: NEW });

        expect(res.status).toBe(200);
        expect(res.body.data.accessToken).toBeTruthy();
        expect((await refresh(other.refreshToken)).status).toBe(401);
        expect((await refresh(here.refreshToken)).status).toBe(401);
        expect(await accessWorks(other.accessToken)).toBe(false);
        expect(await accessWorks(res.body.data.accessToken)).toBe(true);
        expect((await refresh(cookieToken(res))).status).toBe(200);
        expect(db.rows.passwordResetToken[0].usedAt).toBeInstanceOf(Date);
    });

    it('a wrong current password signs nobody out', async () => {
        const here = await signIn();
        const res = await request(app)
            .post('/auth/change-password')
            .set('Authorization', `Bearer ${here.accessToken}`)
            .send({ currentPassword: 'nope', newPassword: NEW });
        expect(res.status).toBe(401);
        expect((await refresh(here.refreshToken)).status).toBe(200);
    });

    it('deactivation ends a session that was rotated moments ago', async () => {
        const { refreshToken } = await signIn();
        await refresh(refreshToken);
        await authService.revokeUserAccess('u1');
        expect((await refresh(refreshToken)).status).toBe(401);
    });

    it('a refresh already in flight when sessions end does not survive', async () => {
        const { refreshToken } = await signIn();
        const store = authService.storeRefreshToken;
        vi.spyOn(authService, 'storeRefreshToken').mockImplementationOnce(async (...args) => {
            await authService.revokeAllUserTokens('u1');
            await store(...args);
        });
        await expect(authService.refreshSession(refreshToken)).rejects.toThrow('Session revoked');
        expect(db.rows.refreshToken.every((t: any) => t.expiresAt <= new Date())).toBe(true);
    });
});
