"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import api from "../../../lib/api";
import { OFFLINE_KEYS, idempotencyHeaders } from "../../../lib/offline-mutations";
import {
    putPhotoBlob,
    delPhotoBlob,
    listQueuedPhotos,
    countQueuedPhotos,
    type QueuedPhoto,
} from "../../../lib/offline-db";
import { resizeImageForUpload } from "../../../lib/image-resize";
import { toast } from "../../ui/use-toast";

/** A photo whose bytes are in IndexedDB but not yet uploaded — rendered in the
 *  grid with a "waiting to upload" badge so the tech sees it took. */
export interface QueuedUpload {
    id: string;
    jobId: string;
    caption: string;
    createdAt: number;
    objectUrl: string;
    // Why the server refused it; a rejected photo is never retried.
    rejected?: string;
}

/** A 4xx that retrying can't fix: wrong job/permissions, gone, or a bad file. */
function finalUploadError(err: unknown): string | null {
    const res = (err as { response?: { status?: number; data?: { message?: string } } } | null)?.response;
    const status = res?.status;
    if (status === 403) return "This job is no longer assigned to you.";
    if (status === 404) return "This job no longer exists.";
    if (status === 400 || status === 409 || status === 413 || status === 415 || status === 422) {
        return res?.data?.message ?? "The server couldn't accept this photo.";
    }
    return null;
}

const ASSIGNED_JOBS_KEY = ["technician-assigned-jobs"];

// Cap the on-device photo queue so a tech out of signal for a long stretch can't
// silently exhaust the browser's storage quota (which would start throwing on
// every capture). ~60 resized photos ≈ well under the ~150MB budget; we also
// check the live storage estimate where the browser exposes it.
const MAX_QUEUED_PHOTOS = 60;
const MAX_QUEUED_BYTES = 150 * 1024 * 1024;
const QUEUE_WARN_AT = MAX_QUEUED_PHOTOS - 10;

/** True when the IndexedDB write failed because the device is out of storage. */
function isQuotaError(err: unknown): boolean {
    const name = (err as { name?: string } | null)?.name;
    return name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED";
}

