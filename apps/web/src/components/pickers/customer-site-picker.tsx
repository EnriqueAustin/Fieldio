"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, MapPin, Search, X } from "lucide-react";
import api from "../../lib/api";

interface CustomerHit {
    id: string;
    name: string;
    email?: string | null;
    phone?: string | null;
}

interface Site {
    id: string;
    addressLine1: string;
    city: string;
}

export interface CustomerSiteValue {
    customerId: string;
    customerName: string;
    propertyId: string;
}

/**
 * Pick a customer (server-side search, so it works past the first 100) and then
 * one of their sites. A single-site customer gets that site selected for them.
 */
export function CustomerSitePicker({
    value,
    onChange,
}: {
    value: CustomerSiteValue | null;
    onChange: (next: CustomerSiteValue | null) => void;
}) {
    const [query, setQuery] = useState("");
    const [debounced, setDebounced] = useState("");
    const [customer, setCustomer] = useState<CustomerHit | null>(
        value ? { id: value.customerId, name: value.customerName } : null
    );

    useEffect(() => {
        const t = setTimeout(() => setDebounced(query.trim()), 250);
        return () => clearTimeout(t);
    }, [query]);

    const search = useQuery<CustomerHit[]>({
        queryKey: ["customer-search", debounced],
        queryFn: () =>
            api.get("/customers", { params: { search: debounced, limit: 8 } }).then((r) => r.data?.data?.items ?? []),
        enabled: !customer && debounced.length >= 2,
    });

    const sites = useQuery<Site[]>({
        queryKey: ["customer-sites", customer?.id],
        queryFn: () => api.get(`/customers/${customer!.id}`).then((r) => r.data.data.customer.properties ?? []),
        enabled: !!customer,
    });

    // One site: choose it automatically.
    useEffect(() => {
        if (!customer || !sites.data) return;
        if (sites.data.length === 1 && value?.propertyId !== sites.data[0].id) {
            onChange({ customerId: customer.id, customerName: customer.name, propertyId: sites.data[0].id });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [customer, sites.data]);

    if (!customer) {
        return (
            <div className="space-y-1.5">
                <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search customers by name, phone or email"
                        aria-label="Search customers"
                        className="h-10 w-full rounded-md border border-input bg-background pl-8 pr-3 text-sm"
                    />
                    {search.isFetching && (
                        <Loader2 className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                    )}
                </div>
                {debounced.length >= 2 && (
                    <ul className="max-h-48 overflow-y-auto rounded-md border bg-background">
                        {(search.data ?? []).length === 0 && !search.isFetching ? (
                            <li className="px-3 py-2 text-sm text-muted-foreground">No customers match.</li>
                        ) : (
                            (search.data ?? []).map((c) => (
                                <li key={c.id}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setCustomer(c);
                                            onChange(null);
                                        }}
                                        className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                                    >
                                        <span className="font-medium">{c.name}</span>
                                        {(c.phone || c.email) && (
                                            <span className="ml-2 text-xs text-muted-foreground">{c.phone ?? c.email}</span>
                                        )}
                                    </button>
                                </li>
                            ))
                        )}
                    </ul>
                )}
            </div>
        );
    }

    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between rounded-md border bg-slate-50 px-3 py-2 text-sm">
                <span className="font-medium">{customer.name}</span>
                <button
                    type="button"
                    aria-label="Change customer"
                    onClick={() => {
                        setCustomer(null);
                        setQuery("");
                        onChange(null);
                    }}
                    className="rounded p-1 text-muted-foreground hover:bg-slate-200"
                >
                    <X className="h-4 w-4" />
                </button>
            </div>
            {sites.isLoading ? (
                <p className="text-xs text-muted-foreground">Loading sites…</p>
            ) : (sites.data ?? []).length === 0 ? (
                <p className="text-xs text-amber-700">This customer has no site yet. Add one on their customer page first.</p>
            ) : (
                <label className="flex items-center gap-2">
                    <MapPin className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <select
                        aria-label="Site"
                        value={value?.propertyId ?? ""}
                        onChange={(e) =>
                            onChange(
                                e.target.value
                                    ? { customerId: customer.id, customerName: customer.name, propertyId: e.target.value }
                                    : null
                            )
                        }
                        className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                    >
                        <option value="">Choose a site…</option>
                        {(sites.data ?? []).map((s) => (
                            <option key={s.id} value={s.id}>
                                {s.addressLine1}, {s.city}
                            </option>
                        ))}
                    </select>
                </label>
            )}
        </div>
    );
}
