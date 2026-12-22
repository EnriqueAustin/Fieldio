import { z } from "zod";
import { prisma } from "@fieldio/database";
import { AppError } from "../../middleware/error";
import { schedulingService } from "../scheduling/scheduling.service";
import {
  getCompanyTimezone,
  zonedParts,
  zonedTimeToUtc,
} from "../../utils/timezone";
import { jobsService } from "./jobs.service";
import { logger } from "../../utils/logger";

const jobIds = z.array(z.string().min(1)).min(1).max(100);

export const bulkJobsSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("assign"),
    jobIds,
    techId: z.string().min(1).nullable(),
  }),
  z.object({
    action: z.literal("reschedule"),
    jobIds,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    notifyCustomer: z.boolean().optional().default(false),
  }),
  z.object({ action: z.literal("complete"), jobIds }),
  z.object({
    action: z.literal("cancel"),
    jobIds,
    reason: z.string().trim().min(3).max(500),
    notifyCustomer: z.boolean().optional().default(true),
  }),
]);
export type BulkJobsInput = z.infer<typeof bulkJobsSchema>;

export interface BulkResult {
  done: string[];
  failed: { id: string; title?: string; error: string }[];
}

const DEFAULT_START_HOUR = 8;

/**
 * Same wall-clock time on another day, in the company's zone. An unscheduled
 * job goes in at 08:00. The job keeps its length; a job with no end keeps none.
 */
export function movedWindow(
  job: { scheduledStart: Date | null; scheduledEnd: Date | null },
  date: string,
  tz: string,
): { scheduledStart: Date; scheduledEnd: Date | null } {
  const [y, m, d] = date.split("-").map(Number);
  const from = job.scheduledStart ? zonedParts(job.scheduledStart, tz) : null;
  const start = zonedTimeToUtc(
    y,
    m,
    d,
    from?.hour ?? DEFAULT_START_HOUR,
    from?.minute ?? 0,
    tz,
  );
  const length =
    job.scheduledStart && job.scheduledEnd
      ? job.scheduledEnd.getTime() - job.scheduledStart.getTime()
      : null;
  return {
    scheduledStart: start,
    scheduledEnd:
      length && length > 0 ? new Date(start.getTime() + length) : null,
  };
}

/**
 * Applies one office action to many jobs through the single-job code paths, so
 * every guard (conflicts, leave, status rules) and notification still runs.
 * Jobs go one at a time: a reschedule must see the slots taken by the ones before it.
 */
export async function runBulkJobAction(
  companyId: string,
  userId: string,
  raw: unknown,
): Promise<BulkResult> {
  const input = bulkJobsSchema.parse(raw);
  const ids = [...new Set(input.jobIds)];
  const jobs = await prisma.job.findMany({
    where: { id: { in: ids }, companyId, deletedAt: null },
    select: { id: true, title: true, scheduledStart: true, scheduledEnd: true },
  });
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const tz =
    input.action === "reschedule" ? await getCompanyTimezone(companyId) : "";

  const result: BulkResult = { done: [], failed: [] };
  for (const id of ids) {
    const job = byId.get(id);
    if (!job) {
      result.failed.push({ id, error: "Job not found" });
      continue;
    }
    try {
      if (input.action === "assign") {
        await schedulingService.updateSchedule(id, companyId, {
          techId: input.techId,
        });
      } else if (input.action === "reschedule") {
        const w = movedWindow(job, input.date, tz);
        await schedulingService.updateSchedule(id, companyId, {
          scheduledStart: w.scheduledStart.toISOString(),
          scheduledEnd: w.scheduledEnd ? w.scheduledEnd.toISOString() : null,
          notifyCustomer: input.notifyCustomer,
        });
      } else if (input.action === "complete") {
        await jobsService.completeByOffice(id, companyId, userId);
      } else {
        await jobsService.cancel(id, companyId, userId, input.reason, {
          notifyCustomer: input.notifyCustomer,
        });
      }
      result.done.push(id);
    } catch (err) {
      const known = err instanceof AppError || err instanceof z.ZodError;
      if (!known) logger.error({ err, jobId: id }, "Bulk job action failed");
      const message = known ? (err as Error).message : "Something went wrong";
      result.failed.push({ id, title: job.title, error: message });
    }
  }
  return result;
}
