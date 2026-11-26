import { describe, expect, it } from 'vitest';
import { computeBookingWindows, isOfferedWindowStart, type BusinessHours } from '../src/modules/bookings/booking-slots';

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
