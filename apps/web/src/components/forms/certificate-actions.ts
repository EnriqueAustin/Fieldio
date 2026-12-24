"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../../lib/api";
import { idempotencyHeaders, newClientMutationId } from "../../lib/offline-mutations";
import { toast } from "../ui/use-toast";

function saveBlobUrl(url: string, disposition: string | undefined, fallbackName: string) {
    const a = document.createElement("a");
    a.href = url;
    a.download = disposition?.match(/filename="?([^"]+)"?/)?.[1] ?? fallbackName;
    document.body.appendChild(a);
    a.click();
    a.remove();
}

/**
 * Open a certificate PDF in a new tab. The API needs the Bearer token, so the
 * PDF is fetched as a blob through the shared client. The tab is opened up
 * front (inside the click) so popup blockers allow it; if it is blocked anyway
 * the file downloads instead.
 */
export async function openCertificatePdf(submissionId: string, fallbackName = "certificate.pdf"): Promise<void> {
    const win = window.open("", "_blank");
    try {
        const res = await api.get(`/digital-forms/submissions/${submissionId}/pdf`, { responseType: "blob" });
        const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
        if (win) {
            win.location.href = url;
        } else {
            saveBlobUrl(url, res.headers?.["content-disposition"], fallbackName);
        }
        // Give the new tab time to load the blob before releasing it.
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
        win?.close();
        throw err;
    }
}

/** Save a certificate PDF to the device. */
export async function downloadCertificatePdf(submissionId: string, fallbackName = "certificate.pdf"): Promise<void> {
    const res = await api.get(`/digital-forms/submissions/${submissionId}/pdf`, { responseType: "blob" });
    const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
    saveBlobUrl(url, res.headers?.["content-disposition"], fallbackName);
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Wraps openCertificatePdf with an error toast, for click handlers. */
export function viewCertificatePdf(submissionId: string) {
    void openCertificatePdf(submissionId).catch((err: any) => {
        toast({
            title: "Couldn't open the certificate",
            description: err?.response?.status === 403 ? "You can only open certificates you submitted." : "Please try again.",
            variant: "destructive",
        });
    });
}

/** Office: withdraw a wrong certificate or form, so the technician can fill in a corrected one. */
export function useVoidCertificate() {
    const qc = useQueryClient();
    return useMutation<unknown, any, { submissionId: string; reason: string }>({
        mutationFn: ({ submissionId, reason }) => api.post(`/digital-forms/submissions/${submissionId}/void`, { reason }),
        onSuccess: () => toast({ title: "Voided", description: "The technician can now fill in a corrected one." }),
        onError: (err: any) =>
            toast({ title: "Not voided", description: err?.response?.data?.message ?? "Please try again.", variant: "destructive" }),
        onSettled: () => {
            void qc.invalidateQueries({ queryKey: ["form-submissions"] });
            void qc.invalidateQueries({ queryKey: ["job-certificates"] });
        },
    });
}

export interface SendCertificateResult {
    sentAt: string;
    channels: string[];
    sentTo: { email?: string | null; phone?: string | null };
}

/** Office: email / WhatsApp a certificate to the job's customer. */
export function useSendCertificate() {
    const qc = useQueryClient();
    return useMutation<
        SendCertificateResult,
        any,
        { submissionId: string; email?: boolean; whatsapp?: boolean; idempotencyKey?: string }
    >({
        // One key per click (stamped once in onMutate, reused by any retry) so a
        // network retry can't double-send.
        onMutate: (vars) => {
            if (!vars.idempotencyKey) vars.idempotencyKey = newClientMutationId();
        },
        mutationFn: async ({ submissionId, email, whatsapp, idempotencyKey }) =>
            (
                await api.post(
                    `/digital-forms/submissions/${submissionId}/send`,
                    { email, whatsapp },
                    { headers: idempotencyHeaders(idempotencyKey) }
                )
            ).data.data as SendCertificateResult,
        onSuccess: (result) => {
            const to = [result.sentTo?.email, result.sentTo?.phone].filter(Boolean).join(" and ");
            toast({ title: "Certificate sent", description: to ? `Sent to ${to}` : undefined });
            void qc.invalidateQueries({ queryKey: ["form-submissions"] });
            void qc.invalidateQueries({ queryKey: ["job-certificates"] });
        },
        onError: (err: any) =>
            toast({
                title: "Certificate not sent",
                description: err?.response?.data?.message ?? "Please try again.",
                variant: "destructive",
            }),
    });
}
