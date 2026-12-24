"use client";

import { AxiosError } from "axios";
import { onlineManager, type Mutation, type QueryClient } from "@tanstack/react-query";
import api from "./api";
import { isAccountPausedError, isRetryableError } from "./network-error";
import {
    getPhotoBlob,
    delPhotoBlob,
    getReceiptBlob,
    delReceiptBlob,
    getFormPhotoBlob,
    delFormPhotoBlob,
} from "./offline-db";
import { formDrafts, formPhotoBlobIds, isFormPhotoRef, type FormDrafts } from "./form-drafts";
import { jobRef } from "./doc-numbers";

/**
 * Mutation keys shared between the technician field UI and the resumable
 * defaults registered here. Components fire `mutate(vars)` against these keys;
 * the default mutationFn is what replays a queued/paused mutation after the
 * tech regains signal — including across a page reload, where the original
 * component closure is gone.
 */
/** For interactive office/online actions: fail fast with a message instead of the field queue's endless 5xx retry. */
export const ONLINE_ONLY_MUTATION = { retry: false, networkMode: "always" } as const;

export const PAUSE_REASONS = ["WAITING_PARTS", "CUSTOMER_NOT_AVAILABLE", "NEED_HELP", "WEATHER", "OTHER"] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];
export interface PauseInput {
    reason: PauseReason;
    note?: string;
}
export type NoteKind = "internal_note" | "quote_request";

/** How long refused field work stays in the outbox. react-query would drop it after 5 minutes. Matches the saved cache. */
const OUTBOX_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export const OFFLINE_KEYS = {
    status: ["job", "status"] as const,
    checklist: ["job", "checklist"] as const,
    note: ["job", "note"] as const,
    lineItemAdd: ["job", "lineItem", "add"] as const,
    lineItemRemove: ["job", "lineItem", "remove"] as const,
    lineItemQty: ["job", "lineItem", "qty"] as const,
    signature: ["job", "signature"] as const,
    expense: ["job", "expense"] as const,
    photo: ["job", "photo"] as const,
    fieldQuote: ["job", "fieldQuote"] as const,
    fieldInvoice: ["job", "fieldInvoice"] as const,
    fieldPayment: ["job", "fieldPayment"] as const,
    formSubmit: ["job", "formSubmit"] as const,
    summary: ["job", "summary"] as const,
    onMyWay: ["job", "onMyWay"] as const,
    vanStockUse: ["van", "stock", "use"] as const,
    vanStockAdjust: ["van", "stock", "adjust"] as const,
    vanRestock: ["van", "stock", "restock"] as const,
};

/** Hashed heads of every replayable key — used to tell a field mutation apart
 *  from any other mutation in the cache (persistence filter, banner, outbox). */
export const OFFLINE_KEY_HEADS = new Set(Object.values(OFFLINE_KEYS).map((k) => k.join("|")));

/**
 * Serialisation scopes. react-query runs mutations that share a `scope.id`
 * strictly one-at-a-time in enqueue order (verified against query-core 5.101.0:
 * MutationCache.canRun only lets the first *pending* scoped mutation run, and
 * runNext() resumes the next *paused* one in array/insert order; a failed one is
 * no longer "pending" so it never blocks the rest). Without a scope the offline
 * queue replays in parallel and COMPLETED can land before ON_SITE.
 *
 * The core field-ops chain (status/checklist/line items/note/signature/quote/
 * invoice/form) shares ONE scope so those replay in the order the tech tapped —
 * this is what guarantees status ordering and that a line-item remove never
 * overtakes its add. Blob uploads (photos, expense receipts) are slow on patchy
 * signal, so they get their own scopes: a 30s photo upload must NOT sit in front
 * of a COMPLETED, or that status would land late with a stale `clientAt` and the
 * server would skip the customer SMS.
 *
 * NOTE on per-job scope: the contract asks for `scope: { id: job:<jobId> }` so
 * different jobs replay in parallel. react-query resolves scope from the
 * *observer's static options* at mutate() time (MutationObserver.build), not
 * from the mutate() variables — and these hooks are instantiated once in
 * technician-view.tsx (not in this worker's scope) with no jobId, so the shared
 * observer can't know the job. A single stable scope is fully correct here (a
 * tech is one person replaying one FIFO queue) and only trades cross-job
 * parallelism. To get true per-job scope, pass `scope: jobScope(jobId)` into the
 * useMutation() call once the technician-view owner threads the active jobId into
 * the hooks; `jobScope` is exported for exactly that.
 */
export const FIELD_OPS_SCOPE = { id: "fieldio:field-ops" } as const;
const PHOTO_SCOPE = { id: "fieldio:upload-photo" } as const;
const EXPENSE_SCOPE = { id: "fieldio:upload-expense" } as const;
// Van stock draws/adjusts/restocks replay in tap order among themselves, but on
// their own scope so a slow restock can't sit in front of a job status change.
const VAN_STOCK_SCOPE = { id: "fieldio:van-stock" } as const;

/** Per-job scope helper (see note above) for when a hook knows its jobId. */
export function jobScope(jobId: string) {
    return { id: `job:${jobId}` };
}

/** A fresh idempotency key (uuid v4). Generated ONCE per action and stored in the
 *  mutation variables so it survives persistence and is reused on every replay —
 *  a repeat of the same key makes the server return the original 2xx instead of
 *  creating a duplicate. Exported for the photo hook (owned by another worker). */
