import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';

const app = buildTestApp();
const COMPANY = 'company_1';
const office = authHeader({ role: 'OFFICE', companyId: COMPANY, userId: 'office_1' });

const lines = [
    { name: 'Replace geyser element', quantity: 1, unitPrice: 450, type: 'MATERIAL' },
    { name: 'Labour', quantity: 2, unitPrice: 300, type: 'LABOR' },
];

function seed() {
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.company.seed([{ id: 'company_2', name: 'Other Co', settings: {} }]);
    fakePrisma.customer.seed([
        { id: 'cust_1', companyId: COMPANY, name: 'Thabo' },
        { id: 'cust_other', companyId: 'company_2', name: 'Not ours' },
    ]);
    fakePrisma.property.seed([
        { id: 'prop_1', companyId: COMPANY, customerId: 'cust_1', addressLine1: '1 Main Rd' },
        { id: 'prop_2', companyId: COMPANY, customerId: 'cust_1', addressLine1: '2 Side St' },
        { id: 'prop_other', companyId: 'company_2', customerId: 'cust_other', addressLine1: '9 Far Rd' },
    ]);
    fakePrisma.estimate.seed(
        (['DRAFT', 'SENT', 'APPROVED', 'DECLINED', 'EXPIRED'] as const).map((status) => ({
            id: `est_${status.toLowerCase()}`,
            companyId: COMPANY,
            customerId: 'cust_1',
            status,
            items: lines,
            total: 1050,
            jobId: null,
        }))
    );
}

beforeEach(() => {
    fakePrisma.$reset();
    seed();
});

describe('POST /finance/estimates — tenancy', () => {
    const body = (over: Record<string, unknown> = {}) => ({
        customerId: 'cust_1',
        items: lines,
        total: 1050,
        ...over,
    });

    it('creates a quote for the caller own customer', async () => {
        const res = await request(app).post('/finance/estimates').set('Authorization', office).send(body());
        expect(res.status).toBe(201);
        expect(res.body.data.estimate.companyId).toBe(COMPANY);
    });

    it('404s for a customer that belongs to another company', async () => {
        const res = await request(app)
            .post('/finance/estimates')
            .set('Authorization', office)
            .send(body({ customerId: 'cust_other' }));
        expect(res.status).toBe(404);
        expect(fakePrisma.estimate.rows.filter((r: any) => r.customerId === 'cust_other')).toHaveLength(0);
    });

    it('404s for an unknown customer', async () => {
        const res = await request(app)
            .post('/finance/estimates')
            .set('Authorization', office)
            .send(body({ customerId: 'nope' }));
        expect(res.status).toBe(404);
    });

    it('404s for a project from another company', async () => {
        const projectId = '6f1c2f6e-3f55-4a3e-9d0a-1f2b3c4d5e6f';
        fakePrisma.project.seed([{ id: projectId, companyId: 'company_2', name: 'X' }]);
        const res = await request(app)
            .post('/finance/estimates')
            .set('Authorization', office)
            .send(body({ projectId }));
        expect(res.status).toBe(404);
    });

    it('400s when customerId is missing (not a 500)', async () => {
        const res = await request(app)
            .post('/finance/estimates')
            .set('Authorization', office)
            .send({ items: lines, total: 1050 });
        expect(res.status).toBe(400);
    });
});

