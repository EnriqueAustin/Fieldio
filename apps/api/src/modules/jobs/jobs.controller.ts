import { Request, Response } from 'express';
import { StatusCodes } from 'http-status-codes';
import { AppError } from '../../middleware/error';
import { forField } from '../../utils/field-customer';
import { jobsService, PAUSE_REASONS, type JobListFilters } from './jobs.service';
import { runBulkJobAction } from './jobs-bulk';
import { z } from 'zod';
import { locationFixSchema } from '../tracking/location-ping';
import { scheduleWarningsForJob } from '../scheduling/schedule-warnings';
import { assertMayOverride, sendConflict } from '../scheduling/scheduling.controller';
import { ScheduleConflictError } from '../scheduling/scheduling.service';

const updateStatusSchema = z.object({
    // CANCELED is accepted here only so the service can point the caller at
    // /jobs/:id/cancel with a clear 400 instead of a generic enum error.
    status: z.enum(['REQUESTED', 'ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'PAUSED', 'COMPLETED', 'CANCELED']),
    // Real tap time for offline-queued status changes; validated here and in the
    // service against a [now-24h, now+2min] window before it's trusted.
    clientAt: z.string().datetime().optional(),
    // The device's position at "Start route", so the first en-route message can
    // carry an ETA. Only used for EN_ROUTE by the assigned tech/crew.
    location: locationFixSchema.optional(),
    // Why a tech paused; only stored on an actual move into PAUSED.
    pause: z
        .object({ reason: z.enum(PAUSE_REASONS), note: z.string().trim().max(500).optional() })
        .optional(),
});

/** Office jobs-list filters from the query string. Bad dates or oversized text
 *  are dropped rather than turned into 500s. */
function parseListFilters(query: Request['query']): JobListFilters {
    const str = (v: unknown, max = 100) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
    const toDate = (v: unknown) => {
        const s = str(v, 40);
        if (!s) return undefined;
        const d = new Date(s);
        return Number.isNaN(d.getTime()) ? undefined : d;
    };
    return {
        from: toDate(query.from),
        to: toDate(query.to),
        uninvoiced: query.uninvoiced === '1' || query.uninvoiced === 'true',
        q: str(query.q),
        techId: str(query.techId, 64),
        sort: query.sort === 'scheduled' ? 'scheduled' : 'recent',
    };
}

const toggleChecklistSchema = z.object({
    isCompleted: z.boolean(),
});

export const jobsController = {
    create: async (req: Request, res: Response) => {
        const job = await jobsService.create(req.user!.companyId, req.user!.userId, req.body);
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { job } });
    },

    quickCreate: async (req: Request, res: Response) => {
        try {
            assertMayOverride(req);
            const job = await jobsService.quickCreate(req.user!.companyId, req.user!.userId, req.body);
            const warnings = await scheduleWarningsForJob(req.user!.companyId, job);
            res.status(StatusCodes.CREATED).json({ status: 'success', data: { job, warnings } });
        } catch (err) {
            if (err instanceof ScheduleConflictError) return void sendConflict(req, res, err);
            throw err;
        }
    },

    update: async (req: Request, res: Response) => {
        const job = await jobsService.update(
            req.params.id, req.user!.companyId, req.user!.userId, req.body
        );
        const scheduleTouched = 'scheduledStart' in (req.body ?? {}) || 'scheduledEnd' in (req.body ?? {});
        const warnings = scheduleTouched ? await scheduleWarningsForJob(req.user!.companyId, job) : [];
        res.status(StatusCodes.OK).json({ status: 'success', data: { job, warnings } });
    },

    getAssignedToMe: async (req: Request, res: Response) => {
        const jobs = await jobsService.getAssignedToTech(req.user!.companyId, req.user!.userId);
        res.status(StatusCodes.OK).json({ status: 'success', data: { jobs } });
    },

    getOne: async (req: Request, res: Response) => {
        const job = await jobsService.getOne(req.params.id, req.user!.companyId, req.user!.userId, req.user!.role);
        res.status(StatusCodes.OK).json({ status: 'success', data: { job } });
    },

    getAll: async (req: Request, res: Response) => {
        const page = Number(req.query.page) || 1;
        const limit = Number(req.query.limit) || 20;
        const status = req.query.status as string;
        const branchId = (req.query.branchId as string | undefined) || undefined;
        const result = await jobsService.getAll(
            req.user!.companyId,
            page,
            Math.min(Math.max(limit, 1), 200),
            status,
            branchId,
            parseListFilters(req.query),
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: result });
    },

    // Tab badge counts for the jobs list, under the same filters minus status.
    getListCounts: async (req: Request, res: Response) => {
        const branchId = (req.query.branchId as string | undefined) || undefined;
        const counts = await jobsService.getListCounts(req.user!.companyId, branchId, parseListFilters(req.query));
        res.status(StatusCodes.OK).json({ status: 'success', data: { counts } });
    },

    updateStatus: async (req: Request, res: Response) => {
        const { status, clientAt, location, pause } = updateStatusSchema.parse(req.body);
        const job = await jobsService.updateStatus(
            req.params.id, req.user!.companyId, status, req.user!.userId, clientAt, req.user!.role, location,
            status === 'PAUSED' ? pause : undefined,
        );
        res.status(StatusCodes.OK).json({
            status: 'success',
            data: { job: req.user!.role === 'TECHNICIAN' ? forField(job) : job },
        });
    },

    toggleChecklist: async (req: Request, res: Response) => {
        const { isCompleted } = toggleChecklistSchema.parse(req.body);
        const item = await jobsService.toggleChecklist(
            req.params.id, req.params.checkId, req.user!.companyId, isCompleted,
            req.user!.userId, req.user!.role
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { item } });
    },

    addNote: async (req: Request, res: Response) => {
        const { message, kind, officeOnly } = z
            .object({
                message: z.string().min(1).max(2000),
                kind: z.enum(['internal_note', 'quote_request']).optional(),
                officeOnly: z.boolean().optional(),
            })
            .parse(req.body);
        const note = await jobsService.addNote(
            req.params.id, req.user!.companyId, req.user!.userId, message, req.user!.role, kind, officeOnly
        );
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { note } });
    },

    addSignature: async (req: Request, res: Response) => {
        const { signerName, signatureDataUrl, signatureUrl } = req.body;
        const signature = await jobsService.addSignature(
            req.params.id, req.user!.companyId, req.user!.userId,
            signerName, signatureDataUrl, signatureUrl, req.user!.role
        );
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { signature } });
    },

    bulk: async (req: Request, res: Response) => {
        const result = await runBulkJobAction(req.user!.companyId, req.user!.userId, req.body);
        res.status(StatusCodes.OK).json({ status: 'success', data: result });
    },

    cancel: async (req: Request, res: Response) => {
        const { reason, notifyCustomer } = z
            .object({ reason: z.string().min(3).max(500), notifyCustomer: z.boolean().optional().default(true) })
            .parse(req.body);
        const job = await jobsService.cancel(
            req.params.id, req.user!.companyId, req.user!.userId, reason, { notifyCustomer }
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { job } });
    },

    reopen: async (req: Request, res: Response) => {
        const { reason, notifyCustomer } = z
            .object({ reason: z.string().min(1), notifyCustomer: z.boolean().optional() })
            .parse(req.body);
        const { job, unscheduledReason } = await jobsService.reopen(
            req.params.id, req.user!.companyId, req.user!.userId, reason, { notifyCustomer }
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { job, unscheduledReason } });
    },

    followUp: async (req: Request, res: Response) => {
        const input = z
            .object({ title: z.string().max(200).optional(), note: z.string().max(2000).optional() })
            .parse(req.body ?? {});
        const job = await jobsService.followUp(req.params.id, req.user!.companyId, req.user!.userId, input);
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { job } });
    },

    completeByOffice: async (req: Request, res: Response) => {
        const { note } = z.object({ note: z.string().max(1000).optional() }).parse(req.body ?? {});
        const job = await jobsService.completeByOffice(
            req.params.id, req.user!.companyId, req.user!.userId, note
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { job } });
    },

    addLineItem: async (req: Request, res: Response) => {
        const item = await jobsService.addLineItem(
            req.params.id, req.user!.companyId, req.body, req.user!.userId, req.user!.role
        );
        // The service prices the line from the price book; a technician must not
        // get that price back.
        if (req.user!.role === 'TECHNICIAN') {
            const { unitPrice: _unitPrice, total: _total, unitCost: _unitCost, ...priceFree } = item as typeof item & Record<string, unknown>;
            res.status(StatusCodes.CREATED).json({ status: 'success', data: { item: priceFree } });
            return;
        }
        if (req.user!.role === 'DISPATCHER' || req.user!.role === 'CSR') {
            const { unitCost: _unitCost, ...costFree } = item as typeof item & Record<string, unknown>;
            res.status(StatusCodes.CREATED).json({ status: 'success', data: { item: costFree } });
            return;
        }
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { item } });
    },

    updateLineItem: async (req: Request, res: Response) => {
        // Pricing is office work; checked here as well as on the route.
        if (req.user!.role === 'TECHNICIAN') {
            throw new AppError('Only the office can edit line item prices', StatusCodes.FORBIDDEN);
        }
        const item = await jobsService.updateLineItem(
            req.params.id, req.params.itemId, req.user!.companyId, req.user!.userId, req.body
        );
        if (req.user!.role === 'DISPATCHER' || req.user!.role === 'CSR') {
            const { unitCost: _unitCost, ...costFree } = item as typeof item & Record<string, unknown>;
            res.status(StatusCodes.OK).json({ status: 'success', data: { item: costFree } });
            return;
        }
        res.status(StatusCodes.OK).json({ status: 'success', data: { item } });
    },

    setDiscount: async (req: Request, res: Response) => {
        const discount = await jobsService.setDiscount(req.params.id, req.user!.companyId, req.user!.userId, req.body);
        res.status(StatusCodes.OK).json({ status: 'success', data: { discount } });
    },

    setLineItemQuantity: async (req: Request, res: Response) => {
        const { quantity } = z.object({ quantity: z.number() }).parse(req.body);
        const item = await jobsService.setLineItemQuantity(
            req.params.id, req.params.itemId, req.user!.companyId, req.user!.userId, quantity
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { item } });
    },

    removeLineItem: async (req: Request, res: Response) => {
        await jobsService.removeLineItem(
            req.params.id, req.params.itemId, req.user!.companyId, req.user!.userId, req.user!.role
        );
        res.status(StatusCodes.OK).json({ status: 'success' });
    },

    addChecklistItem: async (req: Request, res: Response) => {
        const item = await jobsService.addChecklistItem(
            req.params.id, req.user!.companyId, req.body, req.user!.userId, req.user!.role
        );
        res.status(StatusCodes.CREATED).json({ status: 'success', data: { item } });
    },

    updateChecklistItem: async (req: Request, res: Response) => {
        const item = await jobsService.updateChecklistItem(req.params.id, req.params.checkId, req.user!.companyId, req.body);
        res.status(StatusCodes.OK).json({ status: 'success', data: { item } });
    },

    removeChecklistItem: async (req: Request, res: Response) => {
        await jobsService.removeChecklistItem(req.params.id, req.params.checkId, req.user!.companyId);
        res.status(StatusCodes.OK).json({ status: 'success' });
    },

    getSiteHistory: async (req: Request, res: Response) => {
        const history = await jobsService.getSiteHistory(
            req.params.id, req.user!.companyId, req.user!.userId, req.user!.role
        );
        res.status(StatusCodes.OK).json({ status: 'success', data: { history } });
    },

    softDelete: async (req: Request, res: Response) => {
        await jobsService.softDelete(req.params.id, req.user!.companyId, req.user!.userId);
        res.status(StatusCodes.OK).json({ status: 'success' });
    },
};
