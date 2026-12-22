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
vi.mock('../src/services/notifications/email.service', () => ({
    emailService: { sendRaw: vi.fn(async () => ({ ok: true })), sendPasswordReset: vi.fn(async () => ({ ok: true })) },
}));

import { authFakePrisma as db } from './helpers/authFakePrisma';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { authRouter } from '../src/routes/auth';
import { userRouter } from '../src/routes/users';
import { signAccessToken } from '../src/utils/jwt';

beforeAll(() => void vi.stubEnv('DISABLE_RATE_LIMIT', 'true'));
afterAll(() => vi.unstubAllEnvs());

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(deserializeUser);
app.use('/auth', authRouter);
app.use('/users', userRouter);
app.use(errorHandler);

const CO = 'company_1';
const PIN = '482915';
const admin = `Bearer ${signAccessToken({ userId: 'admin_1', companyId: CO, role: 'ADMIN' })}`;
const post = (path: string, body: object = {}) => request(app).post(path).set('Authorization', admin).send(body);
const patch = (id: string, body: object) => request(app).patch(`/users/${id}`).set('Authorization', admin).send(body);
const login = (pin: string, phone = '082 123 4567') => request(app).post('/auth/login-pin').send({ phone, pin });
const setPin = (token: string, pin = PIN) => request(app).post('/auth/set-pin').send({ token, pin });
const tokenIn = (link: string) => new URL(link).searchParams.get('token')!;
const addTech = (extra: object = {}) => post('/users', { firstName: 'Bongani', phone: '082 123 4567', role: 'TECHNICIAN', ...extra });
const tech = () => db.rows.user.find((u: any) => u.phone === '+27821234567')!;

async function techWithPin() {
    const res = await addTech();
    await setPin(tokenIn(res.body.data.pinLink.link));
    return tech();
}

beforeEach(() => {
    db.$reset();
    db.rows.company.push({ id: CO, name: 'Mthembu Plumbing' });
    db.rows.user.push({ id: 'admin_1', email: 'owner@example.test', companyId: CO, role: 'ADMIN', status: 'ACTIVE', passwordHash: 'x' });
});

describe('adding a technician by phone', () => {
    it('needs no email and gives the office a WhatsApp link to send', async () => {
        const res = await addTech();
        expect(res.status).toBe(201);
        expect(res.body.data.user).toMatchObject({ email: null, phone: '+27821234567', status: 'INVITED', hasPin: false });
        expect(res.body.data.user.pinHash).toBeUndefined();
        const { link, whatsappUrl } = res.body.data.pinLink;
        expect(whatsappUrl).toMatch(/^https:\/\/wa\.me\/27821234567\?text=/);
        expect(decodeURIComponent(whatsappUrl)).toContain(link);
        // Only a hash of the link's token is stored.
        expect(JSON.stringify(db.rows.passwordResetToken)).not.toContain(tokenIn(link));
    });

    it('treats every spelling of a number as the same login', async () => {
        await addTech();
        const again = await addTech({ phone: '+27 82-123-4567' });
        expect(again.status).toBe(409);
    });

    it.each([
        [{ phone: '011 555 1234' }, 'a landline'],
        [{ phone: '12' }, 'a short number'],
        [{ phone: undefined }, 'no phone or email'],
        [{ firstName: '' }, 'no name and no email'],
        [{ role: 'OFFICE' }, 'an office role'],
    ])('refuses %j (%s)', async (extra) => {
        expect((await addTech(extra)).status).toBe(400);
        expect(db.rows.user).toHaveLength(1);
    });
});

