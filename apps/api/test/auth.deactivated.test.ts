import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';

vi.mock('@fieldio/database', async () => {
    const { authFakePrisma } = await import('./helpers/authFakePrisma');
    return { prisma: authFakePrisma };
});
vi.mock('../src/modules/push/push.service', () => ({
    pushService: { removeAllForUser: vi.fn(async () => ({ removed: 0 })) },
}));

import { authFakePrisma as db } from './helpers/authFakePrisma';
import { deserializeUser, requireUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { authRouter } from '../src/routes/auth';
import { userRouter } from '../src/routes/users';
import { authService } from '../src/modules/auth/auth.service';
import { signAccessToken, signRefreshToken } from '../src/utils/jwt';

const COMPANY = 'company_1';

function buildApp(): Express {
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use(deserializeUser);
    app.get('/me', requireUser, (req, res) => res.json({ user: req.user }));
    app.use('/auth', authRouter);
    app.use('/users', userRouter);
    app.use(errorHandler);
    return app;
}

const app = buildApp();
const bearer = (userId: string, role: string, companyId = COMPANY) =>
    `Bearer ${signAccessToken({ userId, companyId, role })}`;

beforeAll(() => {
    process.env.FIELDIO_SESSION_CHECK = 'on';
});
afterAll(() => {
    delete process.env.FIELDIO_SESSION_CHECK;
});

// Unique ids per test: the middleware's session cache is module-level and would
// otherwise carry a user's state from one test into the next.
let n = 0;
let ADMIN = '';
let TECH = '';

beforeEach(() => {
    db.$reset();
    n += 1;
    ADMIN = `admin_${n}`;
    TECH = `tech_${n}`;
    db.rows.company.push({ id: COMPANY, name: 'Mthembu Plumbing' });
    db.rows.user.push(
        { id: ADMIN, email: `admin${n}@example.test`, companyId: COMPANY, role: 'ADMIN', status: 'ACTIVE', passwordHash: 'x', permissions: null },
        { id: TECH, email: `tech${n}@example.test`, companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', passwordHash: 'x', permissions: null },
    );
});

describe('auth middleware: live session check', () => {
    it('lets an active user with a matching role through', async () => {
        const res = await request(app).get('/me').set('Authorization', bearer(TECH, 'TECHNICIAN'));
        expect(res.status).toBe(200);
        expect(res.body.user.userId).toBe(TECH);
    });

    it('401s an existing access token as soon as an admin deactivates the user', async () => {
        const techAuth = bearer(TECH, 'TECHNICIAN');
        expect((await request(app).get('/me').set('Authorization', techAuth)).status).toBe(200);

        const del = await request(app).delete(`/users/${TECH}`).set('Authorization', bearer(ADMIN, 'ADMIN'));
        expect(del.status).toBe(200);

        // The earlier 200 cached the user; deactivation must bust it.
        expect((await request(app).get('/me').set('Authorization', techAuth)).status).toBe(401);
    });

    it('401s after deactivation through PATCH status too', async () => {
        const techAuth = bearer(TECH, 'TECHNICIAN');
        await request(app).get('/me').set('Authorization', techAuth);

        const res = await request(app)
            .patch(`/users/${TECH}`)
            .set('Authorization', bearer(ADMIN, 'ADMIN'))
            .send({ status: 'INACTIVE' });
        expect(res.status).toBe(200);
        expect((await request(app).get('/me').set('Authorization', techAuth)).status).toBe(401);
    });

    it('revokes refresh tokens and voids reset links on deactivation, and refresh refuses the user', async () => {
        const refresh = signRefreshToken({ userId: TECH, companyId: COMPANY, role: 'TECHNICIAN' });
        await authService.storeRefreshToken(TECH, COMPANY, refresh);
        db.rows.passwordResetToken.push({ id: 'prt_1', userId: TECH, tokenHash: 'h', expiresAt: new Date(Date.now() + 60_000), usedAt: null });

        await request(app).delete(`/users/${TECH}`).set('Authorization', bearer(ADMIN, 'ADMIN'));

        expect(db.rows.refreshToken.every((t: any) => t.revokedAt instanceof Date)).toBe(true);
        expect(db.rows.passwordResetToken[0].usedAt).toBeInstanceOf(Date);

        const res = await request(app).post('/auth/refresh').set('Cookie', `refreshToken=${refresh}`);
        expect(res.status).toBe(401);
    });

    it('401s a token whose role no longer matches, and a refresh issues the new role', async () => {
        const refresh = signRefreshToken({ userId: TECH, companyId: COMPANY, role: 'TECHNICIAN' });
        await authService.storeRefreshToken(TECH, COMPANY, refresh);
        const techAuth = bearer(TECH, 'TECHNICIAN');
        await request(app).get('/me').set('Authorization', techAuth);

        const patch = await request(app)
            .patch(`/users/${TECH}`)
            .set('Authorization', bearer(ADMIN, 'ADMIN'))
            .send({ role: 'DISPATCHER' });
        expect(patch.status).toBe(200);

        expect((await request(app).get('/me').set('Authorization', techAuth)).status).toBe(401);

        const refreshed = await request(app)
            .post('/auth/refresh')
            .set('Authorization', techAuth)
            .set('Cookie', `refreshToken=${refresh}`);
        expect(refreshed.status).toBe(200);
        expect(refreshed.body.data.user.role).toBe('DISPATCHER');

        const me = await request(app).get('/me').set('Authorization', `Bearer ${refreshed.body.data.accessToken}`);
        expect(me.status).toBe(200);
        expect(me.body.user.role).toBe('DISPATCHER');
    });

    it('401s a token for a user that no longer exists', async () => {
        const res = await request(app).get('/me').set('Authorization', bearer(`ghost_${n}`, 'ADMIN'));
        expect(res.status).toBe(401);
    });

    it('401s a token minted for another company', async () => {
        const res = await request(app).get('/me').set('Authorization', bearer(TECH, 'TECHNICIAN', 'company_2'));
        expect(res.status).toBe(401);
    });

    it('lets a reactivated user back in', async () => {
        const techAuth = bearer(TECH, 'TECHNICIAN');
        await request(app).delete(`/users/${TECH}`).set('Authorization', bearer(ADMIN, 'ADMIN'));
        expect((await request(app).get('/me').set('Authorization', techAuth)).status).toBe(401);

        await request(app).patch(`/users/${TECH}`).set('Authorization', bearer(ADMIN, 'ADMIN')).send({ status: 'ACTIVE' });
        expect((await request(app).get('/me').set('Authorization', techAuth)).status).toBe(200);
    });
});
