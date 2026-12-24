import { isDeepStrictEqual } from 'node:util';
import { assertSignatureSource } from '../../services/stored-file';
import { prisma } from '@fieldio/database';
import { AppError } from '../../middleware/error';
import { StatusCodes } from 'http-status-codes';
import { fieldAccess } from '../jobs/field-access';
import { isAssignedToJob } from '../tracking/job-location';
import { assertOwned } from '../../utils/ownership';
import { z } from 'zod';
import {
    answerForRole,
    fieldKey,
    normalizeTemplateSchema,
    readTemplateSchema,
    validateSubmissionData,
    isRequiredForJob,
    withBuiltInLimits,
    type PhotoResolver,
} from './form-schema';
import { COC_LIBRARY, findLibraryTemplate } from './coc-library';
import { readAnswers, readMeta, withMeta } from './submission-meta';
import { notificationService } from '../../services/notifications/notification.service';
import { jobPushLink } from '../../utils/push-link';
import { logger } from '../../utils/logger';
import { signPhotoUrls } from '../../services/photo-urls';
import { getCompanyTimezone, zonedParts } from '../../utils/timezone';
import { generateCertificatePdf, loadCertificateSource, schemaForSubmission } from './coc-pdf.service';
import { autoSendIfEnabled, sendCertificateToCustomer, type SendCertificateOptions } from './coc-delivery.service';

const createTemplateSchema = z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).optional(),
    schema: z.record(z.any()),
});

const updateTemplateSchema = z
    .object({
        name: z.string().trim().min(1).max(200).optional(),
        description: z.string().max(2000).optional().nullable(),
        schema: z.record(z.any()).optional(),
        active: z.boolean().optional(),
    })
    .refine((v) => Object.keys(v).length > 0, { message: 'No fields to update' });

const submitFormSchema = z.object({
    templateId: z.string().uuid(),
    jobId: z.string().uuid().optional(),
    customerId: z.string().uuid().optional(),
    propertyAssetId: z.string().uuid().optional(),
    data: z.record(z.any()),
    signatureUrl: z.string().max(400_000).optional(),
});

const voidSchema = z.object({ reason: z.string().trim().min(3, 'Say why it is being voided').max(500) });

const sendSchema = z.object({
    email: z.boolean().optional(),
    whatsapp: z.boolean().optional(),
});

/** Roles that review every submission (office side). */
export const SUBMISSION_READ_ROLES = ['ADMIN', 'OFFICE', 'DISPATCHER'] as const;
const isOfficeReader = (role: string | undefined) => (SUBMISSION_READ_ROLES as readonly string[]).includes(role ?? '');

/**
 * A technician may only touch forms for a job assigned to them (or their van).
 * Mirrors the assignment guard used in jobs.service (line items / status).
 * OFFICE/ADMIN callers are unrestricted. Returns the job so callers can reuse it.
 */
async function assertJobAccess(companyId: string, userId: string, userRole: string | undefined, jobId: string, writing = false) {
    const job = await prisma.job.findFirst({ where: { id: jobId, companyId, deletedAt: null } });
    if (!job) throw new AppError('Job not found', StatusCodes.NOT_FOUND);

    if (userRole === 'TECHNICIAN') {
        const allowed = writing ? await fieldAccess(job, companyId, userId) : await isAssignedToJob(job, userId);
        if (!allowed) {
            throw new AppError(
                'You can only work with forms for jobs assigned to you or your van',
                StatusCodes.FORBIDDEN
            );
        }
    }

    return job;
}

interface SubmissionRow {
    companyId: string;
    data: unknown;
    pdfUrl?: string | null;
    template?: { schema?: unknown } | null;
}

/**
 * Office view of a submission: answers split from server metadata, plus the
 * schema snapshot it was filled against and its delivery state. The public
 * token never leaves the server except inside the pdfUrl link (office only).
 */
function toSubmissionView<T extends SubmissionRow>(s: T, opts: { includeLink: boolean }) {
    const meta = readMeta(s.data);
    const schema = schemaForSubmission(s.data, s.template?.schema);
    const answers = readAnswers(s.data);
    const { pdfUrl, data: _data, ...rest } = s;
    return {
        ...rest,
        data: answers,
        templateSnapshot: meta.template ?? null,
        certificateNumber: answerForRole(schema, answers, 'certificateNumber'),
        requiresCoc: Boolean(schema.requiresCoc),
        sentAt: meta.sentAt ?? null,
        sentChannels: meta.sentChannels ?? [],
        sentTo: meta.sentTo ?? null,
        ...(opts.includeLink ? { pdfUrl: pdfUrl ?? null } : {}),
    };
}

