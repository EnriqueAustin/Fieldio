import { describe, expect, it } from 'vitest';
import { computeBookingWindows, isOfferedWindowStart, type BusinessHours } from '../src/modules/bookings/booking-slots';
import { isSaPublicHoliday } from '../src/modules/bookings/sa-public-holidays';

const hours: BusinessHours = {
    mon: { open: true, start: '08:00', end: '17:00' },
    tue: { open: true, start: '08:00', end: '17:00' },
    wed: { open: true, start: '08:00', end: '17:00' },
    thu: { open: true, start: '08:00', end: '17:00' },
    fri: { open: true, start: '08:00', end: '17:00' },
    sat: { open: true, start: '08:00', end: '13:00' },
    sun: { open: false, start: '08:00', end: '17:00' },
};
const TZ = 'Africa/Johannesburg'; // UTC+2, no DST
// Thursday 26 Nov 2026, 10:00 SAST.
const now = new Date('2026-11-26T08:00:00Z');

describe('computeBookingWindows', () => {
    const windows = computeBookingWindows({ businessHours: hours, timeZone: TZ, now, techCount: 2, busy: [], horizonDays: 3 });
    const sast = (d: Date) => new Date(d.getTime() + 2 * 3600_000).toISOString().slice(0, 16);

    it('offers 2-hour windows inside business hours in the company time zone', () => {
        const fri = windows.filter((w) => sast(w.start).startsWith('2026-11-27'));
        expect(fri.map((w) => sast(w.start).slice(11))).toEqual(['08:00', '10:00', '12:00', '14:00']);
        expect(sast(fri[3].end).slice(11)).toBe('16:00');
    });

    it('respects the minimum notice and skips closed days', () => {
        const today = windows.filter((w) => sast(w.start).startsWith('2026-11-26'));
        // 10:00 now + 2h notice → 12:00 is the first window today.
        expect(today[0] && sast(today[0].start).slice(11)).toBe('12:00');
        expect(windows.some((w) => sast(w.start).startsWith('2026-11-29'))).toBe(false); // Sunday
        const sat = windows.filter((w) => sast(w.start).startsWith('2026-11-28'));
        expect(sat.map((w) => sast(w.start).slice(11))).toEqual(['08:00', '10:00']);
    });

    it('offers nothing on a company closed date', () => {
        const open = computeBookingWindows({
            businessHours: hours, timeZone: TZ, now, techCount: 2, busy: [], horizonDays: 3,
            closedDates: [{ date: '2026-11-27', reason: 'Stocktake' }],
        });
        expect(open.some((w) => sast(w.start).startsWith('2026-11-27'))).toBe(false);
        expect(open).toHaveLength(windows.length - 4);
    });

    it('closes a window once every technician is booked in it', () => {
        const busyStart = new Date('2026-11-27T06:00:00Z'); // Fri 08:00 SAST
        const busy = [
            { start: busyStart, end: new Date(busyStart.getTime() + 3600_000) },
            { start: busyStart, end: new Date(busyStart.getTime() + 2 * 3600_000) },
        ];
        const two = computeBookingWindows({ businessHours: hours, timeZone: TZ, now, techCount: 2, busy, horizonDays: 3 });
        expect(isOfferedWindowStart(two, busyStart)).toBeNull();
        const three = computeBookingWindows({ businessHours: hours, timeZone: TZ, now, techCount: 3, busy, horizonDays: 3 });
        expect(isOfferedWindowStart(three, busyStart)).not.toBeNull();
    });

    it('only accepts exact offered window starts', () => {
        expect(isOfferedWindowStart(windows, new Date('2026-11-29T00:00:00Z'))).toBeNull(); // 02:00 Sunday
        expect(isOfferedWindowStart(windows, new Date('2026-11-27T06:00:00Z'))).not.toBeNull();
    });
});

describe('South African public holidays', () => {
    it('knows the fixed and moveable holidays', () => {
        expect(isSaPublicHoliday(2026, 11, 25)).toBe(true); // Christmas Day
        expect(isSaPublicHoliday(2026, 11, 26)).toBe(true); // Day of Goodwill
        expect(isSaPublicHoliday(2026, 3, 3)).toBe(true); // Good Friday 2026
        expect(isSaPublicHoliday(2026, 3, 6)).toBe(true); // Family Day 2026
        expect(isSaPublicHoliday(2027, 2, 26)).toBe(true); // Good Friday 2027
        expect(isSaPublicHoliday(2024, 2, 29)).toBe(true); // Good Friday 2024 (Easter 31 March)
        expect(isSaPublicHoliday(2026, 10, 27)).toBe(false);
    });

    it('moves a Sunday holiday to the Monday', () => {
        // 16 Dec 2029 is a Sunday.
        expect(isSaPublicHoliday(2029, 11, 17)).toBe(true);
        // 27 Apr 2025 (Freedom Day) was a Sunday, so Monday 28 April was the holiday.
        expect(isSaPublicHoliday(2025, 3, 28)).toBe(true);
    });

    it('offers no windows on a public holiday, even in a company that works that weekday', () => {
        const thursdayBefore = new Date('2026-12-22T08:00:00Z');
        const open = computeBookingWindows({ businessHours: hours, timeZone: TZ, now: thursdayBefore, techCount: 2, busy: [], horizonDays: 6 });
        const sast = (d: Date) => new Date(d.getTime() + 2 * 3600_000).toISOString().slice(0, 10);
        const days = new Set(open.map((w) => sast(w.start)));
        expect(days.has('2026-12-24')).toBe(true);
        expect(days.has('2026-12-25')).toBe(false); // Friday, Christmas Day
        expect(days.has('2026-12-26')).toBe(false); // Saturday, Day of Goodwill
        expect(days.has('2026-12-28')).toBe(true);
    });
});
