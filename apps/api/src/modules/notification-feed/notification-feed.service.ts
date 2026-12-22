import { z } from 'zod';
import { prisma } from '@fieldio/database';
import { hideAmounts } from '../../utils/hide-amounts';

const listQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
});

export const markReadSchema = z.union([
    z.object({ all: z.literal(true) }),
    z.object({ ids: z.array(z.string().min(1)).min(1).max(200) }),
]);

export const notificationFeedService = {
    /** The caller's own stored notifications: unread first, then the latest read ones. */
    list: async (companyId: string, userId: string, rawQuery: unknown, fieldView = false) => {
        const { limit } = listQuerySchema.parse(rawQuery);
        const [unread, unreadCount] = await Promise.all([
            prisma.notification.findMany({
                where: { companyId, userId, readAt: null },
                orderBy: { createdAt: 'desc' },
                take: limit,
            }),
            prisma.notification.count({ where: { companyId, userId, readAt: null } }),
        ]);
        const recentRead = unread.length < limit
            ? await prisma.notification.findMany({
                where: { companyId, userId, readAt: { not: null } },
                orderBy: { createdAt: 'desc' },
                take: Math.min(10, limit - unread.length),
            })
            : [];
        const notifications = [...unread, ...recentRead];
        return {
            notifications: fieldView ? notifications.map((n) => ({ ...n, message: hideAmounts(n.message) })) : notifications,
            unreadCount,
        };
    },

    /** Marks the caller's notifications read; ids that are not theirs are ignored. */
    markRead: async (companyId: string, userId: string, rawBody: unknown) => {
        const body = markReadSchema.parse(rawBody);
        const result = await prisma.notification.updateMany({
            where: { companyId, userId, readAt: null, ...('ids' in body ? { id: { in: body.ids } } : {}) },
            data: { readAt: new Date() },
        });
        return { updated: result.count };
    },
};