describe('POST /finance/estimates/:id/convert', () => {
    it.each(['sent', 'approved'])('converts a %s quote into a job with a readable title and its lines', async (s) => {
        const res = await request(app).post(`/finance/estimates/est_${s}/convert`).set('Authorization', office).send({ propertyId: 'prop_1' });
        expect(res.status).toBe(200);

        const job = res.body.data.job;
        expect(job.title).toBe('Replace geyser element (+1 more)');
        expect(job.title).not.toMatch(/Job from Estimate/);
        // The office picked the site (this customer has two).
        expect(job.propertyId).toBe('prop_1');

        const created = fakePrisma.jobLineItem.rows.filter((r: any) => r.jobId === job.id);
        expect(created).toHaveLength(2);
        expect(created.map((r: any) => r.type)).toEqual(['MATERIAL', 'LABOR']);
        expect(created[1].total).toBe(600);
    });

    it.each(['draft', 'declined'])('refuses a %s quote (400) without creating a job', async (s) => {
        const res = await request(app).post(`/finance/estimates/est_${s}/convert`).set('Authorization', office).send({});
        expect(res.status).toBe(400);
        expect(fakePrisma.job.rows).toHaveLength(0);
    });

    it('is 409 when the quote was already converted', async () => {
        fakePrisma.estimate.rows.find((r: any) => r.id === 'est_approved').jobId = 'job_existing';
        const res = await request(app).post('/finance/estimates/est_approved/convert').set('Authorization', office).send({ propertyId: 'prop_1' });
        expect(res.status).toBe(409);
        expect(fakePrisma.job.rows).toHaveLength(0);
    });

    it('claims the quote atomically: a concurrent winner makes the loser 409', async () => {
        // Simulate a second convert committing between our read and our claim:
        // when our job is created, the quote is already linked to someone else's job.
        const original = fakePrisma.job.create.bind(fakePrisma.job);
        fakePrisma.job.create = async (args: any) => {
            fakePrisma.estimate.rows.find((r: any) => r.id === 'est_sent').jobId = 'job_winner';
            return original(args);
        };
        try {
            const res = await request(app).post('/finance/estimates/est_sent/convert').set('Authorization', office).send({ propertyId: 'prop_1' });
            expect(res.status).toBe(409);
            // The winner's link is untouched by the loser.
            expect(fakePrisma.estimate.rows.find((r: any) => r.id === 'est_sent').jobId).toBe('job_winner');
        } finally {
            fakePrisma.job.create = original;
        }
    });

    it('links the quote to the new job and approves it (so a second convert is 409)', async () => {
        const first = await request(app).post('/finance/estimates/est_sent/convert').set('Authorization', office).send({ propertyId: 'prop_1' });
        expect(first.status).toBe(200);
        const est = fakePrisma.estimate.rows.find((r: any) => r.id === 'est_sent');
        expect(est.jobId).toBe(first.body.data.job.id);
        expect(est.status).toBe('APPROVED');

        const second = await request(app).post('/finance/estimates/est_sent/convert').set('Authorization', office).send({ propertyId: 'prop_1' });
        expect(second.status).toBe(409);
        expect(fakePrisma.job.rows).toHaveLength(1);
    });

    it('uses the property the office picked, and 404s for a property that is not the customer own', async () => {
        const ok = await request(app)
            .post('/finance/estimates/est_sent/convert')
            .set('Authorization', office)
            .send({ propertyId: 'prop_2' });
        expect(ok.status).toBe(200);
        expect(ok.body.data.job.propertyId).toBe('prop_2');

        const bad = await request(app)
            .post('/finance/estimates/est_approved/convert')
            .set('Authorization', office)
            .send({ propertyId: 'prop_other' });
        expect(bad.status).toBe(404);
    });

    it('rejects an invalid line type with 400, not a 500', async () => {
        fakePrisma.estimate.rows.find((r: any) => r.id === 'est_sent').items = [
            { name: 'Mystery', quantity: 1, unitPrice: 10, type: 'WIDGET' },
        ];
        const res = await request(app).post('/finance/estimates/est_sent/convert').set('Authorization', office).send({});
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/invalid type/);
        expect(fakePrisma.job.rows).toHaveLength(0);
    });

    it('404s for another company quote', async () => {
        const res = await request(app)
            .post('/finance/estimates/est_sent/convert')
            .set('Authorization', authHeader({ role: 'OFFICE', companyId: 'company_2', userId: 'o2' }))
            .send({});
        expect(res.status).toBe(404);
    });
});

