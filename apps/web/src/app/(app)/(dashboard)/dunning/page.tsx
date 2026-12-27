"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../../../../lib/api";
import { AlertTriangle, Pencil, Play, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/use-toast";
import { NumberInput } from "../../../../components/ui/number-input";

type Rule = {
  id: string;
  daysAfterDue: number;
  channel: "EMAIL" | "SMS" | "WHATSAPP";
  subject?: string | null;
  body: string;
  active: boolean;
};
type Status = {
  enabled: boolean;
  activeRules: number;
  overdueInvoices: number;
  canToggle: boolean;
};

const CHANNEL_LABEL: Record<Rule["channel"], string> = {
  EMAIL: "Email",
  SMS: "SMS",
  WHATSAPP: "WhatsApp",
};

const SAMPLE: Record<string, string> = {
  name: "Thabo Dlamini",
  "customer.name": "Thabo Dlamini",
  number: "INV-00042",
  "invoice.number": "INV-00042",
  total: "R 2 300,00",
  "invoice.total": "R 2 300,00",
  balance: "R 1 150,00",
  "invoice.balance": "R 1 150,00",
  days: "10",
  "invoice.daysOverdue": "10",
  payUrl: "https://pay.link/…",
  "invoice.payUrl": "https://pay.link/…",
  "invoice.dueDate": "2026/12/09",
  "company.name": "your company",
};

const preview = (text: string) =>
  text.replace(
    /\{\{\s*([\w.]+)\s*\}\}/g,
    (_, key) => SAMPLE[key] ?? `{{${key}}}`,
  );

const errorText = (e: any, fallback: string) =>
  e?.response?.data?.message ?? fallback;

const EMPTY_RULE = {
  daysAfterDue: 21,
  channel: "SMS" as Rule["channel"],
  subject: "",
  body: "",
  active: true,
};

export default function DunningPage() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<
    (Partial<Rule> & typeof EMPTY_RULE) | null
  >(null);

  const status = useQuery<Status>({
    queryKey: ["dunning-status"],
    queryFn: () => api.get("/dunning/status").then((r) => r.data.data),
  });
  const rules = useQuery<Rule[]>({
    queryKey: ["dunning-rules"],
    queryFn: () => api.get("/dunning/rules").then((r) => r.data.data.rules),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["dunning-rules"] });
    qc.invalidateQueries({ queryKey: ["dunning-status"] });
  };

  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      api.patch("/dunning/enabled", { enabled }),
    onSuccess: (_r, enabled) => {
      refresh();
      qc.invalidateQueries({ queryKey: ["company"] });
      toast({
        title: enabled
          ? "Automatic reminders are on"
          : "Automatic reminders are off",
        description: enabled
          ? "Overdue customers get the reminders below, one step at a time."
          : undefined,
      });
    },
    onError: (e) =>
      toast({
        title: "Could not change the setting",
        description: errorText(e, ""),
        variant: "destructive",
      }),
  });
  const seed = useMutation({
    mutationFn: () => api.post("/dunning/seed"),
    onSuccess: refresh,
    onError: (e) =>
      toast({
        title: "Could not add the default rules",
        description: errorText(e, ""),
        variant: "destructive",
      }),
  });
  const runNow = useMutation({
    mutationFn: () => api.post("/dunning/run-now").then((r) => r.data.data),
    onSuccess: (d: {
      sent: number;
      failed: number;
      scanned: number;
      enabled: boolean;
      quietHours?: boolean;
    }) => {
      refresh();
      if (!d.enabled) {
        toast({
          title: "Nothing sent",
          description: "Automatic reminders are switched off.",
          variant: "destructive",
        });
        return;
      }
      if (d.quietHours) {
        toast({
          title: "Nothing sent yet",
          description:
            "Reminders only go out from 08:00 to 18:00, Monday to Saturday. Due ones will go then.",
        });
        return;
      }
      toast({
        title: `${d.sent} reminder${d.sent === 1 ? "" : "s"} sent`,
        description:
          `Checked ${d.scanned} overdue invoice${d.scanned === 1 ? "" : "s"}.` +
          (d.failed
            ? ` ${d.failed} could not be sent (no email or mobile number).`
            : "") +
          (d.sent === 0 && !d.failed
            ? " Nobody is due for a reminder yet."
            : ""),
      });
    },
    onError: (e) =>
      toast({
        title: "Could not run reminders",
        description: errorText(e, ""),
        variant: "destructive",
      }),
  });
  const save = useMutation({
    mutationFn: (rule: Partial<Rule> & typeof EMPTY_RULE) => {
      const body = {
        daysAfterDue: Number(rule.daysAfterDue),
        channel: rule.channel,
        subject: rule.channel === "EMAIL" ? rule.subject || null : null,
        body: rule.body,
        active: rule.active,
      };
      return rule.id
        ? api.patch(`/dunning/rules/${rule.id}`, body)
        : api.post("/dunning/rules", body);
    },
    onSuccess: () => {
      refresh();
      setEditing(null);
      toast({ title: "Reminder saved" });
    },
    onError: (e) =>
      toast({
        title: "Could not save",
        description: errorText(e, "Check the fields and try again."),
        variant: "destructive",
      }),
  });
  const setActive = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      api.patch(`/dunning/rules/${id}`, { active }),
    onSuccess: refresh,
    onError: (e) =>
      toast({
        title: "Could not update",
        description: errorText(e, ""),
        variant: "destructive",
      }),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/dunning/rules/${id}`),
    onSuccess: refresh,
    onError: (e) =>
      toast({
        title: "Could not delete",
        description: errorText(e, ""),
        variant: "destructive",
      }),
  });

  const list = rules.data ?? [];
  const s = status.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <h1 className="page-title flex items-center gap-2">
            <AlertTriangle className="h-6 w-6" /> Overdue reminders
          </h1>
          <p className="page-subtitle">
            Customers with an overdue invoice get these messages in order, at
            least 5 days apart, until they pay. If a customer has no email, the
            reminder goes by SMS instead (and the other way round).
          </p>
        </div>
        <div className="flex gap-2">
          {list.length > 0 && (
            <Button
              variant="outline"
              onClick={() => setEditing({ ...EMPTY_RULE })}
            >
              <Plus className="h-4 w-4 mr-1" /> Add step
            </Button>
          )}
          <Button
            onClick={() => runNow.mutate()}
            disabled={runNow.isPending || !s?.enabled}
          >
            <Play className="h-4 w-4 mr-1" />{" "}
            {runNow.isPending ? "Sending…" : "Send due reminders now"}
          </Button>
        </div>
      </div>

      {s && (
        <div
          className={`surface-card p-4 flex flex-wrap items-center justify-between gap-3 ${s.enabled ? "" : "border-amber-300 bg-amber-50"}`}
        >
          <div className="text-sm">
            <p className="font-medium text-slate-900">
              Automatic reminders are {s.enabled ? "on" : "off"}
            </p>
            <p className="text-slate-600">
              {s.overdueInvoices} overdue invoice
              {s.overdueInvoices === 1 ? "" : "s"} right now.
              {!s.enabled &&
                !s.canToggle &&
                " Only the account owner can switch reminders on."}
            </p>
          </div>
          {s.canToggle && (
            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={s.enabled}
                disabled={toggle.isPending}
                onCheckedChange={(v: boolean) => toggle.mutate(v)}
              />
              {s.enabled ? "On" : "Off"}
            </label>
          )}
        </div>
      )}

      <div className="surface-card overflow-x-auto">
        {rules.isLoading && (
          <div className="p-4 text-sm text-slate-500">Loading…</div>
        )}
        {rules.isError && (
          <div className="p-4 text-sm text-rose-600">
            {errorText(rules.error, "Could not load the reminders.")}
          </div>
        )}
        {list.length > 0 && (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 text-left">
              <tr>
                <th className="px-4 py-2">When</th>
                <th className="px-2">Sent by</th>
                <th className="px-2">Message (example)</th>
                <th className="px-2">Active</th>
                <th className="px-2"></th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} className="border-t align-top">
                  <td className="px-4 py-3 whitespace-nowrap">
                    {r.daysAfterDue} days overdue
                  </td>
                  <td className="px-2 py-3">{CHANNEL_LABEL[r.channel]}</td>
                  <td className="px-2 py-3 text-xs text-slate-600 max-w-xl">
                    {r.subject && (
                      <p className="font-medium text-slate-800">
                        {preview(r.subject)}
                      </p>
                    )}
                    <p className="whitespace-pre-line line-clamp-3">
                      {preview(r.body)}
                    </p>
                  </td>
                  <td className="px-2 py-3">
                    <Switch
                      checked={r.active}
                      onCheckedChange={(v: boolean) =>
                        setActive.mutate({ id: r.id, active: v })
                      }
                      aria-label={`Reminder at ${r.daysAfterDue} days active`}
                    />
                  </td>
                  <td className="px-2 py-3 whitespace-nowrap">
                    <button
                      onClick={() =>
                        setEditing({
                          ...EMPTY_RULE,
                          ...r,
                          subject: r.subject ?? "",
                        })
                      }
                      className="p-1 text-slate-500 hover:text-slate-900"
                      aria-label="Edit reminder"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => {
                        if (
                          confirm(`Delete the ${r.daysAfterDue}-day reminder?`)
                        )
                          del.mutate(r.id);
                      }}
                      className="p-1 text-rose-500 hover:text-rose-700"
                      aria-label="Delete reminder"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {list.length === 0 && !rules.isLoading && !rules.isError && (
          <div className="p-6 text-center text-sm text-slate-600 space-y-3">
            <p>
              No reminder steps yet. Start with the standard three: email at 3
              days, SMS at 7 days, WhatsApp at 14 days.
            </p>
            <Button
              variant="outline"
              onClick={() => seed.mutate()}
              disabled={seed.isPending}
            >
              Add the standard reminders
            </Button>
          </div>
        )}
      </div>

      {editing && (
        <div className="surface-card p-4 space-y-3">
          <h2 className="font-medium">
            {editing.id ? "Edit reminder" : "New reminder step"}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm space-y-1">
              <span>Days overdue</span>
              <NumberInput
                min={1}
                max={365}
                className="w-full rounded-md border px-3 py-2"
                value={editing.daysAfterDue}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    daysAfterDue: Number(e.target.value),
                  })
                }
              />
            </label>
            <label className="text-sm space-y-1">
              <span>Send by</span>
              <select
                className="w-full rounded-md border px-3 py-2"
                value={editing.channel}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    channel: e.target.value as Rule["channel"],
                  })
                }
              >
                <option value="EMAIL">Email</option>
                <option value="SMS">SMS</option>
                <option value="WHATSAPP">WhatsApp</option>
              </select>
            </label>
          </div>
          {editing.channel === "EMAIL" && (
            <label className="text-sm space-y-1 block">
              <span>Email subject</span>
              <input
                className="w-full rounded-md border px-3 py-2"
                value={editing.subject ?? ""}
                onChange={(e) =>
                  setEditing({ ...editing, subject: e.target.value })
                }
              />
            </label>
          )}
          <label className="text-sm space-y-1 block">
            <span>Message</span>
            <textarea
              rows={4}
              className="w-full rounded-md border px-3 py-2"
              value={editing.body}
              onChange={(e) => setEditing({ ...editing, body: e.target.value })}
            />
            <span className="text-xs text-slate-500">
              You can use {"{{name}}"}, {"{{number}}"}, {"{{balance}}"},{" "}
              {"{{days}}"}, {"{{payUrl}}"} and {"{{company.name}}"}.
            </span>
          </label>
          {editing.body && (
            <p className="text-xs text-slate-600 bg-slate-50 rounded-md p-3 whitespace-pre-line">
              Example: {preview(editing.body)}
            </p>
          )}
          <div className="flex gap-2 justify-end">
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => save.mutate(editing)}
              disabled={save.isPending || editing.body.trim().length < 5}
            >
              {save.isPending ? "Saving…" : "Save reminder"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
