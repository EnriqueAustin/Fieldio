import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { config } from '../src/config/env';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { accountLimiter, authLimiter, resetRequestLimiter } from '../src/middleware/rateLimit';
import { acknowledgeBooking } from '../src/modules/bookings/booking-intake';
import { companyService } from '../src/modules/company/company.service';
import { buildTimesheetCsv } from '../src/modules/time-tracking/timeTracking.service';
import { vanServiceService } from '../src/modules/vans/van-service.service';
import { companyRouter } from '../src/routes/company';
import { creditNotesRouter } from '../src/routes/creditNotes';
import { jobRouter } from '../src/routes/jobs';
import { operationsRouter } from '../src/routes/operations';
import { paymentsRouter, publicPaymentsRouter } from '../src/routes/payments';
import { portalRouter, publicPortalRouter } from '../src/routes/portal';
import { vanRouter } from '../src/routes/vans';
import { smsService } from '../src/services/notifications/sms.service';
import { assertStoredFileUrl } from '../src/services/stored-file';
import { csvText } from '../src/utils/csv';
import { maskedRequest, maskLinkTokens } from '../src/utils/log-url';
import { openSecret, sealSecret } from '../src/utils/secret-box';
import { authHeader } from './helpers/app';
import { fakePrisma } from './helpers/db';

const db = fakePrisma as any;
const CO = 'company_1';
const TECH = 'tech_1';
const app = express();
app.use(express.json(), deserializeUser);
app.use('/credit-notes', creditNotesRouter);
app.use('/public/payments', publicPaymentsRouter);
app.use('/payments', paymentsRouter);
app.use('/public/portal', publicPortalRouter);
app.use('/portal', portalRouter);
app.use('/operations', operationsRouter);
app.use('/vans', vanRouter);
app.use('/jobs', jobRouter);
app.use('/company', companyRouter);
app.use(errorHandler);
const admin = authHeader({ role: 'ADMIN' });
const tech = authHeader({ role: 'TECHNICIAN', userId: TECH });

beforeEach(() => fakePrisma.$reset());
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    Object.assign(config, { S3_ENDPOINT: undefined, S3_BUCKET: undefined, S3_PUBLIC_URL: undefined, DATA_ENCRYPTION_KEY: undefined, TURNSTILE_SECRET_KEY: undefined });
});

describe('credit notes', () => {
    const act = (action: string) => request(app).post(`/credit-notes/cn/${action}`).set('Authorization', admin);

    it('come off the invoice once, whatever order the buttons are pressed in', async () => {
        db.invoice.seed([{ id: 'inv', companyId: CO, status: 'SENT', total: 100, balance: 100 }]);
        db.creditNote.seed([{ id: 'cn', companyId: CO, invoiceId: 'inv', status: 'DRAFT', total: 30 }]);
        expect((await act('apply')).status).toBe(409);
        expect((await act('issue')).status).toBe(200);
        expect((await act('apply')).status).toBe(200);
        expect((await act('issue')).status).toBe(409);
        expect((await act('apply')).status).toBe(400);
        expect((await act('void')).status).toBe(409);
        expect(db.creditNote.rows[0].status).toBe('APPLIED');
        expect(db.invoice.rows[0].balance).toBe(70);
    });
});

describe('customer links', () => {
    const seed = () => {
        db.customer.seed([{ id: 'c', companyId: CO, name: 'Thabo' }]);
        db.customerPortalToken.seed([{ id: 't', token: 'tok', customerId: 'c', companyId: CO, expiresAt: new Date(Date.now() + 86_400_000) }]);
        db.company.seed([{ id: CO, name: 'Co', settings: {} }]);
        const statuses = ['DRAFT', 'VOID', 'SENT', 'PAID'];
        db.invoice.seed(statuses.map((status) => ({ id: status, companyId: CO, status, total: 1, balance: 1, publicToken: `pay-${status}`, items: [] })));
        db.estimate.seed([{ id: 'eD', companyId: CO, customerId: 'c', status: 'DRAFT', total: 1, items: [] }, { id: 'eS', companyId: CO, customerId: 'c', status: 'SENT', total: 1, items: [] }]);
    };

    it('never show drafts or voided invoices', async () => {
        seed();
        const { data } = (await request(app).get('/public/portal/tok')).body;
        expect(data.invoices.map((i: any) => i.id)).toEqual(['SENT', 'PAID']);
        expect(data.estimates.map((e: any) => e.id)).toEqual(['eS']);
        const status = async (s: string) => (await request(app).get(`/public/payments/invoices/pay-${s}`)).status;
        expect([await status('DRAFT'), await status('VOID'), await status('SENT')]).toEqual([404, 404, 200]);
        expect((await request(app).get('/public/payments/invoices/pay-DRAFT/pdf')).status).toBe(404);
        const link = (id: string) => request(app).get(`/payments/invoices/${id}/pay-link`).set('Authorization', admin);
        expect((await link('DRAFT')).status).toBe(409);
        expect((await link('SENT')).status).toBe(200);
    });

    it('can be turned off by the office, but not by a technician or another company', async () => {
        seed();
        const revoke = (auth: string) => request(app).delete('/portal/customers/c/portal-links').set('Authorization', auth);
        expect((await revoke(tech)).status).toBe(403);
        expect((await revoke(authHeader({ role: 'ADMIN', companyId: 'company_2' }))).status).toBe(404);
        expect((await request(app).get('/public/portal/tok')).status).toBe(200);
        expect((await revoke(admin)).body.data).toEqual({ revoked: 1 });
        expect((await request(app).get('/public/portal/tok')).status).toBe(410);
    });
});

