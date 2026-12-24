"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { KeyRound } from "lucide-react";
import { useAuthStore } from "../../store/auth";

export function TemporaryPasswordBanner() {
    const temporary = useAuthStore((s) => s.user?.passwordIsTemporary);
    const pathname = usePathname();
    if (!temporary || pathname === "/settings/account") return null;

    return (
        <div
            role="status"
            className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm font-medium text-amber-800 md:px-6 lg:px-8"
        >
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0">
                You are using a temporary password.{" "}
                <Link href="/settings/account" className="font-semibold underline underline-offset-2">
                    Choose your own
                </Link>
            </span>
        </div>
    );
}
