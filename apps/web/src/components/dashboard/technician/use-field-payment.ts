"use client";

import { useMutation } from "@tanstack/react-query";
import { OFFLINE_KEYS } from "../../../lib/offline-mutations";
import { toast } from "../../ui/use-toast";
import { isSending, keptToast, useOnKept, refusedToast } from "./field-send";

export type FieldPaymentMethod = "CASH" | "EFT" | "CARD_MACHINE";

interface FieldPaymentVariables {
    jobId: string;
    method: FieldPaymentMethod;
    /** Left out for "paid in full": the server settles the balance, which the tech never sees. */
    amount?: number;
    reference?: string;
}

const PENDING_TOAST: Record<string, { title: string; description: string }> = {
    JOB_CANCELED: {
        title: "Payment recorded",
        description: "This job was cancelled, so the office will sort it out with the customer.",
    },
    INVOICE_VOID: {
        title: "Payment recorded",
        description: "The office is changing this job's invoice and will add the payment.",
    },
};

/**
 * Cash / EFT / card machine taken on site. Runs through the offline queue
 * (OFFLINE_KEYS.fieldPayment) like the field invoice, so a tap with no signal is
 * kept and replayed once, never twice.
 */
export function useFieldPayment() {
    const mutation = useMutation<{ data?: { settled?: boolean; pending?: boolean; pendingReason?: string } }, any, FieldPaymentVariables>({
        mutationKey: OFFLINE_KEYS.fieldPayment,
        onSuccess: (res) => {
            if (res?.data?.pending) {
                toast(PENDING_TOAST[res.data.pendingReason ?? ""] ?? { title: "Recorded, the office will finish the invoice" });
                return;
            }
            toast({
                title: "Payment recorded",
                description: res?.data?.settled
                    ? "The invoice is paid in full."
                    : "Part payment saved. The office will chase the rest.",
            });
        },
        onError: refusedToast("Payment not recorded", "Please try again when you have signal."),
    });

    useOnKept(mutation, () => keptToast("Payment"));

    return {
        recordPayment: (variables: FieldPaymentVariables) => mutation.mutate(variables),
        isRecording: isSending(mutation),
    };
}
