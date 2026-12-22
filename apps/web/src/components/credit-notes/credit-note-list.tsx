"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileMinus, Loader2, Send } from "lucide-react";
import api from "../../lib/api";
import { downloadFile } from "../../lib/download";
import { Button } from "../ui/button";
import { useToast } from "../../hooks/use-toast";
import { formatZAR, formatDate } from "../../lib/utils";
import { useCan } from "../../lib/permissions";
import { RefundDialog, type RefundTarget } from "../invoices/refund-dialog";

interface CreditNoteRow {
  id: string;
  number: string | null;
  status: string;
  total: number | string;
  createdAt: string;
  issuedAt: string | null;
  invoice?: { id: string; invoiceNumber: string | null } | null;
  refunds?: Array<{ id: string; amount: number | string }>;
}

const STATUS_STYLE: Record<string, string> = {
  APPLIED: "bg-emerald-100 text-emerald-700",
  ISSUED: "bg-blue-100 text-blue-700",
  VOID: "bg-rose-100 text-rose-700",
  DRAFT: "bg-slate-100 text-slate-700",
};

const money = (n: number) => formatZAR(n);

const shortDate = (d: string) => formatDate(d);

interface Props {
  invoiceId?: string;
  customerId?: string;
  // Credit left over after the invoice was already paid.
  creditOnAccount?: number;
}

export function CreditNoteList({ invoiceId, customerId, creditOnAccount = 0 }: Props) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const canBill = useCan("manageBilling");
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [refunding, setRefunding] = useState<RefundTarget | null>(null);

  const refundedOn = (n: CreditNoteRow) => (n.refunds ?? []).reduce((sum, r) => sum + Number(r.amount), 0);
  // On an invoice, only the credit it didn't use up can be paid out.
  const refundableOn = (n: CreditNoteRow) => {
    const left = Number(n.total) - refundedOn(n);
    if (invoiceId) return n.status === "APPLIED" ? Math.min(left, creditOnAccount) : 0;
    return n.status === "ISSUED" && !n.invoice ? left : 0;
  };

  const { data: notes = [], isLoading } = useQuery({
    queryKey: ["credit-notes", { invoiceId, customerId }],
    queryFn: () =>
      api
        .get("/credit-notes", { params: { invoiceId, customerId } })
        .then((r) => r.data.data.notes as CreditNoteRow[]),
  });

  const send = useMutation({
    mutationFn: (id: string) => api.post(`/credit-notes/${id}/send`).then((r) => r.data.data),
    onSuccess: (res: { sentTo?: string }) => {
      qc.invalidateQueries({ queryKey: ["credit-notes"] });
      toast({ title: "Credit note sent", description: res?.sentTo ? `Emailed to ${res.sentTo}.` : undefined });
    },
    onError: (e: any) =>
      toast({
        title: "Credit note not sent",
        description: e?.response?.data?.message ?? "Please try again.",
        variant: "destructive",
      }),
  });

  const download = async (n: CreditNoteRow) => {
    setPdfBusy(n.id);
    try {
      await downloadFile(`/credit-notes/${n.id}/pdf`, `${n.number ?? "credit-note"}.pdf`);
    } catch {
      toast({ title: "Could not download the PDF", variant: "destructive" });
    } finally {
      setPdfBusy(null);
    }
  };

  if (isLoading || notes.length === 0) return null;

  return (
    <div className="surface-card overflow-hidden">
      <div className="px-5 py-3 border-b border-border/60 bg-slate-50/70 text-sm font-medium flex items-center gap-2">
        <FileMinus className="h-4 w-4 text-muted-foreground" />
        Credit notes
      </div>
      <div className="divide-y divide-border/60">
        {notes.map((n) => (
          <div key={n.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-medium">
                <span className="font-mono text-xs">{n.number ?? "—"}</span>
                <span className={`text-[10px] uppercase px-2 py-0.5 rounded ${STATUS_STYLE[n.status] ?? STATUS_STYLE.DRAFT}`}>
                  {n.status}
                </span>
              </div>
              <div className="text-xs text-muted-foreground">
                {shortDate(n.issuedAt ?? n.createdAt)}
                {!invoiceId && n.invoice?.invoiceNumber ? ` · against ${n.invoice.invoiceNumber}` : ""}
                {refundedOn(n) > 0 ? ` · ${money(refundedOn(n))} refunded` : ""}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-sm mr-2">−{money(Number(n.total))}</span>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => download(n)}
                disabled={pdfBusy === n.id}
              >
                {pdfBusy === n.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                PDF
              </Button>
              {canBill && refundableOn(n) > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setRefunding({
                      kind: "credit-note",
                      id: n.id,
                      label: `credit note ${n.number ?? ""}`.trim(),
                      available: refundableOn(n),
                    })
                  }
                >
                  Refund
                </Button>
              )}
              {(n.status === "ISSUED" || n.status === "APPLIED") && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => send.mutate(n.id)}
                  disabled={send.isPending && send.variables === n.id}
                >
                  {send.isPending && send.variables === n.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  Send
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
      {creditOnAccount > 0 && (
        <div className="px-5 py-3 border-t border-border/60 bg-amber-50/60 text-xs text-amber-800">
          {money(creditOnAccount)} of credit is held on this customer&apos;s account because the invoice was already
          paid. It shows as a negative balance on their statement; refund it or take it off their next invoice.
        </div>
      )}
      <RefundDialog target={refunding} onClose={() => setRefunding(null)} />
    </div>
  );
}
