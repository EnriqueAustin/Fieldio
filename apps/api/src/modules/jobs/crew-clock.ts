import { prisma } from '@fieldio/database';
import { closeOpenEntries } from '../time-tracking/timeTracking.service';
import { notificationService } from '../../services/notifications/notification.service';
import { jobPushLink } from '../../utils/push-link';
import { logger } from '../../utils/logger';

interface CrewJob {
    id: string;
    title: string;
    techId: string | null;
    vanId: string | null;
}

/** Everyone working the job: the assigned tech plus the members of its van. */
export async function crewUserIds(companyId: string, job: Pick<CrewJob, 'techId' | 'vanId'>): Promise<string[]> {
    const members = job.vanId
        ? await prisma.vanMember.findMany({ where: { vanId: job.vanId, van: { companyId } }, select: { userId: true } })
        : [];
    return [...new Set([job.techId, ...members.map((m) => m.userId)].filter((v): v is string => !!v))];
}

/**
 * Mirrors a status change onto the rest of the crew's clocks so a two-person job
 * bills both people, not just the one who tapped. A crew member who is clocked in
 * on a different job is left alone: only the person actually driving the status
 * may move their own clock off another job.
 */
export async function clockCrewMates(
    companyId: string,
    job: CrewJob,
    actorId: string | null,
    status: string,
    effective: Date,
): Promise<string[]> {
    const mates = (await crewUserIds(companyId, job)).filter((id) => id !== actorId);
    const clockType = status === 'EN_ROUTE' ? 'TRAVEL' : status === 'ON_SITE' ? 'WRENCH' : null;

    for (const userId of mates) {
        const open = await prisma.timeEntry.findMany({ where: { companyId, userId, endTime: null } });
        const running = clockType ? open.find((e) => e.jobId === job.id && e.type === clockType) : undefined;
        await closeOpenEntries(companyId, userId, effective, running?.id, job.id);

        const busyElsewhere = open.some((e) => e.jobId !== job.id);
        if (clockType && !running && !busyElsewhere) {
            await prisma.timeEntry.create({
                data: {
                    companyId, jobId: job.id, userId,
                    type: clockType, startTime: effective,
                    description: `Auto-clocked on ${status} (crew)`,
                },
            });
        }
    }
    return mates;
}

const CREW_VERB: Record<string, string> = {
    EN_ROUTE: 'is on the way to',
    ON_SITE: 'has arrived at',
    PAUSED: 'paused',
    COMPLETED: 'completed',
};

/** Tells the rest of the crew what their mate just did, so nobody learns it from the customer. */
export async function notifyCrewMates(
    companyId: string,
    job: CrewJob,
    mateIds: string[],
    actorId: string,
    status: string,
): Promise<void> {
    const verb = CREW_VERB[status];
    if (!verb || mateIds.length === 0) return;
    try {
        const actor = await prisma.user.findFirst({ where: { id: actorId, companyId }, select: { firstName: true, lastName: true } });
        const name = [actor?.firstName, actor?.lastName].filter(Boolean).join(' ') || 'Your crew mate';
        await Promise.all(
            mateIds.map((userId) =>
                notificationService.notifyUser(userId, companyId, 'ALERT', `${name} ${verb} a shared job`, job.title, jobPushLink(job.id)),
            ),
        );
    } catch (err) {
        logger.warn({ jobId: job.id, err: (err as Error).message }, 'Crew status notification failed');
    }
}
