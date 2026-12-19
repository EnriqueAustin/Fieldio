import { z } from "zod";
import { zonedTimeToUtc } from "./timezone";

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** A yyyy-mm-dd calendar date or a full ISO datetime; anything unparseable is a 400. */
export const dateInput = z
  .string()
  .trim()
  .min(1)
  .refine(
    (v) =>
      DATE_ONLY.test(v)
        ? isValidCalendarDate(v)
        : !Number.isNaN(new Date(v).getTime()),
    {
      message: "Invalid date",
    },
  );

function isValidCalendarDate(value: string): boolean {
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Resolve a validated date input to a UTC instant in the company's timezone. A
 * date-only value is 00:00 of that local day, or its last millisecond when
 * `endOfDay` is set, so a "to"/period-end date includes the whole day.
 */
export const toZonedInstant = (
  value: string,
  tz: string,
  endOfDay: boolean,
): Date => {
  if (DATE_ONLY.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return endOfDay
      ? new Date(zonedTimeToUtc(y, m, d + 1, 0, 0, tz).getTime() - 1)
      : zonedTimeToUtc(y, m, d, 0, 0, tz);
  }
  return new Date(value);
};
