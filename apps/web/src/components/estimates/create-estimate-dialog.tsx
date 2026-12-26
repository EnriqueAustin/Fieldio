"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createRequestKeys } from "../../lib/request-key";
import { useQuery, useMutation } from "@tanstack/react-query";
import { addDays, format } from "date-fns";
import { Plus, Trash2, Loader2, Search, Check } from "lucide-react";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from "../ui/dialog";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import api from "../../lib/api";
import { computeVat } from "../../lib/vat";
import { afterDiscount, discountOn, draftError, fromDraft, linesSubtotal, NO_DISCOUNT, termsText, toDraft, type DiscountTerms } from "../../lib/discount";
import { depositDraftError, depositOn, fromDepositDraft, NO_DEPOSIT, toDepositDraft } from "../../lib/deposit";
import { DepositFields } from "../finance/deposit-fields";
import { DiscountFields } from "../finance/discount-fields";
import { JobTypeSelect } from "../jobs/job-type-select";
import { apiMessage, formatZAR } from "../../lib/utils";

export interface EditableQuote {
    id: string;
    customerId: string;
    customerName: string;
    items: unknown;
    discount: DiscountTerms | null;
    deposit: { percent: number | null; amount: number } | null;
    /** Extra work on a job that already exists can't ask for a deposit. */
    extraWork?: boolean;
    validUntil: string | null;
    status?: string;
    template?: { id: string; name: string } | null;
}

interface Props {
    open: boolean;
    onOpenChange: (v: boolean) => void;
    onCreated: (estimateId: string) => void;
    // When set, the dialog edits this quote's lines and validity instead of creating one.
    editQuote?: EditableQuote | null;
    // Starts a new quote for this customer (from their record).
    initialCustomer?: { id: string; name: string } | null;
}

interface Customer {
    id: string;
    name: string;
}

interface PriceBookItem {
    id: string;
    name: string;
    unitPrice: number;
    type: string;
    category: string | null;
}

type Line = { name: string; quantity: number; unitPrice: number; type: string; priceBookItemId?: string };

