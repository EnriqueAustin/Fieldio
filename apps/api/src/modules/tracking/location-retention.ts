import { prisma } from '@fieldio/database';
import { config } from '../../config/env';
import { logger } from '../../utils/logger';

/**
 * POPIA: technician location history is kept only as long as dispatch needs
 * it. Live map, ETAs and route planning read the last 24 hours at most; route
 * playback reads one day at a time. Everything else (time on site, timesheets,
 * job history) comes from jobs, time entries and geofence events, never from
 * these pings, so deleting old pings loses only the drawn route line.
 */
export const DEFAULT_LOCATION_RETENTION_DAYS = 90;

/** Rows per delete. Small enough that each statement holds locks only briefly. */
export const LOCATION_PURGE_BATCH_SIZE = 5_000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The configured retention, falling back to the default (config is empty in tests). */
export function locationRetentionDays(): number {
    const days = Number(config.LOCATION_RETENTION_DAYS);
    return Number.isInteger(days) && days >= 1 ? days : DEFAULT_LOCATION_RETENTION_DAYS;
}

/** Pings created before this moment are deleted by the clean-up. */
export function locationRetentionCutoff(retainDays = locationRetentionDays(), now = new Date()): Date {
    return new Date(now.getTime() - retainDays * DAY_MS);
}

/**
 * Delete location pings older than `retainDays`, oldest first, in batches of
 * `batchSize` so a large backlog never becomes one long table-locking delete.
 * Returns the number of rows deleted.
 */
export async function purgeOldLocationPings(
    retainDays = locationRetentionDays(),
    batchSize = LOCATION_PURGE_BATCH_SIZE,
): Promise<number> {
    const cutoff = locationRetentionCutoff(retainDays);
    let deleted = 0;
    for (;;) {
        const batch = await prisma.userLocationPing.findMany({
            where: { createdAt: { lt: cutoff } },
            orderBy: { createdAt: 'asc' },
            select: { id: true },
            take: batchSize,
        });
        if (batch.length === 0) break;
        const { count } = await prisma.userLocationPing.deleteMany({
            where: { id: { in: batch.map((row) => row.id) } },
        });
        deleted += count;
        if (batch.length < batchSize) break;
    }
    return deleted;
}

export function startLocationRetentionScheduler(): void {
    const run = () =>
        purgeOldLocationPings()
            .then((count) => {
                if (count > 0) logger.info({ count, retainDays: locationRetentionDays() }, 'Old location pings deleted');
            })
            .catch((err) => logger.warn({ err: (err as Error).message }, 'Location ping clean-up failed'));
    run();
    setInterval(run, DAY_MS).unref?.();
}
