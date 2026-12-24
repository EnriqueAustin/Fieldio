import { prisma } from "@fieldio/database";

export const DEFAULT_JOB_DURATION_MIN = 60;
const MIN_JOB_DURATION_MIN = 15;
const MAX_JOB_DURATION_MIN = 600;

interface DurationInput {
  scheduledStart?: Date | null;
  scheduledEnd?: Date | null;
}

/**
 * Length a job occupies when it is placed: its own booked window if it has
 * one, else the job type's default, else an hour. Clamped to what the free-slot
 * search accepts.
 */
export function jobDurationMin(
  job: DurationInput,
  templateDefaultMin?: number | null,
): number {
  const { scheduledStart: start, scheduledEnd: end } = job;
  const booked =
    start && end && end.getTime() > start.getTime()
      ? Math.round((end.getTime() - start.getTime()) / 60_000)
      : null;
  const minutes =
    booked ??
    (templateDefaultMin && templateDefaultMin > 0
      ? templateDefaultMin
      : DEFAULT_JOB_DURATION_MIN);
  return Math.min(
    MAX_JOB_DURATION_MIN,
    Math.max(MIN_JOB_DURATION_MIN, minutes),
  );
}

/** Duration for a stored job, looking up its job type in the same company. */
export async function durationForJob(
  companyId: string,
  job: DurationInput & { templateId?: string | null },
): Promise<number> {
  const template = job.templateId
    ? await prisma.jobTemplate.findFirst({
        where: { id: job.templateId, companyId },
        select: { defaultDurationMin: true },
      })
    : null;
  return jobDurationMin(job, template?.defaultDurationMin);
}
