import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { config } from '../src/config/env';
import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { callsRouter } from '../src/routes/calls';
import { creditNotesRouter } from '../src/routes/creditNotes';
import { customerRouter } from '../src/routes/customers';
import { digitalFormsRouter } from '../src/routes/digitalForms';
import { documentsRouter } from '../src/routes/documents';
import { financingRouter } from '../src/routes/financing';
import { inventoryAlertsRouter } from '../src/routes/inventoryAlerts';
import { jobTemplatesRouter } from '../src/routes/jobTemplates';
import { membershipRouter } from '../src/routes/memberships';
import { messagingRouter } from '../src/routes/messaging';
import { userRouter } from '../src/routes/users';
import { vanRouter } from '../src/routes/vans';
import { warrantyClaimRouter } from '../src/routes/warrantyClaims';
import { callsService } from '../src/modules/calls/calls.service';
import { inventoryService } from '../src/modules/inventory/inventory.service';
import { inventoryAlertsService } from '../src/modules/inventory-alerts/inventory-alerts.service';
import { timeTrackingService } from '../src/modules/time-tracking/timeTracking.service';

const db = fakePrisma as any;
const Table = db.customer.constructor;
for (const name of ['membershipTier', 'propertyAsset']) db[name] ??= new Table(name);

const MINE = 'company_1';
const THEIRS = 'company_2';
const uuid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const own = { customer: uuid(1), property: uuid(1), asset: uuid(1), job: uuid(1), estimate: uuid(1), invoice: uuid(1), user: uuid(1), van: uuid(1), item: uuid(1), branch: uuid(1) };
const foreign = { customer: uuid(2), property: uuid(2), asset: uuid(2), job: uuid(2), estimate: uuid(2), invoice: uuid(2), user: uuid(2), van: uuid(2), item: uuid(2), branch: uuid(2) };
const TIER = uuid(5);
const FILES = 'https://files.test/bucket';
Object.assign(config, { S3_ENDPOINT: 'https://files.test', S3_BUCKET: 'bucket' });

const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/calls', callsRouter);
app.use('/credit-notes', creditNotesRouter);
app.use('/customers', customerRouter);
app.use('/digital-forms', digitalFormsRouter);
app.use('/documents', documentsRouter);
app.use('/financing', financingRouter);
app.use('/inventory-alerts', inventoryAlertsRouter);
app.use('/job-templates', jobTemplatesRouter);
app.use('/memberships', membershipRouter);
app.use('/messaging', messagingRouter);
app.use('/users', userRouter);
app.use('/vans', vanRouter);
app.use('/warranty-claims', warrantyClaimRouter);
app.use(errorHandler);

const send = (method: 'post' | 'patch' | 'put', path: string, body: object) =>
    request(app)[method](path).set('Authorization', authHeader({ role: 'ADMIN', companyId: MINE })).send(body);

beforeEach(() => {
    db.$reset();
    db.membershipTier.rows = [];
    db.propertyAsset.rows = [];
    for (const [ids, companyId, phone] of [[own, MINE, '0821110000'], [foreign, THEIRS, '0822220000']] as const) {
        db.company.seed([{ id: companyId, name: companyId, settings: {} }]);
        db.customer.seed([{ id: ids.customer, companyId, name: `Customer of ${companyId}`, phone }]);
        db.property.seed([{ id: ids.property, companyId, customerId: ids.customer }]);
        db.propertyAsset.seed([{ id: ids.asset, companyId, manufacturer: null }]);
        db.job.seed([{ id: ids.job, companyId, customerId: ids.customer }]);
        db.estimate.seed([{ id: ids.estimate, companyId }]);
        db.invoice.seed([{ id: ids.invoice, companyId, jobId: ids.job, status: 'SENT', total: 1000, balance: 1000 }]);
        db.user.seed([{ id: ids.user, companyId, role: 'TECHNICIAN', status: 'ACTIVE' }]);
        db.van.seed([{ id: ids.van, companyId, name: 'Van', active: true }]);
        db.inventoryItem.seed([{ id: ids.item, companyId, name: 'Pipe', quantity: 1 }]);
        db.branch.seed([{ id: ids.branch, companyId }]);
    }
    db.membershipTier.seed([{ id: TIER, companyId: MINE, active: true, interval: 'MONTHLY' }]);
    db.financingOption.seed([{ id: TIER, companyId: MINE, active: true, interestRate: 0, termMonths: 12 }]);
    db.jobTemplate.seed([{ id: 'tpl', companyId: MINE, name: 'Geyser', defaultLineItems: [] }]);
    db.digitalFormTemplate.seed([{ id: TIER, companyId: MINE, name: 'Form', active: true, isActive: true, schema: { fields: [] } }]);
});

