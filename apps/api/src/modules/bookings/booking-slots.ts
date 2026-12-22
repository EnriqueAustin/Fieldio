import { localYmd, zonedInstant } from '../portal/portal-reschedule';
import { findClosedDate, type ClosedDate } from '../company/closed-dates';
import { isSaPublicHoliday } from './sa-public-holidays';

const SA_TIME_ZONE = 'Africa/Johannesburg';

/** One day's opening hours as stored in company settings ("HH:MM"). */
export interface DayHours {
    open: boolean;
    start: string;
    end: string;
}

export type BusinessHours = Record<'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat', DayHours>;

export interface BookingWindow {
    start: Date;
    end: Date;
}

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
};

/**
 * Arrival windows a customer can request on the public booking page: fixed-length
 * windows inside each open day's business hours (company time zone), at least
 * `minNoticeHours` ahead, and only while fewer jobs overlap the window than the
 * company has technicians. Like Jobber/ServiceM8 online booking, this offers
 * an arrival window, not a guaranteed slot; the office still confirms it.
 */
export function computeBookingWindows(opts: {
    businessHours: BusinessHours;
    timeZone: string;
    now: Date;
    techCount: number;
    busy: BookingWindow[];
    horizonDays?: number;
    minNoticeHours?: number;
    windowMinutes?: number;
    closedDates?: ClosedDate[];
}): BookingWindow[] {
    const {
        businessHours,
        timeZone,
        now,
        busy,
        horizonDays = 14,
        minNoticeHours = 2,
        windowMinutes = 120,
    } = opts;
    // A company with no technicians set up yet can still take one job at a time.
    const capacity = Math.max(1, opts.techCount);
    const earliest = now.getTime() + minNoticeHours * 3600_000;
    const today = localYmd(now, timeZone);
    const out: BookingWindow[] = [];

    for (let i = 0; i <= horizonDays; i++) {
        const day = new Date(Date.UTC(today.y, today.m, today.d + i));
        // Online booking is not an emergency service: public holidays are never offered.
        if (timeZone === SA_TIME_ZONE && isSaPublicHoliday(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate())) continue;
        if (findClosedDate(opts.closedDates, day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate())) continue;
        const hours = businessHours[DAY_KEYS[day.getUTCDay()]];
        if (!hours?.open) continue;
        const open = toMinutes(hours.start);
        const close = toMinutes(hours.end);
        if (close <= open) continue;
        const midnight = zonedInstant(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 0, timeZone).getTime();

        for (let m = open; m + windowMinutes <= close; m += windowMinutes) {
            const start = midnight + m * 60_000;
            const end = start + windowMinutes * 60_000;
            if (start < earliest) continue;
            const overlapping = busy.filter((b) => b.start.getTime() < end && b.end.getTime() > start).length;
            if (overlapping < capacity) out.push({ start: new Date(start), end: new Date(end) });
        }
    }
    return out;
}

/** True when `at` is the start of one of the offered windows. */
export function isOfferedWindowStart(windows: BookingWindow[], at: Date): BookingWindow | null {
    return windows.find((w) => w.start.getTime() === at.getTime()) ?? null;
}
