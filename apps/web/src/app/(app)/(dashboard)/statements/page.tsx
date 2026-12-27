"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import api from "../../../../lib/api";
import { downloadFile } from "../../../../lib/download";
import { toast } from "../../../../components/ui/use-toast";
import { FileText, Mail, Download, Loader2, Users } from "lucide-react";
import { formatZAR, formatDate, formatDateTime } from "../../../../lib/utils";

const money = (n: any) => formatZAR(n);
type BulkResult = { customerId: string; name: string; ok: boolean; closingBalance?: number; error?: string };

export default function StatementsPage() {
    const qc = useQueryClient();
    const [customerId, setCustomerId] = useState("");
    const [start, setStart] = useState(new Date(new Date().setDate(1)).toISOString().slice(0, 10));
    const [end, setEnd] = useState(new Date().toISOString().slice(0, 10));
    const [viewing, setViewing] = useState<string | null>(null);
    const [bulk, setBulk] = useState<{ running: boolean; done: number; total: number; results: BulkResult[] } | null>(null);

    const { data: customers = [] } = useQuery({
        queryKey: ["customers-light"],
        queryFn: () => api.get("/customers?limit=100").then((r) => r.data.data.items ?? []),
    });
    const { data: statements = [], isLoading } = useQuery({
        queryKey: ["statements"],
        queryFn: () => api.get("/statements").then((r) => r.data.data.statements),
    });

    const build = useMutation({
        mutationFn: () => api.post("/statements/build", { customerId, periodStart: start, periodEnd: end }),
        onSuccess: () => qc.invalidateQueries({ queryKey: ["statements"] }),
    });
    const email = useMutation({
        mutationFn: (id: string) => api.post(`/statements/${id}/email`),
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ["statements"] });
            toast({ title: "Statement emailed" });
        },
        onError: (e: any) =>
            toast({
                title: "Statement not sent",
                description: e?.response?.data?.message ?? "Please try again.",
                variant: "destructive",
            }),
    });

    const view = async (id: string, customerName?: string) => {
        setViewing(id);
        try {
            await downloadFile(`/statements/${id}/pdf`, `Statement-${customerName ?? id}.pdf`);
        } catch {
            toast({ title: "Could not download the statement", variant: "destructive" });
        } finally {
            setViewing(null);
        }
    };

    // Month-end run: build a statement for every customer that has a balance.
    const buildForAll = async () => {
        const customersWithBalance: { customerId: string; name: string }[] = await api
            .get("/statements/outstanding-customers")
            .then((r) => r.data.data.customers ?? []);

        if (customersWithBalance.length === 0) {
            setBulk({ running: false, done: 0, total: 0, results: [] });
            return;
        }

        setBulk({ running: true, done: 0, total: customersWithBalance.length, results: [] });
        const results: BulkResult[] = [];
        for (const c of customersWithBalance) {
            try {
                const res = await api.post("/statements/build", {
                    customerId: c.customerId,
                    periodStart: start,
                    periodEnd: end,
                });
                results.push({ customerId: c.customerId, name: c.name, ok: true, closingBalance: Number(res.data.data.closingBalance) });
            } catch (e: any) {
                results.push({ customerId: c.customerId, name: c.name, ok: false, error: e?.response?.data?.message ?? "Failed" });
            }
            setBulk({ running: true, done: results.length, total: customersWithBalance.length, results: [...results] });
        }
        setBulk({ running: false, done: results.length, total: customersWithBalance.length, results });
        qc.invalidateQueries({ queryKey: ["statements"] });
    };

    return (
        <div className="space-y-4">
            <div>
                <h1 className="page-title flex items-center gap-2"><FileText className="h-6 w-6" /> Customer statements</h1>
                <p className="page-subtitle">Monthly statements with opening/closing balances.</p>
            </div>

            <div className="surface-card p-4 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                    <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="rounded border px-3 py-2 text-sm">
                        <option value="">Select customer…</option>
                        {customers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded border px-3 py-2 text-sm" />
                    <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded border px-3 py-2 text-sm" />
                    <button onClick={() => build.mutate()} disabled={!customerId || build.isPending} className="bg-slate-900 text-white rounded-lg px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-50">
                        {build.isPending ? "Building…" : "Build statement"}
                    </button>
                </div>
                <div className="flex items-center justify-between border-t pt-3">
                    <p className="text-xs text-slate-500">Run statements for the period above for every customer with an outstanding balance.</p>
                    <button
                        onClick={buildForAll}
                        disabled={bulk?.running}
                        className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50"
                    >
                        {bulk?.running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Users className="h-4 w-4" />}
                        Build for all with a balance
                    </button>
                </div>
            </div>

            {bulk && (
                <div className="surface-card p-4 space-y-2">
                    <div className="flex items-center justify-between text-sm">
                        <span className="font-medium">
                            {bulk.running ? "Building statements…" : "Statement run complete"}
                        </span>
                        <span className="text-slate-500">{bulk.done} / {bulk.total}</span>
                    </div>
                    {bulk.total === 0 ? (
                        <p className="text-sm text-slate-500">No customers currently have an outstanding balance.</p>
                    ) : (
                        <>
                            <div className="h-1.5 w-full rounded bg-slate-100 overflow-hidden">
                                <div className="h-full bg-slate-900 transition-all" style={{ width: `${bulk.total ? (bulk.done / bulk.total) * 100 : 0}%` }} />
                            </div>
                            <ul className="text-xs divide-y max-h-48 overflow-y-auto">
                                {bulk.results.map((r) => (
                                    <li key={r.customerId} className="flex items-center justify-between py-1.5">
                                        <span>{r.name}</span>
                                        {r.ok ? (
                                            <span className="text-emerald-600">Closing {money(r.closingBalance)}</span>
                                        ) : (
                                            <span className="text-rose-600">{r.error}</span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                </div>
            )}

            <div className="surface-card overflow-hidden">
                {isLoading && <div className="p-4 text-sm text-slate-500">Loading…</div>}
                <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500 text-left">
                        <tr>
                            <th className="px-4 py-2">Customer</th>
                            <th>Period</th>
                            <th>Opening</th>
                            <th>Closing</th>
                            <th>Built</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>
                        {statements.map((s: any) => (
                            <tr key={s.id} className="border-t">
                                <td className="px-4 py-2">{s.customer?.name}</td>
                                <td className="text-xs">{formatDate(s.periodStart)} – {formatDate(s.periodEnd)}</td>
                                <td>{money(s.openingBalance)}</td>
                                <td className="font-semibold">{money(s.closingBalance)}</td>
                                <td className="text-xs">{formatDateTime(s.createdAt)}</td>
                                <td className="space-x-3 whitespace-nowrap">
                                    <button onClick={() => view(s.id, s.customer?.name)} disabled={viewing === s.id} className="text-xs text-slate-700 hover:underline inline-flex items-center gap-1 disabled:opacity-50">
                                        {viewing === s.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />} PDF
                                    </button>
                                    <button onClick={() => email.mutate(s.id)} className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">
                                        <Mail className="h-3 w-3" /> Email
                                    </button>
                                </td>
                            </tr>
                        ))}
                        {statements.length === 0 && !isLoading && (
                            <tr><td colSpan={6} className="text-center py-6 text-slate-400 italic">No statements yet.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
