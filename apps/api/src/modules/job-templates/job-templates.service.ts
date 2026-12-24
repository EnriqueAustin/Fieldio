import { FIELD_STAFF } from "../../utils/field-staff";
import { prisma } from "@fieldio/database";
import { AppError } from "../../middleware/error";
import { StatusCodes } from "http-status-codes";
import { assertOwned } from "../../utils/ownership";
import { round2 } from "../invoices/invoices.service";
import { z } from "zod";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type Db = typeof prisma | Tx;

const lineItemSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  quantity: z.number(),
  unitPrice: z.number(),
  type: z.enum(["SERVICE", "MATERIAL", "LABOR"]).default("SERVICE"),
});

const checklistItemSchema = z.object({
  label: z.string().trim().min(1).max(200),
  required: z.boolean().default(false),
});

export const createTemplateSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().optional(),
  defaultDurationMin: z.number().int().positive().optional(),
  defaultPriority: z
    .enum(["LOW", "MEDIUM", "HIGH", "EMERGENCY"])
    .default("MEDIUM"),
  requiredSkills: z.array(z.string()).default([]),
  defaultLineItems: z.array(lineItemSchema).default([]),
  defaultChecklist: z.array(checklistItemSchema).max(100).default([]),
  defaultDescription: z.string().optional(),
});

// No defaults here, so a partial update never wipes fields it didn't send.
export const updateTemplateSchema = z.object({
  name: z.string().trim().min(1).optional(),
  description: z.string().nullable().optional(),
  defaultDurationMin: z.number().int().positive().nullable().optional(),
  defaultPriority: z.enum(["LOW", "MEDIUM", "HIGH", "EMERGENCY"]).optional(),
  requiredSkills: z.array(z.string()).optional(),
  defaultLineItems: z.array(lineItemSchema).optional(),
  defaultChecklist: z.array(checklistItemSchema).max(100).optional(),
  defaultDescription: z.string().nullable().optional(),
});

export type TemplateChecklistRow = {
  label: string;
  required: boolean;
  position: number;
};

/** A job type's checklist as job checklist rows. Tolerates legacy `[{ label }]` JSON. */
export function checklistFromTemplate(
  template: { defaultChecklist: unknown } | null | undefined,
): TemplateChecklistRow[] {
  const raw = Array.isArray(template?.defaultChecklist)
    ? template!.defaultChecklist
    : [];
  const rows: TemplateChecklistRow[] = [];
  for (const item of raw as Array<{ label?: unknown; required?: unknown }>) {
    const label = typeof item?.label === "string" ? item.label.trim() : "";
    if (!label) continue;
    rows.push({
      label,
      // Items saved before the flag existed have no key and always gated completion.
      required: item.required !== false,
      position: rows.length,
    });
  }
  return rows;
}

/**
 * The company's job type, or a 404. `activeOnly` is for a newly chosen type; a job
 * or quote may keep a type that was since retired.
 */
export async function findJobTemplateForCompany(
  db: Db,
  companyId: string,
  templateId: string,
  activeOnly = true,
) {
  const template = await db.jobTemplate.findFirst({
    where: {
      id: templateId,
      companyId,
      ...(activeOnly ? { active: true } : {}),
    },
  });
  if (!template)
    throw new AppError("Job type not found", StatusCodes.NOT_FOUND);
  return template;
}

/** Adds a job type's checklist to a job, skipping labels the job already has. */
export async function addTemplateChecklistToJob(
  db: Db,
  jobId: string,
  template: { defaultChecklist: unknown },
) {
  const rows = checklistFromTemplate(template);
  if (rows.length === 0) return 0;
  const existing = await db.jobChecklist.findMany({
    where: { jobId },
    select: { label: true, position: true },
  });
  const have = new Set(existing.map((c) => c.label.trim().toLowerCase()));
  const base = existing.reduce(
    (max, c) => Math.max(max, (c.position ?? 0) + 1),
    0,
  );
  const fresh = rows.filter((r) => !have.has(r.label.toLowerCase()));
  if (fresh.length === 0) return 0;
  await db.jobChecklist.createMany({
    data: fresh.map((r, i) => ({
      jobId,
      label: r.label,
      required: r.required,
      position: base + i,
    })),
  });
  return fresh.length;
}

// z.coerce.date() alone would turn null into 1970.
const optionalDate = z.preprocess(
  (v) => v || undefined,
  z.coerce.date().optional(),
);

