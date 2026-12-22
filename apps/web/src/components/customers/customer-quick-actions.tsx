"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import {
  Check,
  Copy,
  FileSignature,
  Link2,
  Link2Off,
  Mail,
  MessageCircle,
  Phone,
} from "lucide-react";
import api from "../../lib/api";
import { cn } from "../../lib/utils";
import { whatsappLink } from "../dashboard/technician/field-ui";
import { CreateEstimateDialog } from "../estimates/create-estimate-dialog";
import { toast } from "../ui/use-toast";

interface Props {
  customer: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
  };
  companyName?: string;
  canQuote: boolean;
}

const actionClass =
  "inline-flex items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium transition hover:bg-slate-50 disabled:opacity-50";

/** Contact, quote and portal-link shortcuts for the top of a customer record. */
export function CustomerQuickActions({
  customer,
  companyName,
  canQuote,
}: Props) {
  const router = useRouter();
  const [quoting, setQuoting] = useState(false);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const wa = whatsappLink(customer.phone);

  const portal = useMutation({
    mutationFn: () =>
      api
        .post(`/portal/customers/${customer.id}/portal-link`)
        .then((r) => r.data.data.url as string),
    onSuccess: async (url) => {
      setPortalUrl(url);
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        // Clipboard can be blocked; the link stays visible to copy by hand.
      }
    },
    onError: () =>
      toast({ title: "Couldn't create a portal link", variant: "destructive" }),
  });

  const revoke = useMutation({
    mutationFn: () => api.delete(`/portal/customers/${customer.id}/portal-links`),
    onSuccess: () => {
      setPortalUrl(null);
      toast({
        title: "Portal links turned off",
        description: "Links already sent to this customer no longer work.",
      });
    },
    onError: () =>
      toast({
        title: "Couldn't turn off the portal links",
        variant: "destructive",
      }),
  });

  const first = customer.name.trim().split(/\s+/)[0] ?? "";
  const portalMessage = portalUrl
    ? `Hi ${first}, here is your ${companyName ? `${companyName} ` : ""}customer portal. You can see your quotes, invoices and job history: ${portalUrl}`
    : "";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {customer.phone && (
          <a href={`tel:${customer.phone}`} className={actionClass}>
            <Phone className="h-4 w-4" /> Call
          </a>
        )}
        {wa && (
          <a href={wa} target="_blank" rel="noreferrer" className={actionClass}>
            <MessageCircle className="h-4 w-4 text-emerald-600" /> WhatsApp
          </a>
        )}
        {customer.email && (
          <a href={`mailto:${customer.email}`} className={actionClass}>
            <Mail className="h-4 w-4" /> Email
          </a>
        )}
        {canQuote && (
          <button
            type="button"
            onClick={() => setQuoting(true)}
            className={actionClass}
          >
            <FileSignature className="h-4 w-4" /> New quote
          </button>
        )}
        <button
          type="button"
          onClick={() => portal.mutate()}
          disabled={portal.isPending}
          className={actionClass}
          title="Creates a 30-day link where the customer sees their quotes, invoices and jobs"
        >
          <Link2 className="h-4 w-4" />{" "}
          {portal.isPending ? "Creating…" : "Portal link"}
        </button>
        <button
          type="button"
          onClick={() => {
            if (
              window.confirm(
                "Turn off every portal link sent to this customer? You can create a new one afterwards.",
              )
            )
              revoke.mutate();
          }}
          disabled={revoke.isPending}
          className={actionClass}
        >
          <Link2Off className="h-4 w-4" />{" "}
          {revoke.isPending ? "Turning off…" : "Turn off links"}
        </button>
      </div>

      {portalUrl && (
        <div className="surface-card flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center">
          <p
            className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
            title={portalUrl}
          >
            {portalUrl}
          </p>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard
                  .writeText(portalUrl)
                  .catch(() => undefined);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className={cn(actionClass, "py-1.5")}
            >
              {copied ? (
                <Check className="h-4 w-4 text-emerald-600" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
            {wa && (
              <a
                href={`${wa}?text=${encodeURIComponent(portalMessage)}`}
                target="_blank"
                rel="noreferrer"
                className={cn(actionClass, "py-1.5")}
              >
                <MessageCircle className="h-4 w-4 text-emerald-600" /> Send on
                WhatsApp
              </a>
            )}
          </div>
        </div>
      )}

      {canQuote && (
        <CreateEstimateDialog
          open={quoting}
          onOpenChange={setQuoting}
          initialCustomer={{ id: customer.id, name: customer.name }}
          onCreated={(estimateId) => router.push(`/estimates/${estimateId}`)}
        />
      )}
    </div>
  );
}
