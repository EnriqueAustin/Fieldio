import { describe, expect, it, vi } from 'vitest';

vi.mock('@fieldio/database', () => ({ prisma: {} }));

import { computeFreeSlots } from '../src/modules/scheduling/free-slots';

const TZ = 'Africa/Johannesburg';
const weekday = { open: true, start: '08:00', end: '17:00' };
const closed = { open: false, start: '08:00', end: '17:00' };
const HOURS = { sun: closed, mon: weekday, tue: weekday, wed: weekday, thu: weekday, fri: weekday, sat: closed };
// Mon 21 Dec 2026, 06:00 SAST
const NOW = new Date('2026-12-21T04:00:00Z');
const sast = (iso: string) => new Date(`${iso}+02:00`);

const run = (busyByTech: Map<string, { start: Date; end: Date }[]>, extra: Partial<Parameters<typeof computeFreeSlots>[0]> = {}) =>
    computeFreeSlots({ businessHours: HOURS, timeZone: TZ, now: NOW, durationMin: 60, techIds: ['a', 'b'], busyByTech, ...extra });

describe('computeFreeSlots', () => {
    it('starts at opening time, two spaced slots a day, skipping closed days', () => {
        const slots = run(new Map(), { limit: 6 });
        expect(slots.map((s) => s.start.toISOString())).toEqual([
            sast('2026-12-21T08:00:00').toISOString(),
            sast('2026-12-21T09:00:00').toISOString(),
            sast('2026-12-22T08:00:00').toISOString(),
            sast('2026-12-22T09:00:00').toISOString(),
            sast('2026-12-23T08:00:00').toISOString(),
            sast('2026-12-23T09:00:00').toISOString(),
        ]);
    });

    it('skips times when every tech is booked and names who is free', () => {
        const busy = new Map([
            ['a', [{ start: sast('2026-12-21T08:00:00'), end: sast('2026-12-21T12:00:00') }]],
            ['b', [{ start: sast('2026-12-21T07:00:00'), end: sast('2026-12-21T10:30:00') }]],
        ]);
        const [first] = run(busy, { limit: 1 });
        expect(first.start.toISOString()).toBe(sast('2026-12-21T10:30:00').toISOString());
        expect(first.techIds).toEqual(['b']);
    });

    it('puts the tech with the lighter day first', () => {
        const busy = new Map([
            ['a', [{ start: sast('2026-12-21T14:00:00'), end: sast('2026-12-21T15:00:00') }]],
            ['b', []],
        ]);
        const [first] = run(busy, { limit: 1 });
        expect(first.techIds).toEqual(['b', 'a']);
    });

    it('needs room for the whole job before closing and respects notice', () => {
        const late = new Date('2026-12-21T13:30:00Z'); // 15:30 SAST
        const slots = run(new Map(), { now: late, durationMin: 120, limit: 1 });
        // Today only has 15:30–17:00 left after notice; a 2h job goes to tomorrow.
        expect(slots[0].start.toISOString()).toBe(sast('2026-12-22T08:00:00').toISOString());
    });

    it('returns nothing without techs', () => {
        expect(run(new Map(), { techIds: [] })).toEqual([]);
    });
});
