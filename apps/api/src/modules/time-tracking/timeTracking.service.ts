import { prisma } from '@fieldio/database';
import { neutraliseCsvText } from '../../utils/csv';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { assertOwned } from '../../utils/ownership';
import {
    getCompanyTimezone,
    formatDateTimeInTimeZone,
    startOfDayInTimeZone,
    startOfWeekInTimeZone,
    endOfDayInTimeZone,
    endOfWeekInTimeZone,
} from '../../utils/timezone';


/**
 * Never spread a raw User row into a response: it carries passwordHash and pay
 * rates. Timesheets only ever need to name the person.
 */
const TIMESHEET_INCLUDE = {
    user: { select: { id: true, email: true, firstName: true, lastName: true } },
    job: { select: { id: true, title: true, status: true, customer: { select: { name: true } } } },
} as const;

type EntryWithRelations = {
    id: string;
    userId: string;
    jobId?: string | null;
    type: string;
    startTime: Date;
    endTime?: Date | null;
    duration?: number | null;
    description?: string | null;
    needsReview?: boolean;
    user?: { id: string; email: string; firstName?: string | null; lastName?: string | null } | null;
    job?: { id: string; title: string } | null;
};

const personName = (u?: { firstName?: string | null; lastName?: string | null; email?: string } | null) => {
    if (!u) return 'Unknown';
    const name = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
    return name || u.email || 'Unknown';
};

// A forgotten "on site" must not bill three days of labour. A clock never counts past
// this; it is closed at the cap and flagged for the office to correct.
export const MAX_OPEN_ENTRY_SECONDS = 12 * 60 * 60;

const capEnd = (start: Date) => new Date(start.getTime() + MAX_OPEN_ENTRY_SECONDS * 1000);

/** The columns that stop a clock at `at`, or at the cap when it was forgotten for longer. */
export function closedAt(startTime: Date, at: Date) {
    const cap = capEnd(startTime);
    const needsReview = at > cap;
    const endTime = needsReview ? cap : at > startTime ? at : startTime;
    return { endTime, duration: Math.floor((endTime.getTime() - startTime.getTime()) / 1000), needsReview };
}

// Seconds worked by an entry; an entry still running counts up to now, at most the cap.
const entrySeconds = (e: EntryWithRelations, now = new Date()): number =>
    e.duration ?? closedAt(new Date(e.startTime), now).duration;

// A compact before/after image for the audit trail — never the raw row.
const snapshot = (e: EntryWithRelations) => ({
    id: e.id,
    userId: e.userId,
    jobId: e.jobId ?? null,
    type: e.type,
    startTime: e.startTime,
    endTime: e.endTime ?? null,
    duration: e.duration ?? null,
    description: e.description ?? null,
    needsReview: e.needsReview ?? false,
});

// Every correction is recorded: who, when (createdAt), before, after, reason.
async function writeAudit(
    companyId: string,
    userId: string,
    action: string,
    entityId: string,
    metadata: { before: unknown; after: unknown; reason: string | null },
) {
    await prisma.auditLog.create({
        data: { companyId, userId, action, entityId, entityType: 'TIME_ENTRY', metadata: metadata as any },
    });
}

/**
 * Nobody can be in two places at once: a new or corrected entry must not overlap
 * any of that technician's other entries. An open entry (no endTime) is treated
 * as running up to now, at most the cap. The office types whole minutes while the
 * clock keeps seconds, so sharing less than a minute is not an overlap.
 */
async function assertNoOverlap(companyId: string, userId: string, start: Date, end: Date, excludeId?: string) {
    const existing = await prisma.timeEntry.findMany({ where: { companyId, userId } });
    const s = start.getTime();
    const e = end.getTime();
    for (const row of existing) {
        if (excludeId && row.id === excludeId) continue;
        const rs = new Date(row.startTime).getTime();
        const re = (row.endTime ? new Date(row.endTime) : closedAt(new Date(row.startTime), new Date()).endTime).getTime();
        if (Math.min(e, re) - Math.max(s, rs) >= 60_000) {
            throw new AppError('This overlaps an existing time entry for this technician', StatusCodes.CONFLICT);
        }
    }
}

