import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { isAssignedToJob } from './job-location';
import { locationFixSchema, recordLocationPing } from './location-ping';
import { locationRetentionCutoff, locationRetentionDays } from './location-retention';

// The user always comes from the token, never the body (unknown keys such as
// `userId` are stripped), so a device can only report its own position.
const pingSchema = locationFixSchema.extend({
    jobId: z.string().min(1).max(64).optional(),
});

const NOT_EN_ROUTE = "Location is only shared while you're on the way to a job";

/**
 * POPIA: a technician's location is only collected while they are driving to
 * a job. With a jobId the job must be theirs (or their van's) and EN_ROUTE;
 * without one they must have some EN_ROUTE job.
 */
async function assertMayShareLocation(companyId: string, userId: string, jobId: string | undefined) {
    if (jobId) {
        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId, deletedAt: null },
            select: { companyId: true, techId: true, vanId: true, status: true },
        });
        if (!job || !(await isAssignedToJob(job, userId))) {
            throw new AppError('You can only share your location for your own jobs', StatusCodes.FORBIDDEN);
        }
        if (job.status !== 'EN_ROUTE') throw new AppError(NOT_EN_ROUTE, StatusCodes.CONFLICT);
        return;
    }

    const own = await prisma.job.findFirst({
        where: { companyId, techId: userId, status: 'EN_ROUTE', deletedAt: null },
        select: { id: true },
    });
    if (own) return;
    const vans = await prisma.vanMember.findMany({
        where: { userId, van: { companyId } },
        select: { vanId: true },
    });
    const crewJob = vans.length
        ? await prisma.job.findFirst({
              where: { companyId, vanId: { in: vans.map((v) => v.vanId) }, status: 'EN_ROUTE', deletedAt: null },
              select: { id: true },
          })
        : null;
    if (!crewJob) throw new AppError(NOT_EN_ROUTE, StatusCodes.CONFLICT);
}