describe('logs', () => {
    it.each([
        ['/public/portal/abc/jobs/1?x=1', '/public/portal/[REDACTED]/jobs/1?x=1'],
        ['/public/payments/invoices/abc/pdf', '/public/payments/invoices/[REDACTED]/pdf'],
        ['/public/certificates/id.abc/pdf', '/public/certificates/[REDACTED]/pdf'],
        ['/public/track/abc', '/public/track/[REDACTED]'],
        ['https://app.test/pay/abc', 'https://app.test/pay/[REDACTED]'],
        ['/webhooks/whatsapp?hub.verify_token=abc&a=1', '/webhooks/whatsapp?hub.verify_token=[REDACTED]&a=1'],
        ['/public/payments/payfast/notify', '/public/payments/payfast/notify'],
        ['/jobs/123?page=2', '/jobs/123?page=2'],
    ])('masks %s', (url, masked) => expect(maskLinkTokens(url)).toBe(masked));

    it('drops the copies of the token in params, query and referer', () => {
        const out = maskedRequest({ url: '/public/track/abc', params: { token: 'abc' }, query: { token: 'abc' }, headers: { referer: 'https://a.test/track/abc' } });
        expect(JSON.stringify(out)).not.toContain('abc');
    });
});

describe('limits', () => {
    const limited = (...handlers: express.RequestHandler[]) => {
        const a = express();
        a.set('trust proxy', 1);
        a.use(express.json(), ...handlers, (req, res) => void res.sendStatus(req.body.ok ? 200 : 401));
        return (email: string, ip: string, ok = false) => request(a).post('/').set('X-Forwarded-For', ip).send({ email, ok });
    };

    it('counts successful password-reset requests', async () => {
        const send = limited(resetRequestLimiter);
        const codes = [];
        for (let i = 0; i < 6; i++) codes.push((await send('a@reset.test', `10.0.1.${i}`, true)).status);
        expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
    });

    it('one address guessing does not lock the owner out elsewhere', async () => {
        const send = limited(authLimiter, accountLimiter);
        for (let i = 0; i < 60; i++) await send('owner@login.test', '10.0.2.1');
        expect((await send('owner@login.test', '10.0.2.1')).status).toBe(429);
        expect((await send(' Owner@login.test', '10.0.2.2', true)).status).toBe(200);
    });
});

describe('stored files', () => {
    beforeEach(() => void Object.assign(config, { S3_ENDPOINT: 'https://s3.test', S3_BUCKET: 'b' }));

    it.each([
        'javascript:alert(1)',
        'https://evil.test/b/companies/company_1/a.pdf',
        'https://s3.test/b/companies/company_2/a.pdf',
        'https://s3.test/b/companies/company_1/../company_2/a.pdf',
        'https://s3.test@evil.test/b/companies/company_1/a.pdf',
        'https://s3.test/other/companies/company_1/a.pdf',
    ])('refuses %s', (url) => expect(() => assertStoredFileUrl(url, CO)).toThrow(/uploaded/));

    it('accepts our own file and drops the signature', () =>
        expect(assertStoredFileUrl('https://s3.test/b/companies/company_1/a.pdf?X-Sig=1', CO)).toBe('https://s3.test/b/companies/company_1/a.pdf'));

    it('refuses everything when storage is not set up', () => {
        Object.assign(config, { S3_BUCKET: undefined });
        expect(() => assertStoredFileUrl('https://s3.test/undefined/companies/company_1/a.pdf', CO)).toThrow();
    });
});

describe('job signatures', () => {
    it('must be a drawn image, not a link elsewhere', async () => {
        const sign = (signatureDataUrl: string) => request(app).post('/jobs/job/signatures').set('Authorization', admin).send({ signerName: 'Ann', signatureDataUrl });
        const { status } = await sign('https://evil.test/track.png');
        expect(status).toBe(400);
    });
});