// Resolve the reporting window. Default: this week, Monday–Sunday, in the
// company's timezone (not the container's UTC). A bare YYYY-MM-DD is read as a
// local day in that zone.
async function resolveRange(companyId: string, from?: string, to?: string) {
    const tz = await getCompanyTimezone(companyId);
    const now = new Date();
    const start = from ? startOfDayInTimeZone(new Date(from), tz) : startOfWeekInTimeZone(now, tz);
    const end = to ? endOfDayInTimeZone(new Date(to), tz) : endOfWeekInTimeZone(now, tz);
    return { tz, start, end };
}

/**
 * Nobody can be in two places at once, so a technician has at most one open
 * time entry. Job status changes are the only thing that opens one, and every
 * transition closes whatever was running first — including entries belonging to
 * a *different* job: arriving at job B while job A is still marked on site must
 * not leave both clocks running.
 *
 * An entry with an assumed end counts as open up to that end: a tap that was made
 * before it, but reaches us later, says when the work really stopped.
 */
export async function closeOpenEntries(
    companyId: string,
    userId: string,
    at: Date = new Date(),
    // The one clock that should keep running — used when a transition finds the
    // correct entry already open and must not restart it.
    exceptId?: string,
    // Close only this job's entries (finishing one job, or a crew mate's clock, leaves other jobs alone).
    onlyJobId?: string
): Promise<number> {
    return closeEntries({ companyId, userId, ...(onlyJobId ? { jobId: onlyJobId } : {}) }, at, exceptId);
}

/** Stops every clock on a job, whoever it belongs to. */
export const closeJobEntries = (companyId: string, jobId: string, at: Date) => closeEntries({ companyId, jobId }, at);

async function closeEntries(where: { companyId: string; userId?: string; jobId?: string }, at: Date, exceptId?: string): Promise<number> {
    const entries = (
        await prisma.timeEntry.findMany({
            where: { ...where, OR: [{ endTime: null }, { needsReview: true, startTime: { lte: at }, endTime: { gt: at } }] },
        })
    ).filter((entry) => entry.id !== exceptId);

    for (const entry of entries) {
        await prisma.timeEntry.update({ where: { id: entry.id }, data: closedAt(entry.startTime, at) });
    }

    return entries.length;
}

/** True when an open clock is past the cap: it has stopped, even if nothing has closed it yet. */
export const isPastCap = (entry: { startTime: Date }, at: Date) => at > capEnd(entry.startTime);

const NEXT_TAP = 'Next tap on this job:';

/**
 * The next tap on a job whose clock was cut, e.g. "completed" the following morning.
 * The hours in between are unknown, so they are not guessed: the office gets the time.
 */
export async function noteTapAfterCut(companyId: string, jobId: string, at: Date, label: string) {
    const entries = await prisma.timeEntry.findMany({ where: { companyId, jobId, startTime: { lte: at } } });
    const latest = new Map<string, (typeof entries)[number]>();
    for (const entry of entries) {
        const known = latest.get(entry.userId);
        if (!known || entry.startTime > known.startTime) latest.set(entry.userId, entry);
    }
    for (const entry of latest.values()) {
        if (!entry.needsReview || !entry.endTime || entry.endTime >= at || entry.description?.includes(NEXT_TAP)) continue;
        const when = formatDateTimeInTimeZone(at, await getCompanyTimezone(companyId));
        await prisma.timeEntry.update({
            where: { id: entry.id },
            data: { description: [entry.description, `${NEXT_TAP} ${label}, ${when}.`].filter(Boolean).join('. ') },
        });
    }
}

export interface JobTimeSplit {
    travelSeconds: number;
    onSiteSeconds: number;
    /** The clock currently running on this job, if any. */
    running: { type: 'TRAVEL' | 'WRENCH'; since: Date } | null;
    /** The clock ran past the cap and was stopped, and nothing was tapped since. */
    stopped: boolean;
}

