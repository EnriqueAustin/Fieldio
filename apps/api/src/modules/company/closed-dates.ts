import { z } from 'zod';

/** A one-off day the company does not work, as a local calendar date ("YYYY-MM-DD"). */
export interface ClosedDate {
    date: string;
    reason?: string | null;
}

const isCalendarDate = (value: string) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

export const closedDatesSchema = z
    .array(
        z.object({
            date: z
                .string()
                .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date')
                .refine(isCalendarDate, 'That date does not exist'),
            reason: z.string().trim().max(80, 'Reason must be 80 characters or fewer').optional().nullable(),
        })
    )
    .max(366, 'Remove some old closed dates first')
    .transform((list) =>
        [...new Map(list.map((c) => [c.date, c])).values()].sort((a, b) => a.date.localeCompare(b.date))
    );

/** The closed date covering a local calendar day; `month` is 1-12. */
export const findClosedDate = (
    closedDates: ClosedDate[] | undefined,
    year: number,
    month: number,
    day: number
): ClosedDate | null => {
    const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return closedDates?.find((c) => c.date === key) ?? null;
};
