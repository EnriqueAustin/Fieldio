import { prisma } from '@fieldio/database';
import { StatusCodes } from 'http-status-codes';
import { AppError } from '../../middleware/error';
import { formatDateTimeInTimeZone, getCompanyTimezone } from '../../utils/timezone';
import { closedAt } from '../time-tracking/timeTracking.service';
import { crewUserIds } from './crew-clock';
import { alertOfficeOnce } from './field-access';

const TAP_LABEL: Record<string, string> = {
    EN_ROUTE: 'On the way',
    ON_SITE: 'On site',
    PAUSED: 'Paused',
    COMPLETED: 'Completed',
};

async function canceledAt(companyId: string, jobId: string): Promise<Date | null> {
    const [audits, events] = await Promise.all([
        prisma.auditLog.findMany({
            where: { companyId, entityType: 'JOB', entityId: jobId, action: 'JOB_CANCELED' },
            select: { createdAt: true },
        }),
        prisma.jobTimelineEvent.findMany({ where: { companyId, jobId, type: 'CANCELED' }, select: { createdAt: true } }),
    ]);
    const times = (audits.length ? audits : events).map((r) => r.createdAt.getTime());
    return times.length ? new Date(Math.max(...times)) : null;
}

/**
 * A status tap that arrives for a cancelled job. The job stays cancelled and no customer
 * hears about it, but hours worked before the cancellation are booked and the office is
 * told. A tap made afterwards is refused, so the technician learns the job is off.
 *
 * `at` is the trusted tap time, or null when there is none.
 */
export async function recordTapOnCanceledJob(
    job: { id: string; title: string; techId: string | null; vanId: string | null },
    tap: { companyId: string; userId: string; status: string; at: Date | null; onCrew: boolean },
): Promise<void> {
    const { companyId, userId, status, at } = tap;
    const label = TAP_LABEL[status];
    const canceled = await canceledAt(companyId, job.id);
    if (!at || !canceled || at >= canceled) {
        const when = canceled ? ` on ${formatDateTimeInTimeZone(canceled, await getCompanyTimezone(companyId))}` : '';
        throw new AppError(
            `The office cancelled this job${when}, so "${label ?? 'this change'}" was not saved. Phone the office if you worked on it.`,
            StatusCodes.CONFLICT,
            true,
            'JOB_CANCELED',
        );
    }
    if (!label) return;

    const mates = tap.onCrew ? (await crewUserIds(companyId, job)).filter((id) => id !== userId) : [];
    let booked = await bookHours(companyId, job.id, userId, status, at, canceled, true);
    for (const mate of mates) booked = (await bookHours(companyId, job.id, mate, status, at, canceled, false)) || booked;

    if (booked) {
        await prisma.jobTimelineEvent.create({
            data: {
                companyId, jobId: job.id, type: 'LATE_FIELD_WORK',
                message: `${label}, tapped before the job was cancelled and sent afterwards`,
                actorId: userId, createdAt: at,
            },
        }).catch(() => undefined);
    }
    await alertOfficeOnce(companyId, job.id, userId, canceled, {
        title: 'Check a cancelled job',
        message: (person, title) =>
            `${person} had already started "${title}" when it was cancelled, but had no signal. The hours are saved on the job. Check them, and whether the customer should be charged.`,
    });
}

/**
 * Applies one tap to one person's clock. A start runs to the cancellation until a later tap
 * says otherwise, so its end is marked as assumed. Sending the same tap twice changes nothing.
 */
async function bookHours(
    companyId: string, jobId: string, userId: string, status: string, at: Date, canceled: Date, isActor: boolean,
): Promise<boolean> {
    const type = status === 'EN_ROUTE' ? 'TRAVEL' : status === 'ON_SITE' ? 'WRENCH' : null;
    const around = await prisma.timeEntry.findMany({
        where: { companyId, userId, startTime: { lt: canceled }, OR: [{ endTime: null }, { endTime: { gt: at } }] },
    });
    const covering = around.filter((e) => e.startTime <= at);
    const mine = covering.filter((e) => e.jobId === jobId);
    if (type && mine.some((e) => e.type === type)) return false;
    if (!isActor && covering.some((e) => e.jobId !== jobId)) return false;

    // Anything else ended by a tap or by the office, and that time stands.
    const adjustable = mine.filter((e) => !e.endTime || e.needsReview || e.endTime.getTime() === canceled.getTime());
    if (type && adjustable.length < mine.length) return false;
    for (const entry of adjustable) {
        await prisma.timeEntry.update({ where: { id: entry.id }, data: closedAt(entry.startTime, at) });
    }
    if (!type) return adjustable.length > 0;

    // Only clocks that were running at the tap: a job started since then keeps its own.
    for (const other of covering.filter((e) => e.jobId !== jobId && (!e.endTime || e.needsReview))) {
        await prisma.timeEntry.update({ where: { id: other.id }, data: closedAt(other.startTime, at) });
    }
    const nextStart = Math.min(canceled.getTime(), ...around.filter((e) => e.startTime > at).map((e) => e.startTime.getTime()));
    await prisma.timeEntry.create({
        data: {
            companyId, jobId, userId, type, startTime: at,
            ...closedAt(at, new Date(nextStart)),
            needsReview: true,
            description: `Auto-clocked on ${status} (before the job was cancelled)`,
        },
    });
    return true;
}
