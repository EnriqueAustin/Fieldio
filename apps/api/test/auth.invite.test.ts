import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';

vi.mock('@fieldio/database', async () => {
    const { authFakePrisma } = await import('./helpers/authFakePrisma');
    return { prisma: authFakePrisma };
});
vi.mock('../src/modules/push/push.service', () => ({
    pushService: { removeAllForUser: vi.fn(async () => ({ removed: 0 })) },
}));
const sendRaw = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ ok: true })));
vi.mock('../src/services/notifications/email.service', () => ({
    emailService: { sendRaw, sendPasswordReset: vi.fn(async () => ({ ok: true })) },
}));

import { authFakePrisma as db } from './helpers/authFakePrisma';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { authRouter } from '../src/routes/auth';
import { userRouter } from '../src/routes/users';
import { signAccessToken } from '../src/utils/jwt';

const COMPANY = 'company_1';
const ADMIN = 'admin_1';
const PASSWORD = 'Geyser2026!';

function buildApp(): Express {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(deserializeUser);
    app.use('/auth', authRouter);
    app.use('/users', userRouter);
    app.use(errorHandler);
    return app;
}

const app = buildApp();
const bearer = (role: string, companyId = COMPANY, userId = ADMIN) =>
    `Bearer ${signAccessToken({ userId, companyId, role })}`;

const lastInviteToken = () => {
    const body = String(sendRaw.mock.calls.at(-1)?.[2] ?? '');
    const match = body.match(/\/accept-invite\?token=([a-f0-9]+)/);
    if (!match) throw new Error('no invite link in the last email');
    return match[1];
};

const invite = (email = 'sipho@example.test') =>
    request(app)
        .post('/users')
        .set('Authorization', bearer('ADMIN'))
        .send({ email, firstName: 'Sipho', role: 'TECHNICIAN' });

beforeEach(() => {
    db.$reset();
    sendRaw.mockClear();
    db.rows.company.push({ id: COMPANY, name: 'Mthembu Plumbing' }, { id: 'company_2', name: 'Other Co' });
    db.rows.user.push({ id: ADMIN, email: 'owner@example.test', companyId: COMPANY, role: 'ADMIN', status: 'ACTIVE', passwordHash: 'x' });
});