export function CreateEstimateDialog({ open, onOpenChange, onCreated, editQuote, initialCustomer }: Props) {
    const [customerId, setCustomerId] = useState("");
    const [customerName, setCustomerName] = useState("");
    const [customerSearch, setCustomerSearch] = useState("");
    // Null until someone sets or clears the date, so a new quote shows the company's default.
    const [chosenValidUntil, setValidUntil] = useState<string | null>(null);
    const [templateId, setTemplateId] = useState("");
    const [lines, setLines] = useState<Line[]>([]);
    const [discountDraft, setDiscountDraft] = useState(NO_DISCOUNT);
    const [depositDraft, setDepositDraft] = useState(NO_DEPOSIT);
    const [pbSearch, setPbSearch] = useState("");
    const [error, setError] = useState<string | null>(null);

    const { data: customers } = useQuery({
        queryKey: ["customers", "estimate-picker", customerSearch],
        queryFn: () =>
            api
                .get(`/customers?search=${encodeURIComponent(customerSearch)}`)
                .then((r) => r.data.data.items ?? []),
        enabled: open,
    });

    const { data: priceBook } = useQuery({
        queryKey: ["price-book", "estimate-picker"],
        queryFn: () => api.get("/price-book").then((r) => r.data.data.items ?? []),
        enabled: open,
    });

    // Company VAT settings drive the live quote breakdown. The server is still
    // authoritative; this just previews Subtotal / VAT / Total before saving.
    const { data: settings } = useQuery({
        queryKey: ["company-settings", "estimate-dialog"],
        queryFn: () => api.get("/company/me").then((r) => r.data?.data?.company?.settings ?? null),
        enabled: open,
    });
    const billing = settings?.billing;
    const validityDays: number | undefined = settings?.quoting?.validityDays;
    const defaultValidUntil = validityDays ? format(addDays(new Date(), validityDays), "yyyy-MM-dd") : "";
    const validUntil = chosenValidUntil ?? (editQuote ? "" : defaultValidUntil);

    const pbItems: PriceBookItem[] = priceBook ?? [];
    const filteredPb = useMemo(() => {
        const q = pbSearch.trim().toLowerCase();
        if (!q) return pbItems.slice(0, 8);
        return pbItems.filter((i) => i.name.toLowerCase().includes(q)).slice(0, 8);
    }, [pbItems, pbSearch]);

    const subtotal = linesSubtotal(lines.map((l) => l.quantity * l.unitPrice));
    const discountError = draftError(discountDraft, subtotal);
    const discount = discountError ? null : fromDraft(discountDraft);
    const vat = computeVat(
        afterDiscount(subtotal, discount),
        billing
            ? { taxRate: Number(billing.taxRate ?? 0), taxLabel: billing.taxLabel ?? "VAT", taxNumber: billing.taxNumber }
            : null
    );
    const depositError = depositDraftError(depositDraft, vat.total);
    const deposit = depositError ? null : fromDepositDraft(depositDraft);

    useEffect(() => {
        if (!open || editQuote || !initialCustomer) return;
        setCustomerId(initialCustomer.id);
        setCustomerName(initialCustomer.name);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, initialCustomer?.id]);

    useEffect(() => {
        if (!open || !editQuote) return;
        setCustomerId(editQuote.customerId);
        setCustomerName(editQuote.customerName);
        setValidUntil(editQuote.validUntil ? format(new Date(editQuote.validUntil), "yyyy-MM-dd") : "");
        setTemplateId(editQuote.template?.id ?? "");
        setDiscountDraft(toDraft(editQuote.discount));
        setDepositDraft(toDepositDraft(editQuote.deposit));
        const items = Array.isArray(editQuote.items) ? (editQuote.items as any[]) : [];
        setLines(
            items.map((i) => ({
                name: String(i?.name ?? ""),
                quantity: Number(i?.quantity) > 0 ? Number(i.quantity) : 1,
                unitPrice: Number(i?.unitPrice ?? 0),
                type: ["SERVICE", "MATERIAL", "LABOR"].includes(String(i?.type ?? "").toUpperCase())
                    ? String(i.type).toUpperCase()
                    : "SERVICE",
                priceBookItemId: i?.priceBookItemId ?? undefined,
            }))
        );
        setError(null);
        // Prefill once per opening; re-running on every parent render would wipe edits.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, editQuote?.id]);

    const reset = () => {
        setCustomerId("");
        setCustomerName("");
        setCustomerSearch("");
        setValidUntil(null);
        setTemplateId("");
        setLines([]);
        setDiscountDraft(NO_DISCOUNT);
        setDepositDraft(NO_DEPOSIT);
        setPbSearch("");
        setError(null);
    };

    const addPbItem = (item: PriceBookItem) => {
        setLines((prev) => {
            const existing = prev.findIndex((l) => l.priceBookItemId === item.id);
            if (existing >= 0) {
                const next = [...prev];
                next[existing] = { ...next[existing], quantity: next[existing].quantity + 1 };
                return next;
            }
            return [
                ...prev,
                {
                    name: item.name,
                    quantity: 1,
                    unitPrice: Number(item.unitPrice),
                    type: item.type ?? "SERVICE",
                    priceBookItemId: item.id,
                },
            ];
        });
        setPbSearch("");
    };

    const addBlank = () =>
        setLines((prev) => [...prev, { name: "", quantity: 1, unitPrice: 0, type: "SERVICE" }]);

    const updateLine = (idx: number, field: keyof Line, value: string | number) =>
        setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, [field]: value } : l)));

    const removeLine = (idx: number) => setLines((prev) => prev.filter((_, i) => i !== idx));

    const requestKeys = useRef(createRequestKeys());
    // isPending only updates on the next render, too late for the second half of a double click.
    const submitting = useRef(false);
    const create = useMutation({
        mutationFn: () => {
            const items = lines.map((l) => ({
                name: l.name,
                quantity: l.quantity,
                unitPrice: l.unitPrice,
                total: l.quantity * l.unitPrice,
                type: l.type,
                priceBookItemId: l.priceBookItemId ?? null,
            }));
            if (editQuote) {
                return api
                    .patch(`/finance/estimates/${editQuote.id}`, {
                        items,
                        discount,
                        deposit,
                        validUntil: validUntil ? new Date(`${validUntil}T00:00:00`).toISOString() : null,
                        templateId: templateId || null,
                    })
                    .then((r) => r.data.data.estimate);
            }
            const body = {
                    customerId,
                    items,
                    total: subtotal,
                    discount,
                    deposit,
                    // Left out, the server uses the company's default; null is a date the office cleared.
                    validUntil: validUntil || (chosenValidUntil === null ? undefined : null),
                    templateId: templateId || undefined,
            };
            return api
                .post("/finance/estimates", body, { headers: { "Idempotency-Key": requestKeys.current.keyFor(body) } })
                .then((r) => r.data.data.estimate);
        },
        onSettled: () => {
            submitting.current = false;
        },
        onSuccess: (estimate) => {
            requestKeys.current.done();
            onCreated(estimate.id);
            reset();
            onOpenChange(false);
        },
        onError: (e: any) => {
            setError(apiMessage(e, editQuote ? "Could not save the quote" : "Could not create quote"));
        },
    });

    const canSubmit = customerId && lines.length > 0 && lines.every((l) => l.name.trim()) && !discountError && !depositError;

    return (
        <Dialog
            open={open}
            onOpenChange={(v) => {
                if (!v) reset();
                onOpenChange(v);
            }}
        >
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{editQuote ? "Edit quote" : "New quote"}</DialogTitle>
                    <DialogDescription>
                        {editQuote
                            ? editQuote.status === "SENT"
                                ? "Saving moves this quote back to draft. Re-send it so the customer sees the new prices."
                                : "Change the lines and validity. Totals and VAT are recalculated."
                            : "Pick a customer and add line items from your price book."}
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                    {/* Customer picker */}
                    <div className="space-y-1.5">
                        <Label>Customer *</Label>
                        {customerId ? (
                            <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">
                                <span className="font-medium">{customerName}</span>
                                {!editQuote && (
                                <button
                                    type="button"
                                    className="text-xs text-muted-foreground hover:text-foreground"
                                    onClick={() => {
                                        setCustomerId("");
                                        setCustomerName("");
                                    }}
                                >
                                    Change
                                </button>
                                )}
                            </div>
                        ) : (
                            <div>
                                <div className="relative">
                                    <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                                    <Input
                                        className="pl-9"
                                        placeholder="Search customers…"
                                        value={customerSearch}
                                        onChange={(e) => setCustomerSearch(e.target.value)}
                                    />
                                </div>
                                {(customers ?? []).length > 0 && (
                                    <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-border divide-y divide-border/60">
                                        {(customers as Customer[]).map((c) => (
                                            <button
                                                key={c.id}
                                                type="button"
                                                className="flex w-full items-center px-3 py-2 text-left text-sm hover:bg-slate-50"
                                                onClick={() => {
                                                    setCustomerId(c.id);
                                                    setCustomerName(c.name);
                                                }}
                                            >
                                                {c.name}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Price book picker */}
                    <div className="space-y-1.5">
                        <Label>Add from price book</Label>
                        <div className="relative">
                            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <Input
                                className="pl-9"
                                placeholder="Search items…"
                                value={pbSearch}
                                onChange={(e) => setPbSearch(e.target.value)}
                            />
                        </div>
                        {pbSearch && (
                            <div className="max-h-40 overflow-y-auto rounded-lg border border-border divide-y divide-border/60">
                                {filteredPb.length === 0 ? (
                                    <div className="px-3 py-2 text-sm text-muted-foreground">No matches</div>
                                ) : (
                                    filteredPb.map((item) => (
                                        <button
                                            key={item.id}
                                            type="button"
                                            className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50"
                                            onClick={() => addPbItem(item)}
                                        >
                                            <span className="truncate">{item.name}</span>
                                            <span className="text-muted-foreground shrink-0 ml-2">
                                                {formatZAR(Number(item.unitPrice))}
                                            </span>
                                        </button>
                                    ))
                                )}
                            </div>
                        )}
                    </div>

                    {/* Line items */}
                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <Label>Line items</Label>
                            <Button type="button" variant="ghost" size="sm" className="text-xs" onClick={addBlank}>
                                <Plus className="mr-1 h-3 w-3" /> Custom item
                            </Button>
                        </div>
                        {lines.length === 0 ? (
                            <div className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">
                                No items yet. Add from the price book or a custom line.
                            </div>
                        ) : (
                            <div className="space-y-2">
                                {lines.map((l, idx) => (
                                    <div key={idx} className="grid grid-cols-12 gap-2 items-center border-b border-border/60 pb-2 sm:border-0 sm:pb-0">
                                        <Input
                                            className="col-span-12 sm:col-span-5"
                                            aria-label="Item name"
                                            placeholder="Item name"
                                            value={l.name}
                                            onChange={(e) => updateLine(idx, "name", e.target.value)}
                                        />
                                        <Input
                                            className="col-span-2 px-2 sm:px-3"
                                            aria-label="Quantity"
                                            type="number"
                                            min={0}
                                            value={l.quantity}
                                            onChange={(e) => updateLine(idx, "quantity", Number(e.target.value))}
                                        />
                                        <Input
                                            className="col-span-4 sm:col-span-2"
                                            aria-label="Unit price"
                                            type="number"
                                            min={0}
                                            value={l.unitPrice}
                                            onChange={(e) => updateLine(idx, "unitPrice", Number(e.target.value))}
                                        />
                                        <div className="col-span-4 whitespace-nowrap text-right text-xs tabular-nums sm:col-span-2 text-muted-foreground">
                                            {formatZAR(l.quantity * l.unitPrice)}
                                        </div>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            aria-label="Remove line"
                                            className="col-span-2 h-8 w-8 justify-self-end text-destructive sm:col-span-1"
                                            onClick={() => removeLine(idx)}
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <DiscountFields idPrefix="quote" draft={discountDraft} onChange={setDiscountDraft} subtotal={subtotal} />
                    {!editQuote?.extraWork && (
                        <DepositFields idPrefix="quote" draft={depositDraft} onChange={setDepositDraft} total={vat.total} />
                    )}

                    <div className="space-y-1.5">
                        <Label htmlFor="quote-job-type">Job type</Label>
                        <JobTypeSelect
                            id="quote-job-type"
                            value={templateId}
                            onChange={setTemplateId}
                            current={editQuote?.template}
                            emptyLabel="Choose when converting to a job"
                        />
                        <p className="text-[11px] text-muted-foreground">
                            The job made from this quote gets this type, with its checklist and required forms (such as a CoC).
                        </p>
                    </div>

                    <div className="grid gap-3 items-end sm:grid-cols-2">
                        <div className="space-y-1.5">
                            <Label htmlFor="valid-until">Valid until</Label>
                            <Input
                                id="valid-until"
                                type="date"
                                value={validUntil}
                                onChange={(e) => setValidUntil(e.target.value)}
                            />
                            <p className="text-[11px] text-muted-foreground pt-0.5">
                                {validUntil ? "Clear the date for a quote that doesn't expire." : "No date: this quote doesn't expire."}{" "}
                                Price-book prices are excl. VAT.
                            </p>
                        </div>
                        <div className="space-y-1 text-right text-sm">
                            <div className="flex items-center justify-between gap-6">
                                <span className="text-muted-foreground">Subtotal (excl. VAT)</span>
                                <span className="font-medium tabular-nums">{formatZAR(subtotal)}</span>
                            </div>
                            {discount && (
                                <div className="flex items-center justify-between gap-6">
                                    <span className="min-w-0 break-words text-left text-muted-foreground">{termsText(discount)}</span>
                                    <span className="shrink-0 font-medium tabular-nums">-{formatZAR(discountOn(subtotal, discount))}</span>
                                </div>
                            )}
                            {vat.vatRegistered && (
                                <div className="flex items-center justify-between gap-6">
                                    <span className="text-muted-foreground">
                                        {vat.taxLabel ?? "VAT"} @ {vat.taxRate}%
                                    </span>
                                    <span className="font-medium tabular-nums">{formatZAR(vat.tax)}</span>
                                </div>
                            )}
                            <div className="flex items-center justify-between gap-6 border-t border-border pt-1 mt-1">
                                <span className="text-xs text-muted-foreground">Total{vat.vatRegistered ? " (incl. VAT)" : ""}</span>
                                <span className="text-xl font-bold tabular-nums">{formatZAR(vat.total)}</span>
                            </div>
                            {deposit && (
                                <div className="flex items-center justify-between gap-6">
                                    <span className="text-muted-foreground">
                                        Deposit{deposit.type === "PERCENT" ? ` (${deposit.value}%)` : ""}
                                    </span>
                                    <span className="font-medium tabular-nums">{formatZAR(depositOn(vat.total, deposit))}</span>
                                </div>
                            )}
                        </div>
                    </div>

                    {error && <p className="text-sm text-rose-600">{error}</p>}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                    <Button variant="outline" onClick={() => onOpenChange(false)}>
                        Cancel
                    </Button>
                    <Button disabled={!canSubmit || create.isPending} onClick={() => {
                        if (submitting.current) return;
                        submitting.current = true;
                        create.mutate();
                    }}>
                        {create.isPending ? (
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                            <Check className="mr-2 h-4 w-4" />
                        )}
                        {editQuote ? "Save quote" : "Create quote"}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