const hasStoredUrl = (v: unknown): v is { url: string; thumbnailUrl?: string | null } =>
    typeof v === 'object' && v !== null && typeof (v as { url?: unknown }).url === 'string';

/** Photo answers keep the raw bucket URL they were saved with; the bucket is private, so sign them on the way out. */
async function toSignedSubmissionView<T extends SubmissionRow>(s: T, opts: { includeLink: boolean }) {
    const view = toSubmissionView(s, opts);
    const entries = await Promise.all(
        Object.entries(view.data).map(async ([key, value]): Promise<[string, unknown]> => [
            key,
            Array.isArray(value)
                ? await Promise.all(value.map((p) => (hasStoredUrl(p) ? signPhotoUrls(p, s.companyId) : p)))
                : value,
        ]),
    );
    return { ...view, data: Object.fromEntries(entries) };
}

/** The company's current calendar day, as YYYY-MM-DD. */
async function companyToday(companyId: string): Promise<string> {
    const { year, month, day } = zonedParts(new Date(), await getCompanyTimezone(companyId));
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const DUPLICATE_WINDOW_MS = 10 * 60_000;

/** The newest voided submission per form that nothing has replaced yet. */
function awaitingReplacement<T extends { id: string; templateId: string; voidedAt: Date | null; replacesId: string | null }>(newestFirst: T[]) {
    const replaced = new Set(newestFirst.map((s) => s.replacesId));
    const latest = new Map<string, T>();
    for (const s of newestFirst) {
        if (s.voidedAt && !replaced.has(s.id) && !latest.has(s.templateId)) latest.set(s.templateId, s);
    }
    return [...latest.values()];
}

export const digitalFormsService = {
    createTemplate: async (companyId: string, input: z.infer<typeof createTemplateSchema>) => {
        const parsed = createTemplateSchema.parse(input);
        return prisma.digitalFormTemplate.create({
            data: {
                companyId,
                name: parsed.name,
                description: parsed.description,
                schema: normalizeTemplateSchema(parsed.schema),
            },
        });
    },

    /**
     * Full edit (name / description / fields / flags). Safe for existing
     * certificates: every submission carries a snapshot of the schema it was
     * filled against, so editing the live template never rewrites history.
     */
    updateTemplate: async (companyId: string, id: string, input: z.infer<typeof updateTemplateSchema>) => {
        const parsed = updateTemplateSchema.parse(input);
        const template = await prisma.digitalFormTemplate.findFirst({ where: { id, companyId } });
        if (!template) throw new AppError('Template not found', StatusCodes.NOT_FOUND);

        return prisma.digitalFormTemplate.update({
            where: { id },
            data: {
                ...(parsed.name !== undefined ? { name: parsed.name } : {}),
                ...(parsed.description !== undefined ? { description: parsed.description } : {}),
                ...(parsed.schema !== undefined ? { schema: normalizeTemplateSchema(parsed.schema) } : {}),
                ...(parsed.active !== undefined ? { active: parsed.active } : {}),
            },
        });
    },

    getTemplates: async (companyId: string) => {
        return prisma.digitalFormTemplate.findMany({
            where: { companyId, active: true },
            orderBy: { name: 'asc' },
        });
    },

    /** Starter CoC record templates the office can add in one click. */
    getLibrary: () =>
        COC_LIBRARY.map((t) => ({
            key: t.key,
            name: t.name,
            description: t.description,
            trade: t.trade,
            fieldCount: t.schema.fields.filter((f) => f.type !== 'section').length,
        })),

    addFromLibrary: async (companyId: string, key: string) => {
        const entry = findLibraryTemplate(key);
        if (!entry) throw new AppError('Library template not found', StatusCodes.NOT_FOUND);
        return prisma.digitalFormTemplate.create({
            data: {
                companyId,
                name: entry.name,
                description: entry.description,
                schema: normalizeTemplateSchema(entry.schema),
            },
        });
    },

    // Forms surfaced to a technician for a specific job: all active company
    // templates, this job's submissions, and whether the caller may issue CoCs.
    // Assignment is enforced so a tech can't read another crew's job forms.
    getJobForms: async (companyId: string, userId: string, userRole: string | undefined, jobId: string) => {
        await assertJobAccess(companyId, userId, userRole, jobId);

        const [templates, submissions, submitter] = await Promise.all([
            prisma.digitalFormTemplate.findMany({
                where: { companyId, active: true },
                orderBy: { name: 'asc' },
            }),
            prisma.digitalFormSubmission.findMany({
                where: { companyId, jobId },
                select: {
                    id: true,
                    companyId: true,
                    templateId: true,
                    userId: true,
                    signatureUrl: true,
                    createdAt: true,
                    voidedAt: true,
                    voidReason: true,
                    replacesId: true,
                    data: true,
                    template: { select: { schema: true } },
                    user: { select: { firstName: true, lastName: true } },
                },
                orderBy: { createdAt: 'desc' },
            }),
            prisma.user.findFirst({
                where: { id: userId, companyId },
                select: { permissions: true },
            }),
        ]);

        const canIssueCoC = Boolean((submitter?.permissions as Record<string, unknown> | null)?.canIssueCoC);

        // Whether each form blocks completing THIS job (scoped by job type), so
        // the phone gates exactly like the server does, offline included.
        const job = await prisma.job.findFirst({ where: { id: jobId, companyId }, select: { templateId: true } });
        const withGate = templates.map((t) => ({
            ...t,
            schema: withBuiltInLimits(t.schema),
            requiredForJob: isRequiredForJob(t.schema, job?.templateId),
        }));

        // A submitted form reopens read-only on the phone, so ship the answers and
        // the schema they were filled against (photos signed; no delivery state).
        const submissionViews = await Promise.all(
            submissions.filter((s) => !s.voidedAt).map(async (s) => {
                const view = await toSignedSubmissionView(s, { includeLink: false });
                return {
                    id: s.id,
                    templateId: s.templateId,
                    userId: s.userId,
                    signatureUrl: s.signatureUrl,
                    createdAt: s.createdAt,
                    user: s.user,
                    answers: view.data,
                    schema: view.templateSnapshot?.schema ?? s.template?.schema ?? null,
                };
            })
        );

        // The phone says why and starts the corrected form from these answers; photos and signatures are taken again.
        const voided = awaitingReplacement(submissions).map((s) => {
            const answers = readAnswers(s.data);
            schemaForSubmission(s.data, s.template?.schema).fields.forEach((f, i) => {
                if (f.type === 'photo' || f.type === 'signature') delete answers[fieldKey(f, i)];
            });
            return { templateId: s.templateId, reason: s.voidReason, answers };
        });

        // Tell a tech without the permission who can issue the CoC, so the locked
        // card can name a person instead of a dead end.
        let cocIssuers: string[] = [];
        if (!canIssueCoC && templates.some((t) => Boolean((t.schema as Record<string, unknown> | null)?.requiresCoc))) {
            const users = await prisma.user.findMany({
                where: { companyId, status: 'ACTIVE' },
                select: { firstName: true, lastName: true, permissions: true },
                take: 200,
            });
            cocIssuers = users
                .filter((u) => Boolean((u.permissions as Record<string, unknown> | null)?.canIssueCoC))
                .map((u) => [u.firstName, u.lastName].filter(Boolean).join(' '))
                .filter(Boolean)
                .slice(0, 5);
        }

        return { templates: withGate, submissions: submissionViews, voided, canIssueCoC, cocIssuers };
    },

    submitForm: async (companyId: string, userId: string, input: z.infer<typeof submitFormSchema>, userRole?: string) => {
        const parsed = submitFormSchema.parse(input);

        // Technicians may only submit against jobs assigned to them / their van.
        const job = parsed.jobId ? await assertJobAccess(companyId, userId, userRole, parsed.jobId, true) : null;

        const template = await prisma.digitalFormTemplate.findFirst({
            where: { id: parsed.templateId, companyId, active: true },
        });

        if (!template) {
            throw new AppError('Template not found or inactive', StatusCodes.NOT_FOUND);
        }

        const schema = readTemplateSchema(template.schema);

        // Certificate-of-Compliance templates are restricted: only users the admin
        // has granted the `canIssueCoC` capability may submit them.
        const requiresCoc = Boolean((template.schema as Record<string, unknown> | null)?.requiresCoc);
        if (requiresCoc) {
            const submitter = await prisma.user.findFirst({
                where: { id: userId, companyId },
                select: { permissions: true },
            });
            const canIssueCoC = Boolean(
                (submitter?.permissions as Record<string, unknown> | null)?.canIssueCoC
            );
            if (!canIssueCoC) {
                throw new AppError(
                    'You are not authorised to issue Certificates of Compliance. Ask an admin to grant this permission.',
                    StatusCodes.FORBIDDEN
                );
            }
        }

        await assertOwned(companyId, { propertyAssetId: parsed.propertyAssetId });

        // Photo answers may only reference photos already on this job.
        const resolvePhotos: PhotoResolver = async (ids) => {
            if (!job) return new Map();
            const rows = await prisma.jobPhoto.findMany({
                where: { id: { in: ids }, jobId: job.id, companyId },
                select: { id: true, url: true, thumbnailUrl: true },
            });
            return new Map(rows.map((r) => [r.id, r]));
        };
        const answers = await validateSubmissionData(schema, parsed.data, resolvePhotos, await companyToday(companyId));

        // Snapshot the schema it was filled against so later template edits can't
        // change what this certificate says.
        const data = withMeta(answers, {
            template: {
                id: template.id,
                name: template.name,
                description: template.description ?? null,
                schema: template.schema,
                updatedAt: template.updatedAt ? new Date(template.updatedAt).toISOString() : null,
            },
        });

        // readTemplateSchema gives every field a key, so `f.key` is set here.
        const signatureKey = schema.fields.find((f) => f.type === 'signature' && typeof answers[f.key ?? ''] === 'string')?.key;
        const givenSignature = parsed.signatureUrl || (signatureKey ? (answers[signatureKey] as string) : undefined);
        const signatureUrl = givenSignature ? assertSignatureSource(givenSignature, companyId) : undefined;

        // The certificate goes to this customer, so never trust the client's id:
        // a job's form always belongs to the job's customer; otherwise the id
        // must be a customer of this company.
        let customerId: string | undefined;
        if (job) {
            customerId = job.customerId;
        } else if (parsed.customerId) {
            const customer = await prisma.customer.findFirst({
                where: { id: parsed.customerId, companyId },
                select: { id: true },
            });
            if (!customer) throw new AppError('Customer not found', StatusCodes.NOT_FOUND);
            customerId = customer.id;
        }

        // A second tap or a second phone sending the same answers must not issue another
        // certificate; a corrected form (different answers) is allowed and kept alongside.
        if (job) {
            const recent = await prisma.digitalFormSubmission.findMany({
                where: {
                    companyId,
                    jobId: job.id,
                    templateId: template.id,
                    voidedAt: null,
                    createdAt: { gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) },
                },
                select: { data: true },
            });
            // Compare answers only, order-insensitively: JSONB reorders keys and auto-send adds meta.
            if (recent.some((r) => isDeepStrictEqual(readAnswers(r.data), readAnswers(data)))) {
                throw new AppError(
                    `"${template.name}" was just submitted for this job with the same answers`,
                    StatusCodes.CONFLICT
                );
            }
        }

        const earlier = job
            ? await prisma.digitalFormSubmission.findMany({
                  where: { companyId, jobId: job.id, templateId: template.id },
                  select: { id: true, templateId: true, voidedAt: true, replacesId: true },
                  orderBy: { createdAt: 'desc' },
              })
            : [];

        const submission = await prisma.digitalFormSubmission.create({
            data: {
                replacesId: awaitingReplacement(earlier)[0]?.id ?? null,
                companyId,
                templateId: parsed.templateId,
                jobId: parsed.jobId,
                customerId,
                propertyAssetId: parsed.propertyAssetId,
                userId,
                data: data as object,
                signatureUrl,
            },
        });

        autoSendIfEnabled(submission.id, companyId, template.schema);

        return toSignedSubmissionView(submission, { includeLink: false });
    },

    getSubmissions: async (
        companyId: string,
        query: { templateId?: string; jobId?: string; customerId?: string; take?: number }
    ) => {
        const where: { companyId: string; templateId?: string; jobId?: string; customerId?: string } = { companyId };

        if (query.templateId) where.templateId = query.templateId;
        if (query.jobId) where.jobId = query.jobId;
        if (query.customerId) where.customerId = query.customerId;

        const rows = await prisma.digitalFormSubmission.findMany({
            where,
            include: {
                template: { select: { name: true, schema: true } },
                user: { select: { firstName: true, lastName: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: Math.min(Math.max(query.take ?? 100, 1), 200),
        });
        return Promise.all(rows.map((s) => toSignedSubmissionView(s, { includeLink: true })));
    },

    getSubmissionDetails: async (id: string, companyId: string) => {
        const submission = await prisma.digitalFormSubmission.findFirst({
            where: { id, companyId },
            include: {
                template: true,
                user: { select: { firstName: true, lastName: true } },
            },
        });

        if (!submission) {
            throw new AppError('Form submission not found', StatusCodes.NOT_FOUND);
        }

        return toSignedSubmissionView(submission, { includeLink: true });
    },

    /**
     * Certificate PDF. Office roles may read any in their company; a technician
     * only the ones they submitted. Other tenants get a 404 (no existence leak).
     */
    getSubmissionPdf: async (id: string, companyId: string, userId: string, role: string | undefined) => {
        const { source, submission } = await loadCertificateSource(id, companyId);
        const ownSubmission = role === 'TECHNICIAN' && submission.userId === userId;
        if (!isOfficeReader(role) && !ownSubmission) {
            throw new AppError('You can only download certificates you submitted', StatusCodes.FORBIDDEN);
        }
        return generateCertificatePdf(source);
    },

    /** Withdraws a wrong certificate or form. It stays on record, marked VOID, and the form can be filled in again. */
    voidSubmission: async (id: string, companyId: string, userId: string, input: z.infer<typeof voidSchema>) => {
        const { reason } = voidSchema.parse(input ?? {});
        const submission = await prisma.digitalFormSubmission.findFirst({
            where: { id, companyId },
            include: { template: { select: { name: true, schema: true } } },
        });
        if (!submission) throw new AppError('Form submission not found', StatusCodes.NOT_FOUND);

        const { count } = await prisma.digitalFormSubmission.updateMany({
            where: { id, companyId, voidedAt: null },
            data: { voidedAt: new Date(), voidReason: reason, voidedById: userId },
        });
        if (count === 0) throw new AppError('This has already been voided', StatusCodes.CONFLICT);

        await prisma.auditLog.create({
            data: { companyId, userId, action: 'FORM_VOIDED', entityId: id, entityType: 'FORM_SUBMISSION', metadata: { reason } },
        });
        if (submission.jobId && submission.userId !== userId) {
            await notificationService
                .notifyUser(
                    submission.userId, companyId, 'ALERT', `${submission.template?.name ?? 'Form'} voided`,
                    `The office voided it: ${reason}. Open the job to fill it in again.`, jobPushLink(submission.jobId),
                )
                .catch((err: Error) => logger.warn({ submissionId: id, err: err.message }, 'Void notice failed'));
        }
        return digitalFormsService.getSubmissionDetails(id, companyId);
    },

    sendSubmission: async (id: string, companyId: string, input: SendCertificateOptions) => {
        const opts = sendSchema.parse(input ?? {});
        return sendCertificateToCustomer(id, companyId, opts);
    },
};

/**
 * Completion-gate helper used by jobs.service: returns the name of the first
 * active template the office flagged `requiredForCompletion` that still has no
 * submission for this job, or null when every required form is in. Mirrors the
 * field console's `requiredPending` check (apps/web .../use-forms.ts) and keeps
 * the form-schema read in one place. (`requiresCoc` is a permission gate, not a
 * completion gate, so it is deliberately not considered here.)
 */
export async function getMissingRequiredForm(companyId: string, jobId: string): Promise<string | null> {
    const [templates, job] = await Promise.all([
        prisma.digitalFormTemplate.findMany({ where: { companyId, active: true } }),
        prisma.job.findFirst({ where: { id: jobId, companyId }, select: { templateId: true } }),
    ]);
    const required = templates.filter((t) => isRequiredForJob(t.schema, job?.templateId));
    if (required.length === 0) return null;

    const submissions = await prisma.digitalFormSubmission.findMany({
        where: { companyId, jobId, voidedAt: null },
        select: { templateId: true },
    });
    const submitted = new Set(submissions.map((s) => s.templateId));

    const missing = required.find((t) => !submitted.has(t.id));
    return missing ? missing.name : null;
}
