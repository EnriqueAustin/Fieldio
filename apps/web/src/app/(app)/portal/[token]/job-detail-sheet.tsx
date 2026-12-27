"use client";

import { useEffect, useState } from "react";
import { FileText, Loader2, ShieldCheck } from "lucide-react";
import {
  API_BASE,
  PortalSheet,
  apiErrorMessage,
  formatDate,
  rand,
} from "./portal-shared";

interface JobDetail {
  id: string;
  title: string;
  status: string;
  scheduledStart: string | null;
  actualEnd: string | null;
  property: { addressLine1: string; city: string } | null;
  tech: { firstName: string | null } | null;
  lineItems: Array<{
    name: string;
    description: string | null;
    quantity: number | string;
    type?: string;
  }>;
  photos: Array<{
    url: string;
    thumbnailUrl: string | null;
    caption: string | null;
    tag: string | null;
  }>;
  invoice: {
    invoiceNumber: string | null;
    status: string;
    total: string;
    balance: string;
    publicToken: string | null;
  } | null;
  summaryUrl: string | null;
  documents: Array<{
    title: string;
    certificateNumber: string | null;
    issuedAt: string;
    url: string;
  }>;
}

export const STATUS_TEXT: Record<string, string> = {
  REQUESTED: "Requested",
  ASSIGNED: "Booked",
  EN_ROUTE: "On the way",
  ON_SITE: "On site",
  PAUSED: "Paused",
  COMPLETED: "Completed",
  CANCELED: "Cancelled",
};

const TAG_TEXT: Record<string, string> = { BEFORE: "Before", AFTER: "After" };

function when(iso: string | null) {
  return iso
    ? new Date(iso).toLocaleString("en-ZA", {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : null;
}

export function JobDetailSheet({
  token,
  job,
  onClose,
}: {
  token: string;
  job: { id: string; title: string };
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<JobDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_BASE}/public/portal/${token}/jobs/${job.id}`)
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok)
          throw new Error(apiErrorMessage(body, "We couldn't load this job."));
        return body.data.job as JobDetail;
      })
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [token, job.id]);

  const finished = detail?.status === "COMPLETED";
  const date = detail
    ? finished
      ? when(detail.actualEnd)
      : when(detail.scheduledStart)
    : null;
  const hasDocs =
    !!detail && (detail.summaryUrl || detail.documents.length > 0);

  return (
    <PortalSheet
      title={job.title}
      subtitle={
        detail ? (STATUS_TEXT[detail.status] ?? detail.status) : undefined
      }
      onClose={onClose}
    >
      {error && (
        <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">
          {error}
        </p>
      )}
      {!detail && !error && (
        <p
          className="flex items-center gap-2 py-8 justify-center text-sm text-muted-foreground"
          role="status"
        >
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      )}

      {detail && (
        <div className="space-y-6">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            {date && (
              <>
                <dt className="text-muted-foreground">
                  {finished ? "Finished" : "Scheduled"}
                </dt>
                <dd className="font-medium">{date}</dd>
              </>
            )}
            {detail.property && (
              <>
                <dt className="text-muted-foreground">Address</dt>
                <dd className="font-medium break-words">
                  {detail.property.addressLine1}, {detail.property.city}
                </dd>
              </>
            )}
            {detail.tech?.firstName && (
              <>
                <dt className="text-muted-foreground">Technician</dt>
                <dd className="font-medium">{detail.tech.firstName}</dd>
              </>
            )}
          </dl>

          {detail.lineItems.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold mb-2">
                {finished ? "Work done" : "Work planned"}
              </h3>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {detail.lineItems.map((li, i) => (
                  <li
                    key={i}
                    className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm"
                  >
                    <span className="min-w-0 break-words">{li.name}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      × {Number(li.quantity)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {hasDocs && (
            <section>
              <h3 className="text-sm font-semibold mb-2">Documents</h3>
              <div className="space-y-2">
                {detail.documents.map((doc) => (
                  <a
                    key={doc.url}
                    href={doc.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-12 items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-sm hover:bg-slate-50"
                  >
                    <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium break-words">
                        {doc.title}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {doc.certificateNumber
                          ? `No. ${doc.certificateNumber} · `
                          : ""}
                        Issued {formatDate(doc.issuedAt)}
                      </span>
                    </span>
                    <span className="text-xs font-medium text-blue-600">
                      Open PDF
                    </span>
                  </a>
                ))}
                {detail.summaryUrl && (
                  <a
                    href={detail.summaryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-12 items-center gap-3 rounded-lg border border-border px-3 py-2.5 text-sm hover:bg-slate-50"
                  >
                    <FileText className="h-5 w-5 shrink-0 text-slate-500" />
                    <span className="min-w-0 flex-1 font-medium">
                      Job summary
                    </span>
                    <span className="text-xs font-medium text-blue-600">
                      Open PDF
                    </span>
                  </a>
                )}
              </div>
            </section>
          )}

          {detail.photos.length > 0 && (
            <section>
              <h3 className="text-sm font-semibold mb-2">Photos</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {detail.photos.map((p, i) => (
                  <a
                    key={i}
                    href={p.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="relative block overflow-hidden rounded-lg border border-border bg-slate-100"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={p.thumbnailUrl ?? p.url}
                      alt={
                        p.caption ?? `Photo ${i + 1} of ${detail.photos.length}`
                      }
                      loading="lazy"
                      className="aspect-square w-full object-cover"
                    />
                    {p.tag && TAG_TEXT[p.tag] && (
                      <span className="absolute left-1.5 top-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-medium text-white">
                        {TAG_TEXT[p.tag]}
                      </span>
                    )}
                  </a>
                ))}
              </div>
            </section>
          )}

          {detail.invoice && (
            <section className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-3 text-sm">
              <div>
                <p className="font-medium">
                  {detail.invoice.invoiceNumber ?? "Invoice"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {detail.invoice.status === "PAID"
                    ? "Paid"
                    : `${rand(Number(detail.invoice.balance))} due`}
                </p>
              </div>
              {detail.invoice.publicToken && (
                <a
                  href={`/pay/${detail.invoice.publicToken}`}
                  className="rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
                >
                  {detail.invoice.status === "PAID"
                    ? "View invoice"
                    : "Pay now"}
                </a>
              )}
            </section>
          )}
        </div>
      )}
    </PortalSheet>
  );
}
