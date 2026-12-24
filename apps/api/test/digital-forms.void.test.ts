import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});
vi.mock('../src/services/notifications/notification.service', () => ({
    notificationService: { notifyCustomer: vi.fn(), notifyUser: vi.fn(async () => {}), notifyStaff: vi.fn(), notify: vi.fn() },
}));

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';
import { buildCertificateModel, loadCertificateSource, renderCertificatePdf } from '../src/modules/digital-forms/coc-pdf.service';
import { getJobCertificates } from '../src/modules/digital-forms/coc-delivery.service';
import { getMissingRequiredForms } from '../src/modules/digital-forms/digital-forms.service';
import { notificationService } from '../src/services/notifications/notification.service';

const app = buildTestApp();
const COMPANY = 'company_1';
const TECH = 'tech_1';
const JOB = '11111111-1111-1111-1111-111111111111';
const COC = '33333333-3333-3333-3333-333333333333';
const office = authHeader({ role: 'OFFICE', companyId: COMPANY, userId: 'office_1' });
const tech = authHeader({ role: 'TECHNICIAN', companyId: COMPANY, userId: TECH });

const schema = {
    requiresCoc: true,
    requiredForCompletion: true,
    fields: [
        { key: 'number', label: 'Certificate number', type: 'text', role: 'certificateNumber' },
        { key: 'size', label: 'Geyser size', type: 'text' },
        { key: 'signed', label: 'Signature', type: 'signature' },
    ],
};
const wrong = { number: 'COC-1', size: '100 l', signed: 'data:image/png;base64,AAAA' };

const voidIt = (auth = office, body: Record<string, unknown> = { reason: 'Wrong geyser size' }) =>
    request(app).post('/digital-forms/submissions/sub_1/void').set('Authorization', auth).send(body);
const jobForms = async () =>
    (await request(app).get(`/digital-forms/jobs/${JOB}/forms`).set('Authorization', tech)).body.data;
const submit = (data: Record<string, unknown>) =>
    request(app).post('/digital-forms/submissions').set('Authorization', tech).send({ templateId: COC, jobId: JOB, data });

beforeEach(() => {
    fakePrisma.$reset();
    vi.clearAllMocks();
    const template = { id: COC, companyId: COMPANY, name: 'Plumbing CoC', active: true, schema };
    fakePrisma.company.seed([{ id: COMPANY, name: 'Mthembu Plumbing', settings: {} }]);
    fakePrisma.customer.seed([{ id: 'cust_1', companyId: COMPANY, name: 'Thandi', email: 'thandi@example.test' }]);
    fakePrisma.user.seed([{ id: TECH, companyId: COMPANY, firstName: 'Sipho', status: 'ACTIVE', permissions: { canIssueCoC: true } }]);
    fakePrisma.job.seed([{ id: JOB, companyId: COMPANY, customerId: 'cust_1', techId: TECH, vanId: null, status: 'COMPLETED', title: 'Geyser' }]);
    fakePrisma.digitalFormTemplate.seed([template]);
    fakePrisma.digitalFormSubmission.seed([
        { id: 'sub_1', companyId: COMPANY, jobId: JOB, customerId: 'cust_1', templateId: COC, userId: TECH, data: wrong, createdAt: new Date(), template },
    ]);
});

describe('voiding a wrong certificate', () => {
    it('needs an office role, a reason and the right company', async () => {
        expect((await voidIt(tech)).status).toBe(403);
        expect((await voidIt(office, {})).status).toBe(400);
        expect((await voidIt(authHeader({ role: 'OFFICE', companyId: 'company_2', userId: 'o2' }))).status).toBe(404);
        expect(fakePrisma.digitalFormSubmission.rows[0].voidedAt ?? null).toBeNull();
    });

    it('withdraws it everywhere it counted as valid', async () => {
        expect(await getMissingRequiredForms(COMPANY, JOB)).toEqual([]);
        expect(await getJobCertificates(JOB, COMPANY)).toHaveLength(1);

        const res = await voidIt();
        expect(res.status).toBe(200);
        expect(res.body.data.submission).toMatchObject({ voidReason: 'Wrong geyser size' });

        expect(await getMissingRequiredForms(COMPANY, JOB)).toEqual(['Plumbing CoC']);
        expect(await getJobCertificates(JOB, COMPANY)).toEqual([]);
        const send = await request(app).post('/digital-forms/submissions/sub_1/send').set('Authorization', office).send({});
        expect(send.status).toBe(409);
        expect((await voidIt()).status).toBe(409);
        expect(notificationService.notifyUser).toHaveBeenCalledTimes(1);
        expect(fakePrisma.auditLog.rows.map((r: any) => r.action)).toEqual(['FORM_VOIDED']);
    });

    it('lets the technician issue a corrected one that names what it replaces', async () => {
        await voidIt();
        const before = await jobForms();
        expect(before.submissions).toEqual([]);
        expect(before.voided).toEqual([
            { templateId: COC, reason: 'Wrong geyser size', answers: { number: 'COC-1', size: '100 l' } },
        ]);

        const res = await submit({ ...wrong, number: 'COC-2', size: '150 l' });
        expect(res.status).toBe(201);
        const after = await jobForms();
        expect(after.voided).toEqual([]);
        expect(after.submissions).toHaveLength(1);

        const { source } = await loadCertificateSource(res.body.data.submission.id, COMPANY);
        const model = buildCertificateModel(source, new Map());
        expect(model.voided).toBeNull();
        expect(model.replaces).toContain('COC-1');
    });

    it('marks the old document VOID with the reason', async () => {
        await voidIt();
        const { source } = await loadCertificateSource('sub_1', COMPANY);
        const model = buildCertificateModel(source, new Map());
        expect(model.voided?.reason).toBe('Wrong geyser size');
        expect((await renderCertificatePdf(model)).subarray(0, 4).toString()).toBe('%PDF');
    });
});