describe('technicians', () => {
    const expense = (body: object, auth = tech) => request(app).post('/operations/jobs/j/expenses').set('Authorization', auth).send({ description: 'Pipe', amount: 50, ...body });

    it('log expenses only on their own jobs, with a real amount', async () => {
        db.job.seed([{ id: 'j', companyId: CO, techId: 'someone_else', vanId: null }]);
        expect((await expense({})).status).toBe(403);
        db.job.rows[0].techId = TECH;
        expect((await expense({})).status).toBe(201);
        for (const amount of [-5, 0, 'abc']) expect((await expense({ amount })).status, String(amount)).toBe(400);
        expect((await expense({ receiptUrl: 'https://evil.test/x' })).status).toBe(400);
        expect(db.expense.rows).toHaveLength(1);
    });

    it("cannot open another crew's van or log against it", async () => {
        db.van.seed([{ id: 'v', companyId: CO, name: 'Van', inventory: [] }]);
        const get = (path: string, auth = tech) => request(app).get(path).set('Authorization', auth);
        for (const path of ['/vans/v', '/vans/v/inventory']) {
            expect((await get(path)).status).toBe(403);
            expect((await get(path, admin)).status).toBe(200);
        }
        const log = await request(app).post('/vans/v/service-logs').set('Authorization', tech).send({ type: 'FUEL' });
        expect(log.status).toBe(403);
    });
});

describe('exports', () => {
    it.each([
        ['=HYPERLINK("x")', '"\'=HYPERLINK(""x"")"'],
        ['@SUM(A1)', '"\'@SUM(A1)"'],
        ['+cmd|calc', '"\'+cmd|calc"'],
        ['+27 82 555 0000', '"+27 82 555 0000"'],
        ['-12.50', '"-12.50"'],
        ['Thabo', '"Thabo"'],
    ])('write %s safely', (raw, cell) => expect(csvText(raw)).toBe(cell));

    it('cover timesheets', () => {
        const row = { user: { firstName: '=1+A1', lastName: '' }, type: 'WORK', startTime: new Date(), endTime: new Date() };
        expect(buildTimesheetCsv([row] as any, () => 'd')).toMatch(/\n'=1\+A1/);
    });
});

describe('company-wide jobs and keys', () => {
    it('the van service check only runs for the company that asked', async () => {
        const find = vi.spyOn(db.van, 'findMany');
        await request(app).post('/vans/service-alerts/run-now').set('Authorization', admin);
        expect(find.mock.calls[0][0]).toMatchObject({ where: { companyId: CO } });
        await vanServiceService.runSweep();
        expect((find.mock.calls[1][0] as any).where).toEqual({ active: true, company: { OR: expect.any(Array) } });
    });

    it('encrypts PayFast secrets, never returns them, and keeps them when left blank', async () => {
        Object.assign(config, { DATA_ENCRYPTION_KEY: 'k'.repeat(40) });
        db.company.seed([{ id: CO, name: 'Co', settings: { billing: { payFast: { merchantId: '1', merchantKey: 'old-key', passphrase: 'old-pass' } } } }]);
        const saved = () => db.company.rows[0].settings.billing.payFast;
        const patch = (payFast: object) => request(app).patch('/company/me').set('Authorization', admin).send({ settings: { billing: { payFast } } });
        const res = await patch({ merchantId: '1', merchantKey: 'new-key', passphrase: '' });
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.body)).not.toMatch(/new-key|old-pass|enc:v1/);
        expect(res.body.data.company.settings.billing.payFast).toMatchObject({ merchantKeySaved: true, passphraseSaved: true });
        expect(saved().merchantKey).toMatch(/^enc:v1:/);
        expect(openSecret(saved().merchantKey)).toBe('new-key');
        expect(openSecret(saved().passphrase)).toBe('old-pass');
        await companyService.update(CO, { name: 'Renamed' });
        expect(openSecret(saved().merchantKey)).toBe('new-key');
    });

    it('a sealed secret cannot be read with another key', () => {
        Object.assign(config, { DATA_ENCRYPTION_KEY: 'k'.repeat(40) });
        const sealed = sealSecret('x');
        Object.assign(config, { DATA_ENCRYPTION_KEY: 'z'.repeat(40) });
        expect(openSecret(sealed)).toBeNull();
    });
});

describe('booking acknowledgement', () => {
    it('is not sent in production without the bot check', async () => {
        const sms = vi.spyOn(smsService, 'sendText').mockResolvedValue(undefined as any);
        const company = { id: CO, name: 'Co', settings: { notifications: { enabled: true } } };
        const booking = { id: 'b', name: 'Thabo', phone: '0825550000', email: null, preferredDate: null, urgent: false };
        vi.stubEnv('NODE_ENV', 'production');
        await acknowledgeBooking(company, booking, 120);
        expect(sms).not.toHaveBeenCalled();
        Object.assign(config, { TURNSTILE_SECRET_KEY: 'set' });
        await acknowledgeBooking(company, booking, 120);
        expect(sms).toHaveBeenCalledTimes(1);
    });
});