/**
 * Per job, how long this person spent driving vs working on site (closed
 * entries only; the running one is reported separately so the phone can tick it).
 */
export async function timeSplitByJob(companyId: string, userId: string, jobIds: string[]): Promise<Map<string, JobTimeSplit>> {
    const split = new Map<string, JobTimeSplit>();
    if (jobIds.length === 0) return split;
    const entries = await prisma.timeEntry.findMany({
        where: { companyId, userId, jobId: { in: jobIds }, type: { in: ['TRAVEL', 'WRENCH'] } },
        select: { jobId: true, type: true, startTime: true, endTime: true, duration: true, needsReview: true },
        orderBy: { startTime: 'asc' },
    });
    const now = new Date();
    for (const e of entries) {
        if (!e.jobId) continue;
        const row = split.get(e.jobId) ?? { travelSeconds: 0, onSiteSeconds: 0, running: null, stopped: false };
        const forgotten = !e.endTime && isPastCap(e, now);
        row.stopped = forgotten || (!!e.endTime && e.needsReview);
        if (!e.endTime && !forgotten) {
            row.running = { type: e.type as 'TRAVEL' | 'WRENCH', since: e.startTime };
        } else {
            const seconds = e.duration ?? closedAt(e.startTime, e.endTime ?? now).duration;
            if (e.type === 'TRAVEL') row.travelSeconds += seconds;
            else row.onSiteSeconds += seconds;
        }
        split.set(e.jobId, row);
    }
    return split;
}

/**
 * Close any entry that has been running past the cap, truncating it to the cap
 * and marking it for review. Every close applies the same cap (closedAt), so this
 * only brings a clock nobody has touched yet up to date before it is shown.
 *
 * A PAUSED job never trips this: pausing closes the clock, and resuming opens a
 * fresh entry from the resume time, so only a genuinely forgotten clock counts.
 */
export async function truncateRunawayEntries(companyId: string, userId?: string) {
    const cutoff = new Date(Date.now() - MAX_OPEN_ENTRY_SECONDS * 1000);
    const stale = await prisma.timeEntry.findMany({
        where: { companyId, endTime: null, startTime: { lt: cutoff }, ...(userId ? { userId } : {}) },
    });

    for (const entry of stale) {
        // Still open: a tap may have closed it since the read above.
        await prisma.timeEntry.updateMany({
            where: { id: entry.id, endTime: null },
            data: closedAt(entry.startTime, new Date()),
        });
    }

    return stale.length;
}