describe('POST /finance/estimates/:id/convert: choosing the site', () => {
    it('409s instead of guessing when the customer has more than one site', async () => {
        const res = await request(app).post('/finance/estimates/est_sent/convert').set('Authorization', office).send({});
        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/more than one site/);
        expect(fakePrisma.job.rows).toHaveLength(0);
    });

    it('uses the only site without asking for a single-site customer', async () => {
        fakePrisma.property.rows = fakePrisma.property.rows.filter((p: any) => p.id !== 'prop_2');
        const res = await request(app).post('/finance/estimates/est_sent/convert').set('Authorization', office).send({});
        expect(res.status).toBe(200);
        expect(res.body.data.job.propertyId).toBe('prop_1');
    });
});

describe('expired quotes', () => {
    it('409s an EXPIRED quote with a renew hint', async () => {
        const res = await request(app).post('/finance/estimates/est_expired/convert').set('Authorization', office).send({ propertyId: 'prop_1' });
        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/re-send/);
        expect(fakePrisma.job.rows).toHaveLength(0);
    });

    const past = new Date(Date.now() - 3 * 86_400_000);
    const expire = (id: string) => {
        const row = fakePrisma.estimate.rows.find((r: any) => r.id === id);
        row.validUntil = past;
        return row;
    };

    it('refuses to convert a sent quote past its validity, so old prices are never accepted', async () => {
        expire('est_sent');
        const res = await request(app).post('/finance/estimates/est_sent/convert').set('Authorization', office).send({ propertyId: 'prop_1' });
        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/expired/);
        expect(fakePrisma.job.rows).toHaveLength(0);
    });

    it('refuses an office approval of an expired quote', async () => {
        expire('est_sent');
        const res = await request(app)
            .post('/finance/estimates/est_sent/approve')
            .set('Authorization', office)
            .send({ signerName: 'Thabo', signatureUrl: 'data:image/png;base64,AAAA' });
        expect(res.status).toBe(409);
    });

    it('still converts an approved quote after its validity date (it was accepted in time)', async () => {
        expire('est_approved');
        const res = await request(app).post('/finance/estimates/est_approved/convert').set('Authorization', office).send({ propertyId: 'prop_1' });
        expect(res.status).toBe(200);
    });
});

describe('PATCH /finance/estimates/:id', () => {
    const body = {
        items: [
            { name: 'Geyser 150L', quantity: 1, unitPrice: 8000, type: 'MATERIAL' },
            { name: 'Labour', quantity: 3, unitPrice: 500, type: 'LABOR' },
        ],
    };

    it('replaces the lines and recomputes the totals server-side', async () => {
        const res = await request(app).patch('/finance/estimates/est_draft').set('Authorization', office).send({ ...body, total: 1 });
        expect(res.status).toBe(200);
        const row = fakePrisma.estimate.rows.find((r: any) => r.id === 'est_draft');
        expect(row.items).toHaveLength(2);
        expect(Number(row.subtotal)).toBe(9500);
        expect(Number(row.total)).toBeGreaterThanOrEqual(9500);
    });

    it('lets an expired quote be repriced, but never an approved or converted one', async () => {
        const ok = await request(app).patch('/finance/estimates/est_expired').set('Authorization', office).send(body);
        expect(ok.status).toBe(200);
        const approved = await request(app).patch('/finance/estimates/est_approved').set('Authorization', office).send(body);
        expect(approved.status).toBe(409);
    });

    it('rejects empty or negative lines and technicians', async () => {
        const empty = await request(app).patch('/finance/estimates/est_draft').set('Authorization', office).send({ items: [] });
        expect(empty.status).toBe(400);
        const negative = await request(app)
            .patch('/finance/estimates/est_draft')
            .set('Authorization', office)
            .send({ items: [{ name: 'x', quantity: 1, unitPrice: -5 }] });
        expect(negative.status).toBe(400);
        const tech = await request(app)
            .patch('/finance/estimates/est_draft')
            .set('Authorization', authHeader({ role: 'TECHNICIAN', companyId: COMPANY, userId: 't1' }))
            .send(body);
        expect(tech.status).toBe(403);
    });
});

