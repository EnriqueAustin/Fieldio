import type { Prisma } from '@prisma/client';
import { prisma } from '@fieldio/database';
import { z } from 'zod';
import { dateInput, toZonedInstant } from '../../utils/date-range';
import { personName } from '../../utils/person-name';
import { getCompanyTimezone } from '../../utils/timezone';
import { answerForRole, fieldKey, readTemplateSchema } from './form-schema';
import { readAnswers, readMeta } from './submission-meta';

const text = z.string().trim().max(100).optional();

export const registerQuerySchema = z.object({
    q: text,
    type: text,
    technicianId: text,
    customer: text,
    address: text,
    from: dateInput.optional(),
    to: dateInput.optional(),
    status: z.enum(['VALID', 'VOID']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(200).default(25),
});

type Where = Prisma.DigitalFormSubmissionWhereInput;

/** Certificates by the live template or by the copy saved with the submission, which outlives template edits. */
const isCertificate: Where = {
    OR: [
        { template: { is: { schema: { path: ['requiresCoc'], equals: true } } } },
        { template: { is: { schema: { path: ['kind'], equals: 'record' } } } },
        { data: { path: ['__meta', 'template', 'schema', 'requiresCoc'], equals: true } },
        { data: { path: ['__meta', 'template', 'schema', 'kind'], equals: 'record' } },
    ],
};

const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const });

const customerIs = (value: string): Where[] => [
    { customer: { is: { name: contains(value) } } },
    { customerId: null, job: { is: { customer: { is: { name: contains(value) } } } } },
];

const ADDRESS_FIELDS = ['addressLine1', 'addressLine2', 'city', 'zip'] as const;

/** Every word must appear somewhere in the address, so "12 Oak Howick" finds "12 Oak Ave, Howick". */
const addressIs = (value: string): Where => ({
    AND: value.split(/[\s,]+/).filter(Boolean).map((word) => ({
        job: { is: { property: { is: { OR: ADDRESS_FIELDS.map((f) => ({ [f]: contains(word) })) } } } },
    })),
});

/** Submissions whose certificate number contains the text. The number sits under a different key per template. */
async function idsByNumber(companyId: string, q: string): Promise<string[]> {
    const templates = await prisma.digitalFormTemplate.findMany({ where: { companyId }, select: { schema: true } });
    const keys = new Set<string>();
    for (const t of templates) {
        readTemplateSchema(t.schema).fields.forEach((f, i) => {
            if (f.role === 'certificateNumber') keys.add(fieldKey(f, i));
        });
    }
    if (keys.size === 0) return [];
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT s.id FROM "DigitalFormSubmission" s
        WHERE s."companyId" = ${companyId}
          AND EXISTS (
            SELECT 1 FROM unnest(${[...keys]}::text[]) AS k
            WHERE position(lower(${q}) in lower(s.data ->> k)) > 0
          )`;
    return rows.map((r) => r.id);
}

async function registerWhere(companyId: string, query: z.infer<typeof registerQuerySchema>): Promise<Where> {
    const and: Where[] = [isCertificate];
    if (query.type) and.push({ templateId: query.type });
    if (query.technicianId) and.push({ userId: query.technicianId });
    if (query.status) and.push({ voidedAt: query.status === 'VOID' ? { not: null } : null });
    if (query.customer) and.push({ OR: customerIs(query.customer) });
    if (query.address) and.push(addressIs(query.address));
    if (query.from || query.to) {
        const tz = await getCompanyTimezone(companyId);
        and.push({
            createdAt: {
                ...(query.from ? { gte: toZonedInstant(query.from, tz, false) } : {}),
                ...(query.to ? { lte: toZonedInstant(query.to, tz, true) } : {}),
            },
        });
    }
    if (query.q) {
        const q = query.q;
        const ids = await idsByNumber(companyId, q);
        and.push({
            OR: [
                ...(ids.length ? [{ id: { in: ids } }] : []),
                ...customerIs(q),
                addressIs(q),
                { user: { is: { OR: [{ firstName: contains(q) }, { lastName: contains(q) }] } } },
                { job: { is: { title: contains(q) } } },
                { template: { is: { name: contains(q) } } },
            ],
        });
    }
    return { companyId, AND: and };
}

const select = {
    id: true,
    data: true,
    createdAt: true,
    voidedAt: true,
    voidReason: true,
    replacesId: true,
    template: { select: { name: true, schema: true } },
    user: { select: { firstName: true, lastName: true, email: true } },
    customer: { select: { id: true, name: true } },
    job: {
        select: {
            id: true,
            number: true,
            title: true,
            deletedAt: true,
            customer: { select: { id: true, name: true } },
            property: { select: { addressLine1: true, addressLine2: true, city: true, zip: true } },
        },
    },
} satisfies Prisma.DigitalFormSubmissionSelect;

type Row = Prisma.DigitalFormSubmissionGetPayload<{ select: typeof select }>;

/** Only what the list shows: the answers and signatures in `data` stay on the server. */
function toRegisterRow(row: Row) {
    const meta = readMeta(row.data);
    const schema = readTemplateSchema(meta.template?.schema ?? row.template.schema);
    const property = row.job?.property;
    return {
        id: row.id,
        number: answerForRole(schema, readAnswers(row.data), 'certificateNumber'),
        type: meta.template?.name ?? row.template.name,
        technician: personName(row.user),
        customer: row.customer ?? row.job?.customer ?? null,
        address: property
            ? [property.addressLine1, property.addressLine2, property.city, property.zip].filter(Boolean).join(', ')
            : null,
        job: row.job && !row.job.deletedAt ? { id: row.job.id, number: row.job.number, title: row.job.title } : null,
        issuedAt: row.createdAt,
        status: row.voidedAt ? ('VOID' as const) : ('VALID' as const),
        voidReason: row.voidedAt ? row.voidReason : null,
        isCorrection: !!row.replacesId,
        sentAt: meta.sentAt ?? null,
    };
}

export const certificateRegisterService = {
    list: async (companyId: string, rawQuery: unknown) => {
        const query = registerQuerySchema.parse(rawQuery);
        const where = await registerWhere(companyId, query);
        const [rows, total] = await Promise.all([
            prisma.digitalFormSubmission.findMany({
                where,
                select,
                orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
                skip: (query.page - 1) * query.limit,
                take: query.limit,
            }),
            prisma.digitalFormSubmission.count({ where }),
        ]);
        return {
            items: rows.map(toRegisterRow),
            total,
            page: query.page,
            totalPages: Math.max(1, Math.ceil(total / query.limit)),
        };
    },

    /** The form types and technicians that have at least one certificate. */
    filters: async (companyId: string) => {
        const rows = await prisma.digitalFormSubmission.findMany({
            where: { companyId, AND: [isCertificate] },
            distinct: ['templateId', 'userId'],
            select: {
                template: { select: { id: true, name: true } },
                user: { select: { id: true, firstName: true, lastName: true, email: true } },
            },
        });
        const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
        return {
            types: [...new Map(rows.map((r) => [r.template.id, r.template])).values()].sort(byName),
            technicians: [...new Map(rows.map((r) => [r.user.id, { id: r.user.id, name: personName(r.user) }])).values()].sort(byName),
        };
    },
};
