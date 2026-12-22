"use client";

import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { isDiscardedError, isWaitingForAccount } from "../../../lib/offline-mutations";
import { toast } from "../../ui/use-toast";

interface SendState {
    isPending: boolean;
    isPaused: boolean;
    failureReason: unknown;
    submittedAt: number;
}

/** A first attempt is on its way. Work waiting for signal or for the account is saved, not "sending". */
export const isSending = (m: Pick<SendState, "isPending" | "isPaused" | "failureReason">) =>
    m.isPending && !m.isPaused && !m.failureReason;

/** Runs `onKept` once per action when it has to wait on the phone instead of being sent now. */
export function useOnKept(mutation: SendState, onKept: () => void) {
    const queryClient = useQueryClient();
    const accountWait = useSyncExternalStore(
        (notify) => queryClient.getMutationCache().subscribe(notify),
        () => isWaitingForAccount(queryClient),
        () => false
    );
    const kept =
        mutation.isPending &&
        (Boolean(mutation.failureReason) || (mutation.isPaused && (accountWait || !onlineManager.isOnline())));
    const callback = useRef(onKept);
    callback.current = onKept;
    useEffect(() => {
        if (kept) callback.current();
    }, [kept, mutation.submittedAt]);
}

export function keptToast(what: string) {
    toast({
        title: `${what} saved on this phone`,
        description: onlineManager.isOnline()
            ? "It sends by itself as soon as it can. You don't need to do it again."
            : "No signal. It sends by itself when you're back online.",
    });
}

/** For `onError` of a field action. Says nothing when the tech discarded it. */
export const refusedToast = (title: string, fallback: string) => (error: any) => {
    if (isDiscardedError(error)) return;
    toast({ title, description: error?.response?.data?.message ?? fallback, variant: "destructive" });
};
