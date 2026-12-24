import { FIELD_STAFF } from "../../utils/field-staff";
import { personName } from "../../utils/person-name";
import { prisma } from "@fieldio/database";
import { StatusCodes } from "http-status-codes";
import { AppError } from "../../middleware/error";
import { findClosedDate, type ClosedDate } from "../company/closed-dates";
import { normalizeCompanySettings } from "../company/company-settings";
import { localYmd, zonedInstant } from "../portal/portal-reschedule";
import type { BusinessHours } from "../bookings/booking-slots";

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const STEP_MIN = 30;
const EMERGENCY_ROUNDING_MS = 15 * 60_000;
const DEFAULT_SLOT_MS = 60 * 60 * 1000;
const BOOKED_STATUSES = ["ASSIGNED", "EN_ROUTE", "ON_SITE", "PAUSED"] as const;

interface Busy {
  start: Date;
  end: Date;
}

export interface FreeSlot {
  start: Date;
  end: Date;
  /** Free techs, the one with the lightest day first. */
  techIds: string[];
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/**
 * Earliest times inside business hours when at least one tech is free for the
 * whole job, scanning `horizonDays` from `now`. At most `perDay` slots a day,
 * spaced by the job length, so the list offers a choice of days.
 */
export function computeFreeSlots(opts: {
  businessHours: BusinessHours;
  timeZone: string;
  now: Date;
  durationMin: number;
  techIds: string[];
  busyByTech: Map<string, Busy[]>;
  horizonDays?: number;
  perDay?: number;
  limit?: number;
  minNoticeMin?: number;
  /** An emergency needs no notice; the first slot is the next quarter hour. */
  priority?: string | null;
  /** First local day to scan (month is 0-based); defaults to today. */
  startDay?: { y: number; m: number; d: number };
  closedDates?: ClosedDate[];
}): FreeSlot[] {
  const { businessHours, timeZone, now, durationMin, techIds, busyByTech } =
    opts;
  const horizonDays = opts.horizonDays ?? 7;
  const perDay = opts.perDay ?? 2;
  const limit = opts.limit ?? 6;
  const earliest =
    opts.priority === "EMERGENCY"
      ? Math.ceil(now.getTime() / EMERGENCY_ROUNDING_MS) * EMERGENCY_ROUNDING_MS
      : now.getTime() + (opts.minNoticeMin ?? 60) * 60_000;
  const lengthMs = durationMin * 60_000;
  const today = opts.startDay ?? localYmd(now, timeZone);
  const out: FreeSlot[] = [];

  for (let i = 0; i <= horizonDays && out.length < limit; i++) {
    const day = new Date(Date.UTC(today.y, today.m, today.d + i));
    if (
      findClosedDate(
        opts.closedDates,
        day.getUTCFullYear(),
        day.getUTCMonth() + 1,
        day.getUTCDate(),
      )
    )
      continue;
    const hours = businessHours[DAY_KEYS[day.getUTCDay()]];
    if (!hours?.open) continue;
    const open = toMinutes(hours.start);
    const close = toMinutes(hours.end);
    const midnight = zonedInstant(
      day.getUTCFullYear(),
      day.getUTCMonth(),
      day.getUTCDate(),
      0,
      timeZone,
    ).getTime();
    const dayEnd = midnight + 24 * 3600_000;
    const loadToday = (techId: string) =>
      (busyByTech.get(techId) ?? []).filter(
        (b) => b.start.getTime() < dayEnd && b.end.getTime() > midnight,
      ).length;

    let taken = 0;
    for (
      let m = open;
      m + durationMin <= close && taken < perDay && out.length < limit;
      m += STEP_MIN
    ) {
      const start = midnight + m * 60_000;
      const end = start + lengthMs;
      if (start < earliest) continue;
      const free = techIds.filter((id) =>
        (busyByTech.get(id) ?? []).every(
          (b) => b.end.getTime() <= start || b.start.getTime() >= end,
        ),
      );
      if (!free.length) continue;
      free.sort((a, b) => loadToday(a) - loadToday(b));
      out.push({ start: new Date(start), end: new Date(end), techIds: free });
      taken++;
      // Next offer no earlier than this one's end, so two slots aren't 30 minutes apart.
      m += Math.max(0, Math.ceil(durationMin / STEP_MIN) - 1) * STEP_MIN;
    }
  }
  return out;
}

const parseDay = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m: m - 1, d };
};

