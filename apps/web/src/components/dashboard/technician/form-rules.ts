import { fieldId, type FormColumn, type FormField } from "../../forms/form-schema";
import { isFormPhotoRef } from "../../../lib/form-drafts";

export type TableRow = Record<string, string>;
export interface FormProblem {
    fieldId: string;
    message: string;
}

export const isBlank = (v: unknown) =>
    v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

const isNumeric = (v: string) => /^[-+]?(\d+[.,]?\d*|[.,]\d+)$/.test(v.trim().replace(/\s/g, ""));
const toNumber = (v: string) => Number(v.replace(/\s/g, "").replace(",", "."));

export const emptyRow = (columns: FormColumn[]): TableRow => Object.fromEntries(columns.map((c) => [c.key, ""]));

function blankValue(field: FormField): unknown {
    switch (field.type) {
        case "checkbox":
            return false;
        case "boolean":
            return null; // a Yes/No question starts unanswered
        case "multiselect":
        case "photo":
            return [];
        case "table": {
            const columns = field.columns ?? [];
            return Array.from({ length: Math.max(field.minRows ?? 0, 1) }, () => emptyRow(columns));
        }
        default:
            return "";
    }
}

const asText = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** A saved answer, as far as it still fits the field: the office may have changed the form since. */
function fittingValue(field: FormField, saved: unknown): unknown {
    switch (field.type) {
        case "checkbox":
            return saved === true;
        case "boolean":
            return typeof saved === "boolean" ? saved : null;
        case "multiselect":
            return Array.isArray(saved) ? saved.filter((o) => (field.options ?? []).includes(o)) : [];
        case "photo":
            return Array.isArray(saved) ? saved.filter(isFormPhotoRef).map(({ blobId }) => ({ blobId })) : [];
        case "table": {
            const rows = Array.isArray(saved) ? saved.filter((r) => r && typeof r === "object") : [];
            if (rows.length === 0) return blankValue(field);
            return rows.map((row) => Object.fromEntries((field.columns ?? []).map((c) => [c.key, asText(row[c.key])])));
        }
        case "select":
            return (field.options ?? []).includes(asText(saved)) ? asText(saved) : "";
        default:
            return asText(saved);
    }
}

/** What the form opens with: saved answers where there are any, blanks for the rest. */
export function startingValues(fields: FormField[], saved?: Record<string, unknown> | null): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    fields.forEach((f, i) => {
        if (f.type === "section") return;
        const answer = saved?.[fieldId(f, i)];
        values[fieldId(f, i)] = answer === undefined || answer === null ? blankValue(f) : fittingValue(f, answer);
    });
    return values;
}

/** Today's date (YYYY-MM-DD) where the company works, which may not be where the phone thinks it is. */
export function todayIn(timezone: string | null | undefined, now = new Date()): string {
    const day = (timeZone: string) =>
        new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    try {
        return day(timezone || "Africa/Johannesburg");
    } catch {
        return day("Africa/Johannesburg");
    }
}

function numberProblem(label: string, value: string, { min, max }: { min?: number; max?: number }): string | null {
    const n = toNumber(value);
    if (min !== undefined && n < min) return `${label} can't be less than ${min}`;
    if (max !== undefined && n > max) return `${label} can't be more than ${max}`;
    return null;
}

/** An answer that can't be right (a test date still to come, a negative rating). Shown while it is typed. */
export function limitProblem(field: FormField, value: unknown, today: string): string | null {
    if (isBlank(value)) return null;
    if (field.type === "date") {
        return field.noFuture && String(value) > today ? `“${field.label}” can't be in the future` : null;
    }
    if (field.type === "number") {
        return isNumeric(String(value)) ? numberProblem(`“${field.label}”`, String(value), field) : null;
    }
    if (field.type === "table" && Array.isArray(value)) {
        for (const [r, row] of (value as TableRow[]).entries()) {
            for (const c of field.columns ?? []) {
                const cell = String(row[c.key] ?? "");
                const problem =
                    c.type === "number" && isNumeric(cell) ? numberProblem(`Row ${r + 1}: ${c.label}`, cell, c) : null;
                if (problem) return problem;
            }
        }
    }
    return null;
}

function fieldProblem(f: FormField, v: unknown, today: string): string | null {
    switch (f.type) {
        case "checkbox":
            // A tick-box is a confirmation: required = ticked.
            return f.required && v !== true ? `Confirm “${f.label}”` : null;
        case "boolean":
            // A Yes/No question: required = answered; "No" is a valid answer.
            return f.required && typeof v !== "boolean" ? `Answer “${f.label}”` : null;
        case "number":
            if (!isBlank(v) && !isNumeric(String(v))) return `“${f.label}” must be a number`;
            break;
        case "photo": {
            const count = Array.isArray(v) ? v.length : 0;
            const min = Math.max(f.minCount ?? 0, f.required ? 1 : 0);
            return count < min ? `“${f.label}” needs ${min} photo${min === 1 ? "" : "s"}` : null;
        }
        case "table": {
            const columns = f.columns ?? [];
            const rows = Array.isArray(v) ? (v as TableRow[]) : [];
            const isFilled = (row: TableRow) => columns.some((c) => !isBlank(row[c.key]));
            const min = Math.max(f.minRows ?? 0, f.required ? 1 : 0);
            if (rows.filter(isFilled).length < min) return `“${f.label}” needs at least ${min} row${min === 1 ? "" : "s"}`;
            for (const [r, row] of rows.entries()) {
                if (!isFilled(row)) continue;
                for (const c of columns) {
                    const cell = row[c.key];
                    if (c.required && isBlank(cell)) return `“${f.label}” row ${r + 1}: ${c.label} is required`;
                    if (c.type === "number" && !isBlank(cell) && !isNumeric(cell)) {
                        return `“${f.label}” row ${r + 1}: ${c.label} must be a number`;
                    }
                }
            }
            return limitProblem(f, v, today);
        }
    }
    if (f.required && isBlank(v)) return `“${f.label}” is required`;
    return limitProblem(f, v, today);
}

/** Mirrors the server's validation so the tech sees problems before queueing. */
export function firstProblem(fields: FormField[], values: Record<string, unknown>, today: string): FormProblem | null {
    for (const [index, f] of fields.entries()) {
        if (f.type === "section") continue;
        const id = fieldId(f, index);
        const message = fieldProblem(f, values[id], today);
        if (message) return { fieldId: id, message };
    }
    return null;
}
