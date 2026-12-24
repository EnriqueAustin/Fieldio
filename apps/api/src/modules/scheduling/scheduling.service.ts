import { FIELD_STAFF } from '../../utils/field-staff';
import { personName } from '../../utils/person-name';
import { prisma } from '@fieldio/database';
import { buildGoogleMapsRouteUrl, estimateDriveMinutes, planRoute, ROUTE_ESTIMATE } from './route-planner';
import { findFreeSlots } from './free-slots';
import { durationForJob, jobDurationMin } from './job-duration';
import { sendCoalesced } from './notify-coalesce';
import { saPublicHolidayName } from '../../lib/sa-holidays';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { socketService } from '../../services/socket.service';
import { notificationService } from '../../services/notifications/notification.service';
import { config } from '../../config/env';
import { PUBLIC_USER_SELECT } from '../../utils/publicSelects';
import { logger } from '../../utils/logger';
import { formatInTimeZone, getCompanyTimezone, startOfDayInTimeZone, zonedParts } from '../../utils/timezone';
import { jobsService } from '../jobs/jobs.service';
import { crewByJob } from '../jobs/crew-clock';
import { normalizeCompanySettings } from '../company/company-settings';
import { latestFixForJob } from '../tracking/job-location';
import { estimateEtaMinutes, haversineKm, type GeoPoint } from '../../utils/eta';
import { jobPushLink, jobRemovedPushLink } from '../../utils/push-link';
import { recordCrewRemoved } from '../jobs/field-access';
import { assertNotChangedElsewhere, editBasisSchema, withFreshJob, writeJobEdit } from '../jobs/edit-conflict';
import { previousAssignees } from '../../utils/reassignment';

const createJobSchema = z.object({
    customerId: z.string().min(1),
    propertyId: z.string().min(1),
    title: z.string().min(1),
    description: z.string().optional(),
    scheduledStart: z.string().datetime().or(z.date()),
    scheduledEnd: z.string().datetime().or(z.date()),
    techId: z.string().min(1).optional().nullable(),
    vanId: z.string().min(1).optional().nullable(),
    allowOverlap: z.boolean().optional().default(false),
});

const updateJobScheduleSchema = z.object({
    // Dates must be valid ISO datetimes — a bad string is a 400, not a 500 when
    // `new Date()` later yields `Invalid Date`.
    scheduledStart: z.string().datetime().or(z.date()).optional().nullable(),
    scheduledEnd: z.string().datetime().or(z.date()).optional().nullable(),
    techId: z.string().optional().nullable(),
    vanId: z.string().optional().nullable(),
    // Book over a clash. The controller restricts this to office roles.
    allowOverlap: z.boolean().optional().default(false),
    // A moved visit is only announced when this is true; a first booking unless it is false.
    notifyCustomer: z.boolean().optional(),
});

/** Company-scoped assignee checks shared by create + reschedule. */
async function assertAssigneesInCompany(
    companyId: string,
    assignees: { techId?: string | null; vanId?: string | null },
) {
    if (assignees.techId) {
        const tech = await prisma.user.findFirst({
            where: { id: assignees.techId, companyId, ...FIELD_STAFF, status: 'ACTIVE' },
            select: { id: true },
        });
        if (!tech) throw new AppError('Technician not found', StatusCodes.NOT_FOUND);
    }
    if (assignees.vanId) {
        const van = await prisma.van.findFirst({
            where: { id: assignees.vanId, companyId, active: true },
            select: { id: true },
        });
        if (!van) throw new AppError('Van not found', StatusCodes.NOT_FOUND);
    }
}

// Recurring-generated and booking-converted jobs can have no end. Wherever a
// window matters (conflicts, the tech's week, the board) such a job occupies a
// default 60-minute slot instead of vanishing or never clashing.
const DEFAULT_SLOT_MS = 60 * 60 * 1000;
// suggestTechs scoring weights (points off a perfect 100).
const SKILL_GAP_PENALTY = 60;
const CLASH_PENALTY = 50;
const LEAVE_PENALTY = 1000;
const DISTANCE_PENALTY_PER_KM = 0.75;
const DISTANCE_CAP_KM = 40;
const WORKLOAD_PENALTY_PER_JOB = 2;
const WORKLOAD_PENALTY_CAP = 10;
/** A tech's last location ping only counts as "where they are" for this long. */
const MULTI_DAY_LOOKBACK_MS = 3 * 24 * 60 * 60_000;
const LIVE_FIX_MAX_AGE_MS = 3 * 60 * 60_000;
const SLOT_ROUNDING_MS = 15 * 60_000;
/** The public tracker never shows a fix older than this (e.g. from a previous trip). */
const TRACKER_FIX_MAX_AGE_MS = 30 * 60_000;

export type TimeWindow = { start: Date; end: Date };

/** Where a suggested technician could take the job: the job's own slot, right now, or their next free slot. */
export type SuggestedSlot = TimeWindow & { source: 'job_slot' | 'free_now' | 'next_free' };
type Scheduled = { scheduledStart: Date | null; scheduledEnd: Date | null };

const effectiveEnd = (start: Date, end: Date | null | undefined) =>
    end ?? new Date(start.getTime() + DEFAULT_SLOT_MS);

const sameInstant = (a: Date | null | undefined, b: Date | null | undefined) =>
    (a?.getTime() ?? null) === (b?.getTime() ?? null);

/**
 * Prisma pre-filter for jobs whose window overlaps [start, end): starts before
 * the range ends and (defaulted) ends after it starts — so a multi-day job that
 * straddles the range matches too, and a null-end job counts as one hour.
 */
const overlapsWindowWhere = (w: TimeWindow) => ({
    scheduledStart: { lt: w.end },
    OR: [
        { scheduledEnd: { gt: w.start } },
        { scheduledEnd: null, scheduledStart: { gt: new Date(w.start.getTime() - DEFAULT_SLOT_MS) } },
    ],
});

/** The same overlap rule applied to a loaded row (exact re-check after the pre-filter). */
const overlapsWindow = (job: Scheduled, w: TimeWindow) =>
    !!job.scheduledStart &&
    job.scheduledStart.getTime() < w.end.getTime() &&
    effectiveEnd(job.scheduledStart, job.scheduledEnd).getTime() > w.start.getTime();