/**
 * Free slots for a new job of the given length across active techs: the next
 * week by default, or every slot on one local `date`. `techId` narrows the
 * search to a single technician.
 */
export async function findFreeSlots(
  companyId: string,
  durationMin: number,
  opts: {
    date?: string;
    techId?: string;
    now?: Date;
    perDay?: number;
    limit?: number;
    minNoticeMin?: number;
    priority?: string | null;
  } = {},
) {
  const now = opts.now ?? new Date();
  const day = opts.date ? parseDay(opts.date) : undefined;
  const [company, techs] = await Promise.all([
    prisma.company.findUnique({
      where: { id: companyId },
      select: { settings: true },
    }),
    prisma.user.findMany({
      where: {
        companyId,
        ...FIELD_STAFF,
        status: "ACTIVE",
        ...(opts.techId ? { id: opts.techId } : {}),
      },
      select: { id: true, firstName: true, lastName: true, email: true },
    }),
  ]);
  if (opts.techId && techs.length === 0) {
    throw new AppError("Technician not found", StatusCodes.NOT_FOUND);
  }
  const settings = normalizeCompanySettings(company?.settings as any);
  const timeZone = settings.regional?.timezone || "Africa/Johannesburg";
  const horizonDays = day ? 0 : 7;
  // Padded by a day each way so any timezone's local day is fully covered.
  const dayAnchor = day ? Date.UTC(day.y, day.m, day.d) : null;
  const from = dayAnchor === null ? now : new Date(dayAnchor - 86_400_000);
  const until = new Date(
    dayAnchor === null
      ? now.getTime() + (horizonDays + 2) * 86_400_000
      : dayAnchor + 2 * 86_400_000,
  );
  const techIds = techs.map((t) => t.id);

  const [jobs, leave, crews] = await Promise.all([
    prisma.job.findMany({
      where: {
        companyId,
        deletedAt: null,
        status: { in: [...BOOKED_STATUSES] },
        scheduledStart: { lt: until },
        OR: [
          { scheduledEnd: { gt: from } },
          {
            scheduledEnd: null,
            scheduledStart: { gt: new Date(from.getTime() - DEFAULT_SLOT_MS) },
          },
        ],
      },
      select: {
        techId: true,
        vanId: true,
        scheduledStart: true,
        scheduledEnd: true,
      },
    }),
    prisma.timeOff.findMany({
      where: {
        companyId,
        userId: { in: techIds },
        start: { lt: until },
        end: { gt: from },
      },
      select: { userId: true, start: true, end: true },
    }),
    prisma.vanMember.findMany({
      where: { userId: { in: techIds }, van: { companyId, active: true } },
      select: { userId: true, vanId: true },
    }),
  ]);

  const busyByTech = new Map<string, Busy[]>(techIds.map((id) => [id, []]));
  for (const j of jobs) {
    if (!j.scheduledStart) continue;
    const w = {
      start: j.scheduledStart,
      end:
        j.scheduledEnd ??
        new Date(j.scheduledStart.getTime() + DEFAULT_SLOT_MS),
    };
    // A van job keeps its whole crew busy, the same rule as the conflict check.
    const people = new Set<string>();
    if (j.techId) people.add(j.techId);
    if (j.vanId)
      crews
        .filter((c) => c.vanId === j.vanId)
        .forEach((c) => people.add(c.userId));
    people.forEach((id) => busyByTech.get(id)?.push(w));
  }
  for (const l of leave)
    busyByTech.get(l.userId)?.push({ start: l.start, end: l.end });

  const slots = computeFreeSlots({
    businessHours: settings.businessHours as BusinessHours,
    closedDates: settings.closedDates,
    timeZone,
    now,
    durationMin,
    techIds,
    busyByTech,
    horizonDays,
    ...(day ? { startDay: day, perDay: 48, limit: 48 } : {}),
    ...(opts.perDay !== undefined ? { perDay: opts.perDay } : {}),
    ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
    ...(opts.minNoticeMin !== undefined ? { minNoticeMin: opts.minNoticeMin } : {}),
    priority: opts.priority,
  });
  const nameOf = new Map(
    techs.map((t) => [
      t.id,
      personName(t),
    ]),
  );
  return {
    timeZone,
    slots: slots.map((s) => ({
      start: s.start,
      end: s.end,
      techs: s.techIds.map((id) => ({ id, name: nameOf.get(id) ?? "" })),
    })),
  };
}
