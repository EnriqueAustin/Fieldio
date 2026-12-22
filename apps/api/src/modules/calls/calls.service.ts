import { prisma } from '@fieldio/database';
import { socketService } from '../../services/socket.service';

const last9 = (p: string) => p.replace(/[^0-9]/g, '').slice(-9);

/** Needs a full number: a short or withheld one would match unrelated customers. */
const findCustomerByPhone = async (companyId: string, phone?: string | null) => {
    const tail = last9(phone ?? '');
    if (tail.length < 9) return null;
    return prisma.customer.findFirst({
        where: { companyId, phone: { contains: tail } },
        select: { id: true, name: true, phone: true },
    });
};

const CALLBACK_WINDOW_DAYS = 14;
const UNANSWERED = ['MISSED', 'VOICEMAIL'] as const;

export const callsService = {
    list: (companyId: string, limit = 100) =>
        prisma.callLog.findMany({
            where: { companyId },
            include: { customer: { select: { id: true, name: true } }, user: { select: { id: true, firstName: true, lastName: true } } },
            orderBy: { startedAt: 'desc' },
            take: limit,
        }),

    /** Unanswered inbound calls nobody has returned yet, one row per caller (newest first). */
    callbacks: async (companyId: string, now = new Date()) => {
        const since = new Date(now.getTime() - CALLBACK_WINDOW_DAYS * 86_400_000);
        const calls = await prisma.callLog.findMany({
            where: {
                companyId,
                direction: 'INBOUND',
                status: { in: [...UNANSWERED] },
                callbackDoneAt: null,
                startedAt: { gte: since },
            },
            include: { customer: { select: { id: true, name: true } } },
            orderBy: { startedAt: 'desc' },
            take: 200,
        });
        const byCaller = new Map<string, (typeof calls)[number] & { attempts: number }>();
        for (const c of calls) {
            const key = last9(c.fromNumber) || c.fromNumber;
            const seen = byCaller.get(key);
            const attempts = (seen?.attempts ?? 0) + 1;
            const newest = !seen || new Date(c.startedAt) > new Date(seen.startedAt) ? c : seen;
            byCaller.set(key, { ...newest, attempts });
        }
        return [...byCaller.values()]
            .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
            .map((c) => ({
                id: c.id,
                fromNumber: c.fromNumber,
                status: c.status,
                startedAt: c.startedAt,
                attempts: c.attempts,
                customer: c.customer ?? null,
            }));
    },

    /** One call-back answers every open missed call from the same number. */
    markCallbackDone: async (companyId: string, id: string, userId: string, now = new Date()) => {
        const call = await prisma.callLog.findFirst({ where: { id, companyId }, select: { fromNumber: true } });
        if (!call) return null;
        const open = await prisma.callLog.findMany({
            where: { companyId, direction: 'INBOUND', status: { in: [...UNANSWERED] }, callbackDoneAt: null },
            select: { id: true, fromNumber: true },
        });
        const ids = open.filter((c) => last9(c.fromNumber) === last9(call.fromNumber)).map((c) => c.id);
        if (!ids.includes(id)) ids.push(id);
        const { count } = await prisma.callLog.updateMany({
            where: { companyId, id: { in: ids }, callbackDoneAt: null },
            data: { callbackDoneAt: now, callbackDoneById: userId },
        });
        return { cleared: count };
    },

    log: async (params: {
        companyId: string;
        direction: 'INBOUND' | 'OUTBOUND';
        fromNumber: string;
        toNumber: string;
        status?: 'COMPLETED' | 'MISSED' | 'VOICEMAIL' | 'FAILED' | 'IN_PROGRESS' | 'RINGING';
        durationSec?: number;
        recordingUrl?: string | null;
        providerId?: string | null;
        userId?: string | null;
        notes?: string;
    }) => {
        // Resolve customer by phone
        const phone = params.direction === 'INBOUND' ? params.fromNumber : params.toNumber;
        const match = await findCustomerByPhone(params.companyId, phone);
        const customer = match && { id: match.id, name: match.name };
        const call = await prisma.callLog.create({
            data: {
                companyId: params.companyId,
                direction: params.direction,
                fromNumber: params.fromNumber,
                toNumber: params.toNumber,
                status: params.status ?? 'COMPLETED',
                durationSec: params.durationSec ?? 0,
                recordingUrl: params.recordingUrl ?? undefined,
                providerId: params.providerId ?? undefined,
                userId: params.userId ?? undefined,
                customerId: customer?.id,
                notes: params.notes,
                endedAt: params.status === 'IN_PROGRESS' || params.status === 'RINGING' ? null : new Date(),
            },
        });
        return { call, customer };
    },

    /** Inbound ring screen-pop event. */
    notifyIncoming: async (companyId: string, fromNumber: string) => {
        const customer = await findCustomerByPhone(companyId, fromNumber);
        socketService.emitToCompany(companyId, 'call:incoming', {
            fromNumber,
            customer,
            at: new Date().toISOString(),
        });
        return { customer };
    },
};