// Statuses that hold a slot on someone's day. PAUSED is a multi-day job the
// crew left overnight — still theirs, still booked.
type BookedStatus = 'ASSIGNED' | 'EN_ROUTE' | 'ON_SITE' | 'PAUSED';
const BOOKED_STATUSES: BookedStatus[] = ['ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'PAUSED'];

export type ScheduleConflictKind = 'tech' | 'tech_van' | 'van' | 'van_crew';

export interface ScheduleConflict {
    jobId: string;
    title: string;
    start: Date | null;
    end: Date | null;
    /** Who holds the clashing job: the tech or the van. */
    holder: string | null;
    kind: ScheduleConflictKind;
}

/**
 * A double-booking 409 that carries the clashing jobs so the board can offer
 * "Book anyway". Leave is never overridable.
 */
export class ScheduleConflictError extends AppError {
    constructor(
        message: string,
        public readonly conflicts: ScheduleConflict[],
        public readonly canOverride: boolean,
    ) {
        super(message, StatusCodes.CONFLICT);
    }
}

const CONFLICT_MESSAGES: Record<ScheduleConflictKind, string> = {
    tech: 'Tech is already booked',
    tech_van: "Tech's van is already booked",
    van: 'Van is already booked',
    van_crew: 'A van crew member is already booked',
};

/**
 * Double-booking guard for a job's effective window. A tech is busy when they
 * hold a direct job or a van they crew is booked; a van is busy when it holds a
 * job or one of its crew holds a direct job — the same rule suggestTechs scores.
 * `allowOverlap` lets an office override book over a clash; leave still blocks.
 * `onOverride` receives the clashes that were booked over.
 */
export async function assertNoScheduleConflict(
    companyId: string,
    jobId: string | null, // null for a job not created yet
    w: TimeWindow,
    assignees: { techId: string | null; vanId: string | null },
    opts: { allowOverlap?: boolean; onOverride?: (conflicts: ScheduleConflict[]) => void } = {},
): Promise<void> {
    const { techId, vanId } = assignees;
    if (!techId && !vanId) return;

    // Someone on leave can't be given work in that window. (A van job is not
    // blocked by one crew member's leave; the rest of the crew can still go.)
    if (techId) {
        const leave = await prisma.timeOff.findFirst({
            where: { companyId, userId: techId, start: { lt: w.end }, end: { gt: w.start } },
            select: { start: true, end: true, reason: true },
        });
        if (leave) {
            const until = leave.end.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', timeZone: 'Africa/Johannesburg' });
            throw new ScheduleConflictError(
                `Tech is on leave${leave.reason ? ` (${leave.reason})` : ''} until ${until}`,
                [],
                false,
            );
        }
    }

    const [techVans, vanCrew] = await Promise.all([
        techId
            ? prisma.vanMember.findMany({
                where: { userId: techId, van: { companyId, active: true } },
                select: { vanId: true },
            })
            : Promise.resolve([] as { vanId: string }[]),
        vanId
            ? prisma.vanMember.findMany({
                where: { vanId, van: { companyId, active: true } },
                select: { userId: true },
            })
            : Promise.resolve([] as { userId: string }[]),
    ]);
    const techVanIds = techVans.map((v) => v.vanId);
    const crewIds = vanCrew.map((m) => m.userId);

    const assigneeOr = [
        ...(techId ? [{ techId }] : []),
        ...(techVanIds.length ? [{ vanId: { in: techVanIds } }] : []),
        ...(vanId ? [{ vanId }] : []),
        ...(crewIds.length ? [{ techId: { in: crewIds } }] : []),
    ];
    const candidates = await prisma.job.findMany({
        where: {
            companyId,
            ...(jobId ? { id: { not: jobId } } : {}),
            deletedAt: null,
            status: { in: BOOKED_STATUSES },
            AND: [overlapsWindowWhere(w), { OR: assigneeOr }],
        },
        select: { id: true, title: true, techId: true, vanId: true, scheduledStart: true, scheduledEnd: true },
    });
    const clashing = candidates.filter((c) => overlapsWindow(c, w));

    const kindOf = (c: (typeof clashing)[number]): ScheduleConflictKind | null => {
        if (techId && c.techId === techId) return 'tech';
        if (techId && c.vanId && techVanIds.includes(c.vanId)) return 'tech_van';
        if (vanId && c.vanId === vanId) return 'van';
        if (vanId && c.techId && crewIds.includes(c.techId)) return 'van_crew';
        return null;
    };
    const KIND_ORDER: ScheduleConflictKind[] = ['tech', 'tech_van', 'van', 'van_crew'];
    const classified = clashing
        .flatMap((c) => {
            const kind = kindOf(c);
            return kind ? [{ job: c, kind }] : [];
        })
        .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
    if (classified.length === 0) return;

    const [holderUsers, holderVans] = await Promise.all([
        prisma.user.findMany({
            where: { companyId, id: { in: [...new Set(classified.map((c) => c.job.techId).filter((id): id is string => !!id))] } },
            select: { id: true, firstName: true, lastName: true, email: true },
        }),
        prisma.van.findMany({
            where: { companyId, id: { in: [...new Set(classified.map((c) => c.job.vanId).filter((id): id is string => !!id))] } },
            select: { id: true, name: true },
        }),
    ]);
    const userName = new Map(
        holderUsers.map((u) => [u.id, personName(u)]),
    );
    const vanName = new Map(holderVans.map((v) => [v.id, v.name]));
    const conflicts: ScheduleConflict[] = classified.map(({ job, kind }) => ({
        jobId: job.id,
        title: job.title,
        start: job.scheduledStart,
        end: job.scheduledStart ? effectiveEnd(job.scheduledStart, job.scheduledEnd) : null,
        holder:
            kind === 'tech' || kind === 'van_crew'
                ? (job.techId ? userName.get(job.techId) ?? null : null)
                : (job.vanId ? vanName.get(job.vanId) ?? null : null),
        kind,
    }));

    if (opts.allowOverlap) {
        opts.onOverride?.(conflicts);
        return;
    }
    throw new ScheduleConflictError(
        `${CONFLICT_MESSAGES[conflicts[0].kind]}: "${conflicts[0].title}"`,
        conflicts,
        true,
    );
}

type AssignmentSnapshot = Scheduled & { techId: string | null; vanId: string | null };

/**
 * In-app + socket heads-up (never SMS) to the people whose day just changed:
 * whoever is newly on the job (tech or van crew), whoever was taken off it, and
 * — when only the time moved — the people still on it. Best-effort: the
 * schedule write already landed, so a failure is logged, never thrown.
 */
async function notifyScheduleChange(
    companyId: string,
    job: { id: string; title: string },
    before: AssignmentSnapshot | null,
    after: AssignmentSnapshot,
) {
    try {
        const crewOf = async (vanId: string | null | undefined) =>
            vanId
                ? (await prisma.vanMember.findMany({
                    where: { vanId, van: { companyId } },
                    select: { userId: true },
                })).map((m) => m.userId)
                : [];
        const [beforeCrew, afterCrew] = await Promise.all([crewOf(before?.vanId), crewOf(after.vanId)]);
        const peopleOn = (techId: string | null | undefined, crew: string[]) =>
            new Set([techId, ...crew].filter((id): id is string => !!id));
        const beforeIds = peopleOn(before?.techId, beforeCrew);
        const afterIds = peopleOn(after.techId, afterCrew);
        if (beforeIds.size === 0 && afterIds.size === 0) return;

        const timeMoved = !!before && (
            !sameInstant(before.scheduledStart, after.scheduledStart) ||
            !sameInstant(before.scheduledEnd, after.scheduledEnd)
        );
        const when = after.scheduledStart
            ? formatInTimeZone(after.scheduledStart, await getCompanyTimezone(companyId))
            : 'time to be confirmed';

        const onError = (err: unknown) =>
            logger.warn(
                { jobId: job.id, err: err instanceof Error ? err.message : String(err) },
                'Schedule change notification failed',
            );
        // Per person and job, so a burst of moves reaches the phone once, not every time.
        const send = (userId: string, run: () => Promise<unknown>) =>
            sendCoalesced(`${companyId}:${userId}:${job.id}`, run, onError);

        const sends: Promise<unknown>[] = [];
        for (const userId of afterIds) {
            if (!beforeIds.has(userId)) {
                sends.push(send(userId, () => notificationService.notifyUser(
                    userId, companyId, 'JOB_ASSIGNED', 'New job assigned', `${job.title} → ${when}`, jobPushLink(job.id),
                )));
            } else if (timeMoved) {
                sends.push(send(userId, () => notificationService.notifyUser(
                    userId, companyId, 'ALERT', 'Job moved', `${job.title} → ${when}`, jobPushLink(job.id),
                )));
            }
        }
        for (const userId of beforeIds) {
            if (!afterIds.has(userId)) {
                sends.push(send(userId, () => notificationService.notifyUser(
                    userId, companyId, 'ALERT', 'Job reassigned', `${job.title} is no longer on your schedule`, jobRemovedPushLink(job.id),
                )));
            }
        }
        await Promise.all(sends);
    } catch (err) {
        logger.warn(
            { jobId: job.id, err: err instanceof Error ? err.message : String(err) },
            'Schedule change notification failed',
        );
    }
}

/** Audit trail for a double-booking that was knowingly forced. Best-effort. */
export async function recordOverride(
    companyId: string,
    jobId: string,
    userId: string,
    conflicts: ScheduleConflict[],
) {
    try {
        await prisma.auditLog.create({
            data: {
                companyId,
                userId,
                action: 'SCHEDULE_OVERRIDE',
                entityId: jobId,
                entityType: 'JOB',
                metadata: { conflictingJobIds: conflicts.map((c) => c.jobId) },
            },
        });
    } catch (err) {
        logger.warn({ jobId, err: err instanceof Error ? err.message : String(err) }, 'Schedule override audit failed');
    }
}

/**
 * Tells the customer their visit moved. Only a move from one time to another counts: a
 * tech-only swap never texts them, and a job getting its first time is not a move. Company settings and SMS opt-out are enforced by notifyCustomer.
 * Best-effort: the reschedule already landed.
 */
async function notifyCustomerOfReschedule(
    companyId: string,
    before: AssignmentSnapshot,
    after: AssignmentSnapshot & { id: string; title: string; customerId: string },
) {
    if (!before.scheduledStart || !after.scheduledStart || sameInstant(before.scheduledStart, after.scheduledStart)) return;
    try {
        const when = formatInTimeZone(after.scheduledStart, await getCompanyTimezone(companyId));
        await notificationService.notifyCustomer(after.customerId, companyId, 'JOB_RESCHEDULED', {
            jobTitle: after.title,
            when,
        });
    } catch (err) {
        logger.warn(
            { jobId: after.id, err: err instanceof Error ? err.message : String(err) },
            'Customer reschedule notification failed',
        );
    }
}

const isBooked = (job: AssignmentSnapshot) => !!job.scheduledStart && !!(job.techId || job.vanId);

/** The confirmation Quick Job sends, for a visit that gets its time and person on the board. Best-effort. */
export async function notifyCustomerOfBooking(companyId: string, job: AssignmentSnapshot & { id: string; customerId: string }) {
    if (!job.scheduledStart || job.scheduledStart.getTime() < Date.now()) return;
    try {
        await notificationService.notifyCustomer(job.customerId, companyId, 'APPOINTMENT_REMINDER', {
            event: 'JOB_BOOKED',
            when: formatInTimeZone(job.scheduledStart, await getCompanyTimezone(companyId)),
        });
    } catch (err) {
        logger.warn({ jobId: job.id, err: (err as Error).message }, 'Customer booking notification failed');
    }
}

// Dispatch-board status → colour, consumed by the web calendar.
const STATUS_COLORS: Record<string, string> = {
    REQUESTED: '#9ca3af',
    ASSIGNED: '#3b82f6',
    EN_ROUTE: '#8b5cf6',
    ON_SITE: '#f59e0b',
    PAUSED: '#f97316',
    COMPLETED: '#10b981',
    CANCELED: '#cbd5e1',
};

export const schedulingService = {
    /** Jobs waiting for dispatcher action — sidebar list. */
    getUnscheduled: async (companyId: string) => {
        const jobs = await prisma.job.findMany({
            where: {
                companyId,
                deletedAt: null,
                // Only live, dispatchable work — never COMPLETED/CANCELED, and
                // EN_ROUTE/ON_SITE jobs are already being worked, not waiting.
                status: { in: ['REQUESTED', 'ASSIGNED'] },
                OR: [
                    { techId: null, vanId: null },
                    { scheduledStart: null },
                ],
            },
            include: {
                customer: { select: { id: true, name: true, phone: true } },
                property: { select: { addressLine1: true, city: true } },
                template: { select: { defaultDurationMin: true } },
            },
            orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
            take: 100,
        });
        // "Needs dispatcher action" = missing a time or missing an assignee.
        // Enforced here as well so a scheduled, assigned job never lists even if
        // its status lags at REQUESTED (and so the rule holds without the OR).
        return jobs
            .filter((j) => !j.scheduledStart || (!j.techId && !j.vanId))
            .map((j) => ({
            id: j.id,
            title: j.title,
            priority: j.priority,
            customerName: j.customer.name,
            customerPhone: j.customer.phone,
            address: `${j.property.addressLine1}, ${j.property.city}`,
            requiredSkills: j.requiredSkills,
            createdAt: j.createdAt,
            scheduledStart: j.scheduledStart,
            durationMin: jobDurationMin(j, j.template?.defaultDurationMin),
            techId: j.techId,
            vanId: j.vanId,
            status: j.status,
        }));
    },

    getEvents: async (companyId: string, start: string, end: string, branchId?: string) => {
        const range = { start: new Date(start), end: new Date(end) };
        const jobs = await prisma.job.findMany({
            where: {
                companyId,
                deletedAt: null,
                ...(branchId ? { branchId } : {}),
                // Overlap, not "starts inside": a multi-day job that began last
                // week still shows on this week's board.
                ...overlapsWindowWhere(range),
            },
            include: {
                customer: { select: { name: true, phone: true } },
                property: { select: { addressLine1: true, city: true } },
                tech: { select: { id: true, email: true, firstName: true, lastName: true, avatarUrl: true } },
                van: { select: { id: true, name: true } },
            }
        });

        const visible = jobs.filter((job) => overlapsWindow(job, range));
        const crew = await crewByJob(companyId, visible);

        // Transform to FullCalendar Events
        return visible.map(job => {
            const tech = (job as any).tech;
            const techName = tech
                ? [tech.firstName, tech.lastName].filter(Boolean).join(' ') ||
                  (tech.email ? tech.email.split('@')[0] : null)
                : null;
            const terminal = job.status === 'COMPLETED' || job.status === 'CANCELED';
            return {
                id: job.id,
                title: `${job.title} - ${job.customer.name}`,
                start: job.scheduledStart,
                // Recurring-generated jobs have no end; default to a 60-minute block
                // so the calendar draws something real.
                end: job.scheduledStart ? effectiveEnd(job.scheduledStart, job.scheduledEnd) : null,
                resourceId: job.vanId || job.techId || 'unassigned',
                // Finished / cancelled jobs can't be dragged on the board.
                editable: !terminal,
                extendedProps: {
                    customerId: job.customerId,
                    customerName: job.customer.name,
                    customerPhone: job.customer.phone,
                    propertyId: job.propertyId,
                    jobTitle: job.title,
                    priority: job.priority,
                    techId: job.techId,
                    techName,
                    vanId: job.vanId,
                    vanName: (job as any).van?.name,
                    crew: crew.get(job.id) ?? [],
                    status: job.status,
                    address: `${job.property.addressLine1}, ${job.property.city}`
                },
                backgroundColor: STATUS_COLORS[job.status] ?? '#9ca3af',
            };
        });
    },

    createJob: async (companyId: string, rawInput: unknown, actorUserId?: string) => {
        const input = createJobSchema.parse(rawInput);

        const start = new Date(input.scheduledStart);
        const end = new Date(input.scheduledEnd);
        if (!(end.getTime() > start.getTime())) {
            throw new AppError('End must be after start', StatusCodes.BAD_REQUEST);
        }

        // The customer must be ours...
        const customer = await prisma.customer.findFirst({
            where: { id: input.customerId, companyId, deletedAt: null },
            select: { id: true },
        });
        if (!customer) throw new AppError('Customer not found', StatusCodes.NOT_FOUND);

        // ...and the property must be ours and belong to that customer.
        const property = await prisma.property.findFirst({
            where: { id: input.propertyId, companyId, customerId: input.customerId },
            select: { id: true },
        });
        if (!property) throw new AppError('Property not found', StatusCodes.NOT_FOUND);

        await assertAssigneesInCompany(companyId, { techId: input.techId, vanId: input.vanId });
        let overridden: ScheduleConflict[] = [];
        await assertNoScheduleConflict(companyId, null, { start, end }, {
            techId: input.techId ?? null,
            vanId: input.vanId ?? null,
        }, { allowOverlap: input.allowOverlap, onOverride: (c) => (overridden = c) });

        // Whitelist every column — companyId is forced from the caller's token and
        // can never be set by the body (no tenant move).
        const job = await prisma.job.create({
            data: {
                customerId: input.customerId,
                propertyId: input.propertyId,
                title: input.title,
                description: input.description ?? null,
                scheduledStart: start,
                scheduledEnd: end,
                techId: input.techId ?? null,
                vanId: input.vanId ?? null,
                status: input.techId || input.vanId ? 'ASSIGNED' : 'REQUESTED',
                companyId,
            },
            include: { customer: true, tech: { select: PUBLIC_USER_SELECT } }
        });

        socketService.emitToCompany(companyId, 'job:created', job);
        await notifyScheduleChange(companyId, job, null, job);
        if (overridden.length > 0 && actorUserId) await recordOverride(companyId, job.id, actorUserId, overridden);
        return job;
    },

    getMyWeek: async (companyId: string, userId: string, start: string, end: string) => {
        const range = { start: new Date(start), end: new Date(end) };
        const [memberships, clocked] = await Promise.all([
            prisma.vanMember.findMany({ where: { userId, van: { companyId, active: true } }, select: { vanId: true } }),
            prisma.timeEntry.findMany({
                where: { companyId, userId, jobId: { not: null }, job: overlapsWindowWhere(range) },
                select: { jobId: true, endTime: true },
            }),
        ]);
        const vanIds = memberships.map((m) => m.vanId);
        const clockedIds = [...new Set(clocked.map((e) => e.jobId).filter((id): id is string => !!id))];
        const openIds = new Set(clocked.filter((e) => !e.endTime).map((e) => e.jobId));
        const onCrew = (job: { techId: string | null; vanId: string | null }) =>
            job.techId === userId || (!!job.vanId && vanIds.includes(job.vanId));
        // Someone who only helped keeps the job while clocked in and once it is done, not after it is reassigned.
        const helped = (job: { id: string; status: string }) =>
            openIds.has(job.id) || (clockedIds.includes(job.id) && job.status === 'COMPLETED');

        // Overlap, not "fits inside": a null-end job (counts as one hour) and a
        // multi-day job straddling the week edge used to vanish from the week.
        const jobs = await prisma.job.findMany({
            where: {
                companyId,
                deletedAt: null,
                AND: [
                    overlapsWindowWhere(range),
                    {
                        OR: [
                            { techId: userId },
                            ...(vanIds.length ? [{ vanId: { in: vanIds } }] : []),
                            ...(clockedIds.length ? [{ id: { in: clockedIds } }] : []),
                        ],
                    },
                ],
            },
            include: {
                customer: { select: { name: true, phone: true } },
                property: { select: { addressLine1: true, city: true } },
                van: { select: { id: true, name: true } },
            },
            orderBy: { scheduledStart: 'asc' },
        });

        const mine = jobs.filter((job) => (onCrew(job) || helped(job)) && overlapsWindow(job, range));
        const crew = await crewByJob(companyId, mine);

        return mine.map(job => ({
            id: job.id,
            title: `${job.title} - ${job.customer.name}`,
            start: job.scheduledStart,
            end: job.scheduledStart ? effectiveEnd(job.scheduledStart, job.scheduledEnd) : null,
            extendedProps: {
                status: job.status,
                priority: job.priority,
                customerName: job.customer.name,
                // A helper can't open the job, so they don't get the customer's number either.
                customerPhone: onCrew(job) ? job.customer.phone : null,
                address: `${job.property.addressLine1}, ${job.property.city}`,
                vanName: job.van?.name,
                crew: crew.get(job.id) ?? [],
                canOpen: onCrew(job),
            },
            backgroundColor:
                job.status === 'COMPLETED' ? '#10b981' :
                job.status === 'ON_SITE' ? '#f59e0b' :
                job.status === 'PAUSED' ? '#f97316' :
                job.status === 'EN_ROUTE' ? '#8b5cf6' :
                '#3b82f6',
        }));
    },

    /** An edit may carry what the caller had loaded (see edit-conflict), so it can't undo someone else's move. */
    updateSchedule: (jobId: string, companyId: string, rawInput: unknown, actorUserId?: string) =>
        withFreshJob(() => schedulingService._tryUpdateSchedule(jobId, companyId, rawInput, actorUserId)),

    /** Null when the job changed between reading and writing it. */
    _tryUpdateSchedule: async (jobId: string, companyId: string, rawInput: unknown, actorUserId?: string) => {
        const input = updateJobScheduleSchema.parse(rawInput);
        const basis = editBasisSchema.parse(rawInput);

        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        const { scheduledStart, scheduledEnd, techId, vanId } = input;
        assertNotChangedElsewhere(job, { scheduledStart, scheduledEnd, techId, vanId }, basis);

        // A finished or cancelled job is off the board — a calendar drag must not
        // resurrect it. Reopening is an explicit office action with its own route.
        if (job.status === 'COMPLETED' || job.status === 'CANCELED') {
            throw new AppError(`Cannot reschedule a ${job.status.toLowerCase()} job`, StatusCodes.CONFLICT);
        }

        // Who/what the job will be assigned to after this change.
        const nextTechId = input.techId !== undefined ? input.techId : job.techId;
        const nextVanId = input.vanId !== undefined ? input.vanId : job.vanId;

        // A new assignee must belong to this company (an active tech / active van)
        // — checked before conflict detection so a foreign id is a clean 404.
        await assertAssigneesInCompany(companyId, {
            techId: input.techId !== undefined ? input.techId : undefined,
            vanId: input.vanId !== undefined ? input.vanId : undefined,
        });

        // Unassigning (no tech and no van left): a live job can't be stripped of
        // its crew; an ASSIGNED job falls back to REQUESTED below.
        const willBeUnassigned = !nextTechId && !nextVanId;
        if (willBeUnassigned && (job.status === 'EN_ROUTE' || job.status === 'ON_SITE' || job.status === 'PAUSED')) {
            throw new AppError(
                'Cannot unassign a job that is en route, on site or paused',
                StatusCodes.CONFLICT,
            );
        }

        // Effective window = incoming times, else the job's existing times. Used
        // for both the end>start guard and conflict detection, so assigning a tech
        // with only `{ techId }` is still checked against the job's own slot.
        const effStart = input.scheduledStart !== undefined
            ? (input.scheduledStart ? new Date(input.scheduledStart) : null)
            : job.scheduledStart;
        const effEnd = input.scheduledEnd !== undefined
            ? (input.scheduledEnd ? new Date(input.scheduledEnd) : null)
            : job.scheduledEnd;

        if (effStart && effEnd && !(effEnd.getTime() > effStart.getTime())) {
            throw new AppError('End must be after start', StatusCodes.BAD_REQUEST);
        }

        // Conflict detection on the tech, the van and their crew links whenever a
        // start exists. A missing end counts as a one-hour slot, so a job with
        // no end can still clash (and be clashed with).
        let overridden: ScheduleConflict[] = [];
        if (effStart) {
            await assertNoScheduleConflict(
                companyId,
                job.id,
                { start: effStart, end: effectiveEnd(effStart, effEnd) },
                { techId: nextTechId, vanId: nextVanId },
                { allowOverlap: input.allowOverlap, onOverride: (c) => (overridden = c) },
            );
        }

        // Whitelist the writable fields — never let an arbitrary `...input` key
        // (e.g. status, companyId) through. A reschedule only touches the time
        // window and the assignment.
        const data: Record<string, unknown> = {};
        if (input.scheduledStart !== undefined) {
            data.scheduledStart = effStart;
            // A new start time needs its own 24h/1h customer reminders — the
            // sweep skips any job whose sent-at flags are already stamped.
            if (!sameInstant(job.scheduledStart, effStart)) {
                data.reminder24hSentAt = null;
                data.reminder1hSentAt = null;
            }
        }
        if (input.scheduledEnd !== undefined) {
            data.scheduledEnd = input.scheduledEnd ? new Date(input.scheduledEnd) : null;
        }
        if (input.techId !== undefined) data.techId = input.techId;
        if (input.vanId !== undefined) data.vanId = input.vanId;

        // Status nudges: REQUESTED → ASSIGNED when a tech/van is dropped on an
        // unassigned job; ASSIGNED → REQUESTED when the last assignee is removed.
        // An EN_ROUTE / ON_SITE job keeps its live status (terminal jobs were
        // refused above, and a live unassign was refused above too).
        if (job.status === 'REQUESTED' && (nextTechId || nextVanId)) {
            data.status = 'ASSIGNED';
        } else if (job.status === 'ASSIGNED' && willBeUnassigned) {
            data.status = 'REQUESTED';
        }

        const updatedJob = await writeJobEdit(job, data, basis, { tech: { select: PUBLIC_USER_SELECT }, customer: true });
        if (!updatedJob) return null;

        socketService.emitToCompany(companyId, 'schedule:updated', {
            ...updatedJob,
            ...previousAssignees(job, updatedJob),
        });
        await notifyScheduleChange(companyId, updatedJob, job, updatedJob);
        if (overridden.length > 0 && actorUserId) await recordOverride(companyId, jobId, actorUserId, overridden);
        await recordCrewRemoved(companyId, jobId, job, updatedJob, actorUserId);
        if (!isBooked(job) && isBooked(updatedJob)) {
            if (input.notifyCustomer !== false) await notifyCustomerOfBooking(companyId, updatedJob);
        } else if (input.notifyCustomer) {
            await notifyCustomerOfReschedule(companyId, job, updatedJob);
        }
        return updatedJob;
    },

    /**
     * Rank techs for a job. Deterministic score out of 100: skills, time
     * clashes and leave, distance from where the tech will be coming from (their
     * previous job that day, else their live location), and how full their day
     * is. Every contribution is spelled out in `reasons`.
     */
    suggestTechs: async (jobId: string, companyId: string) => {
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        const required = job.requiredSkills ?? [];
        const [techs, tz, property] = await Promise.all([
            prisma.user.findMany({
                where: { companyId, ...FIELD_STAFF, status: 'ACTIVE' },
                select: { id: true, firstName: true, lastName: true, skills: true, email: true, avatarUrl: true },
            }),
            getCompanyTimezone(companyId),
            prisma.property.findFirst({
                where: { id: job.propertyId, companyId },
                select: { geoLat: true, geoLng: true },
            }),
        ]);
        const techIds = techs.map((t) => t.id);
        const target: GeoPoint | null =
            property?.geoLat != null && property.geoLng != null
                ? { lat: property.geoLat, lng: property.geoLng }
                : null;
        const durationMin = await durationForJob(companyId, job);
        const jobSlot = job.scheduledStart
            ? {
                start: job.scheduledStart,
                end: job.scheduledEnd ?? new Date(job.scheduledStart.getTime() + durationMin * 60_000),
            }
            : null;
        // An emergency with no time is judged against "now", so busy techs rank down.
        const nowMs = Date.now();
        const probeStart = new Date(Math.ceil(nowMs / SLOT_ROUNDING_MS) * SLOT_ROUNDING_MS);
        const slot = jobSlot ?? (job.priority === 'EMERGENCY'
            ? { start: probeStart, end: new Date(probeStart.getTime() + durationMin * 60_000) }
            : null);
        const freeSlots = techs.length > 0
            ? await findFreeSlots(companyId, durationMin, { perDay: 48, limit: 400, minNoticeMin: 15, priority: job.priority })
                .then((r) => r.slots)
                .catch(() => [])
            : [];
        const nextFreeSlot = (techId: string, notBefore: number) =>
            freeSlots.find((s) => {
                if (new Date(s.start).getTime() < notBefore || !s.techs.some((t) => t.id === techId)) return false;
                const p = zonedParts(new Date(s.start), tz);
                return !saPublicHolidayName(p.year, p.month, p.day);
            });
        const clock = (d: Date) =>
            formatInTimeZone(d, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

        type DayJob = {
            techId: string | null;
            vanId: string | null;
            status: string;
            propertyId: string;
            scheduledStart: Date | null;
            scheduledEnd: Date | null;
        };
        let dayJobs: DayJob[] = [];
        const geoByProperty = new Map<string, GeoPoint>();
        const onLeave = new Set<string>();
        const vansByTech = new Map<string, Set<string>>();
        const pingByTech = new Map<string, GeoPoint>();

        if (techIds.length > 0) {
            const vanMembers = await prisma.vanMember.findMany({
                where: { userId: { in: techIds }, van: { companyId, active: true } },
                select: { userId: true, vanId: true },
            });
            for (const vm of vanMembers) {
                if (!vansByTech.has(vm.userId)) vansByTech.set(vm.userId, new Set());
                vansByTech.get(vm.userId)!.add(vm.vanId);
            }

            if (slot) {
                const dayStart = startOfDayInTimeZone(slot.start, tz);
                const dayEnd = startOfDayInTimeZone(slot.start, tz, 1);
                const loaded = await prisma.job.findMany({
                    where: {
                        companyId,
                        id: { not: job.id },
                        deletedAt: null,
                        status: { in: [...BOOKED_STATUSES, 'COMPLETED'] },
                        // A multi-day job that began earlier can still clash; trimmed below.
                        scheduledStart: { gte: new Date(dayStart.getTime() - MULTI_DAY_LOOKBACK_MS), lt: dayEnd },
                    },
                    select: {
                        techId: true, vanId: true, status: true, propertyId: true,
                        scheduledStart: true, scheduledEnd: true,
                    },
                });
                dayJobs = loaded.filter(
                    (j) => j.scheduledStart!.getTime() >= dayStart.getTime() || overlapsWindow(j, slot),
                );
                const propertyIds = [...new Set(loaded.map((j) => j.propertyId))];
                if (propertyIds.length > 0) {
                    const props = await prisma.property.findMany({
                        where: { companyId, id: { in: propertyIds } },
                        select: { id: true, geoLat: true, geoLng: true },
                    });
                    for (const p of props) {
                        if (p.geoLat != null && p.geoLng != null) geoByProperty.set(p.id, { lat: p.geoLat, lng: p.geoLng });
                    }
                }
                const leave = await prisma.timeOff.findMany({
                    where: { companyId, userId: { in: techIds }, start: { lt: slot.end }, end: { gt: slot.start } },
                    select: { userId: true },
                });
                leave.forEach((l) => onLeave.add(l.userId));
            }

            // A live fix only says where someone will be if the job is today.
            const today = startOfDayInTimeZone(new Date(), tz).getTime();
            if (!slot || startOfDayInTimeZone(slot.start, tz).getTime() === today) {
                const pings = await prisma.userLocationPing.findMany({
                    where: {
                        companyId,
                        userId: { in: techIds },
                        createdAt: { gte: new Date(Date.now() - LIVE_FIX_MAX_AGE_MS) },
                    },
                    select: { userId: true, lat: true, lng: true, createdAt: true },
                });
                pings
                    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
                    .forEach((p) => pingByTech.set(p.userId, { lat: p.lat, lng: p.lng }));
            }
        }

        const round1 = (n: number) => Math.round(n * 10) / 10;

        const candidates = techs.map((t) => {
            const skillCoverage = required.length === 0
                ? 1
                : required.filter((s) => t.skills.includes(s)).length / required.length;
            const missing = required.filter((s) => !t.skills.includes(s));
            const techVans = vansByTech.get(t.id);
            const mine = dayJobs.filter((j) => j.techId === t.id || (!!j.vanId && !!techVans?.has(j.vanId)));
            const clashing = slot
                ? mine.filter((j) => (BOOKED_STATUSES as string[]).includes(j.status) && overlapsWindow(j, slot))
                : [];
            const away = onLeave.has(t.id);
            const reasons: string[] = [];

            if (away) reasons.push('On leave during this job');
            reasons.push(
                missing.length === 0
                    ? (required.length > 0 ? 'Has all required skills' : 'No specific skills required')
                    : `Missing skills: ${missing.join(', ')}`,
            );

            if (slot) {
                if (clashing.length > 0) {
                    clashing.slice(0, 2).forEach((j) =>
                        reasons.push(`Already booked ${clock(j.scheduledStart!)}–${clock(effectiveEnd(j.scheduledStart!, j.scheduledEnd))}`),
                    );
                } else if (!away) {
                    const earlier = mine
                        .filter((j) => effectiveEnd(j.scheduledStart!, j.scheduledEnd).getTime() <= slot.start.getTime())
                        .sort((a, b) =>
                            effectiveEnd(b.scheduledStart!, b.scheduledEnd).getTime() -
                            effectiveEnd(a.scheduledStart!, a.scheduledEnd).getTime());
                    const later = mine
                        .filter((j) => j.scheduledStart!.getTime() >= slot.end.getTime())
                        .sort((a, b) => a.scheduledStart!.getTime() - b.scheduledStart!.getTime());
                    const freeFrom = earlier[0] ? effectiveEnd(earlier[0].scheduledStart!, earlier[0].scheduledEnd) : slot.start;
                    const freeTo = later[0]?.scheduledStart ?? slot.end;
                    reasons.push(`Free ${clock(freeFrom)}–${clock(freeTo)}`);
                }
            }

            let distanceKm: number | null = null;
            let distanceFrom: 'previous_job' | 'live_location' | null = null;
            if (target) {
                const previous = slot
                    ? mine
                        .filter((j) => !clashing.includes(j) && effectiveEnd(j.scheduledStart!, j.scheduledEnd).getTime() <= slot.start.getTime())
                        .sort((a, b) =>
                            effectiveEnd(b.scheduledStart!, b.scheduledEnd).getTime() -
                            effectiveEnd(a.scheduledStart!, a.scheduledEnd).getTime())
                        .find((j) => geoByProperty.has(j.propertyId))
                    : undefined;
                const live = pingByTech.get(t.id);
                if (previous) {
                    distanceKm = round1(haversineKm(geoByProperty.get(previous.propertyId)!, target));
                    distanceFrom = 'previous_job';
                    reasons.push(`${distanceKm} km from previous job`);
                } else if (live) {
                    distanceKm = round1(haversineKm(live, target));
                    distanceFrom = 'live_location';
                    reasons.push(`${distanceKm} km from current location`);
                } else {
                    reasons.push('Distance unknown (no earlier job or live location)');
                }
            } else {
                reasons.push('Job address has no map location');
            }

            const jobsThatDay = mine.length;
            if (jobsThatDay > 0) reasons.push(`${jobsThatDay} other job${jobsThatDay > 1 ? 's' : ''} that day`);

            const travelMinutes = distanceKm === null ? null : estimateDriveMinutes(distanceKm);
            if (travelMinutes !== null) reasons.push(`About ${travelMinutes} min drive`);

            let suggestedSlot: SuggestedSlot | null = null;
            if (slot && !away && clashing.length === 0) {
                suggestedSlot = { start: slot.start, end: slot.end, source: jobSlot ? 'job_slot' : 'free_now' };
            } else {
                const next = nextFreeSlot(t.id, Math.max(slot?.start.getTime() ?? 0, nowMs));
                if (next) suggestedSlot = { start: next.start, end: next.end, source: 'next_free' };
            }
            if (suggestedSlot && suggestedSlot.source !== 'job_slot') {
                reasons.unshift(
                    suggestedSlot.source === 'free_now'
                        ? 'Free now'
                        : `Next free ${formatInTimeZone(suggestedSlot.start, tz, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`,
                );
            } else if (!suggestedSlot) {
                reasons.unshift('No free slot in the next 7 days');
            }

            const score = round1(
                100
                - (1 - skillCoverage) * SKILL_GAP_PENALTY
                - clashing.length * CLASH_PENALTY
                - (away ? LEAVE_PENALTY : 0)
                - (distanceKm === null ? 0 : Math.min(distanceKm, DISTANCE_CAP_KM) * DISTANCE_PENALTY_PER_KM)
                - Math.min(jobsThatDay * WORKLOAD_PENALTY_PER_JOB, WORKLOAD_PENALTY_CAP),
            );
            return {
                techId: t.id,
                name: personName(t),
                avatarUrl: t.avatarUrl,
                skills: t.skills,
                skillCoverage,
                conflicts: clashing.length,
                onLeave: away,
                distanceKm,
                distanceFrom,
                travelMinutes,
                suggestedSlot,
                jobsThatDay,
                score,
                reasons,
            };
        });
        candidates.sort(
            (a, b) =>
                b.score - a.score ||
                (a.suggestedSlot?.start.getTime() ?? Infinity) - (b.suggestedSlot?.start.getTime() ?? Infinity) ||
                (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
                a.name.localeCompare(b.name) ||
                a.techId.localeCompare(b.techId),
        );
        return { requiredSkills: required, candidates };
    },

    /**
     * "On my way" — kept for older clients and queued offline replays; the field
     * apps now send PATCH /jobs/:id/status EN_ROUTE directly. Guards first, then
     * the status change goes through jobsService.updateStatus, which owns the
     * TRAVEL clock, the tracker token, the stale-replay check and the single
     * customer en-route message.
     */
    onMyWay: async (
        jobId: string,
        companyId: string,
        actor: { userId: string; role: string },
        clientAt?: string,
    ) => {
        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId, deletedAt: null },
            select: { id: true, status: true, techId: true, vanId: true, customerTrackingToken: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (actor.role === 'TECHNICIAN' && job.techId !== actor.userId) {
            const crewMate = job.vanId
                ? await prisma.vanMember.findFirst({
                    where: { userId: actor.userId, vanId: job.vanId, van: { companyId } },
                    select: { id: true },
                })
                : null;
            if (!crewMate) {
                throw new AppError('You can only update jobs assigned to you or your van', StatusCodes.FORBIDDEN);
            }
        }
        if (!job.techId && !job.vanId) {
            throw new AppError('Job has no tech or van assigned', StatusCodes.BAD_REQUEST);
        }
        if (job.status === 'COMPLETED' || job.status === 'CANCELED') {
            throw new AppError(`Job is already ${job.status.toLowerCase()}`, StatusCodes.CONFLICT);
        }
        if (job.status === 'ON_SITE') {
            throw new AppError('Job is already on site', StatusCodes.CONFLICT);
        }

        const trackingFor = (token: string | null | undefined) => ({
            token: token ?? null,
            trackingUrl: token ? `${config.WEB_URL}/track/${token}` : null,
        });

        // Already en route: a repeat tap must not text the customer again.
        if (job.status === 'EN_ROUTE') return trackingFor(job.customerTrackingToken);

        const updated = await jobsService.updateStatus(
            job.id, companyId, 'EN_ROUTE', actor.userId, clientAt, actor.role,
        );
        return trackingFor(updated?.customerTrackingToken ?? job.customerTrackingToken);
    },

    /** Public, unauthenticated tracking view. */
    getTracking: async (token: string, now: Date = new Date()) => {
        const job = await prisma.job.findFirst({
            where: { customerTrackingToken: token, deletedAt: null },
            include: {
                tech: { select: { firstName: true, avatarUrl: true } },
                customer: { select: { name: true } },
                property: { select: { addressLine1: true, city: true, geoLat: true, geoLng: true } },
                company: { select: { name: true, settings: true } },
            },
        });
        if (!job) throw new AppError('Tracker not found', StatusCodes.NOT_FOUND);

        // The tracker link outlives the visit: only look up — and only ever
        // reveal — where the tech is while they are driving to this customer,
        // and never an old fix from before this trip.
        const enRoute = job.status === 'EN_ROUTE';
        const fix = enRoute ? await latestFixForJob(job) : null;
        const visibleFix =
            fix && now.getTime() - new Date(fix.createdAt).getTime() <= TRACKER_FIX_MAX_AGE_MS ? fix : null;

        const site = job.property ? { lat: job.property.geoLat, lng: job.property.geoLng } : null;
        // Recomputed on every poll; null when the fix is stale or the site isn't geocoded.
        const etaMinutes = enRoute ? estimateEtaMinutes({ fix: visibleFix, destination: site, now }) : null;
        const distanceKm =
            etaMinutes !== null && visibleFix && site?.lat != null && site.lng != null
                ? Math.round(haversineKm(visibleFix, { lat: site.lat, lng: site.lng }) * 10) / 10
                : null;
        const settings = normalizeCompanySettings(job.company?.settings);

        return {
            job: {
                id: job.id,
                title: job.title,
                status: job.status,
                scheduledStart: job.scheduledStart,
                actualEnd: job.actualEnd,
                // First name only — the customer never needs the tech's surname.
                techName: job.tech?.firstName ?? '',
                techAvatar: job.tech?.avatarUrl ?? null,
            },
            customer: job.customer,
            property: job.property,
            company: {
                name: job.company?.name ?? null,
                phone: settings.contact.phone ?? null,
                logoDataUrl: settings.branding.logoDataUrl ?? null,
            },
            techLocation: visibleFix
                ? {
                      lat: visibleFix.lat,
                      lng: visibleFix.lng,
                      createdAt: visibleFix.createdAt,
                      ageSeconds: Math.max(0, Math.round((now.getTime() - new Date(visibleFix.createdAt).getTime()) / 1000)),
                  }
                : null,
            etaMinutes,
            eta:
                etaMinutes !== null
                    ? { minutes: etaMinutes, distanceKm, basis: 'live' as const }
                    : { minutes: null, distanceKm: null, basis: 'none' as const },
        };
    },

    /**
     * A technician's open jobs for one day in a suggested visiting order, with
     * approximate per-leg distance/drive time and a Google Maps route link.
     * Covers jobs assigned to the tech directly and to their active van crew.
     * Never selects pricing.
     */
    /** Company-scoped user lookup so office roles can't read another company's tech. */
    findCompanyUser: (companyId: string, userId: string) =>
        prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true } }),

    getDayRoute: async (companyId: string, techId: string, date: string, tzOffsetMin: number) => {
        const [y, m, d] = date.split('-').map(Number);
        const dayStart = new Date(Date.UTC(y, m - 1, d) - tzOffsetMin * 60_000);
        const dayEnd = new Date(dayStart.getTime() + 24 * 3_600_000);

        const vanMembership = await prisma.vanMember.findFirst({
            where: { userId: techId, van: { companyId, active: true } },
            select: { vanId: true },
        });

        const jobSelect = {
            id: true,
            title: true,
            status: true,
            priority: true,
            scheduledStart: true,
            scheduledEnd: true,
            techId: true,
            vanId: true,
            customer: { select: { name: true } },
            property: { select: { addressLine1: true, city: true, geoLat: true, geoLng: true } },
        } as const;
        const baseWhere = {
            companyId,
            deletedAt: null,
            status: { notIn: ['COMPLETED', 'CANCELED'] as ('COMPLETED' | 'CANCELED')[] },
            scheduledStart: { gte: dayStart, lt: dayEnd },
        };
        // Two plain queries rather than an OR so each assignment path is explicit.
        const [own, crew] = await Promise.all([
            prisma.job.findMany({ where: { ...baseWhere, techId }, select: jobSelect }),
            vanMembership
                ? prisma.job.findMany({ where: { ...baseWhere, vanId: vanMembership.vanId }, select: jobSelect })
                : Promise.resolve([]),
        ]);
        const jobs = [...new Map([...own, ...crew].map((j) => [j.id, j])).values()];

        const ping = await prisma.userLocationPing.findFirst({
            where: { userId: techId, companyId, createdAt: { gte: dayStart, lt: dayEnd } },
            orderBy: { createdAt: 'desc' },
            select: { lat: true, lng: true, createdAt: true },
        });
        const origin = ping ? { lat: ping.lat, lng: ping.lng } : null;

        const plan = planRoute(
            jobs.map((j) => ({
                id: j.id,
                lat: j.property?.geoLat ?? null,
                lng: j.property?.geoLng ?? null,
                scheduledStart: j.scheduledStart,
                scheduledEnd: j.scheduledEnd,
                inProgress: j.status === 'EN_ROUTE' || j.status === 'ON_SITE',
                job: j,
            })),
            origin,
        );

        const maps = buildGoogleMapsRouteUrl(
            origin,
            plan.stops.filter((s) => !s.noLocation).map((s) => ({ lat: s.stop.lat!, lng: s.stop.lng! })),
        );

        return {
            date,
            techId,
            origin: ping ? { lat: ping.lat, lng: ping.lng, source: 'lastPing' as const, at: ping.createdAt } : null,
            stops: plan.stops.map(({ stop, order, kind, noLocation, leg }) => ({
                order,
                jobId: stop.job.id,
                title: stop.job.title,
                status: stop.job.status,
                priority: stop.job.priority,
                customerName: stop.job.customer?.name ?? null,
                address: [stop.job.property?.addressLine1, stop.job.property?.city].filter(Boolean).join(', '),
                scheduledStart: stop.job.scheduledStart,
                scheduledEnd: stop.job.scheduledEnd,
                kind,
                noLocation,
                lat: stop.lat,
                lng: stop.lng,
                leg,
            })),
            totals: {
                stops: plan.stops.length,
                located: plan.stops.filter((s) => !s.noLocation).length,
                distanceKm: plan.totalDistanceKm,
                driveMinutes: plan.totalDriveMinutes,
            },
            mapsUrl: maps?.url ?? null,
            mapsTruncated: maps?.truncated ?? false,
            estimate: {
                approximate: true,
                avgSpeedKmh: ROUTE_ESTIMATE.AVG_SPEED_KMH,
                legBufferMin: ROUTE_ESTIMATE.LEG_BUFFER_MIN,
            },
        };
    },
};
