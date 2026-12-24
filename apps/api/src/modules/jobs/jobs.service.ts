import { FIELD_STAFF } from '../../utils/field-staff';
import { fieldCustomer } from '../../utils/field-customer';
import { personName } from '../../utils/person-name';
import type { Prisma } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { assertSignatureSource, isImageDataUrl } from '../../services/stored-file';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { socketService } from '../../services/socket.service';
import { notificationService } from '../../services/notifications/notification.service';
import { PUBLIC_USER_SELECT } from '../../utils/publicSelects';
import { closeJobEntries, closeOpenEntries, isPastCap, noteTapAfterCut, timeSplitByJob } from '../time-tracking/timeTracking.service';
import { fieldAccess, recordCrewRemoved } from './field-access';
import { tappedAt } from '../../middleware/tap-time';
import { clockCrewMates, crewUserIds, notifyCrewMates } from './crew-clock';
import { recordTapOnCanceledJob } from './canceled-job-taps';
import { assertNotChangedElsewhere, editBasisSchema, withFreshJob, writeJobEdit } from './edit-conflict';
import { formatInTimeZone, getCompanyTimezone, startOfDayInTimeZone } from '../../utils/timezone';
import { getMissingRequiredForms } from '../digital-forms/digital-forms.service';
import { config } from '../../config/env';
import { enRouteEtaLabel, isAssignedToJob } from '../tracking/job-location';
import { recordLocationPing, type LocationFixInput } from '../tracking/location-ping';
import { logger } from '../../utils/logger';
import { jobPushLink, jobRemovedPushLink } from '../../utils/push-link';
import { previousAssignees } from '../../utils/reassignment';
// scheduling.service imports jobsService too; the cycle is safe because neither
// side touches the other at module load, only inside function calls.
import {
    assertNoScheduleConflict, notifyCustomerOfBooking, recordOverride, ScheduleConflictError, type ScheduleConflict,
} from '../scheduling/scheduling.service';
import { sendCoalesced } from '../scheduling/notify-coalesce';
import { signPhotoList, signStoredUrl } from '../../services/photo-urls';
import { LINE_ITEM_NEEDS_PRICING, LINE_ITEM_PRICED, unpricedLineItemIds } from './line-pricing';
import { addTemplateChecklistToJob, checklistFromTemplate, findJobTemplateForCompany } from '../job-templates/job-templates.service';
import { jobRef } from '../../utils/doc-numbers';
import { creditedByJob } from '../analytics/applied-credits';
import { computeJobCosting, timeEntrySeconds } from '../analytics/job-costing';
import { resyncDraftInTx, round2 } from '../invoices/invoices.service';
import { assertDiscountFits, discountInputSchema } from '../discounts/discount';
import { findCustomerIdsByPhone } from '../customers/phone-search';

const createJobSchema = z.object({
    projectId: z.string().uuid().optional().nullable(),
    customerId: z.string().uuid(),
    propertyId: z.string().uuid(),
    techId: z.string().uuid().optional(),
    vanId: z.string().uuid().optional().nullable(),
    title: z.string().min(1),
    description: z.string().optional(),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY']).optional(),
    scheduledStart: z.string().datetime().optional(),
    scheduledEnd: z.string().datetime().optional(),
    lineItems: z.array(z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        quantity: z.number().positive().default(1),
        unitPrice: z.number().min(0),
        type: z.enum(['SERVICE', 'MATERIAL', 'LABOR']).default('SERVICE'),
    })).optional(),
    checklist: z.array(z.union([
        z.string().min(1),
        z.object({ label: z.string().trim().min(1).max(200), required: z.boolean().default(false) }),
    ])).optional(),
    templateId: z.string().uuid().optional().nullable(),
});

const updateJobSchema = z.object({
    projectId: z.string().uuid().optional().nullable(),
    templateId: z.string().uuid().nullable().optional(),
    title: z.string().min(1).optional(),
    description: z.string().optional(),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY']).optional(),
    techId: z.string().uuid().nullable().optional(),
    vanId: z.string().uuid().nullable().optional(),
    scheduledStart: z.string().datetime().nullable().optional(),
    scheduledEnd: z.string().datetime().nullable().optional(),
});

// The site address lives on the property; zod would otherwise strip these and return 200.
const PROPERTY_ADDRESS_FIELDS = ['addressLine1', 'addressLine2', 'city', 'state', 'zip'];

const addNoteSchema = z.object({
    message: z.string().min(1),
});

const addSignatureSchema = z.object({
    signerName: z.string().min(1),
    signatureDataUrl: z.string().refine(isImageDataUrl, 'Signature must be a drawn image').optional(),
    signatureUrl: z.string().optional(),
});

const addLineItemSchema = z.object({
    name: z.string().min(1),
    description: z.string().optional(),
    quantity: z.number().positive().default(1),
    // Ignored for technicians: they never set prices (see addLineItem).
    unitPrice: z.number().min(0).optional(),
    type: z.enum(['SERVICE', 'MATERIAL', 'LABOR']).default('SERVICE'),
    priceBookItemId: z.string().uuid().optional(),
});

const updateLineItemSchema = z.object({
    name: z.string().trim().min(1).optional(),
    description: z.string().optional().nullable(),
    quantity: z.number().positive().optional(),
    unitPrice: z.number().min(0).optional(),
});

const addChecklistSchema = z.object({
    label: z.string().trim().min(1).max(200),
    required: z.boolean().optional(),
});

const updateChecklistItemSchema = z.object({
    label: z.string().trim().min(1).max(200).optional(),
    required: z.boolean().optional(),
});

/** Per person and job, so a burst of edits reaches the phone once instead of every time. */
function pushCoalesced(companyId: string, userId: string, jobId: string, run: () => Promise<unknown>) {
    return sendCoalesced(`${companyId}:${userId}:${jobId}`, run, (err) =>
        logger.warn({ jobId, err: err instanceof Error ? err.message : String(err) }, 'Job push failed'));
}

// Cost prices and margin are for the owner and the back office, not dispatch or call-taking.
const COST_HIDDEN_ROLES = ['DISPATCHER', 'CSR'];

const TECH_QUANTITY_TYPES: string[] = ['LABOR', 'MATERIAL'];

// Invoices issued before items stopped carrying cost still have unitCost in their JSON snapshot.
const withoutUnitCost = (items: unknown): unknown =>
    Array.isArray(items)
        ? items.map((item) => {
              if (!item || typeof item !== 'object') return item;
              const { unitCost: _unitCost, ...rest } = item as Record<string, unknown>;
              return rest;
          })
        : items;

const quickCreateSchema = z.object({
    projectId: z.string().uuid().optional().nullable(),
    customerName: z.string().min(1),
    customerPhone: z.string().optional(),
    customerEmail: z.string().email().optional().or(z.literal('')),
    // Optional here, then required below only when no existing site was picked.
    addressLine1: z.string().optional(),
    addressLine2: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional().default(''),
    zip: z.string().optional().default(''),
    title: z.string().min(1),
    description: z.string().optional(),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'EMERGENCY']).optional(),
    techId: z.string().uuid().optional(),
    vanId: z.string().uuid().optional().nullable(),
    scheduledStart: z.string().datetime().optional(),
    scheduledEnd: z.string().datetime().optional(),
    existingCustomerId: z.string().uuid().optional(),
    existingPropertyId: z.string().uuid().optional(),
    templateId: z.string().uuid().optional(),
    // Book over a clash. The controller restricts this to dispatching roles.
    allowOverlap: z.boolean().optional().default(false),
}).superRefine((val, ctx) => {
    if (val.existingPropertyId) return;
    if (!val.addressLine1?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['addressLine1'], message: 'Required' });
    }
    if (!val.city?.trim()) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['city'], message: 'Required' });
    }
});

const JOB_NOTE_ACTION = 'JOB_NOTE_ADDED';


export const PAUSE_REASONS = ['WAITING_PARTS', 'CUSTOMER_NOT_AVAILABLE', 'NEED_HELP', 'WEATHER', 'OTHER'] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];
const PAUSE_REASON_LABEL: Record<PauseReason, string> = {
    WAITING_PARTS: 'Waiting for parts',
    CUSTOMER_NOT_AVAILABLE: 'Customer not available',
    NEED_HELP: 'Needs help',
    WEATHER: 'Weather',
    OTHER: 'Other',
};

export type JobNoteKind = 'internal_note' | 'pause_reason' | 'quote_request';

