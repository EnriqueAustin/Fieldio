export const DEFAULT_DROP_MINUTES = 60;
const MIN_DROP_MINUTES = 15;
const MAX_DROP_MINUTES = 600;
const DURATION_TYPE_PREFIX = "application/x-fieldio-minutes-";

/** Whole minutes a dragged job should occupy, kept inside what the board can place. */
export const dropMinutes = (value: unknown): number => {
    const minutes = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(minutes) || minutes <= 0) return DEFAULT_DROP_MINUTES;
    return Math.min(MAX_DROP_MINUTES, Math.max(MIN_DROP_MINUTES, Math.round(minutes)));
};

/**
 * Browsers hide a drag's data until the drop, but list its types the whole way.
 * The job's length rides as a type name so the board can size its ghost while hovering.
 */
export const durationDragType = (minutes: number): string => `${DURATION_TYPE_PREFIX}${dropMinutes(minutes)}`;

export const durationFromDragTypes = (types: readonly string[]): number => {
    const hit = types.find((t) => t.startsWith(DURATION_TYPE_PREFIX));
    return dropMinutes(hit ? hit.slice(DURATION_TYPE_PREFIX.length) : undefined);
};

/** "HH:MM" for FullCalendar's event duration. */
export const calendarDuration = (minutes: number): string => {
    const m = dropMinutes(minutes);
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};
