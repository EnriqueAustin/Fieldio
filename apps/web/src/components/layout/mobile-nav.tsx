"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "../../lib/utils";
import { useAuthStore } from "../../store/auth";
import { filterMobileNav, getMobileNavForRole } from "../../lib/nav-config";
import { useCompanySettings } from "../dashboard/technician/use-company-settings";
import { markNavPending, useNavPending } from "../../store/nav-pending";

export function MobileNav() {
    const pathname = usePathname();
    const { user } = useAuthStore();
    const { settings } = useCompanySettings();
    const navItems = filterMobileNav(getMobileNavForRole(user?.role), settings?.modules);

    // Highlight the tapped tab immediately, before its page has loaded.
    const pendingHref = useNavPending((s) => s.pendingHref);
    const current = pendingHref ?? pathname;
    const isActive = (href: string) =>
        href === "/" ? current === "/" : current === href || current.startsWith(href + "/");

    return (
        <div className="mobile-nav-bar">
            <nav className="flex h-full items-stretch justify-around">
                {navItems.map((item) => {
                    const active = isActive(item.href);
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            onClick={(e) => markNavPending(e, item.href, pathname)}
                            className={cn(
                                "flex flex-1 flex-col items-center justify-center gap-1 rounded-lg px-1 text-[11px] font-medium transition-colors",
                                active ? "text-primary" : "text-muted-foreground hover:text-primary"
                            )}
                        >
                            <item.icon className={cn("h-6 w-6", active && "fill-current")} />
                            <span>{item.label}</span>
                        </Link>
                    );
                })}
            </nav>
        </div>
    );
}
