"use client";

import { useEffect, useRef, useState } from "react";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { Clock, WifiOff, RefreshCw, CheckCircle2, AlertTriangle, ChevronRight } from "lucide-react";
import { isFieldMutation } from "../../lib/offline-mutations";
import { isAccountPausedError, isRetryableError } from "../../lib/network-error";
import { OutboxSheet } from "./outbox-sheet";

/**
 * Field-trust indicator. Counts queued (paused), in-flight, retrying and failed
 * field mutations straight from the MutationCache so it never lies — a change
 * that errored shows as failed, not "all synced". Tapping opens the outbox.
 */
export function OfflineBanner() {
    const queryClient = useQueryClient();
    const [online, setOnline] = useState(true);
    const [counts, setCounts] = useState({ queued: 0, held: 0, failed: 0 });
    const [failedReason, setFailedReason] = useState<string | null>(null);
    const [justSynced, setJustSynced] = useState(false);
    const [outboxOpen, setOutboxOpen] = useState(false);
    const prevActive = useRef(0);

    // onlineManager defaults to online and only flips on a browser event, so an
    // app opened with no signal would read "Syncing…". navigator.onLine is the
    // truth at load time.
    useEffect(() => {
        const read = () => onlineManager.isOnline() && navigator.onLine !== false;
        setOnline(read());
        const unsubscribe = onlineManager.subscribe(() => setOnline(read()));
        const onBrowserChange = () => setOnline(read());
        window.addEventListener("offline", onBrowserChange);
        window.addEventListener("online", onBrowserChange);
        return () => {
            unsubscribe();
            window.removeEventListener("offline", onBrowserChange);
            window.removeEventListener("online", onBrowserChange);
        };
    }, []);

    useEffect(() => {
        const cache = queryClient.getMutationCache();
        const update = () => {
            const field = cache.getAll().filter(isFieldMutation);
            // "failed" = errored with a definitive (non-retryable) 4xx — it will
            // never sync on its own and needs the tech to review/discard. Paused,
            // in-flight, and retryable-errored all still count as "will sync".
            const refused = field.filter(
                (m) => m.state.status === "error" && !isRetryableError(m.state.failureReason)
            );
            const failures = refused.filter((m) => !isAccountPausedError(m.state.failureReason));
            const failed = failures.length;
            const held = refused.length - failed;
            const queued = field.filter(
                (m) =>
                    m.state.isPaused ||
                    m.state.status === "pending" ||
                    (m.state.status === "error" && isRetryableError(m.state.failureReason))
            ).length;
            setCounts({ queued, held, failed });
            const reason = (failures[0]?.state.error as { response?: { data?: { message?: unknown } } } | null)?.response?.data?.message;
            setFailedReason(failed === 1 && typeof reason === "string" ? reason : null);

            const active = queued + held + failed;
            if (prevActive.current > 0 && active === 0 && onlineManager.isOnline()) {
                setJustSynced(true);
                window.setTimeout(() => setJustSynced(false), 2500);
            }
            prevActive.current = active;
        };
        update();
        return cache.subscribe(update);
    }, [queryClient]);

    const { queued, held, failed } = counts;
    const total = queued + held + failed;

    if (online && total === 0 && !justSynced) return null;

    let tone = "bg-amber-50 text-amber-800 border-amber-200";
    let icon = <Clock className="h-4 w-4" />;
    let message: string;
    const tappable = total > 0;

    if (failed > 0) {
        tone = "bg-rose-50 text-rose-800 border-rose-200";
        icon = <AlertTriangle className="h-4 w-4" />;
        message = failedReason
            ? `Not saved: ${failedReason}`
            : `${failed} change${failed !== 1 ? "s" : ""} failed to sync — tap to review`;
    } else if (!online) {
        icon = <WifiOff className="h-4 w-4" />;
        message =
            queued > 0
                ? `You're offline — ${queued} change${queued !== 1 ? "s" : ""} will sync when you reconnect`
                : "You're offline — your work is saved on this device";
    } else if (queued > 0) {
        tone = "bg-blue-50 text-blue-800 border-blue-200";
        icon = <RefreshCw className="h-4 w-4 animate-spin" />;
        message = `Syncing ${queued} change${queued !== 1 ? "s" : ""}…`;
    } else if (held > 0) {
        message = `${held} change${held !== 1 ? "s" : ""} saved on this phone, waiting for the account to be active`;
    } else {
        tone = "bg-emerald-50 text-emerald-800 border-emerald-200";
        icon = <CheckCircle2 className="h-4 w-4" />;
        message = "All changes synced";
    }

    const content = (
        <>
            {icon}
            <span>{message}</span>
            {tappable && <ChevronRight className="h-4 w-4 opacity-70" />}
        </>
    );

    return (
        <>
            {tappable ? (
                <button
                    type="button"
                    onClick={() => setOutboxOpen(true)}
                    className={`flex w-full items-center justify-center gap-2 border-b px-4 py-2 text-sm font-medium ${tone}`}
                >
                    {content}
                </button>
            ) : (
                <div className={`flex items-center justify-center gap-2 border-b px-4 py-2 text-sm font-medium ${tone}`}>
                    {content}
                </div>
            )}
            <OutboxSheet open={outboxOpen} onClose={() => setOutboxOpen(false)} />
        </>
    );
}