describe('PIN link', () => {
    it('sets the PIN, activates and signs the technician in, once', async () => {
        const token = tokenIn((await addTech()).body.data.pinLink.link);
        const res = await setPin(token);
        expect(res.status).toBe(200);
        expect(res.body.data.user).toMatchObject({ role: 'TECHNICIAN', name: 'Bongani', email: null, hasPin: true, canSwitchView: false });
        expect(tech().status).toBe('ACTIVE');
        expect((await setPin(token, '739164')).status).toBe(400);
        expect((await login(PIN)).status).toBe(200);
    });

    it.each(['123456', '654321', '111111', '1234', 'abcdef'])('refuses the PIN %s', async (pin) => {
        const token = tokenIn((await addTech()).body.data.pinLink.link);
        expect((await setPin(token, pin)).status).toBe(400);
        expect(tech().status).toBe('INVITED');
    });

    it('cannot be used to set a password, and a password link cannot set a PIN', async () => {
        const pinToken = tokenIn((await addTech()).body.data.pinLink.link);
        expect((await request(app).post('/auth/accept-invite').send({ token: pinToken, password: 'Geyser2026!' })).status).toBe(400);
        tech().status = 'ACTIVE';
        expect((await request(app).post('/auth/reset-password').send({ token: pinToken, password: 'Geyser2026!' })).status).toBe(400);
        db.rows.passwordResetToken[0].kind = 'PASSWORD';
        expect((await setPin(pinToken)).status).toBe(400);
    });

    it('a new link voids the last one, and an expired or deactivated one is refused', async () => {
        const first = tokenIn((await addTech()).body.data.pinLink.link);
        const second = tokenIn((await post(`/users/${tech().id}/pin-link`)).body.data.pinLink.link);
        expect((await setPin(first)).status).toBe(400);
        tech().twoFactorEnabledAt = new Date();
        expect((await setPin(second)).status).toBe(400);
        tech().twoFactorEnabledAt = null;
        tech().status = 'INACTIVE';
        expect((await setPin(second)).status).toBe(400);
        tech().status = 'INVITED';
        db.rows.passwordResetToken.at(-1)!.expiresAt = new Date(Date.now() - 1000);
        expect((await setPin(second)).status).toBe(400);
    });

    it('resetting a PIN ends the old phone’s session', async () => {
        const user = await techWithPin();
        const cookie = (await login(PIN)).headers['set-cookie'];
        const token = tokenIn((await post(`/users/${user.id}/pin-link`)).body.data.pinLink.link);
        expect((await login(PIN)).status).toBe(200);
        expect((await setPin(token, '739164')).status).toBe(200);
        expect((await request(app).post('/auth/refresh').set('Cookie', cookie)).status).toBe(401);
        expect((await login(PIN)).status).toBe(401);
        expect((await login('739164')).status).toBe(200);
    });

    it('is only for the caller’s own technicians', async () => {
        db.rows.user.push({ id: 'other', phone: '+27830000000', companyId: 'company_2', role: 'TECHNICIAN', status: 'ACTIVE', passwordHash: 'x' });
        expect((await post('/users/other/pin-link')).status).toBe(404);
        expect((await post('/users/admin_1/pin-link')).status).toBe(409);
        const asTech = `Bearer ${signAccessToken({ userId: 't', companyId: CO, role: 'TECHNICIAN' })}`;
        expect((await request(app).post('/users/admin_1/pin-link').set('Authorization', asTech)).status).toBe(403);
    });
});

describe('PIN sign-in', () => {
    it('accepts the number however it is typed', async () => {
        await techWithPin();
        for (const phone of ['0821234567', '+27821234567', '27 82 123 4567']) expect((await login(PIN, phone)).status).toBe(200);
    });

    it('locks after five wrong tries, even for the right PIN, then opens again', async () => {
        const user = await techWithPin();
        for (let i = 0; i < 5; i++) expect((await login('000001')).status).toBe(401);
        const locked = await login(PIN);
        expect(locked.status).toBe(401);
        expect(locked.body.message).toBe((await login('000001', '083 999 9999')).body.message);
        user.pinLockedUntil = new Date(Date.now() - 1);
        expect((await login(PIN)).status).toBe(200);
        expect(user.pinFailedCount).toBe(0);
    });

    it('counts guesses sent at the same time', async () => {
        const user = await techWithPin();
        user.pinHash = await bcrypt.hash(PIN, 4);
        await Promise.all(Array.from({ length: 12 }, () => login('000001')));
        expect(user.pinFailedCount).toBe(5);
        expect(user.pinLockedUntil).toBeInstanceOf(Date);
    });

    it('never opens an office login, a two-step login or a deactivated one', async () => {
        const user = await techWithPin();
        user.role = 'ADMIN';
        expect((await login(PIN)).status).toBe(401);
        user.role = 'TECHNICIAN';
        user.twoFactorEnabledAt = new Date();
        expect((await login(PIN)).status).toBe(401);
        user.twoFactorEnabledAt = null;
        user.status = 'INACTIVE';
        expect((await login(PIN)).status).toBe(403);
    });
});

describe('changing how someone signs in', () => {
    it('drops the PIN and its sessions when a technician moves to the office', async () => {
        const user = await techWithPin();
        const cookie = (await login(PIN)).headers['set-cookie'];
        expect((await patch(user.id, { role: 'OFFICE' })).status).toBe(400);
        expect((await patch(user.id, { role: 'OFFICE', email: 'bongani@example.test' })).status).toBe(200);
        expect(user).toMatchObject({ role: 'OFFICE', email: 'bongani@example.test', pinHash: null });
        expect((await request(app).post('/auth/refresh').set('Cookie', cookie)).status).toBe(401);
    });

    it('will not leave a technician without a way in, or swap an existing login email', async () => {
        const user = await techWithPin();
        expect((await patch(user.id, { phone: null })).status).toBe(400);
        expect((await patch('admin_1', { email: 'thief@example.test' })).status).toBe(400);
        expect((await patch('admin_1', { phone: '083 000 0000' })).status).toBe(400);
    });

    it('lets a technician change their own PIN and keeps them signed in', async () => {
        const user = await techWithPin();
        const own = `Bearer ${signAccessToken({ userId: user.id, companyId: CO, role: 'TECHNICIAN' })}`;
        const change = (currentPin: string) => request(app).post('/auth/change-pin').set('Authorization', own).send({ currentPin, newPin: '739164' });
        expect((await change('000001')).status).toBe(400);
        const ok = await change(PIN);
        expect(ok.status).toBe(200);
        expect(ok.body.data.accessToken).toBeTruthy();
        expect((await login('739164')).status).toBe(200);
    });
});
