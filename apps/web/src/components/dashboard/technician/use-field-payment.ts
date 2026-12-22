"use client";

import { useMutation } from "@tanstack/react-query";
import { OFFLINE_KEYS } from "../../../lib/offline-mutations";
import { toast } from "../../ui/use-toast";

export type FieldPaymentMethod = "CASH" | "EFT" | "CARD_MACHINE";

interface FieldPaymentVariables {
    jobId: string;
    method: FieldPaymentMethod;
    /** Left out for "paid in full": the server settles the balance, which the tech never sees. */
    amount?: number;
    reference?: string;
}

/**
 * Cash / EFT / card machine taken on site. Runs through the offline queue
 * (OFFLINE_KEYS.fieldPayment) like the field invoice, so a tap with no signal is
 * kept and replayed once, never twice.
 */
export function useFieldPayment() {
    const mutation = useMutation<{ data?: { settled?: boolean } }, any, FieldPaymentVariables>({
        mutationKey: OFFLINE_KEYS.fieldPayment,
        onSuccess: (res) => {
            toast({
                title: "Payment recorded",
                description: res?.data?.settled
                    ? "The invoice is paid in full."
                    : "Part payment saved. The office will chase the rest.",
            });
        },
        onError: (error: any) => {
            toast({
                title: "Payment not recorded",
                description: error?.response?.data?.message ?? "Please try again when you have signal.",
                variant: "destructive",
            });
        },
    });

    const recordPayment = (variables: FieldPaymentVariables) => {
        mutation.mutate(variables);
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
            toast({
                title: "Payment queued",
                description: "No signal. It will be recorded as soon as you are back online.",
            });
        }
    };

    return {
        recordPayment,
        // Not "Saving…" forever while the mutation sits paused offline.
        isRecording: mutation.isPending && !mutation.isPaused,
    };
}
