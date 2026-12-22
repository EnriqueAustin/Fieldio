"use client";

import { useMutation } from "@tanstack/react-query";
import { OFFLINE_KEYS } from "../../../lib/offline-mutations";
import { toast } from "../../ui/use-toast";
import { keptToast, useOnKept, refusedToast } from "./field-send";

type FieldInvoiceResult = {
  data?: {
    sent?: boolean;
    alreadyInvoiced?: boolean;
    sentTo?: string | null;
    channels?: ("EMAIL" | "SMS" | "WHATSAPP")[];
    notSentReason?: string;
  };
};

const CHANNEL_LABEL = {
  EMAIL: "email",
  SMS: "SMS",
  WHATSAPP: "WhatsApp",
} as const;

/**
 * Field closeout money step: one tap invoices the job and sends the customer a
 * pay link. Amounts are computed and stripped server-side — the tech only ever
 * sees a masked "sent to" indicator, never a total. Runs through the offline
 * queue (OFFLINE_KEYS.fieldInvoice) so a tap with no signal is paused, persisted
 * and replayed on reconnect, exactly like the field quote and status actions.
 */
export function useFieldInvoice() {
  const invoiceMutation = useMutation<
    FieldInvoiceResult,
    any,
    { jobId: string }
  >({
    mutationKey: OFFLINE_KEYS.fieldInvoice,
    onSuccess: (res) => {
      const data = res?.data ?? {};
      if (data.sent === false) {
        toast({
          title: "Invoice created, but not sent",
          description: `${data.notSentReason ?? "The customer has no email or mobile number."} Ask the office to send it, or collect payment on site.`,
          variant: "destructive",
        });
        return;
      }
      const channel = data.channels?.[0];
      const how = channel ? ` by ${CHANNEL_LABEL[channel]}` : "";
      toast({
        title: data.alreadyInvoiced
          ? "Payment link re-sent"
          : "Invoice sent to customer",
        description: data.sentTo
          ? `The customer got the pay link${how} at ${data.sentTo}.`
          : "The customer got a link to pay online.",
      });
    },
    onError: refusedToast("Could not send invoice", "Please try again when you have signal."),
  });

  useOnKept(invoiceMutation, () => keptToast("Invoice"));

  const sendInvoice = (jobId: string) => invoiceMutation.mutate({ jobId });

  return { invoiceMutation, sendInvoice };
}