export function newClientMutationId(): string {
    const c = typeof globalThis !== "undefined" ? (globalThis.crypto as Crypto | undefined) : undefined;
    if (c && typeof c.randomUUID === "function") return c.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
        const r = (Math.random() * 16) | 0;
        const v = ch === "x" ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

/** Header object carrying an idempotency key (empty when absent so spreading it
 *  into an axios config is always safe). Exported for the photo hook. */
export function idempotencyHeaders(id: string | undefined, tappedAt?: string | number): Record<string, string> {
    return {
        ...(id ? { "Idempotency-Key": id } : {}),
        // Lets the server accept work done before a job was given to someone else, however late it arrives.
        ...(tappedAt ? { "X-Tapped-At": new Date(tappedAt).toISOString() } : {}),
    };
}

// Small JSON field writes. On "bars but no data" a request can hang for the full
// client default; capping it lets the retryer try again sooner. Safe to retry:
// the same Idempotency-Key makes a slow first success replay, never double up.
// Payload-heavy writes (signature image, receipt, photo, PDF summary) keep the
// longer default.
const FIELD_REQUEST_TIMEOUT_MS = 15_000;

function fieldRequest(clientMutationId: string | undefined, tappedAt: string | undefined) {
    return { headers: idempotencyHeaders(clientMutationId, tappedAt), timeout: FIELD_REQUEST_TIMEOUT_MS };
}

/** Stamp a stable idempotency key and the tap time onto the variables object if it has none yet.
 *  Runs in onMutate (once per action, never on a restored/replayed execute), so
 *  the key is written into mutation.state.variables before the mutation is
 *  persisted and is identical on every retry and across reloads. */
function stampId(variables: { clientMutationId?: string; tappedAt?: string }) {
    if (variables && !variables.tappedAt) variables.tappedAt = new Date().toISOString();
    if (variables && !variables.clientMutationId) variables.clientMutationId = newClientMutationId();
}

const ASSIGNED_JOBS_KEY = ["technician-assigned-jobs"];
const MY_WEEK_KEY = ["my-week"];
// My Schedule's copy of the same /jobs/assigned/me feed.
const MY_OPEN_JOBS_KEY = ["my-open-jobs"];

/** Apply a transform to one job inside every cached assigned-jobs list. */
function patchJob(qc: QueryClient, jobId: string, fn: (job: any) => any) {
    const apply = (old: any) => {
        if (!Array.isArray(old)) return old;
        return old.map((job) => (job.id === jobId ? fn({ ...job }) : job));
    };
    qc.setQueriesData({ queryKey: ASSIGNED_JOBS_KEY }, apply);
    qc.setQueriesData({ queryKey: MY_OPEN_JOBS_KEY }, apply);
}

/** Patch a job's status inside every cached My Schedule (week) calendar list. */
function patchWeekEventStatus(qc: QueryClient, jobId: string, status: string) {
    qc.setQueriesData({ queryKey: MY_WEEK_KEY }, (old: any) => {
        if (!Array.isArray(old)) return old;
        return old.map((ev) =>
            ev.id === jobId
                ? { ...ev, extendedProps: { ...ev.extendedProps, status } }
                : ev
        );
    });
}

/** Bump one van-inventory item's quantity optimistically (delta or absolute). */
function patchVanItemQty(qc: QueryClient, vanId: string, itemId: string, delta: number) {
    qc.setQueriesData({ queryKey: ["van-inventory", vanId] }, (old: any) => {
        if (!Array.isArray(old)) return old;
        return old.map((i) =>
            i.id === itemId ? { ...i, quantity: Math.max(0, (i.quantity ?? 0) + delta) } : i
        );
    });
}

/** Writes that show on a job card: field ops and expenses. */
const isJobWrite = (m: Mutation<any, any, any, any>) =>
    m.options.scope?.id === FIELD_OPS_SCOPE.id || m.options.scope?.id === EXPENSE_SCOPE.id;

/** Job writes still queued or in flight. */
function pendingFieldOps(qc: QueryClient) {
    return qc.isMutating({ predicate: isJobWrite });
}

const hasKey = (m: Mutation<any, any, any, any>, key: readonly string[]) =>
    Array.isArray(m.options.mutationKey) && m.options.mutationKey.join("|") === key.join("|");

function unsent(qc: QueryClient, matches: (m: Mutation<any, any, any, any>) => boolean): any[] {
    return qc
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.status === "pending" && matches(m))
        .map((m) => m.state.variables);
}

/*
 * A refetch while work is still waiting on the phone must not wipe that work off
 * the screen: the tech would do it again and send it twice. Each of these lays
 * the unsent work over a fresh server answer. The queue refetches once it is empty.
 */

export function keepUnsentJobs<T extends { id: string }>(qc: QueryClient, queryKey: readonly unknown[], fresh: T[]): T[] {
    const waiting = new Set(unsent(qc, isJobWrite).map((v) => v?.jobId));
    if (waiting.size === 0) return fresh;
    const onPhone = (qc.getQueryData<T[]>(queryKey) ?? []).filter((job) => waiting.has(job.id));
    const freshIds = new Set(fresh.map((job) => job.id));
    return [
        ...fresh.map((job) => onPhone.find((j) => j.id === job.id) ?? job),
        ...onPhone.filter((job) => !freshIds.has(job.id)),
    ];
}

export function keepUnsentWeekStatus<T extends { id: string; extendedProps: { status: string } }>(qc: QueryClient, fresh: T[]): T[] {
    const latest = new Map(unsent(qc, (m) => hasKey(m, OFFLINE_KEYS.status)).map((v) => [v.jobId, v.status]));
    return fresh.map((ev) =>
        latest.has(ev.id) ? { ...ev, extendedProps: { ...ev.extendedProps, status: latest.get(ev.id) } } : ev
    );
}

export function keepUnsentForms<T extends { submissions: any[] }>(qc: QueryClient, jobId: string, fresh: T): T {
    const waiting = unsent(qc, (m) => hasKey(m, OFFLINE_KEYS.formSubmit)).filter((v) => v.jobId === jobId);
    if (waiting.length === 0) return fresh;
    const pending = waiting.map((v) => ({
        id: `temp-${v.clientMutationId}`,
        templateId: v.templateId,
        createdAt: new Date().toISOString(),
        user: null,
        pending: true,
    }));
    return { ...fresh, submissions: [...pending, ...fresh.submissions] };
}

export function keepUnsentVanStock<T extends { id: string; quantity: number }>(qc: QueryClient, vanId: string, fresh: T[]): T[] {
    const change = new Map<string, number>();
    const add = (itemId: string, delta: number) => change.set(itemId, (change.get(itemId) ?? 0) + delta);
    for (const v of unsent(qc, (m) => hasKey(m, OFFLINE_KEYS.vanStockUse))) if (v.vanId === vanId) add(v.itemId, -v.quantity);
    for (const v of unsent(qc, (m) => hasKey(m, OFFLINE_KEYS.vanStockAdjust))) if (v.vanId === vanId) add(v.itemId, v.delta);
    return fresh.map((i) => (change.has(i.id) ? { ...i, quantity: Math.max(0, i.quantity + change.get(i.id)!) } : i));
}

// Variables of actions the tech discarded. react-query keeps retrying a removed
// mutation, so without this a discarded payment would still be sent.
const discarded = new WeakSet<object>();

/** Takes an unsent field action off the phone for good and lets the next one in line go. */
export function discardFieldMutation(qc: QueryClient, mutation: Mutation<any, any, any, any>) {
    if (mutation.state.variables) discarded.add(mutation.state.variables);
    qc.getMutationCache().remove(mutation);
    if (onlineManager.isOnline()) void qc.resumePausedMutations();
}

/** A refusal decided on the phone. Shaped like a server 4xx so it is final everywhere, also after a reload. */
class FinalFieldError extends Error {
    response: { status: number; data: { message: string } };
    constructor(message: string, status = 422) {
        super(message);
        this.response = { status, data: { message } };
    }
}

/** An axios error loses the server's message when the queue is saved to disk; a refusal has to keep its reason. */
function keepReason(error: any) {
    const message = error?.response?.data?.message;
    if (!(error instanceof AxiosError) || typeof message !== "string" || isRetryableError(error) || isAccountPausedError(error)) return error;
    return new FinalFieldError(message, error.response!.status);
}

