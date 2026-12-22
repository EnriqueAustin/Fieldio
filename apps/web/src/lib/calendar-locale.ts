import type { LocaleInput } from "@fullcalendar/core";

const SA_TIME_ZONE = "Africa/Johannesburg";

/** Day/month order and Monday start; the time formats keep every clock at 24 hours. */
export const SA_CALENDAR = {
    locale: {
        code: "en-za",
        buttonText: { today: "Today", month: "Month", week: "Week", day: "Day" },
    } satisfies LocaleInput,
    firstDay: 1,
    dayHeaderFormat: { weekday: "short", day: "numeric", month: "short", omitCommas: true },
    eventTimeFormat: { hour: "2-digit", minute: "2-digit", hour12: false },
    slotLabelFormat: { hour: "2-digit", minute: "2-digit", hour12: false },
} as const;

/** Month cells sit under weekday columns, so their header carries no date. */
export const SA_MONTH_VIEW = { dayHeaderFormat: { weekday: "short" } } as const;

export const companyTimeZone = (timeZone?: string | null): string => {
    if (!timeZone) return SA_TIME_ZONE;
    try {
        new Intl.DateTimeFormat("en-ZA", { timeZone });
        return timeZone;
    } catch {
        return SA_TIME_ZONE;
    }
};

/** The company's wall clock at an instant, held in a Date's UTC fields. */
const wallClockUtc = (instant: Date, timeZone: string): Date => {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", {
            timeZone,
            hourCycle: "h23",
            year: "numeric",
            month: "numeric",
            day: "numeric",
            hour: "numeric",
            minute: "numeric",
            second: "numeric",
        })
            .formatToParts(instant)
            .map((p) => [p.type, Number(p.value)])
    );
    return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second));
};

/**
 * FullCalendar can't convert named time zones without a plugin: it ignores UTC offsets in what it
 * is given and hands back Dates whose UTC fields are the wall clock. So every time that enters a
 * calendar goes through toCalendarTime, and every Date it returns goes through fromCalendarDate.
 */
export const toCalendarTime = (value: string | Date, timeZone: string): string => {
    const instant = new Date(value);
    return Number.isNaN(instant.getTime()) ? "" : wallClockUtc(instant, timeZone).toISOString().slice(0, 19);
};

export const fromCalendarDate = (calendarDate: Date, timeZone: string): Date => {
    const wall = calendarDate.getTime();
    const offsetAt = (ms: number) => wallClockUtc(new Date(ms), timeZone).getTime() - Math.floor(ms / 1000) * 1000;
    // The second pass settles instants near a daylight-saving change.
    const guess = wall - offsetAt(wall);
    return new Date(wall - offsetAt(guess));
};

/** A browser-local Date showing the company's wall clock, for date-fns formatting and grouping. */
export const inCompanyZone = (value: string | Date, timeZone: string): Date =>
    new Date(toCalendarTime(value, timeZone));