const normaliseAddressPart = (v?: string | null) =>
    (v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const normaliseStockKey = (v?: string | null) => (v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The assigned-or-van-mate gate reused across every technician-facing job
 * mutation (status, notes, signatures, checklist toggle, line items). A tech may
 * only act on a job assigned directly to them or to a van they crew, or finish
 * sending what they did before it was reassigned. Throws 403 otherwise.
 */
async function assertTechAssigned(
    job: { id: string; techId: string | null; vanId: string | null },
    companyId: string,
    userId: string,
    message: string,
) {
    const access = await fieldAccess(job, companyId, userId);
    if (!access) throw new AppError(message, StatusCodes.FORBIDDEN);
    return access;
}

/**
 * Company-scoped checks for the optional van / project a job is linked to. Same
 * shape as scheduling.service's assertAssigneesInCompany: a foreign or retired
 * van, or another tenant's project, is a 404 rather than a silent cross-link.
 */
async function assertJobLinksInCompany(
    companyId: string,
    links: { vanId?: string | null; projectId?: string | null },
) {
    if (links.vanId) {
        const van = await prisma.van.findFirst({
            where: { id: links.vanId, companyId, active: true },
            select: { id: true },
        });
        if (!van) throw new AppError('Van not found', StatusCodes.NOT_FOUND);
    }
    if (links.projectId) {
        const project = await prisma.project.findFirst({
            where: { id: links.projectId, companyId },
            select: { id: true },
        });
        if (!project) throw new AppError('Project not found', StatusCodes.NOT_FOUND);
    }
}

// Used when a booking has a start but no end and no template duration applies.
// CompanySettings has no default-duration field yet, so this is the company-wide fallback.
const DEFAULT_JOB_DURATION_MIN = 60;

/**
 * A job with a start must always have an end, otherwise it renders as a
 * zero-length slot on the board and never shows as double-booked. When the
 * caller gave no end, the template's duration is used, else the default.
 */
function resolveScheduledEnd(
    start: Date | null,
    end: Date | null,
    templateDurationMin?: number | null,
): Date | null {
    if (!start || end) return end;
    const minutes = templateDurationMin && templateDurationMin > 0 ? templateDurationMin : DEFAULT_JOB_DURATION_MIN;
    return new Date(start.getTime() + minutes * 60 * 1000);
}

/**
 * Once an invoice has gone out (anything past DRAFT, other than a VOID one) the
 * job's line items are what the customer was billed. Changing them would leave
 * the job and the invoice disagreeing, so they are locked unless finance voids
 * it (a credit note corrects the money but leaves the lock). A DRAFT invoice
 * stays editable until money or a credit on it stops it being refreshed. A
 * deposit doesn't: it comes off whatever the new total is.
 */
async function lockedInvoiceIds(
    db: Prisma.TransactionClient,
    companyId: string,
    invoices: ({ id: string; status: string; total: unknown; balance: unknown } | null | undefined)[],
): Promise<Set<string>> {
    const locked = new Set<string>();
    const partlyPaidDrafts: string[] = [];
    for (const invoice of invoices) {
        if (!invoice || invoice.status === 'VOID') continue;
        if (invoice.status !== 'DRAFT') locked.add(invoice.id);
        else if (Number(invoice.balance) < Number(invoice.total)) partlyPaidDrafts.push(invoice.id);
    }
    if (partlyPaidDrafts.length === 0) return locked;
    const [payments, credits] = await Promise.all([
        db.payment.findMany({
            where: { companyId, invoiceId: { in: partlyPaidDrafts }, estimateId: null, status: 'SUCCEEDED' },
            select: { invoiceId: true },
        }),
        db.creditNote.findMany({
            where: { companyId, invoiceId: { in: partlyPaidDrafts }, status: 'APPLIED' },
            select: { invoiceId: true },
        }),
    ]);
    for (const { invoiceId } of [...payments, ...credits]) locked.add(invoiceId!);
    return locked;
}

const linesLocked = async (
    db: Prisma.TransactionClient,
    companyId: string,
    invoice: { id: string; status: string; total: unknown; balance: unknown } | null | undefined,
) => (await lockedInvoiceIds(db, companyId, [invoice])).size > 0;

async function assertLineItemsEditable(jobId: string, companyId: string) {
    const invoice = await prisma.invoice.findFirst({
        where: { jobId, companyId },
        select: { id: true, status: true, total: true, balance: true },
    });
    if (await linesLocked(prisma, companyId, invoice)) {
        throw new AppError(
            'This job has been invoiced, so its line items are locked. Void the invoice to change them, or raise a credit note for corrections.',
            StatusCodes.CONFLICT,
        );
    }
}

/**
 * Booking notifications shared by full create and quick create: the assigned
 * tech is told, the customer gets the appointment confirmation, and the rest of
 * the van crew is told their van has the job.
 */
async function notifyJobBooked(
    job: { id: string; title: string; techId: string | null; vanId: string | null; customerId: string; scheduledStart: Date | null },
    companyId: string,
) {
    if (job.techId) {
        const tech = await prisma.user.findUnique({ where: { id: job.techId } });
        if (tech) {
            await pushCoalesced(companyId, tech.id, job.id, () => notificationService.notifyUser(
                tech.id, companyId, 'JOB_ASSIGNED',
                'New job assigned', `You have been assigned to: ${job.title}`, jobPushLink(job.id)
            ));
            const techName = personName(tech);
            // `event` routes this through the "Booking confirmation" toggle.
            await notificationService.notifyCustomer(job.customerId, companyId, 'APPOINTMENT_REMINDER', {
                event: 'JOB_BOOKED',
                when: job.scheduledStart
                    ? formatInTimeZone(job.scheduledStart, await getCompanyTimezone(companyId))
                    : `soon (technician: ${techName})`,
            });
        }
    }

    if (job.vanId) {
        const vanMembers = await prisma.vanMember.findMany({
            where: { vanId: job.vanId },
            include: { user: true },
        });
        for (const member of vanMembers) {
            if (member.userId !== job.techId) {
                await pushCoalesced(companyId, member.userId, job.id, () => notificationService.notifyUser(
                    member.userId, companyId, 'JOB_ASSIGNED',
                    'New van job', `Your van has been assigned to: ${job.title}`, jobPushLink(job.id)
                ));
            }
        }
    }
}

/** Tells the technician and van crew that a cancelled visit is back on at its old time. */
async function notifyVisitRestored(
    companyId: string,
    job: { id: string; title: string; techId: string | null; vanId: string | null; scheduledStart: Date | null },
) {
    const when = job.scheduledStart ? formatInTimeZone(job.scheduledStart, await getCompanyTimezone(companyId)) : 'time to be confirmed';
    for (const userId of await crewUserIds(companyId, job)) {
        await pushCoalesced(companyId, userId, job.id, () => notificationService.notifyUser(
            userId, companyId, 'JOB_ASSIGNED', 'Job is back on', `${job.title} → ${when}`, jobPushLink(job.id)
        ));
    }
}

/** Why a cancelled visit can't simply go back to its old slot, or null when it can. */
async function whyVisitCannotReturn(
    companyId: string,
    job: { id: string; techId: string | null; vanId: string | null; scheduledStart: Date | null; scheduledEnd: Date | null },
): Promise<string | null> {
    if (!job.scheduledStart || (!job.techId && !job.vanId)) return null;
    if (job.scheduledStart.getTime() <= Date.now()) return 'The time it was booked for has passed';
    const [tech, van] = await Promise.all([
        job.techId
            ? prisma.user.findFirst({ where: { id: job.techId, companyId, ...FIELD_STAFF, status: 'ACTIVE' }, select: { id: true } })
            : true,
        job.vanId ? prisma.van.findFirst({ where: { id: job.vanId, companyId, active: true }, select: { id: true } }) : true,
    ]);
    if (!tech) return 'Its technician is no longer available';
    if (!van) return 'Its van is no longer in use';
    try {
        await assertNoScheduleConflict(
            companyId, job.id,
            { start: job.scheduledStart, end: resolveScheduledEnd(job.scheduledStart, job.scheduledEnd)! },
            { techId: job.techId, vanId: job.vanId },
        );
        return null;
    } catch (err) {
        if (err instanceof ScheduleConflictError) return err.message;
        throw err;
    }
}

/**
 * Van moved on a job (X → Y or X → none): the old crew hears it is off their
 * schedule, the new crew that their van has it. Anyone still on the job (the
 * lead tech, or a member of both vans) hears nothing. The tech side is handled
 * by the caller.
 */
async function notifyVanChange(
    companyId: string,
    job: { id: string; title: string },
    before: { techId: string | null; vanId: string | null },
    after: { techId: string | null; vanId: string | null },
) {
    const crewOf = async (vanId: string | null) =>
        vanId
            ? (await prisma.vanMember.findMany({
                where: { vanId, van: { companyId } },
                select: { userId: true },
            })).map((m) => m.userId)
            : [];
    const [oldCrew, newCrew] = await Promise.all([crewOf(before.vanId), crewOf(after.vanId)]);
    const stillOn = new Set([after.techId, ...newCrew].filter((v): v is string => !!v));
    const alreadyOn = new Set([before.techId, ...oldCrew].filter((v): v is string => !!v));

    for (const userId of new Set(oldCrew)) {
        if (stillOn.has(userId)) continue;
        await pushCoalesced(companyId, userId, job.id, () => notificationService.notifyUser(
            userId, companyId, 'ALERT',
            'Job reassigned', `${job.title} is no longer on your schedule`, jobRemovedPushLink(job.id)
        ));
    }
    for (const userId of new Set(newCrew)) {
        // The new lead tech already got "New job assigned" from the caller.
        if (alreadyOn.has(userId) || userId === after.techId) continue;
        await pushCoalesced(companyId, userId, job.id, () => notificationService.notifyUser(
            userId, companyId, 'JOB_ASSIGNED',
            'New van job', `Your van has been assigned to: ${job.title}`, jobPushLink(job.id)
        ));
    }
}

/**
 * Tells the assigned tech and van crew (in-app, socket, push) that a job is off,
 * and optionally the customer, who is still subject to company settings and
 * opt-out. Best-effort: the cancel already committed, so failures are logged.
 */
async function notifyJobCanceled(
    companyId: string,
    job: { id: string; title: string; techId: string | null; vanId: string | null; customerId: string; scheduledStart: Date | null },
    notifyCustomer: boolean,
) {
    try {
        const crew = job.vanId
            ? (await prisma.vanMember.findMany({
                where: { vanId: job.vanId, van: { companyId } },
                select: { userId: true },
            })).map((m) => m.userId)
            : [];
        const people = new Set([job.techId, ...crew].filter((v): v is string => !!v));
        const when = job.scheduledStart
            ? formatInTimeZone(job.scheduledStart, await getCompanyTimezone(companyId))
            : null;
        await Promise.all([...people].map((userId) => notificationService.notifyUser(
            userId, companyId, 'ALERT',
            'Job cancelled', `${job.title}${when ? ` (${when})` : ''} has been cancelled`, jobRemovedPushLink(job.id)
        )));
        if (notifyCustomer) {
            await notificationService.notifyCustomer(job.customerId, companyId, 'JOB_CANCELED', {
                jobTitle: job.title,
                when,
            });
        }
    } catch (err) {
        logger.warn(
            { jobId: job.id, err: err instanceof Error ? err.message : String(err) },
            'Job cancel notification failed',
        );
    }
}

// Forward lifecycle order for the field status transitions this endpoint accepts.
// CANCELED is terminal and reachable from any state, so it sits outside the chain.
// PAUSED sits beside ON_SITE rather than in the chain; see isBackwardsTransition.
const STATUS_FORWARD_ORDER = ['REQUESTED', 'ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'COMPLETED'] as const;

// Where a paused job may go next: back on the road (e.g. to fetch parts),
// straight back to work on site, or finished.
const RESUME_FROM_PAUSED = ['EN_ROUTE', 'ON_SITE', 'COMPLETED'];

/**
 * A replayed offline action can arrive out of order — e.g. an "ON_SITE" tap that
 * only reaches the server after "COMPLETED" was already recorded. Such a move
 * backwards through the lifecycle is ignored (the job is not reopened and its
 * clock is not restarted). Re-sending the same status is allowed (idempotent).
 */
function isBackwardsTransition(current: string, next: string): boolean {
    if (next === current) return false;
    if (next === 'CANCELED') return false; // a job can be canceled from any state
    if (current === 'PAUSED') return !RESUME_FROM_PAUSED.includes(next);
    // A pause landing after the job was finished or canceled is a stale replay.
    // Pausing from before ON_SITE is not backwards, just invalid (see isInvalidPause).
    if (next === 'PAUSED') return current === 'COMPLETED' || current === 'CANCELED';
    const c = STATUS_FORWARD_ORDER.indexOf(current as (typeof STATUS_FORWARD_ORDER)[number]);
    const n = STATUS_FORWARD_ORDER.indexOf(next as (typeof STATUS_FORWARD_ORDER)[number]);
    if (c === -1) {
        // `current` is terminal (CANCELED): any move back into the field lifecycle
        // is a stale replay.
        return STATUS_FORWARD_ORDER.includes(next as (typeof STATUS_FORWARD_ORDER)[number]);
    }
    if (n === -1) return false;
    return n < c;
}

/** Only work in progress on site can be paused; a pause from before arrival is refused. */
function isInvalidPause(current: string, next: string): boolean {
    return next === 'PAUSED' && (current === 'REQUESTED' || current === 'ASSIGNED' || current === 'EN_ROUTE');
}

// As long as the phone keeps unsent work, so a weekend offline or on a lapsed account still books its real hours.
const TRUSTED_TAP_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The timestamp a status change should stamp. An offline tap replays later, so
 * the phone sends the real tap time as `clientAt`; we trust it only when it is a
 * valid instant inside [now - 7 days, now + 2min] and not earlier than the job's
 * previous stamp. Anything else falls back to server time.
 */
function resolveEffectiveTime(
    clientAt: string | undefined,
    job: { actualStart?: Date | null; createdAt?: Date | null },
    now: Date,
): Date {
    if (!clientAt) return now;
    const d = new Date(clientAt);
    if (Number.isNaN(d.getTime())) return now;
    const earliest = now.getTime() - TRUSTED_TAP_AGE_MS;
    const latest = now.getTime() + 2 * 60 * 1000;
    if (d.getTime() < earliest || d.getTime() > latest) return now;
    const prior = job.actualStart ?? job.createdAt ?? null;
    if (prior && d.getTime() < new Date(prior).getTime()) return now;
    return d;
}

/**
 * Books the hours of someone whose status tap arrives after their job was given
 * to somebody else. Only their own clock moves here, never the job.
 */
async function clockLateStatus(
    job: { id: string; createdAt: Date },
    companyId: string,
    userId: string,
    status: string,
    clientAt: string | undefined,
    removedAt: Date,
): Promise<{ newCrewStarted: boolean; startedAt: Date | null }> {
    const now = new Date();
    const at = resolveEffectiveTime(clientAt, { createdAt: job.createdAt }, now);
    if (at !== now) {
        const type = status === 'EN_ROUTE' ? 'TRAVEL' : status === 'ON_SITE' ? 'WRENCH' : null;
        await closeOpenEntries(companyId, userId, at, undefined, type ? undefined : job.id);
        if (type) {
            await prisma.timeEntry.create({
                data: {
                    companyId, jobId: job.id, userId, type, startTime: at,
                    description: `Auto-clocked on ${status} (before the job was reassigned)`,
                },
            });
        }
    }
    const entries = await prisma.timeEntry.findMany({
        where: { companyId, jobId: job.id },
        select: { userId: true, startTime: true },
    });
    const own = entries.filter((e) => e.userId === userId).map((e) => e.startTime.getTime());
    return {
        newCrewStarted: entries.some((e) => e.userId !== userId && e.startTime >= removedAt),
        startedAt: own.length ? new Date(Math.min(...own)) : null,
    };
}

/** `forTechnician` leaves out office-only notes. Every reader that serves the field must pass it. */
async function getJobNotes(companyId: string, jobIds: string[], opts: { forTechnician: boolean }) {
    if (jobIds.length === 0) return [];

    const notes = await prisma.auditLog.findMany({
        where: {
            companyId,
            entityType: 'JOB',
            entityId: { in: jobIds },
            action: JOB_NOTE_ACTION,
            ...(opts.forTechnician ? { officeOnly: false } : {}),
        },
        orderBy: { createdAt: 'desc' },
        include: {
            user: {
                select: { id: true, email: true, firstName: true, lastName: true, avatarUrl: true },
            },
        },
    });

    return notes.map((note) => {
        const meta = (typeof note.metadata === 'object' && note.metadata ? note.metadata : {}) as Record<string, unknown>;
        return {
        id: note.id,
        jobId: note.entityId,
        message: String(meta.message ?? ''),
        kind: (typeof meta.kind === 'string' ? meta.kind : 'internal_note') as JobNoteKind,
        createdAt: note.createdAt,
        ...(opts.forTechnician ? {} : { officeOnly: note.officeOnly }),
        author: {
            ...note.user,
            name: personName(note.user),
        },
        };
    });
}

/**
 * The stock row a MATERIAL line draws from: the job's van or the tech's own van
 * stock, matched on SKU when the price-book item has one, else on the trimmed,
 * case-insensitive name. A job with no tech or van can match any company row.
 */
async function findStockForLine(
    companyId: string,
    job: { techId: string | null; vanId: string | null },
    line: { name: string; sku?: string | null },
) {
    const scopes: Array<Record<string, unknown>> = [];
    if (job.vanId) scopes.push({ companyId, vanId: job.vanId });
    if (job.techId) scopes.push({ companyId, assignedUserId: job.techId, location: 'VAN' });
    if (scopes.length === 0) scopes.push({ companyId });
    const candidates = (await Promise.all(scopes.map((where) => prisma.inventoryItem.findMany({ where })))).flat();

    const sku = normaliseStockKey(line.sku);
    if (sku) {
        const bySku = candidates.find((c) => normaliseStockKey(c.sku) === sku);
        if (bySku) return bySku;
    }
    const name = normaliseStockKey(line.name);
    return candidates.find((c) => normaliseStockKey(c.name) === name) ?? null;
}

/**
 * Snapshot what each new line item costs the company: from its price-book item
 * when one is linked, else from a price-book item with the same name. Lines
 * with no priced match keep a null cost, which job costing reports as unknown.
 */
export async function withUnitCosts<T extends { name: string; priceBookItemId?: string | null }>(
    db: { priceBookItem: typeof prisma.priceBookItem },
    companyId: string,
    lines: T[],
): Promise<Array<T & { unitCost: number | null; priceBookItemId: string | null }>> {
    if (lines.length === 0) return [];
    const ids = lines.map((l) => l.priceBookItemId).filter((v): v is string => Boolean(v));
    const names = lines.map((l) => l.name).filter(Boolean);
    const book = await db.priceBookItem.findMany({
        where: {
            companyId,
            OR: [
                ...(ids.length ? [{ id: { in: ids } }] : []),
                { name: { in: names, mode: 'insensitive' as const } },
            ],
        },
        select: { id: true, name: true, costPrice: true },
    });
    const byId = new Map(book.map((b) => [b.id, b]));
    const byName = new Map(book.map((b) => [b.name.toLowerCase(), b]));
    return lines.map((l) => {
        const hit = (l.priceBookItemId && byId.get(l.priceBookItemId)) || byName.get(l.name.toLowerCase());
        return {
            ...l,
            unitCost: hit?.costPrice != null ? Number(hit.costPrice) : null,
            priceBookItemId: hit?.id ?? l.priceBookItemId ?? null,
        };
    });
}

export { computeJobCosting };

export interface JobListFilters {
    // Scheduled window, e.g. today or this week.
    from?: Date;
    to?: Date;
    // Done but not billed (also reachable as status=TO_INVOICE).
    uninvoiced?: boolean;
    // Free text: title, customer, site address, or the short job id.
    q?: string;
    // Customers whose phone matches `q`; resolved by getAll/getListCounts.
    phoneCustomerIds?: string[];
    // A user id, or "unassigned" for jobs with neither a tech nor a van.
    techId?: string;
    sort?: 'recent' | 'scheduled';
}

const JOB_STATUSES = ['REQUESTED', 'ASSIGNED', 'EN_ROUTE', 'ON_SITE', 'PAUSED', 'COMPLETED', 'CANCELED'];

/** The office jobs-list filter, shared by the list and its tab counts. Always
 *  scoped to the caller's company. `status` also takes virtual views: OPEN (not
 *  finished or cancelled), IN_PROGRESS, UNSCHEDULED (open, no start time) and
 *  TO_INVOICE (completed, not billed). */
export function buildJobListWhere(
    companyId: string,
    f: JobListFilters & { status?: string; branchId?: string },
): any {
    const and: any[] = [{ companyId, deletedAt: null }];
    if (f.branchId) and.push({ branchId: f.branchId });

    if (f.status === 'UNSCHEDULED') {
        and.push({ scheduledStart: null, status: { notIn: ['COMPLETED', 'CANCELED'] } });
    } else if (f.status === 'TO_INVOICE') {
        and.push({ status: 'COMPLETED' });
        and.push({ OR: [{ invoice: { is: null } }, { invoice: { is: { status: 'VOID' } } }] });
    } else if (f.status === 'IN_PROGRESS') {
        and.push({ status: { in: ['EN_ROUTE', 'ON_SITE', 'PAUSED'] } });
    } else if (f.status === 'OPEN') {
        and.push({ status: { notIn: ['COMPLETED', 'CANCELED'] } });
    } else if (f.status && JOB_STATUSES.includes(f.status)) {
        and.push({ status: f.status });
    }

    if (f.uninvoiced) {
        and.push({ OR: [{ invoice: { is: null } }, { invoice: { is: { status: 'VOID' } } }] });
    }
    if (f.from || f.to) {
        and.push({
            scheduledStart: {
                ...(f.from ? { gte: f.from } : {}),
                ...(f.to ? { lt: f.to } : {}),
            },
        });
    }
    if (f.techId === 'unassigned') {
        and.push({ techId: null, vanId: null });
    } else if (f.techId) {
        // A tech's work includes jobs dispatched to the van they crew.
        and.push({ OR: [{ techId: f.techId }, { van: { members: { some: { userId: f.techId } } } }] });
    }
    const q = f.q?.trim();
    if (q) {
        const contains = { contains: q, mode: 'insensitive' as const };
        and.push({
            OR: [
                { title: contains },
                { customer: { name: contains } },
                { property: { addressLine1: contains } },
                { property: { city: contains } },
                ...(f.phoneCustomerIds?.length ? [{ customerId: { in: f.phoneCustomerIds } }] : []),
                ...(/^[0-9a-f-]{4,36}$/i.test(q) ? [{ id: { startsWith: q.toLowerCase() } }] : []),
            ],
        });
    }
    return { AND: and };
}

/** Phone numbers are stored as free text, so a number typed in any format is matched by its digits. */
async function withPhoneMatches(companyId: string, opts: JobListFilters): Promise<JobListFilters> {
    const q = opts.q?.trim();
    if (!q || opts.phoneCustomerIds) return opts;
    return { ...opts, phoneCustomerIds: await findCustomerIdsByPhone(companyId, q) };
}

export const jobsService = {
    create: async (companyId: string, userId: string, input: z.infer<typeof createJobSchema>) => {
        const parsed = createJobSchema.parse(input);

        const customer = await prisma.customer.findFirst({
            where: { id: parsed.customerId, companyId, deletedAt: null },
        });
        if (!customer) throw new AppError('Customer not found', StatusCodes.NOT_FOUND);

        const property = await prisma.property.findFirst({
            where: { id: parsed.propertyId, companyId, customerId: parsed.customerId },
        });
        if (!property) throw new AppError('Property not found', StatusCodes.NOT_FOUND);

        if (parsed.techId) {
            const tech = await prisma.user.findFirst({
                where: { id: parsed.techId, companyId, ...FIELD_STAFF, status: 'ACTIVE' },
            });
            if (!tech) throw new AppError('Technician not found', StatusCodes.NOT_FOUND);
        }

        await assertJobLinksInCompany(companyId, { vanId: parsed.vanId, projectId: parsed.projectId });
        const jobType = parsed.templateId ? await findJobTemplateForCompany(prisma, companyId, parsed.templateId) : null;

        const scheduledStart = parsed.scheduledStart ? new Date(parsed.scheduledStart) : null;
        const scheduledEnd = resolveScheduledEnd(
            scheduledStart,
            parsed.scheduledEnd ? new Date(parsed.scheduledEnd) : null,
            jobType?.defaultDurationMin,
        );

        // Same double-booking guard as the dispatch board (tech, van and crew).
        if (scheduledStart && scheduledEnd) {
            await assertNoScheduleConflict(companyId, null, { start: scheduledStart, end: scheduledEnd }, {
                techId: parsed.techId ?? null,
                vanId: parsed.vanId ?? null,
            });
        }

        const job = await prisma.$transaction(async (tx) => {
            const created = await tx.job.create({
                data: {
                    companyId,
                    projectId: parsed.projectId,
                    customerId: parsed.customerId,
                    propertyId: parsed.propertyId,
                    techId: parsed.techId,
                    vanId: parsed.vanId ?? null,
                    templateId: jobType?.id ?? null,
                    requiredSkills: jobType?.requiredSkills ?? undefined,
                    title: parsed.title,
                    description: parsed.description,
                    priority: parsed.priority ?? 'MEDIUM',
                    status: (parsed.techId || parsed.vanId) ? 'ASSIGNED' : 'REQUESTED',
                    scheduledStart,
                    scheduledEnd,
                },
                include: { customer: true, property: true, tech: { select: PUBLIC_USER_SELECT }, van: true },
            });

            if (parsed.lineItems?.length) {
                const costed = await withUnitCosts(tx, companyId, parsed.lineItems);
                await tx.jobLineItem.createMany({
                    data: costed.map((item) => ({
                        jobId: created.id,
                        name: item.name,
                        description: item.description,
                        quantity: item.quantity,
                        unitPrice: item.unitPrice,
                        total: round2(item.quantity * item.unitPrice),
                        type: item.type,
                        unitCost: item.unitCost,
                        priceBookItemId: item.priceBookItemId,
                    })),
                });
            }

            if (parsed.checklist?.length) {
                await tx.jobChecklist.createMany({
                    data: parsed.checklist.map((entry, position) => ({
                        jobId: created.id,
                        label: typeof entry === 'string' ? entry : entry.label,
                        required: typeof entry === 'string' ? false : entry.required,
                        position,
                    })),
                });
            }
            if (jobType) await addTemplateChecklistToJob(tx, created.id, jobType);

            await tx.auditLog.create({
                data: {
                    companyId,
                    userId,
                    action: 'JOB_CREATED',
                    entityId: created.id,
                    entityType: 'JOB',
                    metadata: { title: parsed.title },
                },
            });

            return created;
        });

        socketService.emitToCompany(companyId, 'job:created', job);
        await notifyJobBooked(job, companyId);

        return job;
    },

    /** An edit may carry what the caller had loaded (see edit-conflict), so it can't undo someone else's change. */
    update: (id: string, companyId: string, userId: string, input: z.infer<typeof updateJobSchema>) =>
        withFreshJob(() => jobsService._tryUpdate(id, companyId, userId, input)),

    /** Null when the job changed between reading and writing it. */
    _tryUpdate: async (id: string, companyId: string, userId: string, input: z.infer<typeof updateJobSchema>) => {
        const addressFields = typeof input === 'object' && input !== null
            ? PROPERTY_ADDRESS_FIELDS.filter((key) => key in input)
            : [];
        if (addressFields.length > 0) {
            throw new AppError(
                `A job's address can't be changed here (${addressFields.join(', ')}). Edit the site address on the property instead.`,
                StatusCodes.BAD_REQUEST
            );
        }
        const parsed = updateJobSchema.parse(input);
        const basis = editBasisSchema.parse(input);
        const job = await prisma.job.findFirst({ where: { id, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        assertNotChangedElsewhere(job, parsed, basis);

        if (parsed.techId) {
            const tech = await prisma.user.findFirst({
                where: { id: parsed.techId, companyId, ...FIELD_STAFF, status: 'ACTIVE' },
            });
            if (!tech) throw new AppError('Technician not found', StatusCodes.NOT_FOUND);
        }

        // Only a change of link is checked, so editing the title of a job whose
        // van was since retired doesn't start failing.
        await assertJobLinksInCompany(companyId, {
            vanId: parsed.vanId !== job.vanId ? parsed.vanId : undefined,
            projectId: parsed.projectId !== job.projectId ? parsed.projectId : undefined,
        });
        const newJobType = parsed.templateId && parsed.templateId !== job.templateId
            ? await findJobTemplateForCompany(prisma, companyId, parsed.templateId)
            : null;

        // When the schedule is touched, the stored result must not be a start with no end.
        let scheduledStart: Date | null | undefined;
        let scheduledEnd: Date | null | undefined;
        if (parsed.scheduledStart !== undefined || parsed.scheduledEnd !== undefined) {
            scheduledStart = parsed.scheduledStart !== undefined
                ? (parsed.scheduledStart ? new Date(parsed.scheduledStart) : null)
                : job.scheduledStart;
            const requestedEnd = parsed.scheduledEnd !== undefined
                ? (parsed.scheduledEnd ? new Date(parsed.scheduledEnd) : null)
                : job.scheduledEnd;
            const template = scheduledStart && !requestedEnd && job.templateId
                ? await prisma.jobTemplate.findFirst({ where: { id: job.templateId, companyId }, select: { defaultDurationMin: true } })
                : null;
            scheduledEnd = resolveScheduledEnd(scheduledStart, requestedEnd, template?.defaultDurationMin);
        }

        const startMoved = scheduledStart !== undefined
            && (scheduledStart?.getTime() ?? null) !== (job.scheduledStart?.getTime() ?? null);
        const wasUnassigned = !job.techId && !job.vanId;
        const updated = await writeJobEdit(
            job,
            {
                ...parsed,
                scheduledStart,
                scheduledEnd,
                // A moved appointment must get its 24h / 1h reminders again.
                ...(startMoved ? { reminder24hSentAt: null, reminder1hSentAt: null } : {}),
                status: wasUnassigned && (parsed.techId || parsed.vanId) ? 'ASSIGNED' : undefined,
            },
            basis,
            { customer: true, property: true, tech: { select: PUBLIC_USER_SELECT }, van: true },
        );
        if (!updated) return null;

        await recordCrewRemoved(companyId, id, job, updated, userId);

        // A job given a type (e.g. one made from a quote) picks up that type's checklist.
        if (newJobType && updated.status !== 'COMPLETED' && updated.status !== 'CANCELED') {
            await addTemplateChecklistToJob(prisma, id, newJobType);
        }

        await prisma.auditLog.create({
            data: {
                companyId, userId,
                action: 'JOB_UPDATED',
                entityId: id,
                entityType: 'JOB',
                metadata: parsed as any,
            },
        });

        if (wasUnassigned && parsed.techId) {
            const newTechId = parsed.techId;
            await pushCoalesced(companyId, newTechId, id, () => notificationService.notifyUser(
                newTechId, companyId, 'JOB_ASSIGNED',
                'New job assigned', `You have been assigned to: ${updated.title}`, jobPushLink(id)
            ));
            const tech = await prisma.user.findUnique({ where: { id: parsed.techId } });
            if (tech) {
                const techName = personName(tech);
                await notificationService.notifyCustomer(updated.customerId, companyId, 'APPOINTMENT_REMINDER', {
                    event: 'JOB_BOOKED',
                    when: updated.scheduledStart
                        ? formatInTimeZone(updated.scheduledStart, await getCompanyTimezone(companyId))
                        : `soon (technician: ${techName})`,
                });
            }
        } else if (parsed.techId && job.techId && parsed.techId !== job.techId) {
            // Tech-to-tech reassign: in-app only, same wording as the schedule board.
            const newTechId = parsed.techId;
            const oldTechId = job.techId;
            await pushCoalesced(companyId, newTechId, id, () => notificationService.notifyUser(
                newTechId, companyId, 'JOB_ASSIGNED',
                'New job assigned', `You have been assigned to: ${updated.title}`, jobPushLink(id)
            ));
            await pushCoalesced(companyId, oldTechId, id, () => notificationService.notifyUser(
                oldTechId, companyId, 'ALERT',
                'Job reassigned', `${updated.title} is no longer on your schedule`, jobRemovedPushLink(id)
            ));
        } else if (parsed.techId === null && job.techId) {
            const oldTechId = job.techId;
            await pushCoalesced(companyId, oldTechId, id, () => notificationService.notifyUser(
                oldTechId, companyId, 'ALERT',
                'Job reassigned', `${updated.title} is no longer on your schedule`, jobRemovedPushLink(id)
            ));
        }

        if (parsed.vanId !== undefined && parsed.vanId !== job.vanId) {
            await notifyVanChange(companyId, { id, title: updated.title }, job, updated);
        }

        socketService.emitToCompany(companyId, 'job:updated', {
            ...updated,
            ...previousAssignees(job, updated),
        });
        return updated;
    },

    addLineItem: async (jobId: string, companyId: string, input: z.infer<typeof addLineItemSchema>, userId?: string, userRole?: string) => {
        const parsed = addLineItemSchema.parse(input);
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (userRole === 'TECHNICIAN' && userId) {
            await assertTechAssigned(job, companyId, userId, 'You can only add items to jobs assigned to you or your van');
        }

        await assertLineItemsEditable(jobId, companyId);

        // A technician never sets a price: price-book lines take the book price
        // below, and free-text lines go in at 0 for the office to price.
        const isTech = userRole === 'TECHNICIAN';
        if (isTech) parsed.unitPrice = 0;

        let pbCost: { unitCost: number | null; priceBookItemId: string | null } | null = null;
        let pbSku: string | null = null;
        if (parsed.priceBookItemId) {
            const pbItem = await prisma.priceBookItem.findFirst({
                where: { id: parsed.priceBookItemId, companyId, active: true },
            });
            if (pbItem) {
                pbSku = pbItem.sku ?? null;
                // The office may charge something else for this job; a technician always gets the book's name and price.
                if (isTech || parsed.unitPrice === undefined) parsed.unitPrice = Number(pbItem.unitPrice);
                if (isTech) parsed.name = pbItem.name;
                pbCost = { unitCost: pbItem.costPrice != null ? Number(pbItem.costPrice) : null, priceBookItemId: pbItem.id };
                parsed.type = pbItem.type as any;
                if (pbItem.description && (isTech || !parsed.description)) parsed.description = pbItem.description;
            }
        }

        const unitPrice = parsed.unitPrice ?? 0;
        const cost = pbCost ?? (await withUnitCosts(prisma, companyId, [{ name: parsed.name }]))[0];
        const item = await prisma.jobLineItem.create({
            data: {
                jobId,
                name: parsed.name,
                description: parsed.description,
                quantity: parsed.quantity,
                unitPrice,
                total: round2(parsed.quantity * unitPrice),
                type: parsed.type,
                unitCost: cost.unitCost,
                priceBookItemId: cost.priceBookItemId,
            },
        });

        const needsPricing = isTech && !pbCost;
        if (needsPricing && userId) {
            await prisma.auditLog.create({
                data: {
                    companyId,
                    userId,
                    action: LINE_ITEM_NEEDS_PRICING,
                    entityId: jobId,
                    entityType: 'JOB',
                    metadata: { lineItemId: item.id, name: item.name, quantity: item.quantity },
                },
            });
        }

        if (parsed.type === 'MATERIAL') {
            const inventoryItem = await findStockForLine(companyId, job, { name: parsed.name, sku: pbSku });

            if (inventoryItem && inventoryItem.quantity >= parsed.quantity) {
                const newQty = inventoryItem.quantity - Math.floor(parsed.quantity);
                await prisma.inventoryItem.update({
                    where: { id: inventoryItem.id },
                    data: { quantity: newQty },
                });
                socketService.emitToCompany(companyId, 'inventory:deducted', {
                    itemId: inventoryItem.id,
                    name: inventoryItem.name,
                    deducted: parsed.quantity,
                    remaining: newQty,
                });

                // Immediate par-level check for the affected van
                if (inventoryItem.vanId) {
                    const target = await prisma.vanInventoryTarget.findFirst({
                        where: { vanId: inventoryItem.vanId, inventoryItemId: inventoryItem.id, active: true },
                    });
                    if (target && newQty < target.parLevel) {
                        const open = await prisma.inventoryAlert.findFirst({
                            where: {
                                companyId, vanId: inventoryItem.vanId, inventoryItemId: inventoryItem.id, status: 'OPEN',
                            },
                        });
                        if (!open) {
                            await prisma.inventoryAlert.create({
                                data: {
                                    companyId,
                                    vanId: inventoryItem.vanId,
                                    inventoryItemId: inventoryItem.id,
                                    message: `${inventoryItem.name} dropped below par after job consumption (${newQty}/${target.parLevel}).`,
                                    currentQty: newQty,
                                    targetQty: target.parLevel,
                                },
                            });
                            socketService.emitToCompany(companyId, 'inventory:alert', {
                                itemId: inventoryItem.id, vanId: inventoryItem.vanId, current: newQty, target: target.parLevel,
                            });
                        }
                    }
                }
            }
        }

        socketService.emitToCompany(companyId, 'job:lineitem:added', { jobId, item: { ...item, needsPricing } });
        return { ...item, needsPricing };
    },

    /** Office edit of a line, chiefly to price a tech's free-text line. */
    updateLineItem: async (jobId: string, itemId: string, companyId: string, userId: string, input: unknown) => {
        const parsed = updateLineItemSchema.parse(input);
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null }, select: { id: true } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        const existing = await prisma.jobLineItem.findFirst({ where: { id: itemId, jobId } });
        if (!existing) throw new AppError('Line item not found', StatusCodes.NOT_FOUND);

        await assertLineItemsEditable(jobId, companyId);

        const quantity = parsed.quantity ?? existing.quantity;
        const unitPrice = parsed.unitPrice ?? Number(existing.unitPrice);
        const item = await prisma.jobLineItem.update({
            where: { id: itemId },
            data: {
                ...(parsed.name !== undefined ? { name: parsed.name } : {}),
                ...(parsed.description !== undefined ? { description: parsed.description } : {}),
                quantity,
                unitPrice,
                total: round2(quantity * unitPrice),
            },
        });

        if (parsed.unitPrice !== undefined) {
            await prisma.auditLog.create({
                data: {
                    companyId,
                    userId,
                    action: LINE_ITEM_PRICED,
                    entityId: jobId,
                    entityType: 'JOB',
                    metadata: { lineItemId: itemId, unitPrice },
                },
            });
        }

        const needsPricing = (await unpricedLineItemIds(companyId, jobId)).has(itemId);
        socketService.emitToCompany(companyId, 'job:lineitem:updated', { jobId, item: { ...item, needsPricing } });
        return { ...item, needsPricing };
    },

    /** Technician correction of a quantity (e.g. 3 h worked, not the 4 h quoted). Price is never touched or returned. */
    setLineItemQuantity: async (jobId: string, itemId: string, companyId: string, userId: string, quantity: number) => {
        const parsedQuantity = z.number().positive().max(100000).parse(quantity);
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        await assertTechAssigned(job, companyId, userId, 'You can only modify items on jobs assigned to you or your van');

        const existing = await prisma.jobLineItem.findFirst({ where: { id: itemId, jobId } });
        if (!existing) throw new AppError('Line item not found', StatusCodes.NOT_FOUND);
        // Hours worked and material used are field facts; a SERVICE line is a quoted price the office owns.
        if (!TECH_QUANTITY_TYPES.includes(existing.type)) {
            throw new AppError('Only labour and material quantities can be changed on site', StatusCodes.FORBIDDEN);
        }
        await assertLineItemsEditable(jobId, companyId);

        // Van stock moves with the change, the same whole-unit way addLineItem deducts it.
        const stockDelta = Math.floor(parsedQuantity) - Math.floor(existing.quantity);
        let stock: Awaited<ReturnType<typeof findStockForLine>> = null;
        if (existing.type === 'MATERIAL' && stockDelta !== 0) {
            const pb = existing.priceBookItemId
                ? await prisma.priceBookItem.findFirst({ where: { id: existing.priceBookItemId, companyId }, select: { sku: true } })
                : null;
            stock = await findStockForLine(companyId, job, { name: existing.name, sku: pb?.sku ?? null });
        }

        const item = await prisma.$transaction(async (tx) => {
            const updated = await tx.jobLineItem.update({
                where: { id: itemId },
                data: { quantity: parsedQuantity, total: round2(parsedQuantity * Number(existing.unitPrice)) },
            });
            if (stock) {
                const take = stockDelta > 0 ? Math.min(stockDelta, Math.max(0, stock.quantity)) : stockDelta;
                if (take !== 0) {
                    await tx.inventoryItem.update({ where: { id: stock.id }, data: { quantity: { decrement: take } } });
                }
            }
            const description = `${existing.name}: quantity ${existing.quantity} → ${parsedQuantity}`;
            await tx.auditLog.create({
                data: {
                    companyId,
                    userId,
                    action: 'JOB_LINE_QUANTITY_CHANGED',
                    entityId: jobId,
                    entityType: 'JOB',
                    metadata: { lineItemId: itemId, oldQuantity: existing.quantity, newQuantity: parsedQuantity, description },
                },
            });
            await tx.jobTimelineEvent.create({
                data: {
                    companyId,
                    jobId,
                    type: 'LINE_QUANTITY_CHANGED',
                    message: description,
                    metadata: { lineItemId: itemId, oldQuantity: existing.quantity, newQuantity: parsedQuantity },
                    actorId: userId,
                },
            });
            return updated;
        });
        const { unitPrice: _unitPrice, total: _total, unitCost: _unitCost, ...priceFree } = item;
        socketService.emitToCompany(companyId, 'job:lineitem:updated', { jobId, item: { ...item } });
        return priceFree;
    },

    removeLineItem: async (jobId: string, itemId: string, companyId: string, userId?: string, userRole?: string) => {
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (userRole === 'TECHNICIAN' && userId) {
            await assertTechAssigned(job, companyId, userId, 'You can only modify items on jobs assigned to you or your van');
        }

        const item = await prisma.jobLineItem.findFirst({ where: { id: itemId, jobId } });
        if (!item) throw new AppError('Line item not found', StatusCodes.NOT_FOUND);

        await assertLineItemsEditable(jobId, companyId);

        await prisma.jobLineItem.delete({ where: { id: itemId } });
        socketService.emitToCompany(companyId, 'job:lineitem:removed', { jobId, itemId });
        return { deleted: true };
    },

    /** Sets, changes or (with null) removes the job's discount until its invoice goes out. A draft invoice follows at once. */
    setDiscount: async (jobId: string, companyId: string, userId: string, input: unknown) => {
        const { discount } = z.object({ discount: discountInputSchema.nullable() }).parse(input);
        const saved = await prisma.$transaction(async (tx) => {
            const job = await tx.job.findFirst({
                where: { id: jobId, companyId, deletedAt: null },
                include: { lineItems: true, discount: true, invoice: true },
            });
            if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
            if (await linesLocked(tx, companyId, job.invoice)) {
                throw new AppError(
                    'This job has been invoiced, so its discount is locked. Void the invoice to change it, or raise a credit note.',
                    StatusCodes.CONFLICT,
                );
            }
            assertDiscountFits(round2((job.lineItems ?? []).reduce((sum, li) => sum + round2(Number(li.total)), 0)), discount);

            const terms = discount && { type: discount.type, value: discount.value, label: discount.label || null };
            if (terms) {
                await tx.jobDiscount.upsert({ where: { jobId: job.id }, create: { jobId: job.id, ...terms }, update: terms });
            } else {
                await tx.jobDiscount.deleteMany({ where: { jobId: job.id } });
            }
            await tx.auditLog.create({
                data: {
                    companyId,
                    userId,
                    action: 'JOB_DISCOUNT_CHANGED',
                    entityId: job.id,
                    entityType: 'JOB',
                    metadata: {
                        previous: job.discount ? { type: job.discount.type, value: Number(job.discount.value), label: job.discount.label } : null,
                        discount: terms,
                    },
                },
            });
            if (job.invoice?.status === 'DRAFT' && !(await resyncDraftInTx(tx, job.invoice, userId))) {
                throw new AppError('Invoice is being updated, please retry', StatusCodes.CONFLICT);
            }
            return terms;
        });
        socketService.emitToCompany(companyId, 'job:updated', { id: jobId });
        return saved;
    },

    addChecklistItem: async (jobId: string, companyId: string, input: z.infer<typeof addChecklistSchema>, userId?: string, userRole?: string) => {
        const parsed = addChecklistSchema.parse(input);
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (userRole === 'TECHNICIAN' && userId) {
            await assertTechAssigned(job, companyId, userId, 'You can only add checklist items to jobs assigned to you or your van');
        }

        const last = await prisma.jobChecklist.findFirst({
            where: { jobId },
            orderBy: { position: 'desc' },
            select: { position: true },
        });
        const item = await prisma.jobChecklist.create({
            data: {
                jobId,
                label: parsed.label,
                // Only the office decides what blocks completion.
                required: userRole !== 'TECHNICIAN' && parsed.required === true,
                position: (last?.position ?? -1) + 1,
            },
        });

        socketService.emitToCompany(companyId, 'job:checklist:added', { jobId, item });
        return item;
    },

    updateChecklistItem: async (jobId: string, checkId: string, companyId: string, input: unknown) => {
        const parsed = updateChecklistItemSchema.parse(input);
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null }, select: { id: true } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        const existing = await prisma.jobChecklist.findFirst({ where: { id: checkId, jobId } });
        if (!existing) throw new AppError('Checklist item not found', StatusCodes.NOT_FOUND);

        const item = await prisma.jobChecklist.update({ where: { id: checkId }, data: parsed });
        socketService.emitToCompany(companyId, 'job:checklist_updated', { jobId, checklistId: checkId, isCompleted: item.isCompleted });
        return item;
    },

    removeChecklistItem: async (jobId: string, checkId: string, companyId: string) => {
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        const item = await prisma.jobChecklist.findFirst({ where: { id: checkId, jobId } });
        if (!item) throw new AppError('Checklist item not found', StatusCodes.NOT_FOUND);

        await prisma.jobChecklist.delete({ where: { id: checkId } });
        socketService.emitToCompany(companyId, 'job:checklist:removed', { jobId, checkId });
        return { deleted: true };
    },

    getOne: async (id: string, companyId: string, userId?: string, userRole?: string) => {
        const job = await prisma.job.findFirst({
            where: { id, companyId, deletedAt: null },
            include: {
                customer: true,
                property: { include: { assets: true } },
                tech: { select: { id: true, email: true, firstName: true, lastName: true, avatarUrl: true } },
                van: { include: { members: { include: { user: { select: { id: true, email: true, firstName: true, lastName: true } } } } } },
                lineItems: true,
                discount: true,
                checklist: { orderBy: [{ position: 'asc' }, { id: 'asc' }] },
                template: { select: { id: true, name: true } },
                estimate: true,
                invoice: true,
                photos: { orderBy: { createdAt: 'desc' } },
                signatures: { orderBy: { signedAt: 'desc' } },
                expenses: { orderBy: { createdAt: 'desc' } },
                purchaseOrders: { include: { supplier: { select: { name: true } } } },
            },
        });

        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        // A technician may only open a job that is theirs or their van's — the
        // same rule the assigned-jobs feed enforces.
        if (userRole === 'TECHNICIAN' && userId) {
            const isAssigned = job.techId === userId;
            let isVanMate = false;
            if (!isAssigned && job.vanId) {
                const membership = await prisma.vanMember.findFirst({
                    where: { userId, van: { id: job.vanId, companyId } },
                });
                isVanMate = !!membership;
            }
            if (!isAssigned && !isVanMate) {
                throw new AppError(
                    'You can only view jobs assigned to you or your van',
                    StatusCodes.FORBIDDEN
                );
            }
        }

        job.photos = await signPhotoList(job.photos, companyId);
        job.expenses = await Promise.all(
            job.expenses.map(async (e) => ({ ...e, receiptUrl: e.receiptUrl ? await signStoredUrl(e.receiptUrl, companyId) : e.receiptUrl })),
        );
        const notes = await getJobNotes(companyId, [job.id], { forTechnician: userRole === 'TECHNICIAN' });

        // Costing is office-only; techs never get it (stripped below), so skip the
        // extra time-entry read for them.
        const hideCosts = !!userRole && COST_HIDDEN_ROLES.includes(userRole);
        let costSummary: ReturnType<typeof computeJobCosting> | null = null;
        if (userRole !== 'TECHNICIAN' && !hideCosts) {
            const entries = await prisma.timeEntry.findMany({
                where: { companyId, jobId: job.id },
                select: { startTime: true, endTime: true, duration: true, user: { select: { hourlyCost: true } } },
            });
            const now = Date.now();
            costSummary = computeJobCosting({
                lineItems: job.lineItems.map((li) => ({
                    type: li.type,
                    quantity: li.quantity,
                    total: li.total,
                    unitCost: li.unitCost,
                })),
                discount: job.discount,
                expenses: job.expenses,
                timeEntries: entries.map((t) => ({
                    seconds: timeEntrySeconds(t, now),
                    hourlyCost: t.user?.hourlyCost ?? null,
                })),
                credited: (await creditedByJob(companyId, [job.id])).get(job.id),
            });
        }

        // Techs record what they used but must never see what the company
        // charges, so drop every priced field before the job leaves the server.
        if (userRole === 'TECHNICIAN') {
            const { invoice, estimate, discount: _discount, expenses, purchaseOrders, summaryPdfUrl: _pdf, ...rest } = job;
            return {
                ...rest,
                customer: fieldCustomer(job.customer),
                lineItems: job.lineItems.map(({ unitPrice, total, unitCost, ...item }) => item),
                // Supplier orders carry buy prices — the tech sees what was
                // ordered and whether it landed, never what it cost.
                purchaseOrders: purchaseOrders.map((po) => ({
                    id: po.id,
                    orderNumber: po.orderNumber,
                    status: po.status,
                    expectedDate: po.expectedDate,
                    receivedAt: po.receivedAt,
                    supplier: po.supplier,
                    items: Array.isArray(po.items)
                        ? (po.items as any[]).map((i) => ({ name: i?.name, qty: i?.qty }))
                        : [],
                })),
                invoicedAt: invoice?.createdAt ?? null,
                notes,
            };
        }

        const unpriced = await unpricedLineItemIds(companyId, job.id);
        const lineItemsLocked = await linesLocked(prisma, companyId, job.invoice);
        if (hideCosts) {
            const { invoice, expenses, ...rest } = job;
            return {
                ...rest,
                lineItemsLocked,
                lineItems: job.lineItems.map(({ unitCost: _cost, ...li }) => ({ ...li, needsPricing: unpriced.has(li.id) })),
                invoice: invoice && { ...invoice, items: withoutUnitCost(invoice.items) },
                // Expense amounts are company costs; dispatch only needs to know receipts exist.
                expenses: [],
                expenseCount: expenses.length,
                // Supplier orders carry buy prices.
                purchaseOrders: job.purchaseOrders.map(({ subtotal: _s, tax: _t, total: _tt, ...po }) => ({
                    ...po,
                    items: Array.isArray(po.items)
                        ? (po.items as any[]).map((i) => ({ name: i?.name, qty: i?.qty }))
                        : [],
                })),
                notes,
                costSummary: null,
            };
        }
        return {
            ...job,
            lineItemsLocked,
            lineItems: job.lineItems.map((li) => ({ ...li, needsPricing: unpriced.has(li.id) })),
            notes,
            costSummary,
        };
    },

    getAssignedToTech: async (companyId: string, userId: string) => {
        const vanMembership = await prisma.vanMember.findFirst({
            where: { userId, van: { companyId, active: true } },
            select: { vanId: true },
        });

        const assignmentOr = [
            { techId: userId },
            ...(vanMembership ? [{ vanId: vanMembership.vanId }] : []),
        ];

        // "Today" and the look-ahead window are in the company's zone, not the
        // (often UTC) server's.
        const tz = await getCompanyTimezone(companyId);
        const now = new Date();
        const startToday = startOfDayInTimeZone(now, tz);
        // Open work is limited to overdue + today + the next 7 days so the phone
        // list stays short; anything scheduled further out isn't surfaced yet.
        const endWindow = new Date(startOfDayInTimeZone(now, tz, 8).getTime() - 1);

        const listInclude = {
            customer: { select: { id: true, name: true, phone: true, email: true } },
            property: true,
            checklist: { orderBy: [{ position: 'asc' as const }, { id: 'asc' as const }] },
            photos: { orderBy: { createdAt: 'desc' as const } },
            signatures: { orderBy: { signedAt: 'desc' as const } },
            lineItems: true,
            van: { select: { id: true, name: true } },
            // Timestamp and status only — techs must never see invoice amounts/totals.
            invoice: { select: { id: true, createdAt: true, status: true, total: true, balance: true } },
            // Only what this tech logged themselves, so they can see it saved.
            expenses: {
                where: { userId },
                orderBy: { date: 'desc' as const },
                select: { id: true, description: true, amount: true, category: true, date: true, receiptUrl: true },
            },
        };

        const [openJobs, completedTodayJobs] = await Promise.all([
            prisma.job.findMany({
                where: {
                    companyId,
                    deletedAt: null,
                    status: { notIn: ['COMPLETED', 'CANCELED'] },
                    OR: assignmentOr,
                },
                orderBy: [{ scheduledStart: 'asc' }, { updatedAt: 'desc' }],
                include: listInclude,
            }),
            // Jobs finished today stay on the list so the tech can still send the
            // pay link / summary and add after-photos.
            prisma.job.findMany({
                where: {
                    companyId,
                    deletedAt: null,
                    status: 'COMPLETED',
                    actualEnd: { gte: startToday },
                    OR: assignmentOr,
                },
                orderBy: [{ actualEnd: 'desc' }],
                include: listInclude,
            }),
        ]);

        const windowedOpen = openJobs.filter((job) => {
            // Unscheduled assigned work is always shown; far-future work is not.
            if (!job.scheduledStart) return true;
            return new Date(job.scheduledStart).getTime() <= endWindow.getTime();
        });

        const jobs = [...windowedOpen, ...completedTodayJobs];
        await Promise.all(jobs.map(async (j) => { j.photos = await signPhotoList(j.photos, companyId); }));

        const notes = await getJobNotes(companyId, jobs.map((j) => j.id), { forTechnician: true });
        const notesByJobId = new Map<string, typeof notes>();
        for (const note of notes) {
            const existing = notesByJobId.get(note.jobId) ?? [];
            existing.push(note);
            notesByJobId.set(note.jobId, existing);
        }

        const timeSplits = await timeSplitByJob(companyId, userId, jobs.map((j) => j.id));
        const lockedInvoices = await lockedInvoiceIds(prisma, companyId, jobs.map((j) => j.invoice));

        // Techs record what they used (item + quantity) but must not see what the
        // company charges — strip pricing from line items before returning them.
        // The raw `invoice` relation is dropped in favour of a bare timestamp so no
        // amount can leak; the field console uses it only to show "invoice sent".
        // The list also drops the heavy signature image payloads (dataUrl) — the
        // job-detail GET still returns them for the signoff view.
        return jobs.map((job) => {
            // summaryPdfUrl points at the priced PDF, so it never goes to a tech.
            const { invoice, summaryPdfUrl: _pdf, signatures, expenses, ...rest } = job as typeof job & {
                summaryPdfUrl?: string | null;
                signatures?: Array<{ id: string; signerName: string; signedAt: Date }>;
            };
            return {
                ...rest,
                lineItems: job.lineItems.map(({ unitPrice, total, unitCost, ...item }) => item),
                signatures: (signatures ?? []).map((s) => ({
                    id: s.id,
                    signerName: s.signerName,
                    signedAt: s.signedAt,
                })),
                invoicedAt: invoice?.createdAt ?? null,
                timeSplit: timeSplits.get(job.id) ?? null,
                invoicePaid: invoice?.status === 'PAID'
                    || (invoice?.status === 'DRAFT' && Number(invoice.total) > 0 && Number(invoice.balance) <= 0),
                lineItemsLocked: !!invoice && lockedInvoices.has(invoice.id),
                myExpenses: (expenses ?? []).map(({ receiptUrl, ...e }) => ({ ...e, hasReceipt: !!receiptUrl })),
                // Only completed-today jobs reach this list in COMPLETED status.
                completedToday: job.status === 'COMPLETED',
                notes: notesByJobId.get(job.id) ?? [],
            };
        });
    },

    getAll: async (
        companyId: string,
        page = 1,
        limit = 20,
        status?: string,
        branchId?: string,
        opts: JobListFilters = {},
    ) => {
        const skip = (page - 1) * limit;
        const where = buildJobListWhere(companyId, { ...(await withPhoneMatches(companyId, opts)), status, branchId });
        const windowed = Boolean(opts.from || opts.to);
        const orderBy: any =
            status === 'TO_INVOICE'
                ? [{ actualEnd: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }]
                : windowed || opts.sort === 'scheduled'
                ? [{ scheduledStart: { sort: 'asc', nulls: 'last' } }, { updatedAt: 'desc' }]
                : { updatedAt: 'desc' };

        const [items, total] = await Promise.all([
            prisma.job.findMany({
                where,
                skip,
                take: limit,
                orderBy,
                include: {
                    customer: { select: { name: true, phone: true } },
                    property: { select: { addressLine1: true, city: true } },
                    tech: { select: { id: true, email: true, firstName: true, lastName: true } },
                    van: { select: { id: true, name: true } },
                },
            }),
            prisma.job.count({ where }),
        ]);

        return { items, total, page, totalPages: Math.ceil(total / limit) };
    },

    /** Badge counts for the jobs list tabs under the same search/tech/date/branch
     *  filters as the list (status itself is what's being counted). */
    getListCounts: async (companyId: string, branchId: string | undefined, opts: JobListFilters = {}) => {
        opts = await withPhoneMatches(companyId, opts);
        const base = buildJobListWhere(companyId, { ...opts, branchId });
        const [byStatus, unscheduled, toInvoice] = await Promise.all([
            prisma.job.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
            prisma.job.count({ where: buildJobListWhere(companyId, { ...opts, branchId, status: 'UNSCHEDULED' }) }),
            prisma.job.count({ where: buildJobListWhere(companyId, { ...opts, branchId, status: 'TO_INVOICE' }) }),
        ]);
        const counts: Record<string, number> = { ALL: 0, UNSCHEDULED: unscheduled, TO_INVOICE: toInvoice };
        for (const row of byStatus as any[]) {
            counts[row.status] = row._count._all;
            counts.ALL += row._count._all;
        }
        counts.IN_PROGRESS = (counts.EN_ROUTE ?? 0) + (counts.ON_SITE ?? 0) + (counts.PAUSED ?? 0);
        return counts;
    },

    updateStatus: async (
        id: string, companyId: string, status: string, userId: string, clientAt?: string, actorRole?: string,
        location?: LocationFixInput, pause?: { reason: PauseReason; note?: string },
    ) => {
        // Cancelling has its own flow (reason, invoice check, clock stop, audit).
        // Technicians can't cancel at all; the office uses POST /jobs/:id/cancel.
        if (status === 'CANCELED') {
            throw new AppError('Use /jobs/:id/cancel to cancel a job', StatusCodes.BAD_REQUEST);
        }

        const job = await prisma.job.findFirst({
            where: { id, companyId, deletedAt: null },
            include: { checklist: true, signatures: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        // A technician may only drive the status of a job that is theirs or their
        // van's — the same gate as line items / checklist. Office roles unaffected.
        const access = actorRole === 'TECHNICIAN'
            ? await assertTechAssigned(job, companyId, userId, 'You can only update jobs assigned to you or your van')
            : null;
        if (access && job.status === 'CANCELED') {
            const now = new Date();
            const at = resolveEffectiveTime(clientAt, { createdAt: job.createdAt }, now);
            await recordTapOnCanceledJob(job, {
                companyId, userId, status, at: at === now ? null : at, onCrew: !access.removedAt,
            });
            return prisma.job.findFirst({
                where: { id, companyId, deletedAt: null },
                include: {
                    tech: { select: { id: true, email: true, firstName: true, lastName: true } },
                    customer: true,
                },
            });
        }
        const late = access?.removedAt
            ? await clockLateStatus(job, companyId, userId, status, clientAt, access.removedAt)
            : null;
        // The new crew's job is only touched when this work finished it before they began.
        if (late && (status !== 'COMPLETED' || late.newCrewStarted)) {
            return prisma.job.findFirst({
                where: { id, companyId, deletedAt: null },
                include: {
                    tech: { select: { id: true, email: true, firstName: true, lastName: true } },
                    customer: true,
                },
            });
        }

        // Out-of-order guard: a replayed offline tap that would move the job
        // backwards (e.g. ON_SITE landing after COMPLETED was recorded) is a no-op.
        // We never reopen a finished job or restart its clock — return the job as-is.
        if (isBackwardsTransition(job.status, status)) {
            // A tech's stale replay is silently absorbed (offline-first). But the
            // office must not be told a backwards move "worked" — reopening a
            // finished job is a distinct action with its own endpoint.
            if (actorRole && actorRole !== 'TECHNICIAN') {
                throw new AppError('Cannot move a job backwards. Use reopen.', StatusCodes.CONFLICT);
            }
            const current = await prisma.job.findFirst({
                where: { id, companyId, deletedAt: null },
                include: {
                    tech: { select: { id: true, email: true, firstName: true, lastName: true } },
                    customer: true,
                },
            });
            return current;
        }

        if (isInvalidPause(job.status, status)) {
            throw new AppError('Only a job that is on site can be paused', StatusCodes.CONFLICT);
        }

        if (status === 'COMPLETED' && job.checklist.length > 0) {
            const incomplete = job.checklist.filter(c => c.required && !c.isCompleted);
            if (incomplete.length > 0) {
                throw new AppError(
                    `Cannot complete job: ${incomplete.length} required checklist item${incomplete.length > 1 ? 's' : ''} not done`,
                    StatusCodes.BAD_REQUEST
                );
            }
        }

        // Server-side completion gating mirrors the field console (apps/web
        // .../technician-view.tsx + .../job-detail.tsx): a customer signature must
        // be on file, and every form the office marked requiredForCompletion must
        // have a submission for this job. Only enforced for technicians closing
        // a job on site; the office can still close a job (e.g. confirmed by phone).
        if (status === 'COMPLETED' && actorRole === 'TECHNICIAN') {
            const signatures = (job as typeof job & { signatures?: unknown[] }).signatures ?? [];
            if (signatures.length === 0) {
                throw new AppError("Collect the customer's signature first", StatusCodes.BAD_REQUEST);
            }
            const [missingForm] = await getMissingRequiredForms(companyId, id);
            if (missingForm) {
                throw new AppError(`Submit the required form: ${missingForm}`, StatusCodes.BAD_REQUEST);
            }
        }

        const now = new Date();
        // Offline taps replay later: stamp with the real tap time when the phone
        // sent a trustworthy `clientAt`, otherwise with server time.
        const effective = resolveEffectiveTime(clientAt, job, now);
        // A replayed action whose real tap was long ago must not fire time-sensitive
        // "on my way"/"arrived" customer messages when it finally lands.
        const tappedAtMs = clientAt ? Date.parse(clientAt) : NaN;
        const tapAge = now.getTime() - Math.min(effective.getTime(), Number.isNaN(tappedAtMs) ? Infinity : tappedAtMs);
        const isStale = tapAge > 15 * 60 * 1000;
        // Too old to trust its time, so it was stamped "now": starting a clock would bill hours nobody is working.
        const startsNoClock = tapAge > TRUSTED_TAP_AGE_MS && (status === 'EN_ROUTE' || status === 'ON_SITE');
        // The customer hears "arrived" once per visit day. Coming back on site
        // after a pause (directly, or via EN_ROUTE for parts) the same company
        // day is not a new arrival; returning the next day is.
        let alreadyArrivedToday = false;
        if (status === 'ON_SITE' && job.arrivedNotifiedAt) {
            const tz = await getCompanyTimezone(companyId);
            alreadyArrivedToday = startOfDayInTimeZone(new Date(job.arrivedNotifiedAt), tz).getTime()
                === startOfDayInTimeZone(effective, tz).getTime();
        }

        // Generate tracker token on first EN_ROUTE so the customer's SMS link works.
        const trackerToken = (status === 'EN_ROUTE' && !job.customerTrackingToken)
            ? require('crypto').randomBytes(20).toString('hex')
            : undefined;

        const updatedJob = await prisma.job.update({
            where: { id },
            data: {
                status: status as any,
                ...(status === 'EN_ROUTE' && !job.actualStart ? { actualStart: effective } : {}),
                ...(status === 'ON_SITE' && !job.actualStart ? { actualStart: effective } : {}),
                ...(status === 'COMPLETED' ? { actualEnd: effective } : {}),
                ...(late?.startedAt && !job.actualStart ? { actualStart: late.startedAt } : {}),
                ...(trackerToken ? { customerTrackingToken: trackerToken } : {}),
                // Start of this trip (every move into EN_ROUTE, e.g. again after a
                // parts run). The public tracker and ETA only use fixes from after
                // it, so a customer never sees the drive to the previous customer.
                ...(status === 'EN_ROUTE' && job.status !== 'EN_ROUTE'
                    ? { onMyWaySentAt: effective.getTime() > now.getTime() ? now : effective }
                    : {}),
                ...(status === 'ON_SITE' && !alreadyArrivedToday ? { arrivedNotifiedAt: effective } : {}),
            },
            include: {
                tech: { select: { id: true, email: true, firstName: true, lastName: true } },
                customer: true,
            },
        });

        // Only a real move into PAUSED records a reason; a re-sent PAUSED (double
        // tap, retry without its idempotency key) must not add a second one.
        const pauseText = status === 'PAUSED' && job.status !== 'PAUSED' && pause
            ? [PAUSE_REASON_LABEL[pause.reason], pause.note?.trim()].filter(Boolean).join(': ')
            : null;

        const tapNote = !Number.isNaN(tappedAtMs) && tapAge > TRUSTED_TAP_AGE_MS
            ? ` (tapped ${formatInTimeZone(new Date(tappedAtMs), await getCompanyTimezone(companyId))}, sent late: add the hours by hand)`
            : '';

        // Timeline event — stamped at the effective (tap) time, not replay time.
        await prisma.jobTimelineEvent.create({
            data: {
                companyId, jobId: id,
                type: 'STATUS_CHANGE',
                message: `Status: ${job.status} → ${status}${pauseText ? ` (${pauseText})` : ''}${tapNote}`,
                actorId: userId,
                createdAt: effective,
            },
        }).catch(() => undefined);

        // The technician's timesheet is derived entirely from these transitions —
        // they never log hours by hand. TRAVEL runs while EN_ROUTE, WRENCH while
        // ON_SITE, and the clock stops on completion. The clock uses the effective
        // tap time so a replayed transition bills the hours when they happened.
        // Credit the person who actually drove the status. On a van job with no
        // solo techId, the crew mate who taps gets the hours; otherwise the
        // assigned tech. An office correction (no tech actor) still bills techId.
        const clockUserId = (actorRole === 'TECHNICIAN' && userId) ? userId : updatedJob.techId;
        // The clock simply mirrors the status: travelling while EN_ROUTE,
        // on site while ON_SITE, off otherwise (PAUSED stops it; resuming
        // opens a fresh entry from the resume time).
        const clockType =
            status === 'EN_ROUTE' ? 'TRAVEL' : status === 'ON_SITE' ? 'WRENCH' : null;
        if (!clockType) {
            // Only this job stops, for everyone on it: closing off a forgotten job must
            // not end the clock of the job its technician is busy with now.
            await closeJobEntries(companyId, id, effective);
            if (status === 'COMPLETED' || status === 'PAUSED') {
                await noteTapAfterCut(companyId, id, effective, status === 'COMPLETED' ? 'completed' : 'paused');
            }
        } else if (clockUserId && !startsNoClock) {
            const openForTech = await prisma.timeEntry.findMany({
                where: { companyId, userId: clockUserId, endTime: null },
            });

            // Re-sending the status the job is already in (an office correction,
            // a double tap, a retried offline mutation) must leave the running
            // clock alone rather than splitting it into two entries. One past the cap
            // has stopped: tapping again the next morning starts a new one.
            const alreadyRunning = openForTech.find(
                (e) => e.jobId === id && e.type === clockType && !isPastCap(e, effective),
            );

            // Everything else stops, including entries on *other* jobs: arriving at
            // job B while job A is still marked on site must not bill both.
            await closeOpenEntries(companyId, clockUserId, effective, alreadyRunning?.id);

            if (!alreadyRunning) {
                await prisma.timeEntry.create({
                    data: {
                        companyId, jobId: id, userId: clockUserId,
                        type: clockType, startTime: effective,
                        description: `Auto-clocked on ${status}`,
                    },
                });
            }
        }

        // Van/crew job: the rest of the crew is clocked with the person who tapped,
        // and told about it, so a two-person job bills and reports both.
        if (updatedJob.techId || updatedJob.vanId) {
            const crewMates = startsNoClock ? [] : await clockCrewMates(companyId, updatedJob, clockUserId ?? null, status, effective);
            if (actorRole === 'TECHNICIAN' && userId && job.status !== status && !isStale) {
                void notifyCrewMates(companyId, updatedJob, crewMates, userId, status);
            }
        }

        await prisma.auditLog.create({
            data: {
                companyId, userId,
                action: 'JOB_STATUS_CHANGE',
                entityId: id,
                entityType: 'JOB',
                metadata: {
                    oldStatus: job.status,
                    newStatus: status,
                    clientAt: clientAt ?? null,
                    effectiveAt: effective.toISOString(),
                    ...(pauseText && pause ? { pauseReason: pause.reason, pauseNote: pause.note ?? null } : {}),
                },
            },
        });

        if (pauseText && pause) {
            const note = await prisma.auditLog.create({
                data: {
                    companyId, userId,
                    action: JOB_NOTE_ACTION,
                    entityId: id,
                    entityType: 'JOB',
                    metadata: {
                        message: `Paused — ${pauseText}`,
                        kind: 'pause_reason',
                        reason: pause.reason,
                        note: pause.note ?? null,
                    },
                },
            });
            socketService.emitToCompany(companyId, 'job:note:added', {
                id: note.id, jobId: id, message: `Paused — ${pauseText}`, kind: 'pause_reason', createdAt: note.createdAt,
            });
        }

        const techName = updatedJob.tech
            ? personName(updatedJob.tech)
            : 'Your technician';

        // The position sent with "Start route" is stored first so the en-route
        // message below can carry an ETA. POPIA: only for EN_ROUTE, only from the
        // tech/crew actually driving, and never for a stale replayed tap.
        if (status === 'EN_ROUTE' && location && !isStale && (await isAssignedToJob(job, userId))) {
            await recordLocationPing({ companyId, userId, fix: location, evaluateGeofence: false })
                .catch((err) => logger.warn({ jobId: id, err: (err as Error).message }, 'Start-route location not stored'));
        }

        // Time-sensitive customer messages are skipped for stale (replayed) taps;
        // internal realtime updates and completion artefacts still go out.
        if (status === 'EN_ROUTE' && updatedJob.customer && !isStale) {
            const token = updatedJob.customerTrackingToken;
            const trackingUrl = token ? `${config.WEB_URL}/track/${token}` : '';
            // Only when the tech already has a fresh fix; otherwise the text goes without one.
            const eta = await enRouteEtaLabel(updatedJob);
            await notificationService.notifyCustomer(updatedJob.customerId, companyId, 'JOB_EN_ROUTE', {
                techName,
                trackingUrl,
                ...(eta ? { eta } : {}),
            });
        }

        if (status === 'ON_SITE' && updatedJob.customer && !isStale && !alreadyArrivedToday) {
            await notificationService.notifyCustomer(updatedJob.customerId, companyId, 'JOB_STARTED', {
                techName,
            });
        }

        if (late && updatedJob.techId) {
            await notificationService.notifyUser(
                updatedJob.techId, companyId, 'ALERT',
                'Job already done', `${updatedJob.title} was finished before it was given to you. Check with the office before you go.`, jobPushLink(id),
            );
        }

        if (status === 'COMPLETED' && updatedJob.customer) {
            await notificationService.notifyCustomer(updatedJob.customerId, companyId, 'JOB_COMPLETED', {
                jobTitle: updatedJob.title,
            });

            // Leave-behind summary PDF — fire & forget so completion doesn't block on storage/email.
            const { jobSummaryService } = await import('./summary-pdf.service');
            jobSummaryService
                .generateAndSend(id, companyId, { email: true, whatsapp: true })
                .catch((err) => {
                    require('../../utils/logger').logger.warn(
                        { jobId: id, err: err.message },
                        'Job summary PDF generation failed',
                    );
                });
        }

        socketService.emitToCompany(companyId, 'job:updated', updatedJob);
        return updatedJob;
    },

    toggleChecklist: async (jobId: string, checklistId: string, companyId: string, isCompleted: boolean, userId?: string, userRole?: string) => {
        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId, deletedAt: null },
            select: { id: true, techId: true, vanId: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (userRole === 'TECHNICIAN' && userId) {
            await assertTechAssigned(job, companyId, userId, 'You can only update checklist items on jobs assigned to you or your van');
        }

        // Scope the item to this job before touching it. Updating by id alone let a
        // checklist row from another company's job be flipped (cross-tenant write).
        const existing = await prisma.jobChecklist.findFirst({ where: { id: checklistId, jobId } });
        if (!existing) throw new AppError('Checklist item not found', StatusCodes.NOT_FOUND);

        const item = await prisma.jobChecklist.update({
            where: { id: checklistId },
            data: { isCompleted, completedAt: isCompleted ? new Date() : null },
        });

        socketService.emitToCompany(companyId, 'job:checklist_updated', { jobId, checklistId, isCompleted });
        return item;
    },

    addNote: async (
        jobId: string, companyId: string, userId: string, message: string, userRole?: string,
        kind: Extract<JobNoteKind, 'internal_note' | 'quote_request'> = 'internal_note',
        officeOnlyChoice?: boolean,
    ) => {
        const parsed = addNoteSchema.parse({ message });
        // A technician's note is for everyone; an office note is private unless the office says otherwise.
        const officeOnly = userRole !== 'TECHNICIAN' && kind === 'internal_note' && officeOnlyChoice !== false;
        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId, deletedAt: null },
            select: { id: true, techId: true, vanId: true, title: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (userRole === 'TECHNICIAN') {
            await assertTechAssigned(job, companyId, userId, 'You can only add notes to jobs assigned to you or your van');
        }

        const note = await prisma.auditLog.create({
            data: {
                companyId, userId,
                action: JOB_NOTE_ACTION,
                entityId: jobId,
                entityType: 'JOB',
                metadata: { message: parsed.message, kind },
                officeOnly,
            },
            include: {
                user: { select: { id: true, email: true, firstName: true, lastName: true, avatarUrl: true } },
            },
        });

        const payload = {
            id: note.id,
            jobId,
            message: parsed.message,
            kind,
            ...(userRole === 'TECHNICIAN' ? {} : { officeOnly }),
            createdAt: note.createdAt,
            author: {
                ...note.user,
                name: personName(note.user),
            },
        };

        socketService.emitToCompany(companyId, 'job:note:added', payload);

        // Best-effort: the note is saved and on the job page whatever happens here.
        if (kind === 'quote_request') {
            try {
                await notificationService.notifyStaff(
                    companyId, 'Quote requested from site', `${job.title}: ${parsed.message}`.slice(0, 300), `/jobs/${jobId}`,
                );
            } catch (err) {
                logger.warn({ jobId, err: err instanceof Error ? err.message : String(err) }, 'Quote request notification failed');
            }
        }
        return payload;
    },

    addSignature: async (
        jobId: string,
        companyId: string,
        userId: string,
        signerName: string,
        signatureDataUrl?: string,
        signatureUrl?: string,
        userRole?: string,
    ) => {
        const parsed = addSignatureSchema.parse({ signerName, signatureDataUrl, signatureUrl });
        if (!parsed.signatureDataUrl && !parsed.signatureUrl) {
            throw new AppError('Either signatureDataUrl or signatureUrl is required', StatusCodes.BAD_REQUEST);
        }

        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId, deletedAt: null },
            select: { id: true, techId: true, vanId: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (userRole === 'TECHNICIAN') {
            await assertTechAssigned(job, companyId, userId, 'You can only sign off jobs assigned to you or your van');
        }

        const signature = await prisma.jobSignature.create({
            data: {
                jobId,
                signerName: parsed.signerName,
                signedAt: tappedAt() ?? new Date(),
                signatureDataUrl: parsed.signatureDataUrl,
                signatureUrl: parsed.signatureUrl ? assertSignatureSource(parsed.signatureUrl, companyId) : undefined,
            },
        });

        await prisma.auditLog.create({
            data: {
                companyId, userId,
                action: 'JOB_SIGNATURE_CAPTURED',
                entityId: jobId,
                entityType: 'JOB',
                metadata: { signerName: parsed.signerName, signatureId: signature.id },
            },
        });

        socketService.emitToCompany(companyId, 'job:signature:added', { jobId, signature });
        return signature;
    },

    quickCreate: async (companyId: string, userId: string, input: z.infer<typeof quickCreateSchema>) => {
        const parsed = quickCreateSchema.parse(input);

        if (parsed.techId) {
            const tech = await prisma.user.findFirst({
                where: { id: parsed.techId, companyId, ...FIELD_STAFF, status: 'ACTIVE' },
            });
            if (!tech) throw new AppError('Technician not found', StatusCodes.NOT_FOUND);
        }

        // A picked customer must be one of ours; otherwise the job (and a new
        // site) would be attached to another tenant's customer.
        if (parsed.existingCustomerId) {
            const existing = await prisma.customer.findFirst({
                where: { id: parsed.existingCustomerId, companyId, deletedAt: null },
                select: { id: true },
            });
            if (!existing) throw new AppError('Customer not found', StatusCodes.NOT_FOUND);
        }

        await assertJobLinksInCompany(companyId, { vanId: parsed.vanId, projectId: parsed.projectId });

        // Read before the transaction: its duration sets the booked window.
        const template = parsed.templateId
            ? await prisma.jobTemplate.findFirst({ where: { id: parsed.templateId, companyId } })
            : null;

        const scheduledStart = parsed.scheduledStart ? new Date(parsed.scheduledStart) : null;
        const scheduledEnd = resolveScheduledEnd(
            scheduledStart,
            parsed.scheduledEnd ? new Date(parsed.scheduledEnd) : null,
            template?.defaultDurationMin,
        );

        let overridden: ScheduleConflict[] = [];
        if (scheduledStart && scheduledEnd) {
            await assertNoScheduleConflict(companyId, null, { start: scheduledStart, end: scheduledEnd }, {
                techId: parsed.techId ?? null,
                vanId: parsed.vanId ?? null,
            }, { allowOverlap: parsed.allowOverlap, onOverride: (c) => (overridden = c) });
        }

        const result = await prisma.$transaction(async (tx) => {
            let customerId = parsed.existingCustomerId;

            if (!customerId) {
                const customer = await tx.customer.create({
                    data: {
                        companyId,
                        name: parsed.customerName,
                        email: parsed.customerEmail || null,
                        phone: parsed.customerPhone,
                    },
                });
                customerId = customer.id;
            }

            // Repeat customers are booked at a site they already have. Without
            // this the same address is duplicated on every visit, which splits
            // their service history and equipment records across copies.
            let property = parsed.existingPropertyId
                ? await tx.property.findFirst({
                      where: { id: parsed.existingPropertyId, companyId, customerId },
                  })
                : null;

            if (parsed.existingPropertyId && !property) {
                throw new AppError('Service address not found for this customer', StatusCodes.NOT_FOUND);
            }

            // A returning customer typed in a site they already have (no site picked).
            if (!property && parsed.existingCustomerId) {
                const want = {
                    line1: normaliseAddressPart(parsed.addressLine1),
                    line2: normaliseAddressPart(parsed.addressLine2),
                    city: normaliseAddressPart(parsed.city),
                };
                const sites = await tx.property.findMany({ where: { companyId, customerId } });
                property = sites.find((p) =>
                    normaliseAddressPart(p.addressLine1) === want.line1
                    && normaliseAddressPart(p.addressLine2) === want.line2
                    && normaliseAddressPart(p.city) === want.city,
                ) ?? null;
            }

            if (!property) {
                property = await tx.property.create({
                    data: {
                        companyId,
                        customerId,
                        // superRefine above guarantees both are present here.
                        addressLine1: parsed.addressLine1!,
                        addressLine2: parsed.addressLine2,
                        city: parsed.city!,
                        state: parsed.state || '',
                        zip: parsed.zip || '',
                    },
                });
            }

            const job = await tx.job.create({
                data: {
                    companyId,
                    projectId: parsed.projectId,
                    customerId,
                    propertyId: property.id,
                    techId: parsed.techId,
                    vanId: parsed.vanId ?? null,
                    templateId: template?.id,
                    title: parsed.title,
                    description: parsed.description ?? template?.defaultDescription ?? undefined,
                    priority: parsed.priority ?? template?.defaultPriority ?? 'MEDIUM',
                    requiredSkills: template?.requiredSkills ?? [],
                    status: (parsed.techId || parsed.vanId) ? 'ASSIGNED' : 'REQUESTED',
                    scheduledStart,
                    scheduledEnd,
                },
                include: { customer: true, property: true, tech: { select: PUBLIC_USER_SELECT }, van: true },
            });

            if (template) {
                const tplLineItems = (template.defaultLineItems as any[]) ?? [];
                if (tplLineItems.length) {
                    const costed = await withUnitCosts(tx, companyId, tplLineItems.filter((li) => li?.name));
                    await tx.jobLineItem.createMany({
                        data: costed.map((li: any) => ({
                            jobId: job.id,
                            name: li.name,
                            description: li.description,
                            quantity: li.quantity,
                            unitPrice: li.unitPrice,
                            total: round2(li.quantity * li.unitPrice),
                            type: (li.type ?? 'SERVICE') as any,
                            unitCost: li.unitCost,
                            priceBookItemId: li.priceBookItemId,
                        })),
                    });
                }
                const tplChecklist = checklistFromTemplate(template);
                if (tplChecklist.length) {
                    await tx.jobChecklist.createMany({
                        data: tplChecklist.map((c) => ({ jobId: job.id, ...c })),
                    });
                }
            }

            await tx.auditLog.create({
                data: {
                    companyId, userId,
                    action: 'JOB_CREATED',
                    entityId: job.id,
                    entityType: 'JOB',
                    metadata: { title: parsed.title, quickCreate: true, templateId: template?.id },
                },
            });

            return job;
        });

        socketService.emitToCompany(companyId, 'job:created', result);
        // Same booking notifications as full create (tech, customer confirmation,
        // van crew). No "on the way" message here: the job was only booked; the
        // real EN_ROUTE transition (updateStatus) sends it with a tracking token.
        await notifyJobBooked(result, companyId);
        if (overridden.length > 0) await recordOverride(companyId, result.id, userId, overridden);

        return result;
    },

    /**
     * Prior service history for the job's customer (and property), for the field
     * console so a tech can see what happened here before they knock. Returns the
     * last ~5 COMPLETED jobs with date, title, tech, note excerpt, photo count and
     * any linked warranty claims. NEVER includes pricing — no line items, amounts
     * or totals are read or returned, regardless of caller role.
     *
     * RBAC: a TECHNICIAN may only view history for a job assigned to them or to
     * their van (assigned-or-van-mate, matching the other tech-scoped endpoints).
     * ADMIN / OFFICE / DISPATCHER may view any job in their company.
     */
    getSiteHistory: async (jobId: string, companyId: string, userId?: string, userRole?: string) => {
        const job = await prisma.job.findFirst({
            where: { id: jobId, companyId, deletedAt: null },
            select: { id: true, customerId: true, propertyId: true, techId: true, vanId: true },
        });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (userRole === 'TECHNICIAN' && userId) {
            const isAssigned = job.techId === userId;
            let isVanMate = false;
            if (!isAssigned && job.vanId) {
                const membership = await prisma.vanMember.findFirst({
                    where: { userId, van: { id: job.vanId, companyId } },
                });
                isVanMate = !!membership;
            }
            if (!isAssigned && !isVanMate) {
                throw new AppError('You can only view history for jobs assigned to you or your van', StatusCodes.FORBIDDEN);
            }
        }

        // Prior completed visits for the same customer. The current job is excluded,
        // and pricing relations (lineItems / invoice / estimate) are deliberately
        // never selected so nothing chargeable can leak.
        const priorJobs = await prisma.job.findMany({
            where: {
                companyId,
                deletedAt: null,
                customerId: job.customerId,
                status: 'COMPLETED',
                id: { not: jobId },
            },
            orderBy: [{ actualEnd: 'desc' }, { updatedAt: 'desc' }],
            take: 5,
            include: {
                tech: { select: { id: true, email: true, firstName: true, lastName: true } },
                photos: { select: { id: true } },
            },
        });

        const priorJobIds = priorJobs.map((j) => j.id);

        // Internal notes (stored as audit-log entries) — used for the note excerpt.
        const notes = await getJobNotes(companyId, priorJobIds, { forTechnician: userRole === 'TECHNICIAN' });
        const notesByJobId = new Map<string, typeof notes>();
        for (const note of notes) {
            const existing = notesByJobId.get(note.jobId) ?? [];
            existing.push(note);
            notesByJobId.set(note.jobId, existing);
        }

        // Warranty claims linked to those jobs, if any (WarrantyClaim.jobId is a
        // loose scalar link — there is no relation field on Job).
        const warrantyClaims = priorJobIds.length
            ? await prisma.warrantyClaim.findMany({
                where: { companyId, jobId: { in: priorJobIds } },
                select: {
                    id: true, jobId: true, claimNumber: true, status: true,
                    issueDescription: true, submittedDate: true, resolvedDate: true,
                },
            })
            : [];
        const claimsByJobId = new Map<string, typeof warrantyClaims>();
        for (const claim of warrantyClaims) {
            if (!claim.jobId) continue;
            const existing = claimsByJobId.get(claim.jobId) ?? [];
            existing.push(claim);
            claimsByJobId.set(claim.jobId, existing);
        }

        return priorJobs.map((prior) => {
            const jobNotes = notesByJobId.get(prior.id) ?? [];
            const latestNote = jobNotes[0]; // getJobNotes orders desc
            const techName = prior.tech
                ? personName(prior.tech)
                : null;

            return {
                id: prior.id,
                date: prior.actualEnd ?? prior.scheduledEnd ?? prior.updatedAt,
                title: prior.title,
                description: prior.description ?? null,
                status: prior.status,
                technicianName: techName,
                isSameProperty: prior.propertyId === job.propertyId,
                noteExcerpt: latestNote?.message ?? null,
                noteCount: jobNotes.length,
                photoCount: prior.photos.length,
                warrantyClaims: (claimsByJobId.get(prior.id) ?? []).map((claim) => ({
                    id: claim.id,
                    claimNumber: claim.claimNumber,
                    status: claim.status,
                    issueDescription: claim.issueDescription,
                    submittedDate: claim.submittedDate,
                    resolvedDate: claim.resolvedDate,
                })),
            };
        });
    },

    /**
     * Office cancel. Terminal: sets CANCELED, stops any clock still running on the
     * job, and records a timeline + audit trail. Refuses a job that is already
     * canceled, or a completed job that carries a live (non-VOID) invoice — that
     * money is on the books and must be credited/voided from finance, not erased
     * by cancelling the job behind it.
     */
    cancel: async (
        id: string,
        companyId: string,
        userId: string,
        reason: string,
        opts: { notifyCustomer?: boolean } = {}
    ) => {
        const job = await prisma.job.findFirst({ where: { id, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (job.status === 'CANCELED') {
            throw new AppError('Job is already canceled', StatusCodes.CONFLICT);
        }
        if (job.status === 'COMPLETED') {
            const invoice = await prisma.invoice.findFirst({ where: { jobId: id, companyId } });
            if (invoice && invoice.status !== 'VOID') {
                throw new AppError('Cannot cancel a completed, invoiced job — void or credit the invoice first', StatusCodes.CONFLICT);
            }
        }

        const now = new Date();
        // Hours stay derived from status: stop whatever clock the job left running
        // rather than asking anyone to log the stop by hand. Scoped to this job so
        // an unrelated clock on another job is untouched.
        await closeJobEntries(companyId, id, now);

        const updated = await prisma.job.update({
            where: { id },
            data: { status: 'CANCELED' },
            include: { customer: true, property: true, tech: { select: PUBLIC_USER_SELECT }, van: true },
        });

        await prisma.jobTimelineEvent.create({
            data: { companyId, jobId: id, type: 'CANCELED', message: reason, actorId: userId },
        });

        await prisma.auditLog.create({
            data: {
                companyId, userId,
                action: 'JOB_CANCELED',
                entityId: id,
                entityType: 'JOB',
                metadata: { reason, previousStatus: job.status, notifyCustomer: opts.notifyCustomer !== false },
                // The moment the clocks stopped: taps still on a phone are compared with it.
                createdAt: now,
            },
        });

        socketService.emitToCompany(companyId, 'job:updated', updated);
        // A finished job going away changes nobody's day.
        if (job.status !== 'COMPLETED') {
            await notifyJobCanceled(companyId, updated, opts.notifyCustomer !== false);
        }
        return updated;
    },

    /**
     * Office reopen. Brings a CANCELED job — or a COMPLETED one with no live
     * invoice — back into play: ASSIGNED when it still has a tech/van, else
     * REQUESTED. Refuses anything else (an in-flight job, or a completed job whose
     * invoice is live).
     *
     * A cancelled visit only gets its slot back while that is still ahead and free; the
     * customer and crew then hear it is on again. Otherwise the job returns unscheduled
     * and `unscheduledReason` says why.
     */
    reopen: async (id: string, companyId: string, userId: string, reason: string, opts: { notifyCustomer?: boolean } = {}) => {
        const job = await prisma.job.findFirst({ where: { id, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        let allowed = job.status === 'CANCELED';
        if (!allowed && job.status === 'COMPLETED') {
            const invoice = await prisma.invoice.findFirst({ where: { jobId: id, companyId } });
            allowed = !invoice || invoice.status === 'VOID';
        }
        if (!allowed) {
            throw new AppError('Only a canceled job, or a completed job with no live invoice, can be reopened', StatusCodes.CONFLICT);
        }

        const wasCanceled = job.status === 'CANCELED';
        const unscheduledReason = wasCanceled ? await whyVisitCannotReturn(companyId, job) : null;
        const nextStatus = (job.techId || job.vanId) && !unscheduledReason ? 'ASSIGNED' : 'REQUESTED';

        const updated = await prisma.job.update({
            where: { id },
            data: {
                status: nextStatus,
                ...(unscheduledReason
                    ? {
                          techId: null, vanId: null, scheduledStart: null, scheduledEnd: null,
                          reminder24hSentAt: null, reminder1hSentAt: null,
                      }
                    : {}),
            },
            include: { customer: true, property: true, tech: { select: PUBLIC_USER_SELECT }, van: true },
        });
        await recordCrewRemoved(companyId, id, job, updated, userId);

        await prisma.jobTimelineEvent.create({
            data: { companyId, jobId: id, type: 'REOPENED', message: reason, actorId: userId },
        });

        await prisma.auditLog.create({
            data: {
                companyId, userId,
                action: 'JOB_REOPENED',
                entityId: id,
                entityType: 'JOB',
                metadata: { reason, previousStatus: job.status, newStatus: nextStatus, unscheduledReason },
            },
        });

        socketService.emitToCompany(companyId, 'job:updated', { ...updated, ...previousAssignees(job, updated) });
        if (wasCanceled && nextStatus === 'ASSIGNED') {
            await notifyVisitRestored(companyId, updated);
            if (opts.notifyCustomer !== false) await notifyCustomerOfBooking(companyId, updated);
        }
        return { job: updated, unscheduledReason };
    },

    /**
     * Office completion for work the field app never recorded (job confirmed by
     * phone, tech without the app, paper job card). It only closes the job: no
     * time entries are created (the office corrects hours on the timesheet),
     * no customer messages go out, and the tech's signature/forms gate does not
     * apply. Any clock still running on this job is stopped at now. A canceled
     * or already-completed job is refused.
     */
    /**
     * Follow-up job (a return visit, the part that was on order, the quote that
     * came out of this job): same customer and site, unscheduled, pointing back
     * to the original in its description and timeline. Nothing is copied that
     * belongs to the first visit (line items, checklist, photos, time).
     */
    followUp: async (id: string, companyId: string, userId: string, input: { title?: string; note?: string } = {}) => {
        const source = await prisma.job.findFirst({ where: { id, companyId, deletedAt: null } });
        if (!source) throw new AppError('Job not found', StatusCodes.NOT_FOUND);
        const ref = jobRef(source);
        const title = (input.title?.trim() || 'Follow-up: ' + source.title).slice(0, 200);
        const description = ['Follow-up to job ' + ref + ' (' + source.title + ').', input.note?.trim()]
            .filter(Boolean)
            .join('\n\n');
        const job = await prisma.job.create({
            data: {
                companyId,
                customerId: source.customerId,
                propertyId: source.propertyId,
                branchId: source.branchId,
                projectId: source.projectId,
                templateId: source.templateId,
                requiredSkills: source.requiredSkills,
                priority: source.priority,
                title,
                description,
                status: 'REQUESTED',
            },
            include: { customer: true, property: true },
        });
        await prisma.jobTimelineEvent.create({
            data: { companyId, jobId: source.id, type: 'NOTE', message: 'Follow-up job created: ' + jobRef(job), actorId: userId },
        }).catch(() => undefined);
        return job;
    },

    completeByOffice: async (id: string, companyId: string, userId: string, note?: string) => {
        const job = await prisma.job.findFirst({ where: { id, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        if (job.status === 'CANCELED') {
            throw new AppError('A canceled job cannot be completed. Reopen it first.', StatusCodes.CONFLICT);
        }
        if (job.status === 'COMPLETED') {
            throw new AppError('Job is already completed', StatusCodes.CONFLICT);
        }

        const now = new Date();
        // Scoped to this job, like cancel, so a clock the tech has running on
        // another job is left alone.
        const openEntries = await prisma.timeEntry.findMany({ where: { companyId, jobId: id, endTime: null } });
        await closeJobEntries(companyId, id, now);

        const updated = await prisma.job.update({
            where: { id },
            data: { status: 'COMPLETED', actualEnd: now },
            include: { customer: true, property: true, tech: { select: PUBLIC_USER_SELECT }, van: true },
        });

        const trimmedNote = note?.trim() || null;
        await prisma.jobTimelineEvent.create({
            data: {
                companyId, jobId: id,
                type: 'STATUS_CHANGE',
                message: trimmedNote
                    ? `Status: ${job.status} → COMPLETED (completed by office): ${trimmedNote}`
                    : `Status: ${job.status} → COMPLETED (completed by office)`,
                actorId: userId,
            },
        });

        await prisma.auditLog.create({
            data: {
                companyId, userId,
                action: 'JOB_COMPLETED_BY_OFFICE',
                entityId: id,
                entityType: 'JOB',
                metadata: {
                    previousStatus: job.status,
                    note: trimmedNote,
                    closedTimeEntryIds: openEntries.map((e) => e.id),
                },
            },
        });

        socketService.emitToCompany(companyId, 'job:updated', updated);
        return updated;
    },

    softDelete: async (id: string, companyId: string, userId: string) => {
        const job = await prisma.job.findFirst({ where: { id, companyId, deletedAt: null } });
        if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

        await prisma.job.update({ where: { id }, data: { deletedAt: new Date() } });

        await prisma.auditLog.create({
            data: {
                companyId, userId,
                action: 'JOB_DELETED',
                entityId: id,
                entityType: 'JOB',
            },
        });

        return { deleted: true };
    },
};