/** Job-photo capture: bytes go to IndexedDB, upload is offline-queued. */
export function useJobPhotos() {
    const queryClient = useQueryClient();
    const [photoFile, setPhotoFile] = useState<File | null>(null);
    const [photoCaption, setPhotoCaption] = useState("");
    const [photoTag, setPhotoTag] = useState<"BEFORE" | "AFTER" | null>(null);
    const [queuedUploads, setQueuedUploads] = useState<QueuedUpload[]>([]);

    // Object URLs we created, so we can revoke them on refresh/unmount.
    const urlsRef = useRef<string[]>([]);
    // Guards against two sweeps (boot + 'online') running the queue at once.
    const sweepingRef = useRef(false);

    const photoMutation = useMutation<unknown, any, { jobId: string; blobId: string; caption: string }>({
        mutationKey: OFFLINE_KEYS.photo,
        onError: (error: any) => {
            toast({
                title: "Photo upload failed",
                description: error?.response?.data?.message ?? "Please try a different image.",
                variant: "destructive",
            });
        },
    });

    /** Rebuild the queued-upload list from IndexedDB, refreshing object URLs. */
    const loadQueued = useCallback(async () => {
        const queued = await listQueuedPhotos();
        urlsRef.current.forEach((url) => {
            try {
                URL.revokeObjectURL(url);
            } catch {
                /* already revoked */
            }
        });
        const next = queued.map(({ id, photo }) => ({
            id,
            jobId: photo.jobId,
            caption: photo.caption ?? "",
            createdAt: photo.createdAt,
            objectUrl: URL.createObjectURL(photo.blob),
            rejected: photo.rejected,
        }));
        urlsRef.current = next.map((u) => u.objectUrl);
        setQueuedUploads(next);
    }, []);

    /** Upload one queued photo. Idempotency-Key (the stable blob id) lets the
     *  server dedupe if react-query's paused-mutation replay also fires it. */
    const uploadQueued = useCallback(async (id: string, photo: QueuedPhoto) => {
        const formData = new FormData();
        formData.append("photo", photo.blob, photo.fileName);
        if (photo.caption?.trim()) formData.append("caption", photo.caption.trim());
        if (photo.tag) formData.append("tag", photo.tag);
        await api.post(`/media/jobs/${photo.jobId}/photos`, formData, {
            // Phone uploads over patchy cellular can exceed the default 20s.
            timeout: 120000,
            headers: idempotencyHeaders(id, photo.createdAt),
        });
        await delPhotoBlob(id);
    }, []);

    /** Re-upload every queued photo sequentially. Runs on app start and on
     *  reconnect — without this, a photo whose mutation was dropped (crash, lost
     *  replay) would sit in IndexedDB forever and never retry. */
    const sweepQueued = useCallback(async () => {
        if (sweepingRef.current) return;
        if (typeof navigator !== "undefined" && navigator.onLine === false) return;
        sweepingRef.current = true;
        let uploaded = 0;
        let rejected = 0;
        try {
            const queued = await listQueuedPhotos();
            for (const { id, photo } of queued) {
                if (photo.rejected) continue;
                if (typeof navigator !== "undefined" && navigator.onLine === false) break;
                try {
                    await uploadQueued(id, photo);
                    uploaded += 1;
                } catch (err) {
                    // A final refusal stops retrying (it used to loop on every boot
                    // and reconnect); anything transient stays queued for next time.
                    const reason = finalUploadError(err);
                    if (reason) {
                        await putPhotoBlob(id, { ...photo, rejected: reason }).catch(() => undefined);
                        rejected += 1;
                    }
                }
            }
        } finally {
            sweepingRef.current = false;
            if (rejected > 0) {
                toast({
                    title: rejected === 1 ? "A photo couldn't be uploaded" : `${rejected} photos couldn't be uploaded`,
                    description: "They're marked “Not uploaded” on the job. Discard them or ask the office for help.",
                    variant: "destructive",
                });
                await loadQueued();
            }
            if (uploaded > 0) {
                await loadQueued();
                void queryClient.invalidateQueries({ queryKey: ASSIGNED_JOBS_KEY });
            }
        }
    }, [uploadQueued, loadQueued, queryClient]);

    // The queued mutation deletes the blob once it uploads; refresh the "Waiting"
    // list then, or the same photo shows twice (queued copy + the uploaded one).
    useEffect(() => {
        const photoKey = OFFLINE_KEYS.photo.join("|");
        return queryClient.getMutationCache().subscribe((event) => {
            const mutation = event.mutation;
            if (event.type !== "updated" || !mutation) return;
            if (mutation.options.mutationKey?.join("|") !== photoKey) return;
            if (mutation.state.status === "success" || mutation.state.status === "error") void loadQueued();
        });
    }, [queryClient, loadQueued]);

    // On mount: show what's queued and try to flush it. Re-sweep on reconnect.
    useEffect(() => {
        void loadQueued();
        void sweepQueued();
        const onOnline = () => void sweepQueued();
        window.addEventListener("online", onOnline);
        return () => {
            window.removeEventListener("online", onOnline);
            urlsRef.current.forEach((url) => {
                try {
                    URL.revokeObjectURL(url);
                } catch {
                    /* already revoked */
                }
            });
        };
    }, [loadQueued, sweepQueued]);

    /** Resize on-device, persist the bytes to IndexedDB, then queue the upload so
     *  it survives reconnect and reload even with no signal. */
    const queuePhotoUpload = async (jobId: string, file: File, caption: string, tag: "BEFORE" | "AFTER" | null = null) => {
        // Refuse to queue past the cap so we fail loudly here, not silently later
        // when IndexedDB starts throwing mid-capture.
        const queuedCount = await countQueuedPhotos();
        if (queuedCount >= MAX_QUEUED_PHOTOS) {
            toast({
                title: "Photo queue full",
                description: "Too many photos are waiting to upload. Reconnect to sync them before adding more.",
                variant: "destructive",
            });
            return;
        }
        // Where the browser exposes it, bail before a near-full disk throws.
        try {
            const estimate = await navigator.storage?.estimate?.();
            if (estimate?.usage != null && estimate.usage >= MAX_QUEUED_BYTES) {
                toast({
                    title: "Storage almost full",
                    description: "Free up space or reconnect to sync queued photos before adding more.",
                    variant: "destructive",
                });
                return;
            }
        } catch {
            /* estimate() unsupported — fall back to the count cap above */
        }

        const blobId = `photo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        // 3–8MB camera shots → ~300–500KB before they ever touch the network.
        const resized = await resizeImageForUpload(file);
        try {
            await putPhotoBlob(blobId, {
                jobId,
                caption,
                tag,
                blob: resized,
                fileName: resized.name || `${blobId}.jpg`,
                createdAt: Date.now(),
            });
        } catch (err) {
            toast({
                title: isQuotaError(err) ? "Storage full — photo not saved" : "Couldn't save photo",
                description: isQuotaError(err)
                    ? "Reconnect to sync queued photos, then try again."
                    : "Please try again.",
                variant: "destructive",
            });
            return; // never fire the mutation for a blob we failed to persist
        }
        photoMutation.mutate({ jobId, blobId, caption });
        if (queuedCount + 1 >= QUEUE_WARN_AT) {
            toast({
                title: "Photo queue almost full",
                description: "Reconnect soon to upload the photos waiting on your phone.",
            });
        }
        setPhotoFile(null);
        setPhotoCaption("");
        const fileInput = document.getElementById("technician-photo-upload") as HTMLInputElement | null;
        if (fileInput) fileInput.value = "";
        void loadQueued();
    };

    const reset = () => {
        setPhotoCaption("");
        setPhotoFile(null);
    };

    /** Drop a queued photo for good (used for ones the server refused). */
    const discardQueued = useCallback(
        async (id: string) => {
            await delPhotoBlob(id).catch(() => undefined);
            await loadQueued();
        },
        [loadQueued]
    );

    return {
        photoFile,
        setPhotoFile,
        photoCaption,
        setPhotoCaption,
        photoTag,
        setPhotoTag,
        queuePhotoUpload,
        queuedUploads,
        discardQueued,
        reset,
    };
}
