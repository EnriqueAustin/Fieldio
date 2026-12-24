import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';

vi.mock('@fieldio/database', async () => {
    const { fakePrisma } = await import('./helpers/db');
    return { prisma: fakePrisma };
});

import { notificationFeedService } from '../src/modules/notification-feed/notification-feed.service';
import { fakePrisma } from './helpers/db';
import { authHeader } from './helpers/app';
import { deserializeUser } from '../src/middleware/auth';
import { errorHandler } from '../src/middleware/error';
import { notificationFeedRouter } from '../src/routes/notificationFeed';

const app: Express = express();
app.use(express.json());
app.use(deserializeUser);
app.use('/notifications', notificationFeedRouter);
app.use(errorHandler);

const COMPANY = 'company_1';
const me = () => authHeader({ role: 'OFFICE', userId: 'office_1', companyId: COMPANY });

const row = (id: string, over: Record<string, unknown> = {}) => ({
    id, companyId: COMPANY, userId: 'office_1', type: 'ALERT', title: `T ${id}`, message: 'm',
    readAt: null, createdAt: new Date('2026-12-19T20:00:00Z'), ...over,
});

beforeEach(() => {
    fakePrisma.$reset();
    fakePrisma.notification.seed([
        row('n1'),
        row('n2', { readAt: new Date('2026-12-19T21:00:00Z') }),
        row('n3', { userId: 'someone_else' }),
        row('n4', { companyId: 'company_2' }),
    ]);
});

describe('stored notification feed', () => {
    it('lists only the caller\'s own notifications with an unread count', async () => {
        const res = await request(app).get('/notifications').set('Authorization', me());
        expect(res.status).toBe(200);
        expect(res.body.data.unreadCount).toBe(1);
        expect(res.body.data.notifications.map((n: { id: string }) => n.id)).toEqual(['n1', 'n2']);
    });

    it('shows quote amounts in the office view but not in the field view', async () => {
        const text = (amount: string) => `Mrs Naidoo approved quote Q-12${amount}, signed by Mrs Naidoo.`;
        fakePrisma.$reset();
        fakePrisma.notification.seed([row('n1', { message: text(' (R 4\u00a0500,00)') })]);
        const messageFor = async (role: 'OFFICE' | 'TECHNICIAN') =>
            (await request(app).get('/notifications').set('Authorization', authHeader({ role, userId: 'office_1', companyId: COMPANY })))
                .body.data.notifications[0].message;
        expect(await messageFor('OFFICE')).toContain('500,00');
        expect(await messageFor('TECHNICIAN')).toBe(text(''));
    });

    it('requires a signed-in user', async () => {
        const res = await request(app).get('/notifications');
        expect(res.status).toBe(401);
    });

    it('marks given ids read, ignoring ones that belong to someone else', async () => {
        const res = await request(app).post('/notifications/read').set('Authorization', me()).send({ ids: ['n1', 'n3'] });
        expect(res.status).toBe(200);
        expect(res.body.data.updated).toBe(1);
        expect(fakePrisma.notification.rows.find((r: { id: string }) => r.id === 'n1').readAt).toBeInstanceOf(Date);
        expect(fakePrisma.notification.rows.find((r: { id: string }) => r.id === 'n3').readAt).toBeNull();
    });

    it('marks everything of the caller\'s read with all:true, never another user\'s', async () => {
        await request(app).post('/notifications/read').set('Authorization', me()).send({ all: true });
        const unread = fakePrisma.notification.rows.filter((r: { readAt: Date | null }) => r.readAt === null);
        expect(unread.map((r: { id: string }) => r.id).sort()).toEqual(['n3', 'n4']);
    });

    it('rejects an empty body', async () => {
        const res = await request(app).post('/notifications/read').set('Authorization', me()).send({});
        expect(res.status).toBe(400);
    });
});

describe('the page an alert opens', () => {
    it('is stored with the alert and returned in the feed', async () => {
        const { notificationService } = await import('../src/services/notifications/notification.service');
        fakePrisma.$reset();
        fakePrisma.user.seed([{ id: 'office_1', companyId: 'company_1', role: 'OFFICE', status: 'ACTIVE' }]);
        await notificationService.notifyStaff('company_1', 'New web booking', 'Mrs Naidoo asked for a visit.', '/bookings');

        const { notifications } = await notificationFeedService.list('company_1', 'office_1', {});
        expect(notifications[0]).toMatchObject({ title: 'New web booking', url: '/bookings' });
    });
});
