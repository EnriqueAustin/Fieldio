"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cn, displayName, formatZAR, initialOf } from "../../lib/utils";
import { LogOut, Search, ChevronsUpDown, Zap, Briefcase, FileText, User as UserIcon, Loader2, Menu } from "lucide-react";
import { useAuthStore } from "../../store/auth";
import api from "../../lib/api";
import { unsubscribeFromPush } from "../../lib/push";
import { Avatar, AvatarFallback } from "../ui/avatar";
import { MobileNav } from "./mobile-nav";
import { AccountSheet } from "./account-sheet";
import { NotificationBell } from "../notifications/notification-bell";
import { CallerIdPopup } from "../notifications/caller-id-popup";
import { filterNavGroups, getNavGroupsForRole } from "../../lib/nav-config";
import { useCompanySettings } from "../dashboard/technician/use-company-settings";
import { OfficeUnsentBanner } from "../offline/office-unsent-banner";
import { OfflineBanner } from "../offline/offline-banner";
import { InstallPrompt } from "../offline/install-prompt";
import { TemporaryPasswordBanner } from "../auth/temporary-password-banner";
import { PlanBanner } from "../plan/plan-banner";
import { useCompanyPlan } from "../../lib/use-company-plan";
import { NavProgress } from "./nav-progress";
import { ViewSwitch } from "./view-switch";
import { markNavPending, useNavPending } from "../../store/nav-pending";
import { useQueryClient } from "@tanstack/react-query";
import { PERSIST_KEY, savedFieldActions, unsyncedFieldActions } from "../../app/(app)/providers";
import { clearDeviceDataForUser, countPendingPhotos } from "../../lib/offline-db";
import { toast } from "../ui/use-toast";
import { homeJobPath } from "../../lib/home-path";

interface SearchResults {
    customers: Array<{ id: string; name: string; email: string | null; phone: string | null }>;
    jobs: Array<{ id: string; title: string; status: string; customer: { name: string } | null }>;
    invoices: Array<{ id: string; invoiceNumber: string | null; status: string; total: string }>;
}

const EMPTY_RESULTS: SearchResults = { customers: [], jobs: [], invoices: [] };

/** Debounced global quick-search wired to GET /search. Replaces the old
 *  decorative topbar input — keyboard-and-click navigable to records. */
