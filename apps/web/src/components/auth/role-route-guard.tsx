"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { Lock } from "lucide-react";
import { useAuthStore } from "../../store/auth";
import { canOpenPath } from "../../lib/route-access";
import { Button } from "../ui/button";
import { HOME_PATH } from "../../lib/home-path";

/**
 * Keeps each role on the pages it can use. Technicians go back to their field
 * console; other roles see a plain notice instead of an empty office page.
 * The API enforces the same rules, so this is about not showing dead ends.
 */
export function RoleRouteGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? HOME_PATH;
  const router = useRouter();
  const role = useAuthStore((s) => s.user?.role);
  const allowed = canOpenPath(role, pathname);
  const isTech = role === "TECHNICIAN";

  useEffect(() => {
    if (!allowed && isTech) router.replace(HOME_PATH);
  }, [allowed, isTech, router]);

  if (allowed) return <>{children}</>;
  if (isTech) return null;

  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
        <Lock className="h-5 w-5" aria-hidden />
      </div>
      <h1 className="text-lg font-semibold">
        This page isn&apos;t available for your role
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Ask the account owner if you need access to it.
      </p>
      <Button asChild className="mt-6">
        <Link href={HOME_PATH}>Go to your home page</Link>
      </Button>
    </div>
  );
}