describe('invite flow', () => {
    it('creates an INVITED user without a password and emails a single-use link', async () => {
        const res = await invite();
        expect(res.status).toBe(201);
        expect(res.body.data.user.status).toBe('INVITED');
        expect(res.body.data.inviteSent).toBe(true);
        expect(res.body.data.user.passwordHash).toBeUndefined();

        expect(sendRaw).toHaveBeenCalledTimes(1);
        const [to, subject, body] = sendRaw.mock.calls[0] as [string, string, string];
        expect(to).toBe('sipho@example.test');
        expect(subject).toContain('Mthembu Plumbing');
        expect(body).toContain('http://localhost:3000/accept-invite?token=');

        const [token] = db.rows.passwordResetToken;
        expect(token.tokenHash).not.toBe(lastInviteToken());
        expect(token.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);
    });

    it('still creates an ACTIVE user straight away when the admin sets a password', async () => {
        const res = await request(app)
            .post('/users')
            .set('Authorization', bearer('ADMIN'))
            .send({ email: 'thandi@example.test', password: PASSWORD, role: 'OFFICE' });
        expect(res.status).toBe(201);
        expect(res.body.data.user.status).toBe('ACTIVE');
        expect(sendRaw).not.toHaveBeenCalled();
    });

    it('an invited user cannot sign in before accepting', async () => {
        await invite();
        const res = await request(app).post('/auth/login').send({ email: 'sipho@example.test', password: PASSWORD });
        expect(res.status).toBe(401);
    });

    it('accept-invite sets the password, activates the user and signs them in', async () => {
        await invite();
        const res = await request(app).post('/auth/accept-invite').send({ token: lastInviteToken(), password: PASSWORD });
        expect(res.status).toBe(200);
        expect(res.body.data.accessToken).toEqual(expect.any(String));
        expect(res.body.data.user).toMatchObject({ email: 'sipho@example.test', role: 'TECHNICIAN', companyName: 'Mthembu Plumbing' });
        expect(String(res.headers['set-cookie'])).toContain('refreshToken=');

        const user = db.rows.user.find((u: any) => u.email === 'sipho@example.test');
        expect(user.status).toBe('ACTIVE');
        expect(await bcrypt.compare(PASSWORD, user.passwordHash)).toBe(true);

        const login = await request(app).post('/auth/login').send({ email: 'sipho@example.test', password: PASSWORD });
        expect(login.status).toBe(200);
    });

    it('the link only works once', async () => {
        await invite();
        const token = lastInviteToken();
        expect((await request(app).post('/auth/accept-invite').send({ token, password: PASSWORD })).status).toBe(200);
        const again = await request(app).post('/auth/accept-invite').send({ token, password: 'Another2026!' });
        expect(again.status).toBe(400);
    });

    it('rejects an expired link, an unknown link and a weak password', async () => {
        await invite();
        const token = lastInviteToken();

        const weak = await request(app).post('/auth/accept-invite').send({ token, password: 'password' });
        expect(weak.status).toBe(400);

        const unknown = await request(app).post('/auth/accept-invite').send({ token: 'f'.repeat(64), password: PASSWORD });
        expect(unknown.status).toBe(400);

        db.rows.passwordResetToken[0].expiresAt = new Date(Date.now() - 1000);
        const expired = await request(app).post('/auth/accept-invite').send({ token, password: PASSWORD });
        expect(expired.status).toBe(400);
        expect(db.rows.user.find((u: any) => u.email === 'sipho@example.test').status).toBe('INVITED');
    });

    it('an invite link cannot be redeemed through reset-password', async () => {
        await invite();
        const res = await request(app).post('/auth/reset-password').send({ token: lastInviteToken(), password: PASSWORD });
        expect(res.status).toBe(400);
    });

    it('a deactivated invitee cannot use their link', async () => {
        const created = await invite();
        const token = lastInviteToken();
        await request(app).delete(`/users/${created.body.data.user.id}`).set('Authorization', bearer('ADMIN'));
        const res = await request(app).post('/auth/accept-invite').send({ token, password: PASSWORD });
        expect(res.status).toBe(400);
    });

    it('resend-invite replaces the old link', async () => {
        const created = await invite();
        const oldToken = lastInviteToken();

        const resend = await request(app)
            .post(`/users/${created.body.data.user.id}/resend-invite`)
            .set('Authorization', bearer('ADMIN'));
        expect(resend.status).toBe(200);
        expect(resend.body.data.inviteSent).toBe(true);
        const newToken = lastInviteToken();
        expect(newToken).not.toBe(oldToken);

        expect((await request(app).post('/auth/accept-invite').send({ token: oldToken, password: PASSWORD })).status).toBe(400);
        expect((await request(app).post('/auth/accept-invite').send({ token: newToken, password: PASSWORD })).status).toBe(200);
    });

    it('resend-invite is admin-only, company-scoped and only for pending invites', async () => {
        const created = await invite();
        const id = created.body.data.user.id;

        const office = await request(app).post(`/users/${id}/resend-invite`).set('Authorization', bearer('OFFICE', COMPANY, 'office_1'));
        expect(office.status).toBe(403);

        const otherCompany = await request(app)
            .post(`/users/${id}/resend-invite`)
            .set('Authorization', bearer('ADMIN', 'company_2', 'admin_2'));
        expect(otherCompany.status).toBe(404);

        const active = await request(app).post(`/users/${ADMIN}/resend-invite`).set('Authorization', bearer('ADMIN'));
        expect(active.status).toBe(409);
    });

    it('forgot-password re-sends the invite to someone who never accepted it', async () => {
        await invite();
        sendRaw.mockClear();
        const res = await request(app).post('/auth/forgot-password').send({ email: 'sipho@example.test' });
        expect(res.status).toBe(200);
        expect(sendRaw).toHaveBeenCalledTimes(1);
        expect((await request(app).post('/auth/accept-invite').send({ token: lastInviteToken(), password: PASSWORD })).status).toBe(200);
    });
});
