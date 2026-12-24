/**
 * Brings a half-typed form up to date with the saved version. A field nobody typed in
 * takes the saved value; typing is kept. `theirs` lists the saved value where both changed.
 */
export function mergeLatest<T extends Record<string, string>>(base: T, form: T, latest: T) {
    const merged = { ...form };
    const theirs: Partial<T> = {};
    for (const field of Object.keys(base) as (keyof T)[]) {
        if (form[field] === base[field]) merged[field] = latest[field];
        else if (latest[field] !== base[field] && latest[field] !== form[field]) theirs[field] = latest[field];
    }
    return { form: merged, theirs };
}

/** The server refused an edit because somebody else changed the same field first. */
export const isChangedElsewhere = (err: unknown): boolean =>
    (err as { response?: { status?: number; data?: { code?: string } } } | null)?.response?.data?.code === "JOB_CHANGED";
