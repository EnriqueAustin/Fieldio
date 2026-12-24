import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp } from './helpers/app';
import { notificationService } from '../src/services/notifications/notification.service';

const app = buildTestApp();

const CO_A = 'company_A';
const CO_B = 'company_B';
const FUTURE = new Date('2099-01-01T00:00:00.000Z');
const PAST = new Date('2000-01-01T00:00:00.000Z');

function seed() {
    fakePrisma.customer.seed([
        { id: 'custA', companyId: CO_A, name: 'Alice' },
        { id: 'custB', companyId: CO_B, name: 'Bob' },
    ]);
    fakePrisma.customerPortalToken.seed([
        { id: 'tokrowA', token: 'valid-token-A', customerId: 'custA', companyId: CO_A, expiresAt: FUTURE },
        { id: 'tokrowB', token: 'valid-token-B', customerId: 'custB', companyId: CO_B, expiresAt: FUTURE },
        { id: 'tokexp', token: 'expired-token', customerId: 'custA', companyId: CO_A, expiresAt: PAST },
    ]);
    fakePrisma.estimate.seed([
        { id: 'estA_sent', companyId: CO_A, customerId: 'custA', status: 'SENT', total: 500, items: [] },
        { id: 'estA_approved', companyId: CO_A, customerId: 'custA', status: 'APPROVED', total: 500, items: [] },
        { id: 'estA_declined', companyId: CO_A, customerId: 'custA', status: 'DECLINED', total: 500, items: [] },
        { id: 'estB_sent', companyId: CO_B, customerId: 'custB', status: 'SENT', total: 900, items: [] },
    ]);
}

const sig = { signerName: 'Alice', signatureUrl: 'data:image/png;base64,AAAA' };

beforeEach(() => {
    fakePrisma.$reset();
    seed();
});

describe('POST /public/portal/:token/estimates/:id/approve', () => {
    it('approves a SENT estimate with a valid token', async () => {
        const res = await request(app)
            .post('/public/portal/valid-token-A/estimates/estA_sent/approve')
            .send(sig);

        expect(res.status).toBe(200);
        expect(res.body.data.estimate.status).toBe('APPROVED');
        expect(res.body.data.estimate.signerName).toBe('Alice');
    });

    it('refuses a signature on a price the customer has not seen', async () => {
        const quote = fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_sent');
        const shown = async () => {
            const res = await request(app).get('/public/portal/valid-token-A');
            return res.body.data.estimates.find((e: any) => e.id === 'estA_sent').revision;
        };
        const approve = (revision: string) =>
            request(app).post('/public/portal/valid-token-A/estimates/estA_sent/approve').send({ ...sig, revision });

        const before = await shown();
        Object.assign(quote, { total: 750, items: [{ name: 'Geyser', quantity: 1, unitPrice: 750, total: 750 }] });

        const stale = await approve(before);
        expect(stale.status).toBe(409);
        expect(quote.status).toBe('SENT');
        expect(quote.signerName).toBeUndefined();

        const fresh = await approve(await shown());
        expect(fresh.status).toBe(200);
        expect(quote.status).toBe('APPROVED');
    });

    it('rejects an invalid/unknown token', async () => {
        const res = await request(app)
            .post('/public/portal/nope/estimates/estA_sent/approve')
            .send(sig);
        expect(res.status).toBe(404);
    });

    it('rejects an expired token', async () => {
        const res = await request(app)
            .post('/public/portal/expired-token/estimates/estA_sent/approve')
            .send(sig);
        expect(res.status).toBe(410);
    });

    it("rejects approving another company's estimate via a valid token", async () => {
        // Company B's token must not be able to approve Company A's estimate.
        const res = await request(app)
            .post('/public/portal/valid-token-B/estimates/estA_sent/approve')
            .send(sig);
        expect(res.status).toBe(404);

        const still = await fakePrisma.estimate.findFirst({ where: { id: 'estA_sent' } });
        expect(still.status).toBe('SENT'); // untouched
    });

    it('rejects re-approving an already-approved estimate', async () => {
        const res = await request(app)
            .post('/public/portal/valid-token-A/estimates/estA_approved/approve')
            .send(sig);
        expect(res.status).toBe(400);
    });

    it('validates the signature payload', async () => {
        const res = await request(app)
            .post('/public/portal/valid-token-A/estimates/estA_sent/approve')
            .send({ signerName: 'Alice', signatureUrl: 'http://insecure/sig.png' });
        expect(res.status).toBe(400); // must be a drawn image
    });
});

