import { prisma } from "@fieldio/database";
import { saPublicHolidayName } from "../../lib/sa-holidays";
import { findClosedDate, type ClosedDate } from "../company/closed-dates";
import { normalizeCompanySettings } from "../company/company-settings";
import {
  formatInTimeZone,
  timezoneFromSettings,
  zonedParts,
} from "../../utils/timezone";

export type ScheduleWarningCode =
  | "PUBLIC_HOLIDAY"
  | "CLOSED_DATE"
  | "CLOSED_DAY"
  | "OUTSIDE_HOURS";

export interface ScheduleWarning {
  code: ScheduleWarningCode;
  message: string;
}

type DayHours = { open: boolean; start: string; end: string };
type BusinessHours = Record<
  "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat",
  DayHours
>;

const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/**
 * Soft checks for a visit window: public holiday, a closed date, a weekday the company is closed,
 * or a time outside that day's opening hours. Warnings never block a booking
 * (emergencies run out of hours); the caller shows them to the dispatcher.
 */
export function evaluateScheduleWarnings(
  start: Date,
  end: Date | null,
  settings: {
    businessHours: BusinessHours;
    timeZone: string;
    closedDates?: ClosedDate[];
  },
): ScheduleWarning[] {
  const { businessHours, timeZone } = settings;
  const s = zonedParts(start, timeZone);
  const warnings: ScheduleWarning[] = [];
  const dayLabel = formatInTimeZone(start, timeZone, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const holiday = saPublicHolidayName(s.year, s.month, s.day);
  if (holiday) {
    warnings.push({
      code: "PUBLIC_HOLIDAY",
      message: `${dayLabel} is a public holiday (${holiday}).`,
    });
  }

  const closedDate = findClosedDate(settings.closedDates, s.year, s.month, s.day);
  if (closedDate) {
    warnings.push({
      code: "CLOSED_DATE",
      message: `${dayLabel} is marked as a closed day${closedDate.reason ? ` (${closedDate.reason})` : ""}.`,
    });
    return warnings;
  }

  const hours = businessHours[DAY_KEYS[s.weekday]];
  if (!hours?.open) {
    warnings.push({
      code: "CLOSED_DAY",
      message: `You are closed on ${DAY_NAMES[s.weekday]}s.`,
    });
    return warnings;
  }

  const open = toMinutes(hours.start);
  const close = toMinutes(hours.end);
  const startMin = s.hour * 60 + s.minute;
  // The end is read on its own local day: a window that runs past midnight is out of hours.
  const endParts = end ? zonedParts(end, timeZone) : null;
  const sameDay =
    endParts &&
    endParts.year === s.year &&
    endParts.month === s.month &&
    endParts.day === s.day;
  const endMin =
    sameDay && endParts
      ? endParts.hour * 60 + endParts.minute
      : end
        ? 24 * 60
        : startMin;
  if (startMin < open || startMin >= close || endMin > close) {
    warnings.push({
      code: "OUTSIDE_HOURS",
      message: `${hours.start}–${hours.end} are your opening hours on ${DAY_NAMES[s.weekday]}s; this visit falls outside them.`,
    });
  }
  return warnings;
}

export async function getScheduleWarnings(
  companyId: string,
  start: Date,
  end: Date | null,
): Promise<ScheduleWarning[]> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { settings: true },
  });
  const settings = normalizeCompanySettings(company?.settings);
  return evaluateScheduleWarnings(start, end, {
    businessHours: settings.businessHours as BusinessHours,
    closedDates: settings.closedDates,
    timeZone: timezoneFromSettings(company?.settings ?? {}),
  });
}

/** Soft warnings for a saved visit; a failed lookup must never undo the booking. */
export async function scheduleWarningsForJob(
  companyId: string,
  job: { scheduledStart: Date | null; scheduledEnd: Date | null },
): Promise<ScheduleWarning[]> {
  if (!job.scheduledStart) return [];
  try {
    return await getScheduleWarnings(companyId, job.scheduledStart, job.scheduledEnd);
  } catch {
    return [];
  }
}
