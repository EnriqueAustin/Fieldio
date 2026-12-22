"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Percent, Trash2 } from "lucide-react";
import api from "../../lib/api";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { toast } from "../ui/use-toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { formatZAR } from "../../lib/utils";

export interface MarkupRule {
  id: string;
  category: string;
  markupType: "PERCENTAGE" | "FLAT";
  markupValue: number;
  active: boolean;
}

/** Sell price from cost under a rule, rounded to cents. Mirrors the API's priceFromCost. */
export function priceFromRule(
  cost: number,
  rule: Pick<MarkupRule, "markupType" | "markupValue">,
): number {
  const price =
    rule.markupType === "FLAT"
      ? cost + rule.markupValue
      : cost * (1 + rule.markupValue / 100);
  return Math.round(price * 100) / 100;
}

export const ruleLabel = (r: Pick<MarkupRule, "markupType" | "markupValue">) =>
  r.markupType === "FLAT" ? `+ ${formatZAR(r.markupValue)}` : `+ ${r.markupValue}%`;

interface Props {
  rules: MarkupRule[];
  categories: string[];
  canEdit: boolean;
}

/** Per-category markup on cost, used to price items consistently. */
export function MarkupRulesCard({ rules, categories, canEdit }: Props) {
  const qc = useQueryClient();
  const [category, setCategory] = useState("");
  const [value, setValue] = useState("");
  const [applyTarget, setApplyTarget] = useState<MarkupRule | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["markup-rules"] });

  const save = useMutation({
    mutationFn: () =>
      api.post("/markup-rules", {
        category: category.trim(),
        markupType: "PERCENTAGE",
        markupValue: Number(value),
      }),
    onSuccess: () => {
      setCategory("");
      setValue("");
      refresh();
    },
    onError: (e: any) =>
      toast({
        title: e?.response?.data?.message || "Couldn't save the rule",
        variant: "destructive",
      }),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/markup-rules/${id}`),
    onSuccess: refresh,
  });

  const apply = useMutation({
    mutationFn: (id: string) =>
      api
        .post(`/markup-rules/${id}/apply`)
        .then((r) => r.data.data.updated as number),
    onSuccess: (n) => {
      toast({ title: `Repriced ${n} ${n === 1 ? "item" : "items"}` });
      setApplyTarget(null);
      qc.invalidateQueries({ queryKey: ["price-book"] });
    },
    onError: () =>
      toast({ title: "Couldn't apply the markup", variant: "destructive" }),
  });

  const unruled = categories.filter(
    (c) => !rules.some((r) => r.category === c),
  );
  const valid =
    category.trim() &&
    value.trim() !== "" &&
    Number(value) >= 0 &&
    Number(value) <= 1000;

  return (
    <div className="surface-card p-4">
      <div className="flex items-start gap-3">
        <div className="icon-tile bg-slate-100 text-slate-600">
          <Percent className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Markup rules</p>
          <p className="text-xs text-muted-foreground">
            Markup on cost per category. New items get a suggested price, and
            you can reprice a whole category.
          </p>
        </div>
      </div>

      {rules.length > 0 && (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {rules.map((r) => (
            <li
              key={r.id}
              className="flex items-center gap-2 rounded-lg border border-border/70 py-1 pl-3 pr-1 text-sm"
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                {r.category}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {ruleLabel(r)}
              </span>
              {canEdit && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setApplyTarget(r)}
                  >
                    Apply
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove the ${r.category} rule`}
                    onClick={() => remove.mutate(r.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <form
          className="mt-3 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) save.mutate();
          }}
        >
          <Input
            className="h-9 w-44"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Category"
            list="markup-categories"
            aria-label="Category"
          />
          <datalist id="markup-categories">
            {unruled.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <div className="relative">
            <Input
              className="h-9 w-24 pr-7"
              type="number"
              min="0"
              step="1"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="35"
              aria-label="Markup percent"
            />
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
              %
            </span>
          </div>
          <Button type="submit" size="sm" disabled={!valid || save.isPending}>
            {save.isPending ? "Saving…" : "Save rule"}
          </Button>
        </form>
      )}
      {!canEdit && rules.length === 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          No rules yet. An admin can add them.
        </p>
      )}

      <Dialog
        open={!!applyTarget}
        onOpenChange={(o) => !o && setApplyTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reprice {applyTarget?.category}?</DialogTitle>
            <DialogDescription>
              Every active {applyTarget?.category} item with a cost gets its
              price set to cost {applyTarget ? ruleLabel(applyTarget) : ""}.
              Items with no cost are left alone. Quotes and invoices already
              sent keep their prices.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setApplyTarget(null)}>
              Cancel
            </Button>
            <Button
              disabled={apply.isPending}
              onClick={() => applyTarget && apply.mutate(applyTarget.id)}
            >
              {apply.isPending ? "Repricing…" : "Reprice items"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
