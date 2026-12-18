import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server as HttpServer } from 'http';
import request from 'supertest';
import express from 'express';

// Captures the handshake middleware and every disconnectSockets call so both can
// be asserted without real sockets.
const io = vi.hoisted(() => {
    const state = {
        middleware: null as null | ((socket: any, next: (err?: Error) => void) => unknown),
        disconnected: [] as Array<{ room: string; close: boolean }>,
    };
    return {
        state,
        Server: class {
            use(fn: any) {
                state.middleware = fn;
            }
            on() {}
            in(room: string) {
                return { disconnectSockets: (close: boolean) => state.disconnected.push({ room, close }) };
            }
        },
    };
});
vi.mock('socket.io', () => ({ Server: io.Server }));
vi.mock('@fieldio/database', async () => {
    const { authFakePrisma } = await import('./helpers/authFakePrisma');
    return { prisma: authFakePrisma };
});
vi.mock('../src/modules/push/push.service', () => ({
    pushService: { removeAllForUser: vi.fn(async () => ({ removed: 0 })) },
}));

import { authFakePrisma as db } from './helpers/authFakePrisma';
import { socketService } from '../src/services/socket.service';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { userRouter } from '../src/routes/users';
import { signAccessToken } from '../src/utils/jwt';

const COMPANY = 'company_1';

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/users', userRouter);
app.use(errorHandler);

const adminAuth = `Bearer ${signAccessToken({ userId: 'admin_1', companyId: COMPANY, role: 'ADMIN' })}`;

/** Runs the handshake middleware; resolves to the error passed to next, if any. */
const handshake = async (claims: { userId: string; companyId: string; role: string }) => {
    const socket = { handshake: { auth: { token: signAccessToken(claims) }, headers: {} }, data: {} as any };
    const next = vi.fn();
    await io.state.middleware!(socket, next);
    expect(next).toHaveBeenCalledTimes(1);
    return { error: next.mock.calls[0][0] as Error | undefined, socket };
};

beforeAll(() => {
    socketService.init({} as HttpServer);
});

beforeEach(() => {
    db.$reset();
    io.state.disconnected.length = 0;
    db.rows.company.push({ id: COMPANY, name: 'Mthembu Plumbing' });
    db.rows.user.push(
        { id: 'admin_1', email: 'admin@example.test', companyId: COMPANY, role: 'ADMIN', status: 'ACTIVE', passwordHash: 'x' },
        { id: 'tech_1', email: 'tech@example.test', companyId: COMPANY, role: 'TECHNICIAN', status: 'ACTIVE', passwordHash: 'x' },
    );
});

describe('socket handshake re-checks the user', () => {
    it('accepts an active user whose role and company match', async () => {
        const { error, socket } = await handshake({ userId: 'tech_1', companyId: COMPANY, role: 'TECHNICIAN' });
        expect(error).toBeUndefined();
        expect(socket.data.user.userId).toBe('tech_1');
    });

    it('rejects a deactivated user, a stale role, another company and a deleted user', async () => {
        db.rows.user[1].status = 'INACTIVE';
        expect((await handshake({ userId: 'tech_1', companyId: COMPANY, role: 'TECHNICIAN' })).error).toBeInstanceOf(Error);

        db.rows.user[1].status = 'ACTIVE';
        expect((await handshake({ userId: 'tech_1', companyId: COMPANY, role: 'ADMIN' })).error).toBeInstanceOf(Error);
        expect((await handshake({ userId: 'tech_1', companyId: 'company_2', role: 'TECHNICIAN' })).error).toBeInstanceOf(Error);
        expect((await handshake({ userId: 'ghost', companyId: COMPANY, role: 'TECHNICIAN' })).error).toBeInstanceOf(Error);
    });
});

describe('live sockets are closed when access changes', () => {
    it('deactivating a user closes their sockets', async () => {
        const res = await request(app).delete('/users/tech_1').set('Authorization', adminAuth);
        expect(res.status).toBe(200);
        expect(io.state.disconnected).toEqual([{ room: 'user:tech_1', close: true }]);
    });

    it('PATCH status INACTIVE closes their sockets', async () => {
        await request(app).patch('/users/tech_1').set('Authorization', adminAuth).send({ status: 'INACTIVE' });
        expect(io.state.disconnected).toContainEqual({ room: 'user:tech_1', close: true });
    });

    it('a role change closes their sockets; other edits do not', async () => {
        await request(app).patch('/users/tech_1').set('Authorization', adminAuth).send({ firstName: 'Sipho' });
        expect(io.state.disconnected).toEqual([]);

        await request(app).patch('/users/tech_1').set('Authorization', adminAuth).send({ role: 'DISPATCHER' });
        expect(io.state.disconnected).toEqual([{ room: 'user:tech_1', close: true }]);
    });
});