export const trackingController = {
    /**
     * Technician's device pings their location while en route. Broadcasts to
     * dispatchers via socket. We persist sparsely — only one ping per ~30s — to
     * keep the table small.
     */
    ping: async (req: Request, res: Response) => {
        const body = pingSchema.parse(req.body);
        const userId = req.user!.userId;
        const companyId = req.user!.companyId;

        await assertMayShareLocation(companyId, userId, body.jobId);
        await recordLocationPing({
            companyId,
            userId,
            fix: { lat: body.lat, lng: body.lng, accuracy: body.accuracy },
        });

        res.status(StatusCodes.NO_CONTENT).send();
    },

    /**
     * Latest position per technician — for dispatcher map view.
     */
    latest: async (req: Request, res: Response) => {
        const companyId = req.user!.companyId;
        // Pull last 24h of pings, group client-side to latest per user.
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const pings = await prisma.userLocationPing.findMany({
            where: { companyId, createdAt: { gte: since } },
            orderBy: { createdAt: 'desc' },
            include: {
                user: {
                    select: {
                        id: true,
                        email: true,
                        role: true,
                    },
                },
            },
        });
        const seen = new Set<string>();
        const latest = [];
        for (const p of pings) {
            if (seen.has(p.userId)) continue;
            seen.add(p.userId);
            latest.push(p);
        }

        const activeJobs = await prisma.job.findMany({
            where: {
                companyId,
                techId: { in: latest.map((ping) => ping.userId) },
                status: { in: ['ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'PAUSED'] },
            },
            include: {
                customer: { select: { name: true } },
                property: { select: { addressLine1: true, city: true, geoLat: true, geoLng: true } },
            },
            orderBy: { updatedAt: 'desc' },
        });

        const jobByTech = new Map(activeJobs.map((job) => [job.techId, job]));

        res.json({
            status: 'success',
            data: {
                pings: latest.map((ping) => {
                    const activeJob = jobByTech.get(ping.userId);
                    return {
                        id: ping.id,
                        userId: ping.userId,
                        lat: ping.lat,
                        lng: ping.lng,
                        accuracy: ping.accuracy,
                        createdAt: ping.createdAt,
                        isStale: Date.now() - ping.createdAt.getTime() > 15 * 60 * 1000,
                        user: ping.user,
                        activeJob: activeJob
                            ? {
                                  id: activeJob.id,
                                  title: activeJob.title,
                                  status: activeJob.status,
                                  scheduledStart: activeJob.scheduledStart,
                                  customerName: activeJob.customer.name,
                                  address: `${activeJob.property.addressLine1}, ${activeJob.property.city}`,
                                  destination:
                                      activeJob.property.geoLat != null &&
                                      activeJob.property.geoLng != null
                                      ? {
                                            lat: activeJob.property.geoLat,
                                            lng: activeJob.property.geoLng,
                                        }
                                      : null,
                              }
                            : null,
                    };
                }),
            },
        });
    },

    /**
     * Route playback for a single technician over a date range.
     * Returns: pings (route polyline), jobs worked (with actualStart/actualEnd),
     * geofence events, time-on-site totals.
     */
    playback: async (req: Request, res: Response) => {
        const companyId = req.user!.companyId;
        const userId = req.params.userId;
        const dayStr = (req.query.date as string) || new Date().toISOString().slice(0, 10);
        const start = new Date(`${dayStr}T00:00:00.000Z`);
        const end = new Date(`${dayStr}T23:59:59.999Z`);

        const [pings, jobs, geofence] = await Promise.all([
            prisma.userLocationPing.findMany({
                where: { companyId, userId, createdAt: { gte: start, lte: end } },
                orderBy: { createdAt: 'asc' },
                select: { id: true, lat: true, lng: true, createdAt: true, accuracy: true },
            }),
            prisma.job.findMany({
                where: {
                    companyId, techId: userId,
                    deletedAt: null,
                    OR: [
                        { actualStart: { gte: start, lte: end } },
                        { scheduledStart: { gte: start, lte: end } },
                    ],
                },
                include: {
                    customer: { select: { name: true } },
                    property: { select: { addressLine1: true, city: true, geoLat: true, geoLng: true } },
                },
                orderBy: { scheduledStart: 'asc' },
            }),
            prisma.geofenceEvent.findMany({
                where: { companyId, userId, createdAt: { gte: start, lte: end } },
                orderBy: { createdAt: 'asc' },
            }),
        ]);

        const jobSummaries = jobs.map((j) => {
            let onSiteMs: number | null = null;
            if (j.actualStart && j.actualEnd) {
                onSiteMs = j.actualEnd.getTime() - j.actualStart.getTime();
            }
            return {
                id: j.id,
                title: j.title,
                status: j.status,
                customer: j.customer.name,
                address: `${j.property.addressLine1}, ${j.property.city}`,
                destination: j.property.geoLat != null && j.property.geoLng != null
                    ? { lat: j.property.geoLat, lng: j.property.geoLng } : null,
                scheduledStart: j.scheduledStart,
                scheduledEnd: j.scheduledEnd,
                actualStart: j.actualStart,
                actualEnd: j.actualEnd,
                onSiteMinutes: onSiteMs ? Math.round(onSiteMs / 60000) : null,
            };
        });

        const totalOnSiteMin = jobSummaries.reduce((s, j) => s + (j.onSiteMinutes ?? 0), 0);
        // Pings older than the retention period are deleted daily, so a day
        // before the cutoff has no route line even though its jobs still show.
        const routeRetentionDays = locationRetentionDays();
        const routeDeleted = end.getTime() < locationRetentionCutoff(routeRetentionDays).getTime();

        res.json({
            status: 'success',
            data: {
                userId,
                date: dayStr,
                pings,
                jobs: jobSummaries,
                geofence,
                routeRetentionDays,
                routeDeleted,
                totals: {
                    jobsWorked: jobSummaries.length,
                    onSiteMinutes: totalOnSiteMin,
                    pingsRecorded: pings.length,
                },
            },
        });
    },

    /** List all techs that have any pings or jobs on a given date. */
    activeTechs: async (req: Request, res: Response) => {
        const companyId = req.user!.companyId;
        const dayStr = (req.query.date as string) || new Date().toISOString().slice(0, 10);
        const start = new Date(`${dayStr}T00:00:00.000Z`);
        const end = new Date(`${dayStr}T23:59:59.999Z`);

        const [pingUserIds, jobUserIds] = await Promise.all([
            prisma.userLocationPing.findMany({
                where: { companyId, createdAt: { gte: start, lte: end } },
                select: { userId: true },
                distinct: ['userId'],
            }),
            prisma.job.findMany({
                where: {
                    companyId, deletedAt: null,
                    techId: { not: null },
                    OR: [
                        { actualStart: { gte: start, lte: end } },
                        { scheduledStart: { gte: start, lte: end } },
                    ],
                },
                select: { techId: true },
                distinct: ['techId'],
            }),
        ]);

        const ids = Array.from(new Set([
            ...pingUserIds.map(p => p.userId),
            ...jobUserIds.map(j => j.techId!).filter(Boolean),
        ]));

        if (ids.length === 0) return void res.json({ status: 'success', data: { techs: [] } });

        const users = await prisma.user.findMany({
            where: { companyId, id: { in: ids } },
            select: { id: true, email: true, firstName: true, lastName: true },
        });
        res.json({ status: 'success', data: { techs: users } });
    },
};