const DISCARDED_STATUS = 499;
export const isDiscardedError = (error: any): boolean => error?.response?.status === DISCARDED_STATUS;

const ACCOUNT_PAUSED_RETRY_MS = 30_000;

/** True when field work is waiting because the company's account is read-only. */
export function isWaitingForAccount(qc: QueryClient): boolean {
    return qc
        .getMutationCache()
        .getAll()
        .some((m) => m.state.status === "pending" && isFieldMutation(m) && isAccountPausedError(m.state.failureReason));
}

/** Keeps the read-only banner in step with what the server just told a field action. */
function followAccountState(qc: QueryClient) {
    qc.getMutationCache().subscribe((event) => {
        if (event.type !== "updated" || !isFieldMutation(event.mutation)) return;
        const refused = event.action.type === "failed" && event.action.failureCount === 1 && isAccountPausedError(event.action.error);
        const shownReadOnly = qc.getQueriesData<{ readOnly: boolean }>({ queryKey: ["company-plan"] }).some(([, p]) => p?.readOnly);
        if (refused || (event.action.type === "success" && shownReadOnly)) {
            void qc.invalidateQueries({ queryKey: ["company-plan"] });
        }
    });
}

function refetchFieldLists(qc: QueryClient) {
    return Promise.all([
        qc.invalidateQueries({ queryKey: ASSIGNED_JOBS_KEY }),
        qc.invalidateQueries({ queryKey: MY_WEEK_KEY }),
        qc.invalidateQueries({ queryKey: MY_OPEN_JOBS_KEY }),
    ]);
}

/**
 * Reconcile the field lists with the server once the field-ops FIFO queue has
 * drained — never while later taps are still queued, or the refetch would
 * overwrite their optimistic status with the server's older one (offering the
 * tech a button they already pressed). Driven by the MutationCache rather than
 * each default's onSettled, so every field-ops action — including ones with no
 * onSettled, and a rejected one whose optimistic status must be rolled back —
 * ends in exactly one refetch when the queue empties.
 */
function refetchWhenFieldOpsDrain(qc: QueryClient) {
    qc.getMutationCache().subscribe((event) => {
        const mutation = event.mutation;
        if (!mutation || !isFieldMutation(mutation)) return;
        const pending = mutation.state.status === "pending";
        // Settled (success/error), or a still-queued action discarded from the
        // outbox — its optimistic patch needs undoing. Ignore gc of settled ones.
        const finished =
            (event.type === "updated" && !pending) || (event.type === "removed" && pending);
        if (!finished) return;
        const vars = mutation.state.variables as { jobId?: string; vanId?: string } | undefined;
        if (hasKey(mutation, OFFLINE_KEYS.formSubmit)) void qc.invalidateQueries({ queryKey: ["job-forms", vars?.jobId] });
        if (mutation.options.scope?.id === VAN_STOCK_SCOPE.id) void qc.invalidateQueries({ queryKey: ["van-inventory", vars?.vanId] });
        if (!isJobWrite(mutation) || pendingFieldOps(qc) > 0) return;
        void refetchFieldLists(qc);
    });
}

/**
 * For callers outside the field-ops scope (uploads, live socket pushes):
 * refetch now when the queue is idle. Otherwise do nothing — the drain refetch
 * above runs when the queue empties, so the refresh is deferred, not lost.
 */
export function refreshFieldQueriesWhenIdle(qc: QueryClient) {
    if (pendingFieldOps(qc) > 0) return Promise.resolve();
    return refetchFieldLists(qc);
}

