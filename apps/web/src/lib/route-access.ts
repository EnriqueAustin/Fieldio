import { HOME_PATH } from "./home-path";
import { getNavGroupsForRole } from "./nav-config";

// Pages a role may open beyond the links in its own sidebar (detail and helper
// pages reached from those). Keep in step with the API's restrictTo guards.
const EXTRA_PATHS: Record<string, string[]> = {
    TECHNICIAN: [],
    DISPATCHER: ["/projects", "/time-tracking", "/inventory/alerts"],
    OFFICE: ["/projects", "/inventory", "/suppliers", "/kpi"],
    CSR: ["/estimates", "/schedule"],
    SALES: [],
    ACCOUNTANT: ["/customers", "/jobs", "/invoices"],
};

const matches = (pathname: string, href: string) =>
    pathname === href || pathname.startsWith(`${href}/`);

/**
 * Whether a signed-in role may open a dashboard page. Everyone opens their home; admins open everything;
 * other roles open what their sidebar offers (whether or not the optional
 * module is switched on) plus EXTRA_PATHS.
 */
export function canOpenPath(role: string | null | undefined, pathname: string): boolean {
    if (!role || role === "ADMIN" || pathname === HOME_PATH) return true;
    const navHrefs = getNavGroupsForRole(role).flatMap((g) => g.items.map((i) => i.href));
    return [...navHrefs, ...(EXTRA_PATHS[role] ?? [])].some((href) => matches(pathname, href));
}
