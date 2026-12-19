import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { jobRouter } from '../src/routes/jobs';
import { customerRouter } from '../src/routes/customers';

function buildApp(): Express {
    const app = express();
    app.use(express.json());
    app.use(deserializeUser);
    app.use('/jobs', jobRouter);
    app.use('/customers', customerRouter);
    app.use(errorHandler);
    return app;
}

const app = buildApp();
const csr = () => authHeader({ role: 'CSR' });

beforeEach(() => fakePrisma.$reset());

describe('CSR intake permissions', () => {
    it('can create a customer', async () => {
        const res = await request(app)
            .post('/customers')
            .set('Authorization', csr())
            .send({ name: 'Thandi Dlamini', phone: '0836751241' });
        expect(res.status).toBe(201);
    });

    it('can reach job creation and quick job creation', async () => {
        const quick = await request(app).post('/jobs/quick').set('Authorization', csr()).send({});
        const full = await request(app).post('/jobs').set('Authorization', csr()).send({});
        expect(quick.status).not.toBe(403);
        expect(full.status).not.toBe(403);
    });

    it('stays out of customer deletion, import and job deletion', async () => {
        const del = await request(app).delete('/customers/c1').set('Authorization', csr());
        const imp = await request(app).post('/customers/import').set('Authorization', csr()).send({});
        const jobDel = await request(app).delete('/jobs/j1').set('Authorization', csr());
        expect(del.status).toBe(403);
        expect(imp.status).toBe(403);
        expect(jobDel.status).toBe(403);
    });

    it('still blocks technicians from creating customers and jobs', async () => {
        const tech = authHeader({ role: 'TECHNICIAN' });
        expect((await request(app).post('/customers').set('Authorization', tech).send({})).status).toBe(403);
        expect((await request(app).post('/jobs/quick').set('Authorization', tech).send({})).status).toBe(403);
    });
});