describe('the company always comes from the session, never the body', () => {
    it('POST /calls', async () => {
        const res = await send('post', '/calls', {
            companyId: THEIRS, userId: foreign.user, direction: 'INBOUND', fromNumber: '0822220000', toNumber: '0100000000',
        });
        expect(res.status).toBe(201);
        expect(res.body.data.customer).toBeNull();
        expect(db.callLog.rows[0]).toMatchObject({ companyId: MINE, userId: 'user_test' });
    });

    it('POST /customers/:id/properties', async () => {
        const res = await send('post', `/customers/${own.customer}/properties`, {
            companyId: THEIRS, addressLine1: '1 Main', city: 'Cape Town', state: 'WC', zip: '8001', jobs: { connect: [{ id: foreign.job }] },
        });
        expect(res.status).toBe(201);
        expect(res.body.data.property.companyId).toBe(MINE);
        expect(db.property.rows.at(-1)).not.toHaveProperty('jobs');
    });

    it('POST /inventory-alerts/targets', async () => {
        const res = await send('post', '/inventory-alerts/targets', {
            companyId: THEIRS, vanId: own.van, inventoryItemId: own.item, parLevel: 4,
        });
        expect(res.status).toBe(201);
        expect(db.vanInventoryTarget.rows[0]).toMatchObject({ companyId: MINE, parLevel: 4 });
    });
});

type Ids = typeof own;
type Case = { name: string; table: string; path: string; method?: 'post' | 'patch' | 'put'; body: (ids: Ids) => Record<string, unknown>; links: Array<[field: string, id: keyof Ids]> };

const cases: Case[] = [
    { name: 'membership', table: 'membership', path: '/memberships', body: (i) => ({ customerId: i.customer, tierId: TIER, startDate: '2026-12-01' }), links: [['customerId', 'customer']] },
    { name: 'financing application', table: 'financingApplication', path: '/financing/applications', body: (i) => ({ customerId: i.customer, estimateId: i.estimate, jobId: i.job, financingOptionId: TIER, amount: 100 }), links: [['customerId', 'customer'], ['estimateId', 'estimate'], ['jobId', 'job']] },
    { name: 'job from template', table: 'job', path: '/job-templates/tpl/apply', body: (i) => ({ customerId: i.customer, propertyId: i.property, techId: i.user, vanId: i.van }), links: [['customerId', 'customer'], ['propertyId', 'property'], ['techId', 'user'], ['vanId', 'van']] },
    { name: 'credit note', table: 'creditNote', path: '/credit-notes', body: (i) => ({ customerId: i.customer, invoiceId: i.invoice, items: [{ name: 'x', quantity: 1, unitPrice: 1 }] }), links: [['customerId', 'customer'], ['invoiceId', 'invoice']] },
    { name: 'message', table: 'smsThread', path: '/messaging/send', body: (i) => ({ phone: '0821110000', body: 'Hi', customerId: i.customer, jobId: i.job }), links: [['customerId', 'customer'], ['jobId', 'job']] },
    { name: 'stock target', table: 'vanInventoryTarget', path: '/inventory-alerts/targets', body: (i) => ({ vanId: i.van, inventoryItemId: i.item, parLevel: 3 }), links: [['vanId', 'van'], ['inventoryItemId', 'item']] },
    { name: 'warranty claim', table: 'warrantyClaim', path: '/warranty-claims', body: (i) => ({ propertyAssetId: i.asset, jobId: i.job, issueDescription: 'Leaks' }), links: [['propertyAssetId', 'asset'], ['jobId', 'job']] },
    { name: 'form submission', table: 'digitalFormSubmission', path: '/digital-forms/submissions', body: (i) => ({ templateId: TIER, propertyAssetId: i.asset, data: {} }), links: [['propertyAssetId', 'asset']] },
    ...(['CUSTOMER', 'PROPERTY', 'JOB', 'ASSET', 'ESTIMATE', 'INVOICE'] as const).map((entityType): Case => {
        const key = entityType.toLowerCase() as keyof Ids;
        return { name: `document on ${entityType}`, table: 'documentFile', path: '/documents', body: (i) => ({ entityType, entityId: i[key], name: 'a.pdf', url: `${FILES}/companies/${MINE}/a.pdf` }), links: [['entityId', key]] };
    }),
];

