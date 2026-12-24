import { prisma } from '@fieldio/database';
import { closeOpenEntries, isPastCap } from '../time-tracking/timeTracking.service';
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

export interface CrewMember {
    id: string;
    name: string;
    firstName: string;
}

/**
 * Who works each job: the assigned tech first, then their van's crew, then anyone else who clocked
 * time on it. Names only, because dispatchers and technicians both see the result.
 */
export async function crewByJob(
    companyId: string,
    jobs: { id: string; techId: string | null; vanId: string | null }[],
): Promise<Map<string, CrewMember[]>> {
    if (jobs.length === 0) return new Map();
    const vanIds = [...new Set(jobs.map((j) => j.vanId).filter((v): v is string => !!v))];
    const [members, entries] = await Promise.all([
        vanIds.length
            ? prisma.vanMember.findMany({ where: { vanId: { in: vanIds }, van: { companyId } }, select: { vanId: true, userId: true } })
            : [],
        prisma.timeEntry.findMany({
            where: { companyId, jobId: { in: jobs.map((j) => j.id) } },
            select: { jobId: true, userId: true },
            distinct: ['jobId', 'userId'],
        }),
    ]);

    const idsByJob = new Map(
        jobs.map((job) => [
            job.id,
            [
                ...new Set([
                    ...(job.techId ? [job.techId] : []),
                    ...members.filter((m) => job.vanId && m.vanId === job.vanId).map((m) => m.userId),
                    ...entries.filter((e) => e.jobId === job.id).map((e) => e.userId),
                ]),
            ],
        ]),
    );
    const users = await prisma.user.findMany({
        where: { companyId, id: { in: [...new Set([...idsByJob.values()].flat())] } },
        select: { id: true, firstName: true, lastName: true, email: true },
    });
    const byId = new Map(
        users.map((u): [string, CrewMember] => {
            const fallback = u.email?.split('@')[0] ?? 'Technician';
            return [u.id, {
                id: u.id,
                name: [u.firstName, u.lastName].filter(Boolean).join(' ') || fallback,
                firstName: u.firstName || fallback,
            }];
        }),
    );
    return new Map(
        [...idsByJob].map(([jobId, ids]) => [jobId, ids.map((id) => byId.get(id)).filter((c): c is CrewMember => !!c)]),
    );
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
        const open = (await prisma.timeEntry.findMany({ where: { companyId, userId, endTime: null } }))
            .filter((e) => !isPastCap(e, effective));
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
