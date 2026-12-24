import type { Prisma } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { StatusCodes } from 'http-status-codes';
import { z } from 'zod';
import { AppError } from '../../middleware/error';

const FIELD_LABELS: Record<string, string> = {
    title: 'title',
    description: 'description',
    priority: 'priority',
    templateId: 'job type',
    projectId: 'project',
    techId: 'technician',
    vanId: 'van',
    scheduledStart: 'start time',
    scheduledEnd: 'end time',
};
const DATE_FIELDS = ['scheduledStart', 'scheduledEnd'];

/** What the caller had on screen when they started editing. Optional: older clients don't send it. */
export const editBasisSchema = z.object({
    expectedUpdatedAt: z.string().datetime().optional(),
    loaded: z.record(z.string().max(20000).nullable()).optional(),
});
export type EditBasis = z.infer<typeof editBasisSchema>;

const hasEditBasis = (basis: EditBasis) => !!basis.expectedUpdatedAt || !!basis.loaded;

const comparable = (field: string, value: unknown) => {
    if (value === null || value === undefined || value === '') return null;
    return DATE_FIELDS.includes(field) ? new Date(value as string | Date).getTime() : value;
};

const changedElsewhere = (fields: string[]) =>
    new AppError(
        `Someone else changed this job while you had it open${fields.length ? ` (${fields.map((f) => FIELD_LABELS[f] ?? f).join(', ')})` : ''}. Nothing was saved. Load the latest version, then save again.`,
        StatusCodes.CONFLICT,
        true,
        'JOB_CHANGED',
    );

/**
 * Refuses to overwrite a field somebody else changed since it was loaded. Status taps and
 * reminders also move updatedAt, so a newer row alone is no conflict: the fields decide.
 */
export function assertNotChangedElsewhere(
    job: { updatedAt: Date } & Record<string, unknown>,
    changes: Record<string, unknown>,
    basis: EditBasis,
) {
    if (!hasEditBasis(basis)) return;
    if (basis.expectedUpdatedAt && job.updatedAt.getTime() === Date.parse(basis.expectedUpdatedAt)) return;
    const clashes = Object.keys(changes).filter((field) => {
        if (changes[field] === undefined || !(field in FIELD_LABELS)) return false;
        const now = comparable(field, job[field]);
        if (now === comparable(field, changes[field])) return false;
        if (!basis.loaded || !(field in basis.loaded)) return !!basis.expectedUpdatedAt;
        // The schedule shows a default end for a visit that has none.
        if (field === 'scheduledEnd' && now === null) return false;
        return now !== comparable(field, basis.loaded[field]);
    });
    if (clashes.length > 0) throw changedElsewhere(clashes);
}

/** Writes the edit only while the row is as it was read; null when it moved in between. */
export async function writeJobEdit<I extends Prisma.JobInclude>(
    job: { id: string; companyId: string; updatedAt: Date },
    data: Prisma.JobUncheckedUpdateInput & Prisma.JobUncheckedUpdateManyInput,
    basis: EditBasis,
    include: I,
): Promise<Prisma.JobGetPayload<{ include: I }> | null> {
    if (hasEditBasis(basis)) {
        const written = await prisma.job.updateMany({
            where: { id: job.id, companyId: job.companyId, updatedAt: job.updatedAt },
            data,
        });
        if (written.count === 0) return null;
        return (await prisma.job.findFirst({ where: { id: job.id, companyId: job.companyId }, include })) as Prisma.JobGetPayload<{ include: I }> | null;
    }
    return (await prisma.job.update({ where: { id: job.id }, data, include })) as Prisma.JobGetPayload<{ include: I }>;
}

const MAX_ATTEMPTS = 3;

/** Runs an edit again when the row moved between reading and writing it, so the check above sees the new values. */
export async function withFreshJob<T>(run: () => Promise<T | null>): Promise<T> {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const result = await run();
        if (result !== null) return result;
    }
    throw changedElsewhere([]);
}
