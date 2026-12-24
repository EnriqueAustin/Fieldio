import { prisma } from '@fieldio/database';
import { tappedAt } from '../../middleware/tap-time';
import { notificationService } from '../../services/notifications/notification.service';
import { logger } from '../../utils/logger';
import { personName } from '../../utils/person-name';
import { isAssignedToJob } from '../tracking/job-location';
import { crewUserIds } from './crew-clock';

const CREW_REMOVED = 'JOB_CREW_REMOVED';
const LATE_WORK = 'JOB_LATE_FIELD_WORK';
// The tap time comes from the phone, so late access has to end; a phone keeps unsent work no longer than this.
const LATE_WORK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type Crew = { techId: string | null; vanId: string | null };

/** Remembers who a job was taken from and when, so work they did before that still counts when it syncs. */
export async function recordCrewRemoved(companyId: string, jobId: string, before: Crew, after: Crew, actorId?: string | null) {
    if (before.techId === after.techId && before.vanId === after.vanId) return;
    const [was, now] = await Promise.all([crewUserIds(companyId, before), crewUserIds(companyId, after)]);
    const userIds = was.filter((id) => !now.includes(id));
    if (userIds.length === 0) return;
    await prisma.auditLog.create({
        data: {
            companyId,
            userId: actorId ?? null,
            action: CREW_REMOVED,
            entityId: jobId,
            entityType: 'JOB',
            metadata: { userIds },
            createdAt: new Date(),
        },
    });
}

/**
 * Whether a technician may write to a job: they are on it, or they tapped this
 * while they still were and it only reached us after the job was reassigned.
 * `removedAt` is set in the second case. Null means no access.
 */
export async function fieldAccess(
    job: { id: string } & Crew,
    companyId: string,
    userId: string,
): Promise<{ removedAt: Date | null } | null> {
    if (await isAssignedToJob({ ...job, companyId }, userId)) return { removedAt: null };
    const at = tappedAt();
    if (!at || Date.now() - at.getTime() > LATE_WORK_WINDOW_MS) return null;
    const removals = await prisma.auditLog.findMany({
        where: { companyId, entityType: 'JOB', entityId: job.id, action: CREW_REMOVED, createdAt: { gt: at } },
        orderBy: { createdAt: 'asc' },
    });
    const removal = removals.find((r) => (r.metadata as { userIds?: string[] } | null)?.userIds?.includes(userId));
    if (!removal) return null;
    await alertOfficeOnce(companyId, job.id, userId, removal.createdAt, {
        title: 'Check a reassigned job',
        message: (person, title) =>
            `${person} worked on "${title}" without signal before you reassigned it. The work is saved on the job. Check it before someone else goes out.`,
    });
    return { removedAt: removal.createdAt };
}

/** Tells the office about late work once per person and job since the office changed it at `since`. */
export async function alertOfficeOnce(
    companyId: string, jobId: string, userId: string, since: Date,
    alert: { title: string; message: (person: string, jobTitle: string) => string },
) {
    try {
        const told = await prisma.auditLog.findFirst({
            where: { companyId, entityId: jobId, userId, action: LATE_WORK, createdAt: { gt: since } },
        });
        if (told) return;
        await prisma.auditLog.create({
            data: { companyId, userId, action: LATE_WORK, entityId: jobId, entityType: 'JOB', createdAt: new Date() },
        });
        const [job, tech] = await Promise.all([
            prisma.job.findFirst({ where: { id: jobId, companyId }, select: { title: true } }),
            prisma.user.findFirst({ where: { id: userId, companyId }, select: { firstName: true, lastName: true, email: true } }),
        ]);
        await notificationService.notifyStaff(
            companyId,
            alert.title,
            alert.message(tech ? personName(tech) : 'A technician', job?.title ?? 'a job'),
            `/jobs/${jobId}`,
        );
    } catch (err) {
        logger.warn({ jobId, err: (err as Error).message }, 'Late field work alert failed');
    }
}
