import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
    db: { job: { findMany: vi.fn() } },
    updateSchedule: vi.fn(),
    completeByOffice: vi.fn(),
    cancel: vi.fn(),
}));
vi.mock('@fieldio/database', () => ({ prisma: h.db }));
vi.mock('../src/modules/scheduling/scheduling.service', () => ({
    schedulingService: { updateSchedule: h.updateSchedule },
}));
vi.mock('../src/modules/jobs/jobs.service', () => ({
    jobsService: { completeByOffice: h.completeByOffice, cancel: h.cancel },
}));
vi.mock('../src/utils/timezone', async (orig) => ({
    ...(await orig<typeof import('../src/utils/timezone')>()),
    getCompanyTimezone: vi.fn(async () => 'Africa/Johannesburg'),
}));

import { movedWindow, runBulkJobAction } from '../src/modules/jobs/jobs-bulk';
import { AppError } from '../src/middleware/error';

const TZ = 'Africa/Johannesburg';

beforeEach(() => vi.clearAllMocks());

describe('movedWindow', () => {
    it('keeps the local start time and the length', () => {
        // 07:30–09:30 SAST on 3 Dec
        const w = movedWindow(
            { scheduledStart: new Date('2026-12-03T05:30:00Z'), scheduledEnd: new Date('2026-12-03T07:30:00Z') },
            '2026-12-21',
            TZ,
        );
        expect(w.scheduledStart.toISOString()).toBe('2026-12-21T05:30:00.000Z');
        expect(w.scheduledEnd?.toISOString()).toBe('2026-12-21T07:30:00.000Z');
    });

    it('puts an unscheduled job in at 08:00 local with no end', () => {
        const w = movedWindow({ scheduledStart: null, scheduledEnd: null }, '2026-12-21', TZ);
        expect(w.scheduledStart.toISOString()).toBe('2026-12-21T06:00:00.000Z');
        expect(w.scheduledEnd).toBeNull();
    });
});

describe('runBulkJobAction', () => {
    const jobs = [
        { id: 'j1', title: 'Leak', scheduledStart: null, scheduledEnd: null },
        { id: 'j2', title: 'Geyser', scheduledStart: null, scheduledEnd: null },
    ];

    it('assigns through the schedule path and reports each failure with its reason', async () => {
        h.db.job.findMany.mockResolvedValue(jobs);
        h.updateSchedule
            .mockResolvedValueOnce({})
            .mockRejectedValueOnce(new AppError('Tech is already booked: "Leak"', 409));

        const out = await runBulkJobAction('co', 'u1', { action: 'assign', jobIds: ['j1', 'j2', 'nope'], techId: 't1' });

        expect(h.updateSchedule).toHaveBeenCalledWith('j1', 'co', { techId: 't1' });
        expect(out.done).toEqual(['j1']);
        expect(out.failed).toEqual([
            { id: 'j2', title: 'Geyser', error: 'Tech is already booked: "Leak"' },
            { id: 'nope', error: 'Job not found' },
        ]);
    });

    it('only loads jobs from the caller\'s company', async () => {
        h.db.job.findMany.mockResolvedValue([]);
        await runBulkJobAction('co', 'u1', { action: 'complete', jobIds: ['j1'] });
        expect(h.db.job.findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'co', deletedAt: null });
        expect(h.completeByOffice).not.toHaveBeenCalled();
    });

    it('cancels with the reason and hides unexpected errors', async () => {
        h.db.job.findMany.mockResolvedValue(jobs);
        h.cancel.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('db exploded'));
        const out = await runBulkJobAction('co', 'u1', { action: 'cancel', jobIds: ['j1', 'j2'], reason: 'Duplicate' });
        expect(h.cancel).toHaveBeenCalledWith('j1', 'co', 'u1', 'Duplicate', { notifyCustomer: true });
        expect(out.failed).toEqual([{ id: 'j2', title: 'Geyser', error: 'Something went wrong' }]);
    });

    it('passes notifyCustomer through and rejects a non-boolean', async () => {
        h.db.job.findMany.mockResolvedValue(jobs);
        h.cancel.mockResolvedValue({});
        await runBulkJobAction('co', 'u1', { action: 'cancel', jobIds: ['j1'], reason: 'Duplicate', notifyCustomer: false });
        expect(h.cancel).toHaveBeenCalledWith('j1', 'co', 'u1', 'Duplicate', { notifyCustomer: false });
        await expect(
            runBulkJobAction('co', 'u1', { action: 'cancel', jobIds: ['j1'], reason: 'Duplicate', notifyCustomer: 'no' })
        ).rejects.toThrow();
    });

    it('passes the customer-notice choice through on a bulk reschedule', async () => {
        h.db.job.findMany.mockResolvedValue(jobs);
        h.updateSchedule.mockResolvedValue({});
        await runBulkJobAction('co', 'u1', { action: 'reschedule', jobIds: ['j1'], date: '2026-12-21', notifyCustomer: true });
        await runBulkJobAction('co', 'u1', { action: 'reschedule', jobIds: ['j2'], date: '2026-12-21' });
        expect(h.updateSchedule.mock.calls[0][2]).toMatchObject({ notifyCustomer: true });
        expect(h.updateSchedule.mock.calls[1][2]).toMatchObject({ notifyCustomer: false });
    });

    it('rejects a bad request before touching any job', async () => {
        await expect(runBulkJobAction('co', 'u1', { action: 'cancel', jobIds: ['j1'] })).rejects.toThrow();
        await expect(runBulkJobAction('co', 'u1', { action: 'assign', jobIds: [], techId: 't' })).rejects.toThrow();
        expect(h.db.job.findMany).not.toHaveBeenCalled();
    });
});
