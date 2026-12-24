import { inflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { buildTestApp, authHeader } from './helpers/app';
import { COC_LIBRARY } from '../src/modules/digital-forms/coc-library';
import { buildCertificateModel, loadCertificateSource, pdfText, renderCertificatePdf } from '../src/modules/digital-forms/coc-pdf.service';

const app = buildTestApp();
const COMPANY = 'company_1';
const TECH = 'user_test';
const JOB = '11111111-1111-1111-1111-111111111111';
const TPL = '44444444-4444-4444-4444-444444444444';
const OWN = '55555555-5555-5555-5555-555555555555';

/** The built-in template as companies stored it before it had limits, cut down to the fields under test. */
const KEEP = ['db_main_switch_rating', 'test_results', 'test_date', 'work_description'];
const storedSchema = JSON.parse(
    JSON.stringify({
        requiresCoc: true,
        kind: 'record',
        fields: COC_LIBRARY[0].schema.fields.filter((f) => KEEP.includes(f.key ?? '')),
    }),
    (key, value) => (['min', 'max', 'noFuture'].includes(key) ? undefined : value),
);

const answers = (over: Record<string, unknown> = {}) => ({
    db_main_switch_rating: '63',
    work_description: 'New DB board',
    test_date: '2027-01-12',
    test_results: [{ circuit_no: '1', earth_continuity: '0,2', result: 'pass' }],
    ...over,
});

const submit = (data: Record<string, unknown>, templateId = TPL) =>
    request(app)
        .post('/digital-forms/submissions')
        .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }))
        .send({ templateId, jobId: JOB, data });

beforeEach(() => {
    fakePrisma.$reset();
    vi.useFakeTimers({ toFake: ['Date'] });
    // 00:30 on the 12th in South Africa, still the 11th in UTC.
    vi.setSystemTime(new Date('2027-01-11T22:30:00Z'));
    fakePrisma.company.seed([
        {
            id: COMPANY, name: 'Naidoo Electrical',
            settings: { contact: { phone: '021 555 0100', address: '4 Voortrekker Rd, Bellville' }, billing: { taxNumber: '4123456789' } },
        },
    ]);
    fakePrisma.job.seed([{ id: JOB, companyId: COMPANY, techId: TECH, vanId: null, status: 'ON_SITE', title: 'DB board', customerId: 'c1' }]);
    fakePrisma.digitalFormTemplate.seed([{ id: TPL, companyId: COMPANY, name: 'Electrical CoC', active: true, schema: storedSchema }]);
    fakePrisma.user.seed([{ id: TECH, companyId: COMPANY, firstName: 'Sipho', lastName: 'Dlamini', permissions: { canIssueCoC: true } }]);
});
afterEach(() => vi.useRealTimers());

describe('limits on certificate answers', () => {
    it('refuses a test date after today and accepts today, by the company clock', async () => {
        const future = await submit(answers({ test_date: '2027-01-13' }));
        expect(future.status).toBe(400);
        expect(future.body.message).toBe(`"Date of test" can't be in the future`);
        expect((await submit(answers())).status).toBe(201);
    });

    it('refuses negative ratings and measurements, zero is fine', async () => {
        const res = await submit(answers({
            db_main_switch_rating: '-100',
            test_results: [{ circuit_no: '1', earth_continuity: '-0,2', result: 'pass' }],
        }));
        expect(res.status).toBe(400);
        expect(res.body.message).toContain(`"Main switch rating" can't be less than 0`);
        expect(res.body.message).toContain(`row 1: "Earth continuity" can't be less than 0`);
        expect((await submit(answers({ db_main_switch_rating: 0 }))).status).toBe(201);
    });

    it('sends the limits to the phone for a template stored without them', async () => {
        const res = await request(app)
            .get(`/digital-forms/jobs/${JOB}/forms`)
            .set('Authorization', authHeader({ role: 'TECHNICIAN', userId: TECH }));
        const fields = res.body.data.templates[0].schema.fields as Array<Record<string, any>>;
        const field = (key: string) => fields.find((f) => f.key === key)!;
        expect(field('test_date').noFuture).toBe(true);
        expect(field('db_main_switch_rating').min).toBe(0);
        expect(field('test_results').columns.find((c: any) => c.key === 'earth_continuity').min).toBe(0);
    });

    it("leaves a company's own form alone", async () => {
        const own = { fields: [{ key: 'test_date', type: 'date', label: 'Next visit' }] };
    fakePrisma.digitalFormTemplate.seed([{ id: OWN, companyId: COMPANY, name: 'Visit', active: true, schema: own }]);
        expect((await submit({ test_date: '2027-03-01' }, OWN)).status).toBe(201);
    });
});

describe('certificate PDF', () => {
    const model = async (over: Record<string, unknown> = {}) => {
        const res = await submit(answers(over));
        const { source } = await loadCertificateSource(res.body.data.submission.id, COMPANY);
        return buildCertificateModel(source, new Map());
    };

    it("shows the contractor's address and VAT number, and the test date beside the submission date", async () => {
        const m = await model({ test_date: '2027-01-09' });
        expect(m.company.lines).toContain('4 Voortrekker Rd, Bellville');
        expect(m.company.lines).toContain('VAT no: 4123456789');
        expect(m.details.find((d) => d.label === 'Date of test')?.value).toMatch(/9|09/);
        expect(m.details.some((d) => d.label === 'Submitted')).toBe(true);
    });

    it('prints comparison signs the built-in fonts lack', () => {
        expect(pdfText('≤ 0.2 Ω, ≥ 1 MΩ')).toBe('<= 0.2 ohm, >= 1 Mohm');
    });

    it('starts a long description on the first page', async () => {
        const m = await model({ work_description: 'Replaced the board and tested every circuit. '.repeat(75) });
        const pdf = (await renderCertificatePdf(m)).toString('latin1');
        const pages = [...pdf.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)]
            .map((s) => { try { return inflateSync(Buffer.from(s[1], 'latin1')).toString('latin1'); } catch { return ''; } })
            .filter((s) => s.includes('BT'));
        const linesOnFirstPage = pages[0].match(/TJ/g)?.length ?? 0;
        expect(linesOnFirstPage).toBeGreaterThan(40);
    });
});
