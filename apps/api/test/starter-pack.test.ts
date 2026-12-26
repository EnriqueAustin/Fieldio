import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { createTemplateSchema } from '../src/modules/job-templates/job-templates.service';
import { isRequiredForJob, readTemplateSchema } from '../src/modules/digital-forms/form-schema';
import {
    NOTIFICATION_PLACEHOLDERS,
    defaultNotificationTemplates,
    type NotificationEvent,
} from '../src/modules/notifications/notification-templates';
import { STARTER_PACKS } from '../src/modules/starter-pack/starter-packs';
import { starterPacksRouter } from '../src/routes/starterPacks';

const db = fakePrisma as any;
const CO = 'company_1';
const app = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/starter-packs', starterPacksRouter);
app.use(errorHandler);

const apply = (trade: string, role: 'ADMIN' | 'OFFICE' = 'ADMIN') =>
    request(app).post(`/starter-packs/${trade}/apply`).set('Authorization', authHeader({ role, companyId: CO }));
const typeId = (name: string) => db.jobTemplate.rows.find((t: any) => t.name === name).id;
const forms = () => db.digitalFormTemplate.rows;

beforeEach(() => {
    db.$reset();
    db.company.seed([{ id: CO, name: 'Mthembu Plumbing', settings: {} }]);
});

describe('pack content', () => {
    it.each(Object.values(STARTER_PACKS))('$name is valid and has no repeats', (pack) => {
        for (const t of pack.jobTypes) {
            createTemplateSchema.parse({ name: t.name, defaultDurationMin: t.minutes, defaultPriority: t.priority, defaultChecklist: t.checklist });
        }
        expect(new Set(pack.jobTypes.map((t) => t.name)).size).toBe(pack.jobTypes.length);
        expect(new Set(pack.priceBook.map((i) => i.name)).size).toBe(pack.priceBook.length);
        expect(pack.priceBook.every((i) => i.unitPrice > 0)).toBe(true);
        for (const [event, message] of Object.entries(pack.messages)) {
            const tags = [...message.body.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
            expect(NOTIFICATION_PLACEHOLDERS[event as NotificationEvent]).toEqual(expect.arrayContaining(tags));
        }
    });
});

describe('applying a pack', () => {
    it.each(['plumbing', 'electrical'])('%s: the booked message asks for someone to be there, and older saved wording stays', async (trade) => {
        await apply(trade);
        const templates = () => db.company.rows[0].settings.notifications.templates;
        expect(templates().JOB_BOOKED.body).toContain('make sure someone is there');

        const older = { ...templates().JOB_BOOKED, body: templates().JOB_BOOKED.body.replace('is there', 'is home') };
        templates().JOB_BOOKED = older;
        await apply(trade);
        expect(templates().JOB_BOOKED).toEqual(older);
    });

    it('sets up job types, a CoC that blocks completion of the right ones, prices and wording', async () => {
        const res = await apply('plumbing');
        expect(res.status).toBe(201);
        expect(res.body.data).toMatchObject({ jobTypesAdded: 7, cocFormAdded: true, messagesUpdated: 3 });
        expect(forms()).toHaveLength(1);
        const { schema } = forms()[0];
        expect(isRequiredForJob(schema, typeId('Geyser replacement'))).toBe(true);
        expect(isRequiredForJob(schema, typeId('Blocked drain'))).toBe(false);
        expect(isRequiredForJob(schema, null)).toBe(false);
        expect(db.priceBookItem.rows.every((i: any) => i.companyId === CO && i.costPrice === undefined)).toBe(true);
        const { templates } = db.company.rows[0].settings.notifications;
        expect(templates.JOB_BOOKED.body).toContain('your plumber');
        expect(templates.INVOICE_SENT).toEqual(defaultNotificationTemplates.INVOICE_SENT);
    });

    it('adds nothing the second time', async () => {
        await apply('electrical');
        const before = [db.jobTemplate.rows.length, db.priceBookItem.rows.length, forms().length];
        const again = await apply('electrical');
        expect(again.body.data).toEqual({ trade: 'electrical', jobTypesAdded: 0, cocFormAdded: false, priceItemsAdded: 0, messagesUpdated: 0 });
        expect([db.jobTemplate.rows.length, db.priceBookItem.rows.length, forms().length]).toEqual(before);
    });

    it('takes both trades, each with its own CoC', async () => {
        await apply('plumbing');
        await apply('electrical');
        expect(forms()).toHaveLength(2);
        const electrical = forms().find((f: any) => readTemplateSchema(f.schema).libraryKey === 'electrical-coc-record');
        expect(isRequiredForJob(electrical.schema, typeId('DB board replacement or upgrade'))).toBe(true);
        expect(isRequiredForJob(electrical.schema, typeId('Geyser replacement'))).toBe(false);
        expect(db.priceBookItem.rows.filter((i: any) => i.name === 'Call-out fee')).toHaveLength(1);
    });

    it('never touches the company’s own job types, prices or wording', async () => {
        db.jobTemplate.seed([{ id: 'own', companyId: CO, name: 'geyser REPLACEMENT', defaultDurationMin: 99 }]);
        db.priceBookItem.seed([{ id: 'p', companyId: CO, name: 'Call-out fee', unitPrice: 1 }]);
        db.company.rows[0].settings = {
            notifications: { enabled: true, templates: { TECH_EN_ROUTE: { enabled: true, channel: 'SMS', subject: '', body: 'Ours' }, JOB_BOOKED: { ...defaultNotificationTemplates.JOB_BOOKED, enabled: false } } },
        };
        await apply('plumbing');
        expect(db.jobTemplate.rows.filter((t: any) => /geyser replacement/i.test(t.name))).toHaveLength(1);
        expect(db.priceBookItem.rows.find((i: any) => i.name === 'Call-out fee').unitPrice).toBe(1);
        const { templates } = db.company.rows[0].settings.notifications;
        expect(templates.TECH_EN_ROUTE.body).toBe('Ours');
        expect(templates.JOB_BOOKED).toMatchObject({ enabled: false, body: defaultNotificationTemplates.JOB_BOOKED.body });
    });

    it('leaves a CoC form alone when it is already required on every job', async () => {
        const schema = { libraryKey: 'plumbing-geyser-coc-record', requiresCoc: true, requiredForCompletion: true, fields: [] };
        db.digitalFormTemplate.seed([{ id: 'f', companyId: CO, name: 'CoC', active: true, schema }]);
        await apply('plumbing');
        expect(forms()).toHaveLength(1);
        expect(forms()[0].schema).toEqual(schema);
    });

    it('is for the owner only, and only for the trades we have', async () => {
        expect((await apply('plumbing', 'OFFICE')).status).toBe(403);
        expect((await apply('roofing')).status).toBe(400);
        expect(db.jobTemplate.rows).toHaveLength(0);
    });
});
