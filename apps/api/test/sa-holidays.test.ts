import { describe, expect, it } from 'vitest';
import { saPublicHolidayName } from '../src/lib/sa-holidays';
import { evaluateScheduleWarnings } from '../src/modules/scheduling/schedule-warnings';

describe('saPublicHolidayName', () => {
    it('knows the fixed holidays', () => {
        expect(saPublicHolidayName(2026, 12, 25)).toBe('Christmas Day');
        expect(saPublicHolidayName(2026, 12, 16)).toBe('Day of Reconciliation');
        expect(saPublicHolidayName(2026, 6, 15)).toBeNull();
    });

    it('computes the Easter holidays', () => {
        // Easter Sunday 2026 is 5 April.
        expect(saPublicHolidayName(2026, 4, 3)).toBe('Good Friday');
        expect(saPublicHolidayName(2026, 4, 6)).toBe('Family Day');
        // Easter Sunday 2025 is 20 April.
        expect(saPublicHolidayName(2025, 4, 18)).toBe('Good Friday');
        expect(saPublicHolidayName(2025, 4, 21)).toBe('Family Day');
    });

    it('moves a Sunday holiday to the Monday', () => {
        // 16 Jun 2024 (Youth Day) was a Sunday.
        expect(saPublicHolidayName(2024, 6, 17)).toBe('Youth Day (observed)');
    });

    it('pushes past a Monday that is already a holiday', () => {
        // 25 Dec 2022 was a Sunday and 26 Dec is Goodwill, so Christmas is observed on the 27th.
        expect(saPublicHolidayName(2022, 12, 26)).toBe('Day of Goodwill');
        expect(saPublicHolidayName(2022, 12, 27)).toBe('Christmas Day (observed)');
    });
});

describe('evaluateScheduleWarnings', () => {
    const weekdays = { open: true, start: '07:30', end: '17:00' };
    const businessHours = {
        mon: weekdays, tue: weekdays, wed: weekdays, thu: weekdays, fri: weekdays,
        sat: { open: false, start: '08:00', end: '13:00' },
        sun: { open: false, start: '08:00', end: '17:00' },
    };
    const settings = { businessHours, timeZone: 'Africa/Johannesburg' };
    const at = (iso: string) => new Date(`${iso}+02:00`);

    it('is quiet for a normal working slot', () => {
        expect(evaluateScheduleWarnings(at('2026-12-24T09:00:00'), at('2026-12-24T10:00:00'), settings)).toEqual([]);
    });

    it('flags a public holiday that is also inside opening hours', () => {
        const warnings = evaluateScheduleWarnings(at('2026-12-25T10:00:00'), at('2026-12-25T11:00:00'), settings);
        expect(warnings.map((w) => w.code)).toEqual(['PUBLIC_HOLIDAY']);
        expect(warnings[0].message).toMatch(/Christmas Day/);
    });

    it('flags a closed day', () => {
        const warnings = evaluateScheduleWarnings(at('2026-12-19T21:00:00'), at('2026-12-19T22:00:00'), settings);
        expect(warnings.map((w) => w.code)).toEqual(['CLOSED_DAY']);
    });

    it('flags a time before opening and a visit running past closing', () => {
        const early = evaluateScheduleWarnings(at('2026-12-24T04:00:00'), at('2026-12-24T05:00:00'), settings);
        expect(early.map((w) => w.code)).toEqual(['OUTSIDE_HOURS']);
        const late = evaluateScheduleWarnings(at('2026-12-24T16:30:00'), at('2026-12-24T17:30:00'), settings);
        expect(late.map((w) => w.code)).toEqual(['OUTSIDE_HOURS']);
    });

    it('reads the day in the company time zone, not UTC', () => {
        // 23:30 UTC on Thursday is 01:30 Friday in Johannesburg.
        const warnings = evaluateScheduleWarnings(new Date('2026-12-24T23:30:00Z'), new Date('2026-12-25T00:30:00Z'), settings);
        expect(warnings.map((w) => w.code)).toContain('PUBLIC_HOLIDAY');
    });
});
