import { format } from "date-fns";

export interface ScheduleConflict {
    jobId: string;
    title: string;
    start: string | null;
    end: string | null;
    holder: string | null;
    kind: "tech" | "tech_van" | "van" | "van_crew";
}

export interface ScheduleConflictInfo {
    message: string;
    conflicts: ScheduleConflict[];
}

const clock = (iso: string) => format(new Date(iso), "HH:mm");

/** One plain sentence for the "Double-book anyway?" prompt. */
export function describeConflict({ message, conflicts }: ScheduleConflictInfo): string {
    const [first, ...rest] = conflicts;
    if (!first) return message;
    const when = first.start ? ` ${clock(first.start)}${first.end ? `–${clock(first.end)}` : ""}` : "";
    const more = rest.length > 0 ? ` and ${rest.length} more job${rest.length > 1 ? "s" : ""}` : "";
    return `${first.holder ?? "This slot"} is already on ${first.title}${when}${more}.`;
}