describe.each(cases)("another company's ids: $name", ({ table, path, body, links }) => {
    it('accepts our own records', async () => {
        const before = db[table].rows.length;
        const res = await send('post', path, body(own));
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        expect(db[table].rows.length).toBe(before + 1);
    });

    it.each(links)('refuses a foreign %s', async (field, key) => {
        const before = db[table].rows.length;
        const res = await send('post', path, { ...body(own), [field]: foreign[key] });
        expect(res.status).toBe(404);
        expect(db[table].rows.length).toBe(before);
    });
});

describe('other links', () => {
    it("never overwrites another company's par level", async () => {
        db.vanInventoryTarget.seed([{ id: 't', companyId: THEIRS, vanId: foreign.van, inventoryItemId: foreign.item, parLevel: 5 }]);
        const res = await send('post', '/inventory-alerts/targets', { vanId: foreign.van, inventoryItemId: foreign.item, parLevel: 999 });
        expect(res.status).toBe(404);
        expect(db.vanInventoryTarget.rows[0].parLevel).toBe(5);
    });

    it("does not alert on another company's stock", async () => {
        db.vanInventoryTarget.seed([{ id: 't', companyId: MINE, vanId: own.van, van: { name: 'Van' }, inventoryItemId: foreign.item, parLevel: 5, active: true }]);
        expect((await inventoryAlertsService.runSweep()).created).toBe(0);
    });

    it('leaves a template job unscheduled when the date is null', async () => {
        const res = await send('post', '/job-templates/tpl/apply', { customerId: own.customer, propertyId: own.property, scheduledStart: null });
        expect(res.status).toBe(201);
        expect(db.job.rows.at(-1).scheduledStart).toBeUndefined();
    });

    it('refuses a property that belongs to a different customer of ours', async () => {
        db.customer.seed([{ id: uuid(3), companyId: MINE, name: 'Other' }]);
        const res = await send('post', '/job-templates/tpl/apply', { customerId: uuid(3), propertyId: own.property });
        expect(res.status).toBe(404);
    });

    it('refuses foreign links on stock items, time entries, people and vans', async () => {
        await expect(inventoryService.create(MINE, { name: 'Tap', quantity: 1, vanId: foreign.van })).rejects.toThrow('Van not found');
        await expect(timeTrackingService.startEntry(MINE, own.user, { type: 'WRENCH', jobId: foreign.job })).rejects.toThrow('Job not found');
        const invite = { email: 'new@example.test', password: 'Passw0rdOk', firstName: 'N', lastName: 'P', role: 'TECHNICIAN' };
        expect((await send('post', '/users', { ...invite, branchId: foreign.branch })).status).toBe(404);
        expect((await send('patch', `/users/${own.user}`, { branchId: foreign.branch })).status).toBe(404);
        expect(db.user.rows.find((u: any) => u.id === own.user).branchId).toBeUndefined();
        expect((await send('patch', `/vans/${own.van}`, { branchId: foreign.branch })).status).toBe(404);
    });
});

describe('assertOwned', () => {
    it('refuses a filter object in place of an id', async () => {
        const res = await send('post', '/credit-notes', { customerId: own.customer, invoiceId: { not: '' }, items: [{ name: 'x', quantity: 1, unitPrice: 1 }] });
        expect(res.status).toBe(400);
    });

    it('still accepts our own branch and van', async () => {
        expect((await send('patch', `/vans/${own.van}`, { branchId: own.branch })).status).toBe(200);
        expect((await send('patch', `/users/${own.user}`, { branchId: own.branch })).status).toBe(200);
        await expect(inventoryService.create(MINE, { name: 'Tap', quantity: 1, vanId: own.van })).resolves.toMatchObject({ vanId: own.van });
    });
});

describe('matching a call to a customer', () => {
    const log = (fromNumber: string) => callsService.log({ companyId: MINE, direction: 'INBOUND', fromNumber, toNumber: '1' });

    it('matches a full number', async () => {
        expect((await log('+27821110000')).customer).toEqual({ id: own.customer, name: `Customer of ${MINE}` });
    });

    it.each(['', '82', 'anonymous'])('never matches %j', async (from) => {
        expect((await log(from)).customer).toBeNull();
    });
});
