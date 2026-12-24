"use client";

import { useState, type ReactNode } from "react";
import { Pencil, Trash2 } from "lucide-react";
import api from "@/lib/api";
import { apiMessage, formatZAR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/use-toast";

export interface JobLine {
    id: string;
    name: string;
    quantity: number;
    unitPrice: string;
    total: string;
    type: string;
    needsPricing?: boolean;
}

interface Props {
    jobId: string;
    item: JobLine;
    icon: ReactNode;
    /** The office can change and remove lines; false once the job is invoiced or the account is read-only. */
    editable: boolean;
    onChanged: () => void;
}

export function JobLineItemRow({ jobId, item, icon, editable, onChanged }: Props) {
    const [editing, setEditing] = useState(false);
    const [quantity, setQuantity] = useState(String(item.quantity));
    const [unitPrice, setUnitPrice] = useState(String(Number(item.unitPrice)));
    const [saving, setSaving] = useState(false);

    const startEditing = () => {
        setQuantity(String(item.quantity));
        setUnitPrice(item.needsPricing ? "" : String(Number(item.unitPrice)));
        setEditing(true);
    };

    const quantityValue = Number(quantity);
    const priceValue = Number(unitPrice);
    const valid = quantity !== "" && unitPrice !== "" && quantityValue > 0 && Number.isFinite(priceValue) && priceValue >= 0;

    const save = async () => {
        if (!valid) return;
        setSaving(true);
        try {
            await api.patch(`/jobs/${jobId}/line-items/${item.id}`, { quantity: quantityValue, unitPrice: priceValue });
            setEditing(false);
            onChanged();
        } catch (err) {
            toast({ title: "Line not saved", description: apiMessage(err, "Please try again."), variant: "destructive" });
        } finally {
            setSaving(false);
        }
    };

    const remove = async () => {
        if (!confirm("Remove this line item?")) return;
        try {
            await api.delete(`/jobs/${jobId}/line-items/${item.id}`);
            onChanged();
        } catch (err) {
            toast({ title: "Line not removed", description: apiMessage(err, "Please try again."), variant: "destructive" });
        }
    };

    return (
        <div className="rounded-lg p-3 hover:bg-slate-50">
            <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="icon-tile h-9 w-9 shrink-0 bg-slate-100 text-slate-600">{icon}</div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2">
                            <span className="font-medium text-sm truncate">{item.name}</span>
                            {item.needsPricing && (
                                <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                                    Needs price
                                </span>
                            )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                            {item.quantity} × {formatZAR(item.unitPrice)} · {item.type.toLowerCase()}
                        </div>
                    </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    <div className="mr-1 font-medium text-sm">{formatZAR(item.total)}</div>
                    {editable && !editing && (
                        <Button
                            type="button"
                            variant={item.needsPricing ? "default" : "ghost"}
                            size="icon"
                            className="h-9 w-9"
                            onClick={startEditing}
                            aria-label={item.needsPricing ? `Set the price of ${item.name}` : `Edit ${item.name}`}
                        >
                            <Pencil className="h-4 w-4" />
                        </Button>
                    )}
                    {editable && (
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9 text-rose-500 hover:text-rose-600"
                            onClick={remove}
                            aria-label={`Remove ${item.name}`}
                        >
                            <Trash2 className="h-4 w-4" />
                        </Button>
                    )}
                </div>
            </div>
            {editable && editing && (
                <form
                    className="mt-3 flex flex-wrap items-end gap-3"
                    onSubmit={(e) => {
                        e.preventDefault();
                        void save();
                    }}
                >
                    <div className="w-24 space-y-1">
                        <Label htmlFor={`qty-${item.id}`} className="text-xs">Quantity</Label>
                        <Input
                            id={`qty-${item.id}`}
                            type="number"
                            value={quantity}
                            onChange={(e) => setQuantity(e.target.value)}
                        />
                    </div>
                    <div className="w-32 space-y-1">
                        <Label htmlFor={`price-${item.id}`} className="text-xs">Unit price (R)</Label>
                        <Input
                            id={`price-${item.id}`}
                            type="number"
                            value={unitPrice}
                            placeholder="0,00"
                            onChange={(e) => setUnitPrice(e.target.value)}
                        />
                    </div>
                    <div className="flex gap-2">
                        <Button type="submit" size="sm" className="h-10" disabled={!valid || saving}>
                            {saving ? "Saving…" : "Save"}
                        </Button>
                        <Button type="button" variant="outline" size="sm" className="h-10" onClick={() => setEditing(false)} disabled={saving}>
                            Cancel
                        </Button>
                    </div>
                </form>
            )}
        </div>
    );
}