describe('quote lifecycle after review fixes', () => {
    const DAY = 86_400_000;
    const row = (id: string) => fakePrisma.estimate.rows.find((r: any) => r.id === id);
    const lines = { items: [{ name: 'Labour', quantity: 2, unitPrice: 450, type: 'LABOR' }] };

    it('re-sending an expired quote renews it, refreshes sentAt and resets follow-ups', async () => {
        const sentAt = new Date(Date.now() - 40 * DAY);
        Object.assign(row('est_expired'), { sentAt, validUntil: new Date(sentAt.getTime() + 14 * DAY), followupCount: 3 });
        const res = await request(app).post('/finance/estimates/est_expired/send').set('Authorization', office);
        expect(res.status).toBe(200);
        const r = row('est_expired');
        expect(r.status).toBe('SENT');
        expect(r.followupCount).toBe(0);
        expect(Date.now() - new Date(r.sentAt).getTime()).toBeLessThan(60_000);
        const span = new Date(r.validUntil).getTime() - new Date(r.sentAt).getTime();
        expect(Math.round(span / DAY)).toBe(14);
    });

    it('keeps a future valid-until the office set on the expired quote', async () => {
        const chosen = new Date(Date.now() + 45 * DAY);
        Object.assign(row('est_expired'), { sentAt: new Date(Date.now() - 40 * DAY), validUntil: chosen });
        await request(app).post('/finance/estimates/est_expired/send').set('Authorization', office);
        expect(new Date(row('est_expired').validUntil).getTime()).toBe(chosen.getTime());
    });

    it('editing a sent quote puts it back to draft until it is re-sent', async () => {
        const res = await request(app).patch('/finance/estimates/est_sent').set('Authorization', office).send(lines);
        expect(res.status).toBe(200);
        expect(row('est_sent').status).toBe('DRAFT');
    });

    it('rejects a past valid-until, a declined quote and another company quote', async () => {
        const past = await request(app)
            .patch('/finance/estimates/est_draft')
            .set('Authorization', office)
            .send({ ...lines, validUntil: new Date(Date.now() - 5 * DAY).toISOString() });
        expect(past.status).toBe(400);
        const declined = await request(app).patch('/finance/estimates/est_declined').set('Authorization', office).send(lines);
        expect(declined.status).toBe(409);
        const foreign = await request(app)
            .patch('/finance/estimates/est_draft')
            .set('Authorization', authHeader({ role: 'OFFICE', companyId: 'company_2', userId: 'o2' }))
            .send(lines);
        expect(foreign.status).toBe(404);
    });

    it('will not add or accept options on an approved quote', async () => {
        fakePrisma.estimateOption.seed([{ id: 'opt_1', estimateId: 'est_approved', name: 'Better', items: lines.items, total: 900, accepted: false }]);
        const add = await request(app)
            .post('/finance/estimates/est_approved/options')
            .set('Authorization', office)
            .send({ name: 'Best', items: lines.items, total: 900 });
        expect(add.status).toBe(409);
        const accept = await request(app).post('/finance/estimates/est_approved/options/opt_1/accept').set('Authorization', office);
        expect(accept.status).toBe(409);
    });

    it('the sweep expires only sent quotes past their validity', async () => {
        const { expireStaleQuotes } = await import('../src/modules/estimates/quote-expiry');
        Object.assign(row('est_sent'), { validUntil: new Date(Date.now() - 3 * DAY) });
        Object.assign(row('est_approved'), { validUntil: new Date(Date.now() - 3 * DAY) });
        Object.assign(row('est_draft'), { validUntil: new Date(Date.now() - 3 * DAY) });
        await expireStaleQuotes();
        expect(row('est_sent').status).toBe('EXPIRED');
        expect(row('est_approved').status).toBe('APPROVED');
        expect(row('est_draft').status).toBe('DRAFT');
    });
});