function GlobalSearch({ isTechnician = false }: { isTechnician?: boolean }) {
    const router = useRouter();
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<SearchResults>(EMPTY_RESULTS);
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const containerRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const term = query.trim();
        if (term.length < 2) {
            setResults(EMPTY_RESULTS);
            setLoading(false);
            return;
        }
        setLoading(true);
        const handle = setTimeout(() => {
            api.get(`/search?q=${encodeURIComponent(term)}`)
                .then((res) => setResults(res.data?.data ?? EMPTY_RESULTS))
                .catch(() => setResults(EMPTY_RESULTS))
                .finally(() => setLoading(false));
        }, 250);
        return () => clearTimeout(handle);
    }, [query]);

    useEffect(() => {
        const onClick = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener("mousedown", onClick);
        return () => document.removeEventListener("mousedown", onClick);
    }, []);

    const go = (href: string) => {
        setOpen(false);
        setQuery("");
        router.push(href);
    };

    const total = results.customers.length + results.jobs.length + results.invoices.length;
    const showPanel = open && query.trim().length >= 2;

    return (
        <div ref={containerRef} className="relative w-full">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
                type="search"
                value={query}
                onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
                onFocus={() => setOpen(true)}
                placeholder={isTechnician ? "Search jobs, customers…" : "Search jobs, customers, invoices…"}
                className="w-full rounded-lg border border-border bg-background/60 pl-9 pr-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]"
            />
            {showPanel && (
                <div className="absolute left-0 right-0 top-full mt-2 max-h-[60vh] overflow-y-auto rounded-xl border border-border bg-white shadow-lg z-50">
                    {loading && total === 0 ? (
                        <div className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" /> Searching…
                        </div>
                    ) : total === 0 ? (
                        <div className="px-4 py-6 text-sm text-muted-foreground text-center">No matches for “{query.trim()}”</div>
                    ) : (
                        <div className="py-2">
                            {results.customers.length > 0 && (
                                <div>
                                    <div className="px-4 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Customers</div>
                                    {results.customers.map((c) => (
                                        <button key={c.id} onClick={() => go(`/customers/${c.id}`)} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50">
                                            <UserIcon className="h-4 w-4 text-slate-400 shrink-0" />
                                            <div className="min-w-0">
                                                <div className="text-sm font-medium truncate">{c.name}</div>
                                                <div className="text-xs text-muted-foreground truncate">{c.email || c.phone || ""}</div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                            {results.jobs.length > 0 && (
                                <div>
                                    <div className="px-4 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Jobs</div>
                                    {results.jobs.map((j) => (
                                        <button key={j.id} onClick={() => go(isTechnician ? homeJobPath(j.id) : `/jobs/${j.id}`)} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50">
                                            <Briefcase className="h-4 w-4 text-slate-400 shrink-0" />
                                            <div className="min-w-0">
                                                <div className="text-sm font-medium truncate">{j.title}</div>
                                                <div className="text-xs text-muted-foreground truncate">{j.customer?.name ?? ""} · {j.status.replace("_", " ")}</div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                            {!isTechnician && results.invoices.length > 0 && (
                                <div>
                                    <div className="px-4 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Invoices</div>
                                    {results.invoices.map((inv) => (
                                        <button key={inv.id} onClick={() => go(`/invoices`)} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50">
                                            <FileText className="h-4 w-4 text-slate-400 shrink-0" />
                                            <div className="min-w-0">
                                                <div className="text-sm font-medium truncate">{inv.invoiceNumber || inv.id.slice(0, 8)}</div>
                                                <div className="text-xs text-muted-foreground truncate">{formatZAR(inv.total)} · {inv.status}</div>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const { user, logout } = useAuthStore();
    const { data: plan } = useCompanyPlan();
    const queryClient = useQueryClient();
    const [accountOpen, setAccountOpen] = useState(false);
    // Hide optional-module nav items the company hasn't switched on. While the
    // settings load, `modules` is undefined and only core items render, so the
    // extras never flash in and then vanish.
    const { settings } = useCompanySettings();
    const navGroups = filterNavGroups(getNavGroupsForRole(user?.role), settings?.modules);

    const handleLogout = async () => {
        // Technicians keep work on the phone. Never throw away unsynced actions or
        // photos without asking, and wipe the cached customer data when they go.
        const isTech = user?.role === "TECHNICIAN";
        // Office staff who did field work here may still have it on this phone, even if "Also does jobs" is off by now.
        const saved = user && !isTech ? await savedFieldActions(user.id).catch(() => null) : null;
        const hasFieldData = isTech || saved !== null;
        if (user && hasFieldData) {
            const pending = (isTech ? unsyncedFieldActions(queryClient) : (saved ?? 0)) + (await countPendingPhotos().catch(() => 0));
            if (pending > 0 && navigator.onLine === false) {
                // A confirm dialog is easy to dismiss by accident and there is no way to sync from here.
                toast({
                    title: "Can't log out while offline",
                    description: `${pending === 1 ? "1 change hasn't" : `${pending} changes haven't`} synced yet and logging out would delete ${pending === 1 ? "it" : "them"}. Get signal, let everything sync, then log out.`,
                    variant: "destructive",
                });
                return;
            }
            if (pending > 0) {
                const what = pending === 1 ? "1 change on this phone hasn't" : `${pending} changes on this phone haven't`;
                const ok = window.confirm(
                    `${what} synced yet. Logging out now deletes ${pending === 1 ? "it" : "them"}.\n\n` +
                        (plan?.readOnly
                            ? "This account is read-only, so nothing can sync until it is active again. Stay logged in to keep this work, or tap OK to log out anyway."
                            : "Get signal and wait for everything to sync first, or tap OK to log out anyway.")
                );
                if (!ok) return;
            }
        }
        try {
            // Stop job alerts on this phone while we're still signed in (the
            // DELETE needs the token). Capped so a dead signal never stalls logout.
            await Promise.race([
                unsubscribeFromPush(),
                new Promise<void>((resolve) => setTimeout(resolve, 2000)),
            ]);
            await fetch(`${process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001"}/auth/logout`, {
                method: "POST",
                credentials: "include",
            });
        } finally {
            const userId = user?.id;
            // Sign out of the store first: from here the persister writes nowhere,
            // so clearing the client can't re-save the cache after we delete it.
            logout();
            if (hasFieldData && userId) {
                queryClient.getMutationCache().clear();
                queryClient.clear();
                await clearDeviceDataForUser(PERSIST_KEY, userId).catch(() => undefined);
            }
            window.location.href = "/login";
        }
    };

    // <Link> only prefetches links on screen, and the lower sidebar items sit
    // below the fold of its scroll area. Prefetch every nav route once so any
    // tab opens instantly. (No-op in `next dev`, which never prefetches.)
    const router = useRouter();
    const navHrefs = navGroups.flatMap((g) => g.items.map((i) => i.href)).join("|");
    useEffect(() => {
        const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1));
        const cancel = window.cancelIdleCallback ?? window.clearTimeout;
        const handle = idle(() => navHrefs.split("|").forEach((href) => href && router.prefetch(href)));
        return () => cancel(handle);
    }, [navHrefs, router]);

    // Highlight the clicked tab immediately, before its page has loaded.
    const pendingHref = useNavPending((s) => s.pendingHref);
    const current = pendingHref ?? pathname;
    const isActive = (href: string) =>
        current === href || current.startsWith(href + "/");

    return (
        <div className="min-h-screen bg-[hsl(var(--background))]">
            <NavProgress />
            {/* Sidebar */}
            <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-[hsl(var(--sidebar))] md:flex">
                {/* Brand */}
                <div className="flex h-16 shrink-0 items-center gap-2 px-5 border-b border-white/5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 shadow-lg shadow-blue-500/30">
                        <Zap className="h-5 w-5 text-white" strokeWidth={2.5} />
                    </div>
                    <div className="flex flex-col leading-none">
                        <span className="text-white font-semibold tracking-tight">Fieldio</span>
                        <span className="text-[11px] text-slate-400">Field Service OS</span>
                    </div>
                </div>

                {/* Nav */}
                <div className="flex-1 overflow-y-auto scrollbar-thin px-3 py-4">
                    {navGroups.map((group, gi) => (
                        <div key={gi} className={gi > 0 ? "mt-6" : ""}>
                            {group.label && (
                                <div className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                                    {group.label}
                                </div>
                            )}
                            <nav className="grid gap-0.5">
                                {group.items.map((item) => {
                                    const active = isActive(item.href);
                                    return (
                                        <Link
                                            key={item.href}
                                            href={item.href}
                                            onClick={(e) => markNavPending(e, item.href, pathname)}
                                            className={cn(
                                                "nav-link group",
                                                active ? "nav-link-active" : "nav-link-idle"
                                            )}
                                        >
                                            <item.icon
                                                className={cn(
                                                    "h-4 w-4 transition-colors",
                                                    active ? "text-white" : "text-slate-400 group-hover:text-white"
                                                )}
                                            />
                                            <span>{item.label}</span>
                                            {active && (
                                                <span className="ml-auto h-1.5 w-1.5 rounded-full bg-blue-400" />
                                            )}
                                        </Link>
                                    );
                                })}
                            </nav>
                        </div>
                    ))}
                </div>

                {/* User */}
                <div className="border-t border-white/5 p-3">
                    <div className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-white/5 transition cursor-default">
                        <Avatar className="h-9 w-9 ring-2 ring-white/10">
                            <AvatarFallback className="bg-gradient-to-br from-blue-500 to-indigo-600 text-white text-sm font-medium">
                                {initialOf(user)}
                            </AvatarFallback>
                        </Avatar>
                        <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-white truncate">{user?.companyName}</p>
                            <p className="text-xs text-slate-400 truncate">{user?.email ?? displayName(user)}</p>
                        </div>
                        <ChevronsUpDown className="h-4 w-4 text-slate-500" />
                    </div>
                    <ViewSwitch className="mt-2 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-300 transition hover:bg-white/5 hover:text-white" />
                    <button
                        onClick={handleLogout}
                        className="mt-1 w-full flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-300 hover:bg-white/5 hover:text-white transition"
                    >
                        <LogOut className="h-4 w-4" />
                        Log out
                    </button>
                </div>
            </aside>

            {/* Main */}
            <div className="md:pl-64 pb-[var(--mobile-nav-h)] md:pb-0">
                {/* Topbar */}
                <header className="sticky top-0 z-20 border-b border-border/60 bg-white/80 backdrop-blur-md">
                    <div className="flex h-14 items-center gap-2 px-4 md:h-16 md:gap-4 md:px-6 lg:px-8">
                        {/* Phone: a brand mark, since the sidebar that carries it is hidden. */}
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 md:hidden">
                            <Zap className="h-4 w-4 text-white" strokeWidth={2.5} />
                        </div>

                        <div className="flex flex-1 items-center gap-3 md:max-w-md">
                            <GlobalSearch isTechnician={user?.role === "TECHNICIAN"} />
                        </div>

                        <div className="flex items-center gap-1 md:gap-2">
                            <NotificationBell />

                            {/* Phone: the only route to account settings and sign-out —
                                the sidebar holding them is hidden below md. */}
                            <button
                                type="button"
                                onClick={() => setAccountOpen(true)}
                                aria-label="Account menu"
                                className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-600 active:scale-95 md:hidden"
                            >
                                <Menu className="h-5 w-5" />
                            </button>

                            <div className="hidden md:flex items-center gap-2 pl-3 ml-1 border-l border-border">
                                <Avatar className="h-8 w-8">
                                    <AvatarFallback className="bg-slate-100 text-slate-700 text-xs font-medium">
                                        {initialOf(user)}
                                    </AvatarFallback>
                                </Avatar>
                                <div className="flex flex-col leading-tight">
                                    <span className="text-xs font-medium">{displayName(user, "")}</span>
                                    <span className="text-[10px] text-muted-foreground capitalize">
                                        {user?.role?.toLowerCase()}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>
                </header>

                <PlanBanner />
                <OfficeUnsentBanner />
                <TemporaryPasswordBanner />
                {user?.role === "TECHNICIAN" && <OfflineBanner />}

                <main className="page-shell">{children}</main>
            </div>

            <MobileNav />
            <AccountSheet open={accountOpen} onClose={() => setAccountOpen(false)} onLogout={handleLogout} />
            <CallerIdPopup />
            <InstallPrompt />
        </div>
    );
}