const applyTemplateSchema = z.object({
  customerId: z.string().min(1),
  propertyId: z.string().min(1),
  scheduledStart: optionalDate,
  scheduledEnd: optionalDate,
  techId: z.string().min(1).nullish(),
  vanId: z.string().min(1).nullish(),
  titleOverride: z.string().trim().min(1).max(200).optional(),
});

export const jobTemplatesService = {
  list: (companyId: string) =>
    prisma.jobTemplate.findMany({
      where: { companyId, active: true },
      orderBy: { name: "asc" },
    }),

  get: (id: string, companyId: string) =>
    prisma.jobTemplate.findFirst({ where: { id, companyId } }),

  create: (companyId: string, input: z.infer<typeof createTemplateSchema>) =>
    prisma.jobTemplate.create({
      data: {
        companyId,
        name: input.name,
        description: input.description,
        defaultDurationMin: input.defaultDurationMin,
        defaultPriority: input.defaultPriority,
        requiredSkills: input.requiredSkills,
        defaultLineItems: input.defaultLineItems,
        defaultChecklist: input.defaultChecklist,
        defaultDescription: input.defaultDescription,
      },
    }),

  update: async (id: string, companyId: string, rawInput: unknown) => {
    const input = updateTemplateSchema.parse(rawInput);
    const existing = await prisma.jobTemplate.findFirst({
      where: { id, companyId },
    });
    if (!existing)
      throw new AppError("Template not found", StatusCodes.NOT_FOUND);
    return prisma.jobTemplate.update({
      where: { id },
      data: input,
    });
  },

  deactivate: async (id: string, companyId: string) => {
    await prisma.jobTemplate.updateMany({
      where: { id, companyId },
      data: { active: false },
    });
  },

  /**
   * One-click create a job from a template. Snapshots line items + checklist.
   */
  applyToNewJob: async (
    templateId: string,
    companyId: string,
    input: unknown,
  ) => {
    const opts = applyTemplateSchema.parse(input);
    const template = await prisma.jobTemplate.findFirst({
      where: { id: templateId, companyId },
    });
    if (!template)
      throw new AppError("Template not found", StatusCodes.NOT_FOUND);

    await assertOwned(companyId, { customerId: opts.customerId });
    if (opts.techId) {
      const tech = await prisma.user.findFirst({
        where: {
          id: opts.techId,
          companyId,
          ...FIELD_STAFF,
          status: "ACTIVE",
        },
        select: { id: true },
      });
      if (!tech)
        throw new AppError("Technician not found", StatusCodes.NOT_FOUND);
    }
    if (opts.vanId) {
      const van = await prisma.van.findFirst({
        where: { id: opts.vanId, companyId, active: true },
        select: { id: true },
      });
      if (!van) throw new AppError("Van not found", StatusCodes.NOT_FOUND);
    }
    const property = await prisma.property.findFirst({
      where: { id: opts.propertyId, companyId, customerId: opts.customerId },
      select: { id: true },
    });
    if (!property)
      throw new AppError("Property not found", StatusCodes.NOT_FOUND);

    const lineItems = (template.defaultLineItems as any[]) ?? [];
    const checklist = checklistFromTemplate(template);

    const start = opts.scheduledStart;
    let end = opts.scheduledEnd;
    if (start && !end && template.defaultDurationMin) {
      end = new Date(start.getTime() + template.defaultDurationMin * 60_000);
    }

    return prisma.job.create({
      data: {
        companyId,
        templateId,
        customerId: opts.customerId,
        propertyId: opts.propertyId,
        title: opts.titleOverride ?? template.name,
        description:
          template.defaultDescription ?? template.description ?? undefined,
        priority: template.defaultPriority,
        requiredSkills: template.requiredSkills,
        scheduledStart: start,
        scheduledEnd: end,
        techId: opts.techId ?? undefined,
        vanId: opts.vanId ?? undefined,
        status: opts.techId ? "ASSIGNED" : "REQUESTED",
        lineItems: lineItems.length
          ? {
              create: lineItems.map((li) => ({
                name: li.name,
                description: li.description,
                quantity: li.quantity,
                unitPrice: li.unitPrice,
                total: round2(li.quantity * li.unitPrice),
                type: li.type ?? "SERVICE",
              })),
            }
          : undefined,
        checklist: checklist.length ? { create: checklist } : undefined,
      },
      include: {
        lineItems: true,
        checklist: true,
        customer: true,
        property: true,
      },
    });
  },
};