describe('quote signatures', () => {
    const approve = (signatureUrl: string) =>
        request(app)
            .post('/public/portal/valid-token-A/estimates/estA_sent/approve')
            .send({ signerName: 'Alice', signatureUrl });

    it('accepts a real phone-sized PNG signature (far above the old 5000-char cap)', async () => {
        const png = `data:image/png;base64,${'A'.repeat(60_000)}`;
        const res = await approve(png);
        expect(res.status).toBe(200);
        expect(fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_sent').signatureUrl).toBe(png);
    });

    it('accepts a JPEG signature', async () => {
        expect((await approve('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).status).toBe(200);
    });

    it('rejects non-image and malformed signatures', async () => {
        expect((await approve('data:text/html;base64,PHNjcmlwdD4=')).status).toBe(400);
        expect((await approve('data:image/svg+xml;base64,PHN2Zz4=')).status).toBe(400);
        expect((await approve('data:image/png;base64,not base64!')).status).toBe(400);
        expect(fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_sent').status).toBe('SENT');
    });
});

describe('POST /public/portal/:token/estimates/:id/decline', () => {
    it('declines a SENT estimate with a valid token', async () => {
        const res = await request(app)
            .post('/public/portal/valid-token-A/estimates/estA_sent/decline')
            .send({});
        expect(res.status).toBe(200);
        expect(res.body.data.estimate.status).toBe('DECLINED');
    });

    it('rejects declining an already-declined estimate', async () => {
        const res = await request(app)
            .post('/public/portal/valid-token-A/estimates/estA_declined/decline')
            .send({});
        expect(res.status).toBe(400);
    });

    it("rejects declining another company's estimate", async () => {
        const res = await request(app)
            .post('/public/portal/valid-token-B/estimates/estA_sent/decline')
            .send({});
        expect(res.status).toBe(404);
    });

    it('rejects an invalid token', async () => {
        const res = await request(app)
            .post('/public/portal/bogus/estimates/estA_sent/decline')
            .send({});
        expect(res.status).toBe(404);
    });
    it('keeps the reason and note the customer gave', async () => {
        const res = await request(app)
            .post('/public/portal/valid-token-A/estimates/estA_sent/decline')
            .send({ reason: 'TOO_EXPENSIVE', note: '  Got a cheaper quote  ' });
        expect(res.status).toBe(200);
        const row = fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_sent');
        expect(row).toMatchObject({ declineReason: 'TOO_EXPENSIVE', declineNote: 'Got a cheaper quote' });
    });

    it('refuses a reason outside the list', async () => {
        const res = await request(app)
            .post('/public/portal/valid-token-A/estimates/estA_sent/decline')
            .send({ reason: 'SPAM' });
        expect(res.status).toBe(400);
        expect(fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_sent').status).toBe('SENT');
    });
});

describe('GET /public/portal/:token quote views', () => {
    beforeEach(() => {
        fakePrisma.company.seed([
            { id: CO_A, name: 'A Co', settings: {} },
            { id: CO_B, name: 'B Co', settings: {} },
        ]);
        const token = fakePrisma.customerPortalToken.rows.find((t: any) => t.id === 'tokrowA');
        token.customer = { id: 'custA', name: 'Alice', email: null, phone: null };
    });

    it('counts a view on quotes awaiting a reply, and keeps the first view time', async () => {
        await request(app).get('/public/portal/valid-token-A').expect(200);
        const first = fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_sent');
        expect(first.viewCount).toBe(1);
        const firstSeen = first.firstViewedAt;
        expect(firstSeen).toBeInstanceOf(Date);

        await request(app).get('/public/portal/valid-token-A').expect(200);
        const again = fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_sent');
        expect(again.viewCount).toBe(2);
        expect(again.firstViewedAt).toBe(firstSeen);

        const approved = fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_approved');
        expect(approved.viewCount ?? 0).toBe(0);
        // Another customer's portal never touches company B's quote counts and vice versa.
        expect(fakePrisma.estimate.rows.find((e: any) => e.id === 'estB_sent').viewCount ?? 0).toBe(0);
    });
});

describe('portal approval of changed quotes', () => {
    const approve = (id: string) =>
        request(app)
            .post(`/public/portal/valid-token-A/estimates/${id}/approve`)
            .send({ signerName: 'Thabo', signatureUrl: 'data:image/png;base64,AAAA' });

    it('refuses a quote past its validity, so old prices are never signed', async () => {
        fakePrisma.estimate.rows.find((r: any) => r.id === 'estA_sent').validUntil = new Date(Date.now() - 3 * 86_400_000);
        const res = await approve('estA_sent');
        expect(res.status).toBe(409);
        expect(fakePrisma.estimate.rows.find((r: any) => r.id === 'estA_sent').status).toBe('SENT');
    });

    it('refuses a quote the office re-priced back to draft since the customer opened it', async () => {
        fakePrisma.estimate.rows.find((r: any) => r.id === 'estA_sent').status = 'DRAFT';
        const res = await approve('estA_sent');
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(fakePrisma.estimate.rows.find((r: any) => r.id === 'estA_sent').status).toBe('DRAFT');
    });
});

describe('confirmation after a customer signs', () => {
    const approve = (id = 'estA_sent') =>
        request(app).post(`/public/portal/valid-token-A/estimates/${id}/approve`).send(sig);

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('sends the customer one confirmation with the quote number, total and link', async () => {
        const notify = vi.spyOn(notificationService, 'notifyCustomer').mockResolvedValue({ channels: ['EMAIL'] });
        fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_sent').number = 12;

        const res = await approve();
        expect(res.status).toBe(200);

        const confirmations = notify.mock.calls.filter((c) => c[2] === 'ESTIMATE_APPROVED');
        expect(confirmations).toHaveLength(1);
        expect(confirmations[0][0]).toBe('custA');
        expect(confirmations[0][3]).toMatchObject({
            quoteNumber: 'Q-00012',
            total: 500,
            viewUrl: expect.stringContaining('/portal/valid-token-A?quote=estA_sent'),
        });

        const again = await approve();
        expect(again.status).toBe(400);
        expect(notify.mock.calls.filter((c) => c[2] === 'ESTIMATE_APPROVED')).toHaveLength(1);
    });

    it('still approves when the confirmation cannot be sent', async () => {
        vi.spyOn(notificationService, 'notifyCustomer').mockRejectedValue(new Error('provider down'));
        const res = await approve();
        expect(res.status).toBe(200);
        expect(res.body.data.estimate.status).toBe('APPROVED');
    });

    it('tells a second signer the quote was already accepted, and a withdrawn quote that it is closed', async () => {
        const second = await approve('estA_approved');
        expect(second.status).toBe(400);
        expect(second.body.message).toMatch(/already been accepted/i);

        fakePrisma.estimate.rows.find((e: any) => e.id === 'estA_sent').status = 'DRAFT';
        const withdrawn = await approve();
        expect(withdrawn.body.message).toMatch(/no longer open/i);
    });
});
