/** Gregorian Easter Sunday as [month 1-12, day] (anonymous Gregorian algorithm). */
function easterSunday(year: number): [number, number] {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  return [
    Math.floor((h + l - 7 * m + 114) / 31),
    ((h + l - 7 * m + 114) % 31) + 1,
  ];
}

// [month 1-12, day, name]
const FIXED_HOLIDAYS: Array<[number, number, string]> = [
  [1, 1, "New Year's Day"],
  [3, 21, "Human Rights Day"],
  [4, 27, "Freedom Day"],
  [5, 1, "Workers' Day"],
  [6, 16, "Youth Day"],
  [8, 9, "National Women's Day"],
  [9, 24, "Heritage Day"],
  [12, 16, "Day of Reconciliation"],
  [12, 25, "Christmas Day"],
  [12, 26, "Day of Goodwill"],
];

const utcDate = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month - 1, day));
const keyOf = (d: Date) =>
  `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;

const cache = new Map<number, Map<string, string>>();

/** Holiday names for a year, keyed "Y-M-D" (month 1-12). */
function holidaysOf(year: number): Map<string, string> {
  const cached = cache.get(year);
  if (cached) return cached;

  const out = new Map<string, string>();
  const [em, ed] = easterSunday(year);
  const dated: Array<[Date, string]> = [
    ...FIXED_HOLIDAYS.map(
      ([m, d, name]) => [utcDate(year, m, d), name] as [Date, string],
    ),
    [utcDate(year, em, ed - 2), "Good Friday"],
    [utcDate(year, em, ed + 1), "Family Day"],
  ];
  // Real dates first so an observed Monday never displaces a holiday that already sits on it.
  for (const [date, name] of dated) out.set(keyOf(date), name);
  for (const [date, name] of dated) {
    if (date.getUTCDay() !== 0) continue;
    // Public Holidays Act: a holiday on a Sunday is observed the next day that is not itself a holiday.
    const observed = new Date(date.getTime() + 86_400_000);
    while (out.has(keyOf(observed)))
      observed.setTime(observed.getTime() + 86_400_000);
    out.set(keyOf(observed), `${name} (observed)`);
  }
  cache.set(year, out);
  return out;
}

/**
 * Name of the South African public holiday on this calendar day, or null.
 * `month` is 1-12. One-off holidays declared late (election days, special days)
 * cannot be known in advance and are not covered.
 */
export function saPublicHolidayName(
  year: number,
  month: number,
  day: number,
): string | null {
  return holidaysOf(year).get(`${year}-${month}-${day}`) ?? null;
}

export const isSaPublicHoliday = (
  year: number,
  month: number,
  day: number,
): boolean => saPublicHolidayName(year, month, day) !== null;
