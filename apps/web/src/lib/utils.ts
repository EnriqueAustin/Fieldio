import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"
import { format } from "date-fns"

export function cn(...inputs: ClassValue[]) {
    return twMerge(clsx(inputs))
}

type NamedPerson = {
    firstName?: string | null;
    lastName?: string | null;
    name?: string | null;
    email?: string | null;
} | null | undefined;

/**
 * People are shown by name everywhere. The email prefix is only a last resort —
 * seeing "sipho" instead of "Sipho Ndaba" reads as a bug to the customer-facing
 * side of the business.
 */
export function displayName(person: NamedPerson, fallback: string | null | undefined = "Unknown"): string {
    if (!person) return fallback ?? "Unknown";
    const full = [person.firstName, person.lastName].filter(Boolean).join(" ").trim();
    if (full) return full;
    if (person.name?.trim()) return person.name.trim();
    if (person.email) return person.email.split("@")[0];
    return fallback ?? "Unknown";
}

export const initialOf = (person: NamedPerson): string => displayName(person, "?")[0].toUpperCase();

/** Can be given jobs: technicians, and office staff who also work in the field. */
export const isFieldStaff = (user: { role: string; worksInField?: boolean | null }): boolean =>
    user.role === "TECHNICIAN" || user.worksInField === true;

/** First name only — for greetings and tight mobile headers. */
export function firstNameOf(person: NamedPerson, fallback = "there"): string {
    if (!person) return fallback;
    if (person.firstName?.trim()) return person.firstName.trim();
    const name = person.name?.trim();
    if (name) return name.split(" ")[0];
    if (person.email) return person.email.split("@")[0];
    return fallback;
}

/** The server's own explanation of a failed request, when it gave one. */
export const apiMessage = (error: unknown, fallback: string): string =>
    (error as { response?: { data?: { message?: string } } } | null)?.response?.data?.message ?? fallback;

/** Intl groups with no-break spaces, which copy and wrap badly; use plain spaces. */
export function plainSpaces(text: string) {
    return text.replace(/[\u00A0\u202F]/g, " ");
}

/** Canonical money formatter ("R 2 093,00"). The product is ZAR-only today. */
export function formatZAR(value: number | string | null | undefined, opts?: { decimals?: number }) {
    const decimals = opts?.decimals ?? 2;
    return plainSpaces(
        new Intl.NumberFormat("en-ZA", {
            style: "currency",
            currency: "ZAR",
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
        }).format(Number(value || 0))
    );
}

type DateInput = Date | string | number | null | undefined;

function formatWith(value: DateInput, pattern: string, fallback: string) {
    if (value === null || value === undefined || value === "") return fallback;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? fallback : format(date, pattern);
}

/** Canonical date: "19 Dec 2026". */
export const formatDate = (value: DateInput, fallback = "—") => formatWith(value, "d MMM yyyy", fallback);

/** Canonical day and month without a year: "19 Dec". */
export const formatDayMonth = (value: DateInput, fallback = "—") => formatWith(value, "d MMM", fallback);

/** Canonical 24-hour time: "14:30". */
export const formatTime = (value: DateInput, fallback = "—") => formatWith(value, "HH:mm", fallback);

/** Canonical date and time: "19 Dec 2026, 14:30". */
export const formatDateTime = (value: DateInput, fallback = "—") => formatWith(value, "d MMM yyyy, HH:mm", fallback);