const tempId = () => `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// Inline fallback limits — must stay under the API's per-photo cap (450k chars),
// and all inline photos together under its 2 MB request body limit (leaving room
// for the signature and the other answers).
const INLINE_MAX_EDGE = 1024;
const INLINE_MAX_CHARS = 440_000;
const INLINE_TOTAL_MAX_CHARS = 1_400_000;

const deleteFormPhotos = (ids: string[]) =>
    Promise.all(ids.map((id) => delFormPhotoBlob(id).catch(() => undefined))).then(() => undefined);

interface FormSubmitVars {
    jobId: string;
    templateId: string;
    data: Record<string, unknown>;
    signatureUrl?: string;
    /** Queued with the form sheet already closed. */
    detached?: boolean;
    /** Replaces one the office voided. */
    correcting?: boolean;
    clientMutationId?: string;
    tappedAt?: string;
}

const isFormSubmit = (m: Mutation<any, any, any, any>) => hasKey(m, OFFLINE_KEYS.formSubmit);

/** Deletes form photos nothing on the phone needs any more. Photos of an unsent or refused submission stay. */
export function releaseFormPhotos(qc: QueryClient, ids: string[]) {
    const needed = new Set(
        qc
            .getMutationCache()
            .getAll()
            .filter((m) => isFormSubmit(m) && m.state.status !== "success")
            .flatMap((m) => formPhotoBlobIds((m.state.variables as FormSubmitVars | undefined)?.data ?? {}))
    );
    return deleteFormPhotos(ids.filter((id) => !needed.has(id)));
}

/** Clears out forms started on this phone long ago and never submitted. */
export async function sweepFormDrafts(qc: QueryClient) {
    await releaseFormPhotos(qc, await formDrafts.sweep());
}

/**
 * Refused answers go back into the form's draft, so the tech corrects them instead
 * of typing it all again. A submission that leaves the queue unsent frees its
 * photos, unless a draft or another submission still refers to them.
 */
function keepRefusedForms(qc: QueryClient, drafts: FormDrafts) {
    qc.getMutationCache().subscribe((event) => {
        if (!event.mutation || !isFormSubmit(event.mutation)) return;
        const { status, error } = event.mutation.state;
        const vars = event.mutation.state.variables as FormSubmitVars | undefined;
        if (!vars) return;
        if (event.type === "updated" && event.action.type === "error" && vars.detached && !isDiscardedError(error)) {
            const form = { userId: drafts.currentUserId() ?? "", jobId: vars.jobId, templateId: vars.templateId };
            void drafts.giveBack(form, vars.data, Boolean(vars.correcting)).catch(() => undefined);
        }
        if (event.type === "removed" && status !== "success") {
            void drafts
                .photoIds()
                .then((held) => releaseFormPhotos(qc, formPhotoBlobIds(vars.data).filter((id) => !held.has(id))))
                .catch(() => undefined);
        }
    });
}

function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

/**
 * Shrink a photo to a small inline JPEG data URL. Only used when the server has
 * no photo storage configured (upload returns 503), so the certificate still
 * carries its evidence.
 */
async function blobToInlineJpeg(blob: Blob): Promise<string> {
    const bitmap = await createImageBitmap(blob);
    try {
        let edge = INLINE_MAX_EDGE;
        for (let attempt = 0; attempt < 4; attempt += 1) {
            const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            const ctx = canvas.getContext("2d");
            if (!ctx) break;
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.6);
            if (dataUrl.length <= INLINE_MAX_CHARS) return dataUrl;
            edge = Math.round(edge * 0.7);
        }
    } finally {
        bitmap.close?.();
    }
    const raw = await blobToDataUrl(blob);
    if (raw.length <= INLINE_MAX_CHARS && /^data:image\/(png|jpeg);base64,/.test(raw)) return raw;
    throw new Error("A form photo is too large to attach. Retake it and try again.");
}

/**
 * Upload each queued form photo to the job's gallery (so it shows with the job
 * photos) and swap its blob reference for the server photo id. The blob id is
 * the upload's Idempotency-Key, so a replay after a partial upload reuses the
 * photos that already landed instead of duplicating them.
 */
async function resolveFormPhotos(
    jobId: string,
    data: Record<string, unknown>
): Promise<{ data: Record<string, unknown>; inline: boolean }> {
    const out: Record<string, unknown> = { ...data };
    let inline = false;
    let inlineChars = 0;
    for (const [key, value] of Object.entries(data)) {
        if (!Array.isArray(value) || !value.some(isFormPhotoRef)) continue;
        const resolved: unknown[] = [];
        for (const item of value) {
            if (!isFormPhotoRef(item)) {
                resolved.push(item);
                continue;
            }
            const queued = await getFormPhotoBlob(item.blobId);
            if (!queued) {
                throw new FinalFieldError("A photo for this form is missing from this device. Open the form again and retake it.");
            }
            const formData = new FormData();
            formData.append("photo", queued.blob, queued.fileName);
            if (queued.caption.trim()) formData.append("caption", queued.caption.trim());
            try {
                const res = await api.post(`/media/jobs/${jobId}/photos`, formData, {
                    headers: idempotencyHeaders(item.blobId, queued.createdAt),
                    timeout: 120000,
                });
                const photoId = res.data?.data?.photo?.id;
                if (typeof photoId !== "string") throw new Error("Photo upload returned no photo id");
                resolved.push({ photoId });
            } catch (err: any) {
                if (err?.response?.status !== 503) throw err;
                const dataUrl = await blobToInlineJpeg(queued.blob);
                inlineChars += dataUrl.length;
                if (inlineChars > INLINE_TOTAL_MAX_CHARS) {
                    throw new FinalFieldError(
                        "This form has too many photos to send while photo storage is unavailable. Remove some photos and submit it again."
                    );
                }
                resolved.push({ dataUrl });
                inline = true;
            }
        }
        out[key] = resolved;
    }
    return { data: out, inline };
}

/**
 * Register replayable defaults for every field action. Called once when the
 * QueryClient is created. Optimistic onMutate keeps the UI truthful offline;
 * onSettled reconciles against the server once the mutation actually lands.
 *
 * Every replayable mutation: (1) carries a scope so the offline queue replays in
 * order, and (2) stamps an Idempotency-Key in onMutate and sends it as a header,
 * so a replay/retry can never create a duplicate.
 */
/** A tap replayed later than this was made somewhere else: its position would give a wrong ETA. */
const START_ROUTE_FIX_MAX_TAP_AGE_MS = 2 * 60_000;
const START_ROUTE_FIX_TIMEOUT_MS = 4_000;

/**
 * Best-effort position for "Start route". Resolves undefined (never rejects)
 * on a stale replayed tap, no geolocation, denial or timeout, so the status
 * change is never blocked or failed by it.
 */
function startRouteLocation(clientAt: string | undefined) {
    const tappedAt = clientAt ? Date.parse(clientAt) : Date.now();
    if (!Number.isFinite(tappedAt) || Date.now() - tappedAt > START_ROUTE_FIX_MAX_TAP_AGE_MS) {
        return Promise.resolve(undefined);
    }
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return Promise.resolve(undefined);
    return new Promise<{ lat: number; lng: number; accuracy: number } | undefined>((resolve) => {
        // Hard cap in case the browser never calls back (e.g. a pending prompt).
        const timer = setTimeout(() => resolve(undefined), START_ROUTE_FIX_TIMEOUT_MS + 500);
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
                clearTimeout(timer);
                resolve({ lat: coords.latitude, lng: coords.longitude, accuracy: Math.round(coords.accuracy) });
            },
            () => {
                clearTimeout(timer);
                resolve(undefined);
            },
            { enableHighAccuracy: true, maximumAge: 60_000, timeout: START_ROUTE_FIX_TIMEOUT_MS }
        );
    });
}

type Clock = {
    travelSeconds: number;
    onSiteSeconds: number;
    running: { type: "TRAVEL" | "WRENCH"; since: string } | null;
    stopped?: boolean;
};

// The server stops a clock after this long (MAX_OPEN_ENTRY_SECONDS in the API).
const CLOCK_LIMIT_SECONDS = 12 * 60 * 60;

export const clockRanOut = (since: string, at: number = Date.now()) => at - Date.parse(since) > CLOCK_LIMIT_SECONDS * 1000;

/** The tech's own clock on a job after a status tap, so the phone counts from arrival without waiting for the server. */
export function clockAfterTap(clock: Clock | null | undefined, status: string, at: string): Clock {
    const { travelSeconds, onSiteSeconds, running } = clock ?? { travelSeconds: 0, onSiteSeconds: 0, running: null };
    const type = status === "EN_ROUTE" ? "TRAVEL" : status === "ON_SITE" ? "WRENCH" : null;
    if (running && running.type === type && !clockRanOut(running.since, Date.parse(at))) {
        return { travelSeconds, onSiteSeconds, running };
    }
    const ran = running
        ? Math.min(CLOCK_LIMIT_SECONDS, Math.max(0, Math.round((Date.parse(at) - Date.parse(running.since)) / 1000)))
        : 0;
    return {
        travelSeconds: travelSeconds + (running?.type === "TRAVEL" ? ran : 0),
        onSiteSeconds: onSiteSeconds + (running?.type === "WRENCH" ? ran : 0),
        running: type ? { type, since: at } : null,
    };
}

interface LineItemAddVars {
    jobId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    type: string;
    priceBookItemId?: string;
    tempId?: string;
    /** The quantity was changed while this was being sent, so what the server holds is unknown. */
    corrected?: boolean;
    clientMutationId?: string;
    tappedAt?: string;
}

const findLineItemAdd = (qc: QueryClient, optimisticId: string) =>
    qc
        .getMutationCache()
        .getAll()
        .find((m) => hasKey(m, OFFLINE_KEYS.lineItemAdd) && (m.state.variables as LineItemAddVars | undefined)?.tempId === optimisticId);

/** The server's id for a line shown under its optimistic id, once its add has landed. */
export function savedLineItemId(qc: QueryClient, id: string): string | null {
    if (!id.startsWith("temp-")) return id;
    const add = findLineItemAdd(qc, id);
    return (add?.state.status === "success" && (add.state.data as { id?: string } | undefined)?.id) || null;
}

/**
 * Changes the quantity of a line whose add has not landed yet. The add itself
 * carries the new quantity, also when it is on its way right now.
 */
export function changeUnsentQuantity(qc: QueryClient, optimisticId: string, quantity: number) {
    const add = findLineItemAdd(qc, optimisticId);
    const variables = add?.state.variables as LineItemAddVars | undefined;
    if (!variables) return;
    variables.quantity = quantity;
    patchJob(qc, variables.jobId, (job) => ({
        ...job,
        lineItems: (job.lineItems ?? []).map((li: any) => (li.id === optimisticId ? { ...li, quantity } : li)),
    }));
}

export function registerOfflineMutationDefaults(qc: QueryClient, drafts: FormDrafts = formDrafts) {
    refetchWhenFieldOpsDrain(qc);
    keepRefusedForms(qc, drafts);
    followAccountState(qc);

    qc.setMutationDefaults(OFFLINE_KEYS.status, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, status, clientAt, pause, clientMutationId, tappedAt }: { jobId: string; status: string; clientAt?: string; pause?: PauseInput; clientMutationId?: string; tappedAt?: string }) => {
            // clientAt = when the tech tapped (not when this replays): the server
            // drives the clock from it and skips the customer SMS if it's stale.
            // "Start route" also carries the current position (taken at send time,
            // never stored in the queued variables) so the first SMS has an ETA.
            const location = status === "EN_ROUTE" ? await startRouteLocation(clientAt) : undefined;
            await api.patch(
                `/jobs/${jobId}/status`,
                { status, clientAt, ...(location ? { location } : {}), ...(pause ? { pause } : {}) },
                fieldRequest(clientMutationId, tappedAt)
            );
        },
        onMutate: async (variables: { jobId: string; status: string; clientAt?: string; pause?: PauseInput; clientMutationId?: string }) => {
            stampId(variables);
            if (!variables.clientAt) variables.clientAt = new Date().toISOString();
            const { jobId, status } = variables;
            await qc.cancelQueries({ queryKey: ASSIGNED_JOBS_KEY });
            await qc.cancelQueries({ queryKey: MY_WEEK_KEY });
            await qc.cancelQueries({ queryKey: MY_OPEN_JOBS_KEY });
            patchJob(qc, jobId, (job) => {
                job.status = status;
                if ((status === "EN_ROUTE" || status === "ON_SITE") && !job.actualStart) {
                    job.actualStart = variables.clientAt;
                }
                if (status === "COMPLETED") job.actualEnd = variables.clientAt;
                job.timeSplit = clockAfterTap(job.timeSplit, status, variables.clientAt as string);
                return job;
            });
            patchWeekEventStatus(qc, jobId, status);
        },
    });

    qc.setMutationDefaults(OFFLINE_KEYS.checklist, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, checkId, isCompleted, clientMutationId, tappedAt }: { jobId: string; checkId: string; isCompleted: boolean; clientMutationId?: string; tappedAt?: string }) => {
            await api.patch(`/jobs/${jobId}/checklist/${checkId}`, { isCompleted }, fieldRequest(clientMutationId, tappedAt));
        },
        onMutate: async (variables: { jobId: string; checkId: string; isCompleted: boolean; clientMutationId?: string }) => {
            stampId(variables);
            const { jobId, checkId, isCompleted } = variables;
            await qc.cancelQueries({ queryKey: ASSIGNED_JOBS_KEY });
            patchJob(qc, jobId, (job) => {
                job.checklist = (job.checklist ?? []).map((c: any) =>
                    c.id === checkId
                        ? { ...c, isCompleted, completedAt: isCompleted ? new Date().toISOString() : null }
                        : c
                );
                return job;
            });
        },
    });

    qc.setMutationDefaults(OFFLINE_KEYS.note, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, message, kind, clientMutationId, tappedAt }: { jobId: string; message: string; kind?: NoteKind; clientMutationId?: string; tappedAt?: string }) => {
            await api.post(`/jobs/${jobId}/notes`, { message, ...(kind ? { kind } : {}) }, fieldRequest(clientMutationId, tappedAt));
        },
        onMutate: async (variables: { jobId: string; message: string; kind?: NoteKind; clientMutationId?: string }) => {
            stampId(variables);
            const { jobId, message, kind } = variables;
            await qc.cancelQueries({ queryKey: ASSIGNED_JOBS_KEY });
            patchJob(qc, jobId, (job) => {
                job.notes = [
                    { id: tempId(), jobId, message, kind: kind ?? "internal_note", createdAt: new Date().toISOString(), author: null, pending: true },
                    ...(job.notes ?? []),
                ];
                return job;
            });
        },
    });

    qc.setMutationDefaults(OFFLINE_KEYS.lineItemAdd, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async (variables: LineItemAddVars) => {
            const { jobId, name, quantity, unitPrice, type, priceBookItemId, clientMutationId, tappedAt } = variables;
            const res = await api.post(`/jobs/${jobId}/line-items`, { name, quantity, unitPrice, type, priceBookItemId }, fieldRequest(clientMutationId, tappedAt));
            const item = res.data?.data?.item as { id: string; quantity: number } | undefined;
            if (!item) return {};
            // variables.quantity can change while a request is out, and a replayed add answers with the first
            // quantity it was sent with. No idempotency key: setting a quantity twice is harmless.
            let saved = variables.corrected ? null : item.quantity;
            while (saved !== variables.quantity) {
                const next = variables.quantity;
                variables.corrected = true;
                await api.patch(`/jobs/${jobId}/line-items/${item.id}/quantity`, { quantity: next }, fieldRequest(undefined, tappedAt));
                saved = next;
            }
            return { id: item.id };
        },
        onSuccess: ({ id }: { id?: string }, { jobId, tempId: optimisticId }: LineItemAddVars) => {
            if (!id) return;
            patchJob(qc, jobId, (job) => ({
                ...job,
                lineItems: (job.lineItems ?? []).map((li: any) => (li.id === optimisticId ? { ...li, id, pending: false } : li)),
            }));
        },
        onMutate: async (variables: { jobId: string; name: string; quantity: number; unitPrice: number; type: string; tempId?: string; clientMutationId?: string }) => {
            stampId(variables);
            // The optimistic row's id is stored on the variables so a still-queued
            // add can be matched and cancelled if the tech removes the item before
            // it syncs (see use-line-items: removeLineItem).
            if (!variables.tempId) variables.tempId = tempId();
            const { jobId, name, quantity, unitPrice, type, tempId: optimisticId } = variables;
            await qc.cancelQueries({ queryKey: ASSIGNED_JOBS_KEY });
            patchJob(qc, jobId, (job) => {
                job.lineItems = [
                    ...(job.lineItems ?? []),
                    {
                        id: optimisticId,
                        name,
                        quantity,
                        unitPrice: String(unitPrice),
                        total: String(quantity * unitPrice),
                        type,
                        pending: true,
                    },
                ];
                return job;
            });
        },
    });

    qc.setMutationDefaults(OFFLINE_KEYS.lineItemRemove, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, itemId, clientMutationId, tappedAt }: { jobId: string; itemId: string; clientMutationId?: string; tappedAt?: string }) => {
            await api.delete(`/jobs/${jobId}/line-items/${itemId}`, fieldRequest(clientMutationId, tappedAt));
        },
        onMutate: async (variables: { jobId: string; itemId: string; clientMutationId?: string }) => {
            stampId(variables);
            const { jobId, itemId } = variables;
            await qc.cancelQueries({ queryKey: ASSIGNED_JOBS_KEY });
            patchJob(qc, jobId, (job) => {
                job.lineItems = (job.lineItems ?? []).filter((li: any) => li.id !== itemId);
                return job;
            });
        },
    });

    qc.setMutationDefaults(OFFLINE_KEYS.lineItemQty, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, itemId, quantity, clientMutationId, tappedAt }: { jobId: string; itemId: string; quantity: number; clientMutationId?: string; tappedAt?: string }) => {
            await api.patch(`/jobs/${jobId}/line-items/${itemId}/quantity`, { quantity }, fieldRequest(clientMutationId, tappedAt));
        },
        onMutate: async (variables: { jobId: string; itemId: string; quantity: number; clientMutationId?: string }) => {
            stampId(variables);
            const { jobId, itemId, quantity } = variables;
            await qc.cancelQueries({ queryKey: ASSIGNED_JOBS_KEY });
            patchJob(qc, jobId, (job) => {
                job.lineItems = (job.lineItems ?? []).map((li: any) => (li.id === itemId ? { ...li, quantity } : li));
                return job;
            });
        },
    });

    qc.setMutationDefaults(OFFLINE_KEYS.signature, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, signerName, signatureDataUrl, clientMutationId, tappedAt }: { jobId: string; signerName: string; signatureDataUrl: string; clientMutationId?: string; tappedAt?: string }) => {
            await api.post(`/jobs/${jobId}/signatures`, { signerName, signatureDataUrl }, { headers: idempotencyHeaders(clientMutationId, tappedAt) });
        },
        onMutate: async (variables: { jobId: string; signerName: string; signatureDataUrl: string; clientMutationId?: string }) => {
            stampId(variables);
            const { jobId, signerName, signatureDataUrl } = variables;
            await qc.cancelQueries({ queryKey: ASSIGNED_JOBS_KEY });
            patchJob(qc, jobId, (job) => {
                job.signatures = [
                    { id: tempId(), signerName, signatureDataUrl, signedAt: new Date().toISOString(), pending: true },
                    ...(job.signatures ?? []),
                ];
                return job;
            });
        },
    });

    qc.setMutationDefaults(OFFLINE_KEYS.expense, {
        scope: EXPENSE_SCOPE,
        mutationFn: async ({ jobId, description, amount, category, receiptBlobId, clientMutationId, tappedAt }: { jobId: string; description: string; amount: number; category: string; receiptBlobId?: string; clientMutationId?: string; tappedAt?: string }) => {
            const formData = new FormData();
            formData.append("description", description);
            formData.append("amount", String(amount));
            formData.append("category", category);
            formData.append("date", tappedAt ?? new Date().toISOString());
            // Receipt bytes live in their own IndexedDB store so the upload
            // survives reload/reconnect and is never swept into the photo gallery.
            if (receiptBlobId) {
                const queued = await getReceiptBlob(receiptBlobId);
                if (queued) formData.append("receipt", queued.blob, queued.fileName);
            }
            await api.post(`/operations/jobs/${jobId}/expenses`, formData, { headers: idempotencyHeaders(clientMutationId, tappedAt) });
            if (receiptBlobId) await delReceiptBlob(receiptBlobId);
        },
        onMutate: async (variables: { jobId: string; description: string; amount: number; category: string; receiptBlobId?: string; clientMutationId?: string }) => {
            stampId(variables);
            const { jobId, description, amount, category, receiptBlobId } = variables;
            await qc.cancelQueries({ queryKey: ASSIGNED_JOBS_KEY });
            patchJob(qc, jobId, (job) => {
                job.myExpenses = [
                    { id: tempId(), description, amount, category, date: new Date().toISOString(), hasReceipt: !!receiptBlobId, pending: true },
                    ...(job.myExpenses ?? []),
                ];
                return job;
            });
        },
    });

    // Field quote: the tech builds a price-book-driven quote on site. Prices are
    // resolved server-side (never trusted from the client), so the queued
    // variables carry no pricing — only item ids/quantities. No optimistic cache
    // patch: the estimate is a separate entity, not part of the assigned-jobs list.
    qc.setMutationDefaults(OFFLINE_KEYS.fieldQuote, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, items, clientMutationId, tappedAt }: { jobId: string; items: Array<{ priceBookItemId?: string; name: string; quantity: number; type: string }>; clientMutationId?: string; tappedAt?: string }) => {
            await api.post(`/finance/estimates/field`, { jobId, items }, fieldRequest(clientMutationId, tappedAt));
        },
        onMutate: async (variables: { jobId: string; items: Array<{ priceBookItemId?: string; name: string; quantity: number; type: string }>; clientMutationId?: string }) => {
            stampId(variables);
        },
    });

    // Field invoice: the tech taps once to invoice the job and send the customer a
    // pay link. Amounts are computed and stripped server-side, so the queued
    // variables carry only the jobId. Idempotent server-side (resends the link if
    // already invoiced). onSettled refreshes the assigned-jobs list so the
    // "invoiced" state persists after reconnect. The returned data (masked sent-to)
    // is surfaced by the hook that fires this key.
    qc.setMutationDefaults(OFFLINE_KEYS.fieldInvoice, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, clientMutationId, tappedAt }: { jobId: string; clientMutationId?: string; tappedAt?: string }) => {
            return (await api.post(`/finance/jobs/${jobId}/field-invoice`, {}, fieldRequest(clientMutationId, tappedAt))).data;
        },
        onMutate: async (variables: { jobId: string; clientMutationId?: string }) => {
            stampId(variables);
        },
    });

    // Money taken on site. The amount is optional (the server settles the whole
    // balance, which the tech never sees) so queued variables carry no invoice figures.
    qc.setMutationDefaults(OFFLINE_KEYS.fieldPayment, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, method, amount, reference, clientMutationId, tappedAt }: { jobId: string; method: string; amount?: number; reference?: string; clientMutationId?: string; tappedAt?: string }) => {
            return (await api.post(`/payments/jobs/${jobId}/field-payment`, { method, amount, reference }, fieldRequest(clientMutationId, tappedAt))).data;
        },
        onMutate: async (variables: { jobId: string; method: string; amount?: number; reference?: string; clientMutationId?: string }) => {
            stampId(variables);
        },
    });

    // Field form / CoC submission. The submission is a separate entity (not part
    // of the assigned-jobs list), so we patch the per-job forms cache optimistically
    // and reconcile onSettled. Prices never appear on forms, so nothing to strip.
    //
    // Form photos are uploaded inside this mutation (not on the photo scope): the
    // submission must reference them, and it stays on the field-ops scope so a
    // required form still lands before the COMPLETED status that depends on it.
    qc.setMutationDefaults(OFFLINE_KEYS.formSubmit, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, templateId, data, signatureUrl, clientMutationId, tappedAt }: FormSubmitVars) => {
            const resolved = await resolveFormPhotos(jobId, data);
            await api.post(
                `/digital-forms/submissions`,
                { jobId, templateId, data: resolved.data, signatureUrl },
                // Inline photo fallbacks make a large body; give it the upload timeout.
                resolved.inline
                    ? { headers: idempotencyHeaders(clientMutationId, tappedAt), timeout: 120000 }
                    : fieldRequest(clientMutationId, tappedAt),
            );
            const drafted = await drafts
                .clear({ userId: drafts.currentUserId() ?? "", jobId, templateId })
                .catch(() => [] as string[]);
            await deleteFormPhotos([...formPhotoBlobIds(data), ...drafted]);
        },
        onMutate: async (variables: FormSubmitVars) => {
            stampId(variables);
            // This one replaces an earlier refused attempt, which would otherwise stay in the outbox as failed.
            const cache = qc.getMutationCache();
            for (const m of cache.getAll()) {
                const earlier = m.state.variables as FormSubmitVars | undefined;
                if (isFormSubmit(m) && m.state.status === "error" && earlier !== variables &&
                    earlier?.jobId === variables.jobId && earlier.templateId === variables.templateId) cache.remove(m);
            }
            const { jobId, templateId } = variables;
            await qc.cancelQueries({ queryKey: ["job-forms", jobId] });
            qc.setQueryData(["job-forms", jobId], (old: any) => {
                if (!old) return old;
                return {
                    ...old,
                    submissions: [
                        { id: tempId(), templateId, createdAt: new Date().toISOString(), user: null, pending: true },
                        ...(old.submissions ?? []),
                    ],
                };
            });
        },
    });

    qc.setMutationDefaults(OFFLINE_KEYS.photo, {
        scope: PHOTO_SCOPE,
        mutationFn: async ({ jobId, blobId, caption }: { jobId: string; blobId: string; caption: string }) => {
            const queued = await getPhotoBlob(blobId);
            if (!queued) return; // already uploaded / cleaned up
            const formData = new FormData();
            formData.append("photo", queued.blob, queued.fileName);
            if (caption.trim()) formData.append("caption", caption.trim());
            if (queued.tag) formData.append("tag", queued.tag);
            // Idempotency key is the IndexedDB blobId: stable across replay and
            // shared with the photo sweeper in use-photos.ts, so if both the
            // paused mutation and the sweeper fire the same blob the server
            // dedupes. Long timeout — photo uploads on patchy signal are slow.
            await api.post(`/media/jobs/${jobId}/photos`, formData, {
                headers: idempotencyHeaders(blobId, queued.createdAt),
                timeout: 120000,
            });
            await delPhotoBlob(blobId);
        },
        onSettled: () => refreshFieldQueriesWhenIdle(qc),
    });

    // Customer job summary (PDF by email + WhatsApp). Needs signal, but queuing it
    // means a tap on patchy signal isn't lost and never double-sends on retry.
    qc.setMutationDefaults(OFFLINE_KEYS.summary, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, clientMutationId, tappedAt }: { jobId: string; clientMutationId?: string; tappedAt?: string }) =>
            (await api.post(
                `/jobs/${jobId}/summary-pdf`,
                { email: true, whatsapp: true },
                { headers: idempotencyHeaders(clientMutationId, tappedAt) },
            )).data,
        onMutate: async (variables: { jobId: string; clientMutationId?: string }) => {
            stampId(variables);
        },
    });

    // Legacy "On my way": the field UIs now send status EN_ROUTE instead. Kept so
    // taps already queued on a phone still replay. clientAt lets the server skip
    // a stale customer message; Idempotency-Key stops a double text.
    qc.setMutationDefaults(OFFLINE_KEYS.onMyWay, {
        scope: FIELD_OPS_SCOPE,
        mutationFn: async ({ jobId, clientAt, clientMutationId, tappedAt }: { jobId: string; clientAt?: string; clientMutationId?: string; tappedAt?: string }) => {
            await api.post(`/schedule/jobs/${jobId}/on-my-way`, { clientAt }, fieldRequest(clientMutationId, tappedAt));
        },
        onMutate: async (variables: { jobId: string; clientAt?: string; clientMutationId?: string }) => {
            stampId(variables);
            if (!variables.clientAt) variables.clientAt = new Date().toISOString();
        },
    });

    // Van stock: draw on a job. Server decrements atomically; the Idempotency-Key
    // makes a replay a no-op so a queued draw can't deduct twice.
    qc.setMutationDefaults(OFFLINE_KEYS.vanStockUse, {
        scope: VAN_STOCK_SCOPE,
        mutationFn: async ({ vanId, itemId, jobId, quantity, clientMutationId, tappedAt }: { vanId: string; itemId: string; jobId: string; quantity: number; clientMutationId?: string; tappedAt?: string }) => {
            await api.post(
                `/vans/${vanId}/inventory/${itemId}/use`,
                { jobId, quantity },
                fieldRequest(clientMutationId, tappedAt),
            );
        },
        onMutate: async (variables: { vanId: string; itemId: string; jobId: string; quantity: number; clientMutationId?: string }) => {
            stampId(variables);
            await qc.cancelQueries({ queryKey: ["van-inventory", variables.vanId] });
            patchVanItemQty(qc, variables.vanId, variables.itemId, -variables.quantity);
        },
    });

    // Van stock: +/- stepper. Delta-based so two crew members don't clobber each
    // other; idempotent on replay.
    qc.setMutationDefaults(OFFLINE_KEYS.vanStockAdjust, {
        scope: VAN_STOCK_SCOPE,
        mutationFn: async ({ vanId, itemId, delta, reason, clientMutationId, tappedAt }: { vanId: string; itemId: string; delta: number; reason?: string; clientMutationId?: string; tappedAt?: string }) => {
            await api.post(
                `/vans/${vanId}/inventory/${itemId}/adjust`,
                { delta, ...(reason ? { reason } : {}) },
                fieldRequest(clientMutationId, tappedAt),
            );
        },
        onMutate: async (variables: { vanId: string; itemId: string; delta: number; reason?: string; clientMutationId?: string }) => {
            stampId(variables);
            await qc.cancelQueries({ queryKey: ["van-inventory", variables.vanId] });
            patchVanItemQty(qc, variables.vanId, variables.itemId, variables.delta);
        },
    });

    // Van stock: request restock. De-duped server-side; idempotent on replay.
    qc.setMutationDefaults(OFFLINE_KEYS.vanRestock, {
        scope: VAN_STOCK_SCOPE,
        mutationFn: async ({ vanId, itemId, clientMutationId, tappedAt }: { vanId: string; itemId: string; clientMutationId?: string; tappedAt?: string }) => {
            await api.post(
                `/vans/${vanId}/inventory/${itemId}/request-restock`,
                {},
                fieldRequest(clientMutationId, tappedAt),
            );
        },
        onMutate: async (variables: { vanId: string; itemId: string; clientMutationId?: string }) => {
            stampId(variables);
        },
    });

    for (const key of Object.values(OFFLINE_KEYS)) {
        const defaults = qc.getMutationDefaults(key);
        const send = defaults.mutationFn as (variables: any, context: any) => Promise<unknown>;
        qc.setMutationDefaults(key, {
            ...defaults,
            gcTime: OUTBOX_KEEP_MS,
            onMutate: (variables: any, context: any) => {
                // The job can be off the list by the time this fails; the outbox still has to name it.
                if (variables?.jobId && !variables.jobLabel) variables.jobLabel = jobLabel(qc, variables.jobId);
                return defaults.onMutate?.(variables, context);
            },
            mutationFn: async (variables: any, context: any) => {
                if (variables && discarded.has(variables)) throw new FinalFieldError("Discarded", DISCARDED_STATUS);
                try {
                    return await send(variables, context);
                } catch (error) {
                    throw keepReason(error);
                }
            },
            // A read-only account is a wait, not a refusal: staying pending keeps
            // the work saved and holds everything behind it in order.
            retry: (_count, error) => isRetryableError(error) || isAccountPausedError(error),
            retryDelay: (attempt, error) =>
                isAccountPausedError(error) ? ACCOUNT_PAUSED_RETRY_MS : Math.min(1000 * 2 ** attempt, 60_000),
        });
    }
}

/** "Burst geyser · J-00012", from whatever list on the phone knows the job. */
export function jobLabel(qc: QueryClient, jobId: string): string | undefined {
    const job = [ASSIGNED_JOBS_KEY, MY_OPEN_JOBS_KEY]
        .flatMap((queryKey) => qc.getQueriesData<any>({ queryKey }))
        .flatMap(([, jobs]) => (Array.isArray(jobs) ? jobs : []))
        .find((j) => j?.id === jobId);
    if (!job) return undefined;
    return [job.title ?? job.customer?.name, job.number ? jobRef(job) : null].filter(Boolean).join(" · ") || undefined;
}

/** Sends everything refused or waiting again, in the order it was tapped. */
export function retryAllFieldWork(qc: QueryClient) {
    // Each becomes pending before the first request goes out, so the scope keeps them in line.
    for (const m of qc.getMutationCache().getAll()) {
        if (isFieldMutation(m) && m.state.status === "error") void m.execute(m.state.variables).catch(() => undefined);
    }
    void qc.resumePausedMutations();
}

/** True when this cache mutation is one of our replayable field actions. */
export function isFieldMutation(mutation: Mutation<any, any, any, any>): boolean {
    const key = mutation.options?.mutationKey;
    return Array.isArray(key) && OFFLINE_KEY_HEADS.has(key.join("|"));
}

const STATUS_TEXT: Record<string, string> = {
    REQUESTED: "Requested",
    ASSIGNED: "Assigned",
    EN_ROUTE: "En route",
    ON_SITE: "On site",
    PAUSED: "Paused",
    COMPLETED: "Completed",
    CANCELED: "Canceled",
};

/**
 * Human label for a queued/failed field mutation, for the outbox. NEVER includes
 * prices or amounts — techs don't see pricing. Returns the action text plus the
 * jobId so the outbox can resolve a friendly job name from cache.
 */
export function mutationLabel(mutation: Mutation<any, any, any, any>): { action: string; jobId?: string } {
    const key = Array.isArray(mutation.options?.mutationKey) ? mutation.options.mutationKey.join("|") : "";
    const v: any = mutation.state.variables ?? {};
    const k = OFFLINE_KEYS;
    switch (key) {
        case k.status.join("|"):
            return { action: `Status → ${STATUS_TEXT[v.status] ?? v.status ?? "updated"}`, jobId: v.jobId };
        case k.checklist.join("|"):
            return { action: v.isCompleted ? "Checklist item ticked" : "Checklist item cleared", jobId: v.jobId };
        case k.note.join("|"):
            return { action: v.kind === "quote_request" ? "Quote request to office" : "Note added", jobId: v.jobId };
        case k.lineItemAdd.join("|"):
            return { action: `Line item: ${v.name ?? "item"}${v.quantity ? ` ×${v.quantity}` : ""}`, jobId: v.jobId };
        case k.lineItemRemove.join("|"):
            return { action: "Line item removed", jobId: v.jobId };
        case k.signature.join("|"):
            return { action: `Signature${v.signerName ? ` — ${v.signerName}` : ""}`, jobId: v.jobId };
        case k.expense.join("|"):
            return { action: `Expense: ${v.description ?? "receipt"}`, jobId: v.jobId };
        case k.fieldQuote.join("|"): {
            const n = Array.isArray(v.items) ? v.items.length : 0;
            return { action: `Quote (${n} item${n !== 1 ? "s" : ""})`, jobId: v.jobId };
        }
        case k.fieldInvoice.join("|"):
            return { action: "Invoice & pay link", jobId: v.jobId };
        case k.fieldPayment.join("|"):
            return { action: "Payment taken on site", jobId: v.jobId };
        case k.lineItemQty.join("|"):
            return { action: "Line item quantity changed", jobId: v.jobId };
        case k.formSubmit.join("|"):
            return { action: "Form submission", jobId: v.jobId };
        case k.photo.join("|"):
            return { action: "Photo upload", jobId: v.jobId };
        case k.summary.join("|"):
            return { action: "Job summary sent", jobId: v.jobId };
        case k.onMyWay.join("|"):
            return { action: "On my way (customer notified)", jobId: v.jobId };
        case k.vanStockUse.join("|"):
            return { action: `Van stock used${v.quantity ? ` ×${v.quantity}` : ""}`, jobId: v.jobId };
        case k.vanStockAdjust.join("|"):
            return { action: `Van stock ${v.delta > 0 ? "added" : "removed"}${v.delta ? ` (${Math.abs(v.delta)})` : ""}` };
        case k.vanRestock.join("|"):
            return { action: "Restock requested" };
        default:
            return { action: "Change", jobId: v.jobId };
    }
}