export const timeTrackingService = {
    startEntry: async (companyId: string, userId: string, data: any) => {
        await assertOwned(companyId, { jobId: data.jobId });
        // One clock per person: whatever was running stops here rather than
        // rejecting the new entry, so a correction can never strand an open row.
        await closeOpenEntries(companyId, userId);

        return await prisma.timeEntry.create({
            data: {
                ...data,
                companyId,
                userId,
                startTime: data.startTime || new Date(),
            },
        });
    },

    // scopeToUserId limits the row to one person's timesheet. The office is
    // correcting *someone else's* hours, so it passes undefined.
    stopEntry: async (id: string, companyId: string, scopeToUserId: string | undefined, endTime?: Date) => {
        const entry = await prisma.timeEntry.findFirst({
            where: { id, companyId, ...(scopeToUserId ? { userId: scopeToUserId } : {}) }
        });

        if (!entry) throw new AppError('Time entry not found', StatusCodes.NOT_FOUND);
        if (entry.endTime) throw new AppError('Time entry is already completed', StatusCodes.BAD_REQUEST);

        if (!endTime) {
            return await prisma.timeEntry.update({ where: { id }, data: closedAt(entry.startTime, new Date()) });
        }

        return await prisma.timeEntry.update({
            where: { id },
            data: {
                endTime,
                duration: Math.floor((endTime.getTime() - entry.startTime.getTime()) / 1000),
            }
        });
    },

    /**
     * Office correction of an existing entry (start, end, job reassignment).
     * Validates the new window, blocks overlaps, and records a before/after
     * audit row with the mandatory reason.
     */
    updateEntry: async (
        id: string,
        companyId: string,
        scopeToUserId: string | undefined,
        actorUserId: string,
        data: { type?: string; jobId?: string; startTime?: string; endTime?: string; description?: string },
        reason: string,
    ) => {
        const entry = await prisma.timeEntry.findFirst({
            where: { id, companyId, ...(scopeToUserId ? { userId: scopeToUserId } : {}) }
        });
        if (!entry) throw new AppError('Time entry not found', StatusCodes.NOT_FOUND);

        const before = snapshot(entry as EntryWithRelations);

        const newStart = data.startTime ? new Date(data.startTime) : entry.startTime;
        const newEnd =
            data.endTime !== undefined ? (data.endTime ? new Date(data.endTime) : null) : entry.endTime;

        if (newEnd && newEnd.getTime() <= new Date(newStart).getTime()) {
            throw new AppError('End time must be after start time', StatusCodes.BAD_REQUEST);
        }

        if (data.jobId) {
            const job = await prisma.job.findFirst({ where: { id: data.jobId, companyId } });
            if (!job) throw new AppError('Job not found in this company', StatusCodes.NOT_FOUND);
        }

        if (newEnd) {
            await assertNoOverlap(companyId, entry.userId, new Date(newStart), newEnd, id);
        }

        const updateData: any = { needsReview: false };
        if (data.type !== undefined) updateData.type = data.type;
        if (data.jobId !== undefined) updateData.jobId = data.jobId;
        if (data.startTime !== undefined) updateData.startTime = new Date(data.startTime);
        if (data.endTime !== undefined) updateData.endTime = data.endTime ? new Date(data.endTime) : null;
        if (data.description !== undefined) updateData.description = data.description;
        updateData.duration = newEnd
            ? Math.floor((newEnd.getTime() - new Date(newStart).getTime()) / 1000)
            : null;

        const updated = await prisma.timeEntry.update({ where: { id }, data: updateData });

        await writeAudit(companyId, actorUserId, 'TIME_ENTRY_UPDATED', id, {
            before,
            after: snapshot(updated as EntryWithRelations),
            reason,
        });

        return updated;
    },

    /**
     * "Add missed entry" — the office recording labour the status clock never
     * captured. Office-only; validates the window, membership and overlap, and
     * leaves an audit row.
     */
    manualEntry: async (
        companyId: string,
        actorUserId: string,
        data: { userId: string; jobId?: string; startTime: string; endTime: string; note: string },
    ) => {
        const start = new Date(data.startTime);
        const end = new Date(data.endTime);
        if (!(end.getTime() > start.getTime())) {
            throw new AppError('End time must be after start time', StatusCodes.BAD_REQUEST);
        }

        const user = await prisma.user.findFirst({ where: { id: data.userId, companyId } });
        if (!user) throw new AppError('Technician not found in this company', StatusCodes.NOT_FOUND);

        if (data.jobId) {
            const job = await prisma.job.findFirst({ where: { id: data.jobId, companyId } });
            if (!job) throw new AppError('Job not found in this company', StatusCodes.NOT_FOUND);
        }

        await assertNoOverlap(companyId, data.userId, start, end);

        const entry = await prisma.timeEntry.create({
            data: {
                companyId,
                userId: data.userId,
                jobId: data.jobId ?? null,
                type: 'WRENCH',
                startTime: start,
                endTime: end,
                duration: Math.floor((end.getTime() - start.getTime()) / 1000),
                description: data.note,
            },
        });

        await writeAudit(companyId, actorUserId, 'TIME_ENTRY_MANUAL_ADD', entry.id, {
            before: null,
            after: snapshot(entry as EntryWithRelations),
            reason: data.note,
        });

        return entry;
    },

    getOne: async (id: string, companyId: string, scopeToUserId?: string) => {
        const entry = await prisma.timeEntry.findFirst({
            where: { id, companyId, ...(scopeToUserId ? { userId: scopeToUserId } : {}) },
            include: TIMESHEET_INCLUDE
        });
        if (!entry) throw new AppError('Time entry not found', StatusCodes.NOT_FOUND);
        return entry;
    },

    /**
     * Timesheet for a date range (default: this week) with an optional tech and
     * job filter, per-technician totals for the whole range, and a paginated
     * slice of the entries. Totals cover every matching entry, not just the page.
     */
    getAll: async (
        companyId: string,
        opts: { userId?: string; jobId?: string; from?: string; to?: string; page?: number; limit?: number } = {},
    ) => {
        await truncateRunawayEntries(companyId, opts.userId);
        const { start, end } = await resolveRange(companyId, opts.from, opts.to);
        const page = Math.max(1, opts.page ?? 1);
        const limit = Math.min(500, Math.max(1, opts.limit ?? 50));

        const where: any = { companyId, startTime: { gte: start, lte: end } };
        if (opts.userId) where.userId = opts.userId;
        if (opts.jobId) where.jobId = opts.jobId;

        const all = (await prisma.timeEntry.findMany({
            where,
            orderBy: { startTime: 'desc' },
            include: TIMESHEET_INCLUDE,
        })) as unknown as EntryWithRelations[];

        // Per-technician totals across the whole range.
        const byTech = new Map<
            string,
            { userId: string; name: string; email: string | null; totalSeconds: number; entryCount: number }
        >();
        for (const e of all) {
            const row = byTech.get(e.userId) ?? {
                userId: e.userId,
                name: personName(e.user),
                email: e.user?.email ?? null,
                totalSeconds: 0,
                entryCount: 0,
            };
            row.totalSeconds += entrySeconds(e);
            row.entryCount += 1;
            byTech.set(e.userId, row);
        }

        const total = all.length;
        const entries = all.slice((page - 1) * limit, (page - 1) * limit + limit);

        return {
            entries,
            totals: [...byTech.values()].sort((a, b) => b.totalSeconds - a.totalSeconds),
            meta: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit) || 1,
                from: start,
                to: end,
            },
        };
    },

    /** All entries in the range, unpaged, for CSV export. */
    exportRange: async (
        companyId: string,
        opts: { userId?: string; jobId?: string; from?: string; to?: string } = {},
    ) => {
        await truncateRunawayEntries(companyId, opts.userId);
        const { tz, start, end } = await resolveRange(companyId, opts.from, opts.to);
        const where: any = { companyId, startTime: { gte: start, lte: end } };
        if (opts.userId) where.userId = opts.userId;
        if (opts.jobId) where.jobId = opts.jobId;

        const rows = (await prisma.timeEntry.findMany({
            where,
            orderBy: { startTime: 'desc' },
            include: TIMESHEET_INCLUDE,
        })) as unknown as EntryWithRelations[];

        return { rows, tz, start, end };
    },

    /**
     * Hours as the system worked them out, for the person who worked them.
     *
     * Technicians don't log time — job status does — so this is the read-only
     * view that replaces the old manual timesheet: today and this week, split
     * travel vs on-site, and a per-job breakdown of the current day.
     */
    getMySummary: async (companyId: string, userId: string) => {
        await truncateRunawayEntries(companyId, userId);

        const now = new Date();
        // "Today" is the company's day, not the (often UTC) server's.
        const tz = await getCompanyTimezone(companyId);
        const startOfToday = startOfDayInTimeZone(now, tz);
        // Weeks run Monday-Sunday, matching how SA trades invoice labour.
        const startOfWeek = startOfWeekInTimeZone(now, tz);

        const entries = await prisma.timeEntry.findMany({
            where: { companyId, userId, startTime: { gte: startOfWeek } },
            orderBy: { startTime: 'desc' },
            include: TIMESHEET_INCLUDE,
        });

        // An entry still running counts up to now, so today's total is live.
        const seconds = (entry: (typeof entries)[number]) =>
            entry.duration ?? Math.max(0, Math.floor((now.getTime() - entry.startTime.getTime()) / 1000));

        const todayEntries = entries.filter((e) => e.startTime >= startOfToday);
        const sum = (rows: typeof entries, type?: string) =>
            rows.filter((e) => !type || e.type === type).reduce((acc, e) => acc + seconds(e), 0);

        // Per-job breakdown of today, so a technician can see where the day went.
        const byJob = new Map<string, { jobId: string | null; title: string; travel: number; onSite: number }>();
        for (const entry of todayEntries) {
            if (entry.type !== 'TRAVEL' && entry.type !== 'WRENCH') continue;
            const key = entry.jobId ?? 'none';
            const row = byJob.get(key) ?? {
                jobId: entry.jobId,
                title: entry.job?.title ?? 'Unassigned time',
                travel: 0,
                onSite: 0,
            };
            if (entry.type === 'TRAVEL') row.travel += seconds(entry);
            else row.onSite += seconds(entry);
            byJob.set(key, row);
        }

        const active = entries.find((e) => !e.endTime) ?? null;

        // Travel and on-site are the only kinds the system generates. Admin and
        // break time can still exist from an office adjustment, so it is reported
        // as "other" rather than left out — otherwise the split would not add up
        // to the total and the screen would look broken.
        const other = (rows: typeof entries) =>
            rows.filter((e) => e.type !== 'TRAVEL' && e.type !== 'WRENCH').reduce((acc, e) => acc + seconds(e), 0);

        return {
            today: {
                total: sum(todayEntries),
                travel: sum(todayEntries, 'TRAVEL'),
                onSite: sum(todayEntries, 'WRENCH'),
                other: other(todayEntries),
                jobs: [...byJob.values()].sort((a, b) => b.travel + b.onSite - (a.travel + a.onSite)),
            },
            week: {
                total: sum(entries),
                travel: sum(entries, 'TRAVEL'),
                onSite: sum(entries, 'WRENCH'),
                other: other(entries),
                start: startOfWeek,
            },
            // What the clock is doing right now, and which job drives it.
            active: active
                ? {
                      id: active.id,
                      type: active.type,
                      startTime: active.startTime,
                      job: active.job ? { id: active.job.id, title: active.job.title } : null,
                  }
                : null,
            entries: todayEntries,
        };
    },

    /**
     * TimeEntry has no soft-delete column, so this is a hard delete — but the
     * full before-image is written to the audit log first, so a misclick on a
     * payroll record is always recoverable from the trail.
     */
    deleteEntry: async (
        id: string,
        companyId: string,
        scopeToUserId: string | undefined,
        actorUserId: string,
        reason?: string,
    ) => {
        const entry = await prisma.timeEntry.findFirst({ where: { id, companyId, ...(scopeToUserId ? { userId: scopeToUserId } : {}) } });
        if (!entry) throw new AppError('Time entry not found', StatusCodes.NOT_FOUND);

        await writeAudit(companyId, actorUserId, 'TIME_ENTRY_DELETED', id, {
            before: snapshot(entry as EntryWithRelations),
            after: null,
            reason: reason ?? null,
        });

        return await prisma.timeEntry.delete({
            where: { id }
        });
    }
};

/** Build a CSV of filtered timesheet entries for the office to download. */
export function buildTimesheetCsv(
    rows: EntryWithRelations[],
    formatDateTime: (d: Date | string) => string,
): string {
    const header = ['Technician', 'Email', 'Type', 'Start', 'End', 'Duration (h)', 'Job', 'Note', 'Check'];
    const esc = (v: unknown) => {
        const s = v == null ? '' : neutraliseCsvText(String(v));
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = rows.map((e) =>
        [
            personName(e.user),
            e.user?.email ?? '',
            e.type,
            formatDateTime(e.startTime),
            e.endTime ? formatDateTime(e.endTime) : '',
            (entrySeconds(e) / 3600).toFixed(2),
            e.job?.title ?? '',
            e.description ?? '',
            e.needsReview ? 'Check this: the end time is assumed' : '',
        ]
            .map(esc)
            .join(','),
    );
    return [header.join(','), ...lines].join('\n');
}
