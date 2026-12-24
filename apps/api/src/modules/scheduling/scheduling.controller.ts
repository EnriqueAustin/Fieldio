import { Request, Response } from "express";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";
import { schedulingService, ScheduleConflictError } from "./scheduling.service";
import { findFreeSlots } from "./free-slots";
import { DEFAULT_JOB_DURATION_MIN, durationForJob } from "./job-duration";
import { prisma } from "@fieldio/database";
import { getScheduleWarnings } from "./schedule-warnings";
import { listOpenQuoteRequests } from "./quote-requests";
import { AppError } from "../../middleware/error";

const OFFICE_ROUTE_ROLES = ["ADMIN", "OFFICE", "DISPATCHER"];

const freeSlotsQuerySchema = z.object({
  durationMin: z.coerce.number().int().min(15).max(600).optional(),
  jobId: z.string().min(1).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "EMERGENCY"]).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD")
    .refine((d) => {
      const parsed = new Date(`${d}T00:00:00Z`);
      return (
        !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(d)
      );
    }, "date is not a real day")
    .optional(),
  techId: z.string().min(1).optional(),
});

const mayOverride = (req: Request) => OFFICE_ROUTE_ROLES.includes(req.user!.role);

/** 409 body for a double-booking: the clashing jobs let the UI offer "Book anyway". */
export const sendConflict = (req: Request, res: Response, err: ScheduleConflictError) =>
  res.status(StatusCodes.CONFLICT).json({
    status: "error",
    message: err.message,
    code: "SCHEDULE_CONFLICT",
    canOverride: err.canOverride && mayOverride(req),
    conflicts: err.conflicts,
  });

/** Overriding a double-booking is a dispatcher call, never a technician's. */
export const assertMayOverride = (req: Request) => {
  if (req.body?.allowOverlap === true && !mayOverride(req)) {
    throw new AppError(
      "Only office staff can book over a clash",
      StatusCodes.FORBIDDEN,
    );
  }
};

/** Soft warnings for a saved visit; a failed lookup must never undo the booking. */
const warningsFor = async (
  companyId: string,
  job: { scheduledStart: Date | null; scheduledEnd: Date | null },
) => {
  if (!job.scheduledStart) return [];
  try {
    return await getScheduleWarnings(
      companyId,
      job.scheduledStart,
      job.scheduledEnd,
    );
  } catch {
    return [];
  }
};

const dayRouteQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
  techId: z.string().min(1).optional(),
  // Minutes east of UTC for the caller's day boundaries; defaults to SAST.
  tzOffset: z.coerce.number().int().min(-720).max(840).default(120),
});

const eventsQuerySchema = z.object({
  start: z.string().datetime(),
  end: z.string().datetime(),
});

// Real tap time of a queued offline "On my way" — lets the status service skip a
// stale customer message when the replay finally lands.
const onMyWayBodySchema = z.object({
  clientAt: z.string().datetime().optional(),
});

