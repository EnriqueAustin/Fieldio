"use client";

import type { Dispatch, SetStateAction } from "react";
import { Lock, Package, Plus, Search, Trash2, Wrench } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../ui/card";
import { Button } from "../../ui/button";
import type { JobLineItem, PriceBookItem, TechnicianJob } from "./types";
import { NumberInput } from "../../../components/ui/number-input";
import { LineQuantity } from "./line-quantity";

interface NewLineItemDraft {
    name: string;
    quantity: number;
    type: string;
    priceBookItemId: string;
}

interface LineItemsCardProps {
    job: TechnicianJob;
    pbSearch: string;
    setPbSearch: Dispatch<SetStateAction<string>>;
    newItem: NewLineItemDraft;
    setNewItem: Dispatch<SetStateAction<NewLineItemDraft>>;
    filteredPB: PriceBookItem[];
    onSelectPBItem: (item: PriceBookItem) => void;
    onAddLineItem: () => void;
    onRemoveLineItem: (itemId: string) => void;
    onSetQuantity: (itemId: string, quantity: number) => void;
}

export function LineItemsCard({
    job,
    pbSearch,
    setPbSearch,
    newItem,
    setNewItem,
    filteredPB,
    onSelectPBItem,
    onAddLineItem,
    onRemoveLineItem,
    onSetQuantity,
}: LineItemsCardProps) {
    const locked = Boolean(job.lineItemsLocked);
    const canSetQuantity = (item: JobLineItem) => !locked && (item.type === "LABOR" || item.type === "MATERIAL");
    return (
        <Card>
            <CardHeader>
                <CardTitle>Line Items</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                {locked && (
                    <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                        <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        This job has been invoiced, so its items are locked. Ask the office if something needs changing.
                    </p>
                )}
                {!locked && (
                <div className="rounded-xl border p-4 space-y-3">
                    <div className="grid grid-cols-[1fr,84px] gap-2">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                            <input
                                placeholder="Search price book (parts, services)…"
                                value={pbSearch}
                                onChange={(e) => setPbSearch(e.target.value)}
                                className="w-full rounded-lg border border-border bg-background pl-9 pr-3 h-11 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                            />
                        </div>
                        <NumberInput
                            aria-label="Quantity to add"
                            placeholder="Qty"
                            min="0"
                            value={newItem.quantity || ""}
                            onChange={(e) => setNewItem({ ...newItem, quantity: Number(e.target.value) })}
                            onFocus={(e) => e.target.select()}
                            className="w-full rounded-lg border border-border bg-background px-2 h-11 text-center text-base font-semibold focus:outline-none focus:ring-2 focus:ring-ring"
                        />
                    </div>
                    {filteredPB.length > 0 && (
                        <div className="max-h-52 overflow-y-auto rounded-lg border divide-y">
                            {filteredPB.slice(0, 6).map((item) => (
                                <button
                                    key={item.id}
                                    onClick={() => onSelectPBItem(item)}
                                    className="w-full flex items-center justify-between gap-2 px-3 min-h-[44px] py-2 text-left hover:bg-slate-50 text-sm"
                                >
                                    <div className="flex items-center gap-2 min-w-0">
                                        {item.type === "MATERIAL" ? <Package className="h-4 w-4 text-slate-400 shrink-0" /> : <Wrench className="h-4 w-4 text-slate-400 shrink-0" />}
                                        <span className="font-medium truncate">{item.name}</span>
                                    </div>
                                    <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                                        {item.sku}
                                        <span className="font-semibold text-primary">Add {newItem.quantity > 0 ? newItem.quantity : 1}</span>
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}

                    <div className="grid grid-cols-[1fr,auto] gap-2 items-end">
                        <div className="space-y-1">
                            <label className="text-xs font-medium" htmlFor="new-line-item">Not in the price book? Type it</label>
                            <input
                                id="new-line-item"
                                placeholder="Name"
                                value={newItem.name}
                                onChange={(e) => setNewItem({ ...newItem, name: e.target.value, priceBookItemId: "" })}
                                className="w-full rounded-lg border border-border px-3 h-11 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                            />
                        </div>
                        <Button
                            onClick={onAddLineItem}
                            disabled={!newItem.name || !(newItem.quantity > 0)}
                            className="h-11 w-11 shrink-0"
                            aria-label="Add line item"
                        >
                            <Plus className="h-5 w-5" />
                        </Button>
                    </div>
                </div>
                )}

                {/* Current line items */}
                {(!job.lineItems || job.lineItems.length === 0) ? (
                    <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground text-center">
                        No items added yet. Search the price book or add manually above.
                    </div>
                ) : (
                    <div className="space-y-2">
                        {job.lineItems.map((item) => (
                            <div key={item.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 rounded-xl border p-3">
                                <div className="flex min-w-[10rem] flex-1 items-center gap-3">
                                    {item.type === "MATERIAL" ? <Package className="h-4 w-4 text-slate-400 shrink-0" /> : <Wrench className="h-4 w-4 text-slate-400 shrink-0" />}
                                    <div className="min-w-0">
                                        <div className="font-medium text-sm leading-snug break-words">{item.name}</div>
                                        {(!canSetQuantity(item) || item.pending) && (
                                            <div className="text-xs text-muted-foreground">
                                                {[!canSetQuantity(item) && `Qty: ${item.quantity}`, item.pending && "Waiting to send"]
                                                    .filter(Boolean)
                                                    .join(" · ")}
                                            </div>
                                        )}
                                    </div>
                                </div>
                                {!locked && (
                                    <div className="ml-auto flex shrink-0 items-center gap-1">
                                        {canSetQuantity(item) && (
                                            <LineQuantity item={item} onChange={(quantity) => onSetQuantity(item.id, quantity)} />
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => onRemoveLineItem(item.id)}
                                            aria-label={`Remove ${item.name}`}
                                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50 hover:text-rose-600 active:scale-95 transition"
                                        >
                                            <Trash2 className="h-5 w-5" />
                                        </button>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
