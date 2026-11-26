import { Router, type Request, type Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { prisma } from '@fieldio/database';
import { requireUser, restrictTo } from '../middleware/auth';
import { AppError } from '../middleware/error';
import { catchAsync } from '../utils/catchAsync';

/**
 * Leave / unavailability. The office books it; while it lasts the person can't
 * be assigned work (see assertNoScheduleConflict) and dispatch sees "On leave".
 * Technicians may read their own leave only.
 */
export const timeOffRouter = Router();
timeOffRouter.use(requireUser);

const MANAGE = ['ADMIN', 'OFFICE', 'DISPATCHER'] as const;
const READ_ALL = ['ADMIN', 'OFFICE', 'DISPATCHER', 'CSR', 'ACCOUNTANT'];
const MAX_SPAN_MS = 366 * 86_400_000;

const createSchema = z
    .object({
        userId: z.string().min(1).max(64),
        start: z.string().datetime(),
        end: z.string().datetime(),
        reason: z.string().trim().max(200).optional(),
    })
    .refine((v) => new Date(v.end) > new Date(v.start), { message: 'End must be after start', path: ['end'] })
    .refine((v) => new Date(v.end).getTime() - new Date(v.start).getTime() <= MAX_SPAN_MS, {
        message: 'Leave can be at most a year at a time',
        path: ['end'],
    });

const BOOKED = ['ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'PAUSED'] as const;

timeOffRouter.get(
    '/',
    catchAsync(async (req: Request, res: Response) => {
        const { companyId, role, userId: me } = req.user!;
        const from = typeof req.query.from === 'string' ? new Date(req.query.from) : new Date(Date.now() - 30 * 86_400_000);
        const to = typeof req.query.to === 'string' ? new Date(req.query.to) : new Date(Date.now() + 365 * 86_400_000);
        if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
            throw new AppError('Invalid date range', StatusCodes.BAD_REQUEST);
        }
        const requested = typeof req.query.userId === 'string' ? req.query.userId : undefined;
        // Everyone else only ever sees their own leave.
        const userId = READ_ALL.includes(role) ? requested : me;
        const items = await prisma.timeOff.findMany({
            where: { companyId, ...(userId ? { userId } : {}), start: { lt: to }, end: { gt: from } },
            orderBy: { start: 'asc' },
            select: {
                id: true,
                userId: true,
                start: true,
                end: true,
                reason: true,
                user: { select: { firstName: true, lastName: true, email: true } },
            },
        });
        res.status(StatusCodes.OK).json({ status: 'success', data: { items } });
    }),
);

timeOffRouter.post(
    '/',
    restrictTo(...MANAGE),
    catchAsync(async (req: Request, res: Response) => {
        const { companyId, userId: createdById } = req.user!;
        const input = createSchema.parse(req.body);
        const person = await prisma.user.findFirst({ where: { id: input.userId, companyId }, select: { id: true } });
        if (!person) throw new AppError('Person not found', StatusCodes.NOT_FOUND);
        const start = new Date(input.start);
        const end = new Date(input.end);

        const item = await prisma.timeOff.create({
            data: { companyId, userId: input.userId, start, end, reason: input.reason || null, createdById },
        });
        // Work already booked for them in the window needs a new owner; tell the
        // office rather than silently leaving it.
        const clashing = await prisma.job.findMany({
            where: {
                companyId,
                deletedAt: null,
                techId: input.userId,
                status: { in: [...BOOKED] },
                scheduledStart: { lt: end },
                OR: [{ scheduledEnd: { gt: start } }, { scheduledEnd: null, scheduledStart: { gte: start } }],
            },
            select: { id: true, title: true, scheduledStart: true },
            orderBy: { scheduledStart: 'asc' },
            take: 20,
        });
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { item, clashingJobs: clashing } });
    }),
);

timeOffRouter.delete(
    '/:id',
    restrictTo(...MANAGE),
    catchAsync(async (req: Request, res: Response) => {
        const { companyId } = req.user!;
        const deleted = await prisma.timeOff.deleteMany({ where: { id: req.params.id, companyId } });
        if (deleted.count === 0) throw new AppError('Leave not found', StatusCodes.NOT_FOUND);
        res.status(StatusCodes.OK).json({ status: 'success' });
    }),
);