export const schedulingController = {
  getUnscheduled: async (req: Request, res: Response) => {
    const jobs = await schedulingService.getUnscheduled(req.user!.companyId);
    res.status(StatusCodes.OK).json({ status: "success", data: { jobs } });
  },

  getEvents: async (req: Request, res: Response) => {
    const { start, end } = eventsQuerySchema.parse(req.query);

    const branchId = req.query.branchId as string | undefined;
    const events = await schedulingService.getEvents(
      req.user!.companyId,
      start,
      end,
      branchId,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { events } });
  },

  getMyWeek: async (req: Request, res: Response) => {
    const { start, end } = eventsQuerySchema.parse(req.query);
    const events = await schedulingService.getMyWeek(
      req.user!.companyId,
      req.user!.userId,
      start,
      end,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { events } });
  },

  /** Technicians get their own route; office roles may pass ?techId=. */
  getDayRoute: async (req: Request, res: Response) => {
    const { date, techId, tzOffset } = dayRouteQuerySchema.parse(req.query);
    const { role, userId, companyId } = req.user!;
    let targetTechId = userId;
    if (techId && techId !== userId) {
      if (!OFFICE_ROUTE_ROLES.includes(role)) {
        throw new AppError(
          "You can only view your own route",
          StatusCodes.FORBIDDEN,
        );
      }
      targetTechId = techId;
    }
    if (targetTechId !== userId) {
      const tech = await schedulingService.findCompanyUser(
        companyId,
        targetTechId,
      );
      if (!tech)
        throw new AppError("Technician not found", StatusCodes.NOT_FOUND);
    }
    const route = await schedulingService.getDayRoute(
      companyId,
      targetTechId,
      date,
      tzOffset,
    );
    res.status(StatusCodes.OK).json({ status: "success", data: { route } });
  },

  createJob: async (req: Request, res: Response) => {
    try {
      assertMayOverride(req);
      const job = await schedulingService.createJob(
        req.user!.companyId,
        req.body,
        req.user!.userId,
      );
      const warnings = await warningsFor(req.user!.companyId, job);
      res
        .status(StatusCodes.CREATED)
        .json({ status: "success", data: { job, warnings } });
    } catch (err) {
      if (err instanceof ScheduleConflictError)
        return void sendConflict(req, res, err);
      throw err;
    }
  },

  updateEvent: async (req: Request, res: Response) => {
    try {
      assertMayOverride(req);
      const job = await schedulingService.updateSchedule(
        req.params.id,
        req.user!.companyId,
        req.body,
        req.user!.userId,
      );
      // Only a request that names a time can introduce a holiday or out-of-hours booking.
      const warnings = req.body?.scheduledStart
        ? await warningsFor(req.user!.companyId, job)
        : [];
      res
        .status(StatusCodes.OK)
        .json({ status: "success", data: { job, warnings } });
    } catch (err) {
      if (err instanceof ScheduleConflictError)
        return void sendConflict(req, res, err);
      throw err;
    }
  },

  quoteRequests: async (req: Request, res: Response) => {
    const jobId = typeof req.query.jobId === "string" ? req.query.jobId : undefined;
    const requests = await listOpenQuoteRequests(req.user!.companyId, jobId);
    res.status(StatusCodes.OK).json({ status: "success", data: { requests } });
  },

  freeSlots: async (req: Request, res: Response) => {
    const query = freeSlotsQuerySchema.parse(req.query);
    const { companyId } = req.user!;
    let durationMin = query.durationMin;
    let priority = query.priority;
    if (query.jobId) {
      const job = await prisma.job.findFirst({
        where: { id: query.jobId, companyId, deletedAt: null },
        select: {
          templateId: true,
          scheduledStart: true,
          scheduledEnd: true,
          priority: true,
        },
      });
      if (!job) throw new AppError("Job not found", StatusCodes.NOT_FOUND);
      durationMin ??= await durationForJob(companyId, job);
      priority ??= job.priority;
    }
    const data = await findFreeSlots(
      companyId,
      durationMin ?? DEFAULT_JOB_DURATION_MIN,
      { date: query.date, techId: query.techId, priority },
    );
    res.status(StatusCodes.OK).json({ status: "success", data });
  },

  suggestTechs: async (req: Request, res: Response) => {
    const data = await schedulingService.suggestTechs(
      req.params.id,
      req.user!.companyId,
    );
    res.status(StatusCodes.OK).json({ status: "success", data });
  },

  onMyWay: async (req: Request, res: Response) => {
    const { clientAt } = onMyWayBodySchema.parse(req.body ?? {});
    const { userId, role, companyId } = req.user!;
    const data = await schedulingService.onMyWay(
      req.params.id,
      companyId,
      { userId, role },
      clientAt,
    );
    res.status(StatusCodes.OK).json({ status: "success", data });
  },

  publicTracker: async (req: Request, res: Response) => {
    const data = await schedulingService.getTracking(req.params.token);
    res.status(StatusCodes.OK).json({ status: "success", data });
  },
};
