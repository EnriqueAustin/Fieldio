export interface Slot {
    techId?: string | null;
    vanId?: string | null;
    start?: string | null;
    /** Left out when the list it comes from doesn't show an end. */
    end?: string | null;
}

const instant = (at?: string | null) => (at ? new Date(at).toISOString() : null);

/** The booking a move starts from. Sent along, so the server can refuse to undo a change made meanwhile. */
export const loadedSlot = (slot: Slot) => ({
    techId: slot.techId || null,
    vanId: slot.vanId || null,
    scheduledStart: instant(slot.start),
    ...(slot.end === undefined ? {} : { scheduledEnd: instant(slot.end) }),
});

interface SavedJob {
    techId?: string | null;
    vanId?: string | null;
    scheduledStart?: string | null;
    scheduledEnd?: string | null;
}

/**
 * Remembers what the server answered to a move until the board shows it, so a second quick
 * move of the same job starts from the first one and not from the old picture.
 */
export function createSavedSlots() {
    const saved = new Map<string, { slot: Slot; shownThen: string }>();
    const look = (slot: Slot | undefined) => JSON.stringify(slot ? loadedSlot(slot) : null);
    return {
        remember(jobId: string, shown: Slot | undefined, job: SavedJob) {
            const slot = { techId: job.techId, vanId: job.vanId, start: job.scheduledStart, end: job.scheduledEnd ?? null };
            saved.set(jobId, { slot, shownThen: look(shown) });
        },
        /** The saved slot until the board shows something newer than the picture from before it. */
        current(jobId: string, shown: Slot | undefined): Slot | undefined {
            const entry = saved.get(jobId);
            if (!entry) return shown;
            if (!shown || look(shown) === entry.shownThen) return entry.slot;
            saved.delete(jobId);
            return shown;
        },
        /** After a refused move only the refreshed board can be trusted. */
        forget: (jobId: string) => void saved.delete(jobId),
    };
}
