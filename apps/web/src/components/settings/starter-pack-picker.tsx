"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import api from "../../lib/api";
import { ONLINE_ONLY_MUTATION } from "../../lib/offline-mutations";
import { Button } from "../ui/button";
import { toast } from "../ui/use-toast";

interface StarterPack {
    trade: "plumbing" | "electrical";
    name: string;
    jobTypes: { name: string; requiresCoc: boolean }[];
    priceBookCount: number;
    applied: boolean;
}

interface ApplyResult {
    jobTypesAdded: number;
    priceItemsAdded: number;
}

/** Lets the owner fill an empty account with a trade's job types, CoC form, price book and messages. */
export function StarterPackPicker() {
    const queryClient = useQueryClient();
    const { data: packs } = useQuery<StarterPack[]>({
        queryKey: ["starter-packs"],
        queryFn: () => api.get("/starter-packs").then((r) => r.data.data.packs),
    });

    const apply = useMutation({
        ...ONLINE_ONLY_MUTATION,
        mutationFn: (pack: StarterPack) =>
            api.post(`/starter-packs/${pack.trade}/apply`).then((r) => r.data.data as ApplyResult),
        onSuccess: (result, pack) => {
            toast({
                title: `${pack.name} pack added`,
                description: `${result.jobTypesAdded} job types and ${result.priceItemsAdded} price book items. The prices are only a guide: set your own before you quote.`,
            });
            for (const key of ["starter-packs", "job-templates", "getting-started", "price-book", "company-settings"]) {
                void queryClient.invalidateQueries({ queryKey: [key] });
            }
        },
        onError: (e: any) =>
            toast({
                title: "Could not add the starter pack",
                description: e?.response?.data?.message ?? "Try again.",
                variant: "destructive",
            }),
    });

    if (!packs) return null;

    return (
        <div>
            <div className="grid gap-3 sm:grid-cols-2">
                {packs.map((pack) => {
                    const coc = pack.jobTypes.filter((t) => t.requiresCoc).length;
                    const adding = apply.isPending && apply.variables?.trade === pack.trade;
                    return (
                        <div key={pack.trade} className="flex flex-col rounded-lg border border-border p-4">
                            <h3 className="font-medium">{pack.name}</h3>
                            <p className="mt-1 flex-1 text-sm text-muted-foreground">
                                {pack.jobTypes.length} job types ({coc} can&apos;t be completed without a CoC),{" "}
                                {pack.priceBookCount} price book items and customer messages.
                            </p>
                            {pack.applied ? (
                                <p className="mt-3 flex h-10 items-center gap-2 text-sm font-medium text-emerald-700">
                                    <Check className="h-4 w-4" /> Added
                                </p>
                            ) : (
                                <Button
                                    variant="outline"
                                    className="mt-3 self-start"
                                    disabled={apply.isPending}
                                    onClick={() => apply.mutate(pack)}
                                >
                                    {adding && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                    {adding ? "Adding…" : `Add ${pack.name.toLowerCase()} pack`}
                                </Button>
                            )}
                        </div>
                    );
                })}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
                The prices are only a guide, excluding VAT.{" "}
                <Link href="/settings/price-book" className="underline">
                    Set your own prices
                </Link>{" "}
                before you quote. Nothing you already set up is changed.
            </p>
        </div>
    );
}
