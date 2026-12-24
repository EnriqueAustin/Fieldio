"use client";

import { useAuthStore } from "../store/auth";
import { formDraftStorage, type FormDraftStorage } from "./offline-db";

export interface FormRef {
    userId: string;
    jobId: string;
    templateId: string;
}

/** A form someone started on this phone and has not submitted yet. */
export interface FormDraft {
    values: Record<string, unknown>;
    savedAt: number;
    /** Started as the correction of a voided form. */
    correcting: boolean;
}

/** A form photo answer as kept on the phone: the bytes live in IndexedDB. */
export interface FormPhotoRef {
    blobId: string;
}

const DRAFT_KEEP_MS = 14 * 24 * 60 * 60 * 1000;

export const isFormPhotoRef = (v: unknown): v is FormPhotoRef =>
    !!v && typeof v === "object" && typeof (v as FormPhotoRef).blobId === "string";

/** Every form-photo blob id a set of answers refers to. */
export function formPhotoBlobIds(answers: Record<string, unknown>): string[] {
    return Object.values(answers).flatMap((v) => (Array.isArray(v) ? v.filter(isFormPhotoRef).map((p) => p.blobId) : []));
}

const PREFIX = "form-draft:";
const keyOf = (form: FormRef) => `${PREFIX}${form.userId}:${form.jobId}:${form.templateId}`;

export function createFormDrafts(storage: FormDraftStorage<FormDraft>, currentUserId: () => string | undefined) {
    // Phones are shared: a draft is only ever read or written while its owner is signed in.
    const isOwn = (form: FormRef) => !!form.userId && form.userId === currentUserId();

    const save = async (form: FormRef, values: Record<string, unknown>, correcting: boolean) => {
        if (isOwn(form)) await storage.set(keyOf(form), { values, savedAt: Date.now(), correcting });
    };

    return {
        currentUserId,
        save,

        async load(form: FormRef, correcting: boolean): Promise<FormDraft | null> {
            if (!isOwn(form)) return null;
            const draft = await storage.get(keyOf(form));
            // Answers from before the office voided the last one must not replace the ones it wants corrected.
            if (!draft || draft.correcting !== correcting || Date.now() - draft.savedAt > DRAFT_KEEP_MS) return null;
            return draft;
        },

        /** Gives refused answers back, unless something newer is already there. */
        async giveBack(form: FormRef, values: Record<string, unknown>, correcting: boolean) {
            if (!(await storage.get(keyOf(form)))) await save(form, values, correcting);
        },

        /** Returns the photo ids the draft held; the caller decides whether they are still needed. */
        async clear(form: FormRef): Promise<string[]> {
            const draft = await storage.get(keyOf(form));
            if (!draft) return [];
            await storage.del(keyOf(form));
            return formPhotoBlobIds(draft.values);
        },

        /** Photo ids held by any draft on this phone, whoever it belongs to. */
        async photoIds(): Promise<Set<string>> {
            const drafts = await Promise.all((await storage.keys(PREFIX)).map((key) => storage.get(key)));
            return new Set(drafts.flatMap((d) => (d ? formPhotoBlobIds(d.values) : [])));
        },

        /** Drops abandoned drafts of everyone who used this phone. Returns the photo ids they held. */
        async sweep(): Promise<string[]> {
            const dropped: string[] = [];
            for (const key of await storage.keys(PREFIX)) {
                const draft = await storage.get(key);
                if (!draft || Date.now() - draft.savedAt <= DRAFT_KEEP_MS) continue;
                await storage.del(key);
                dropped.push(...formPhotoBlobIds(draft.values));
            }
            return dropped;
        },
    };
}

export type FormDrafts = ReturnType<typeof createFormDrafts>;

export const formDrafts = createFormDrafts(formDraftStorage, () => useAuthStore.getState().user?.id);
