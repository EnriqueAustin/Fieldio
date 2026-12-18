import Link from "next/link";
import type { ReactNode } from "react";

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
    return (
        <div className="min-h-screen bg-slate-50 px-4 py-10">
            <main className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-10">
                <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
                <p className="mt-1 text-sm text-slate-500">Last updated {updated}</p>
                <div className="mt-8 space-y-8 text-sm leading-relaxed text-slate-700 [&_h2]:mb-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-slate-900 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_p+p]:mt-2 [&_p+ul]:mt-2">
                    {children}
                </div>
                <p className="mt-10 border-t border-slate-200 pt-4 text-xs text-slate-500">
                    <Link href="/privacy" className="underline-offset-2 hover:underline">Privacy notice</Link>
                    <span aria-hidden="true"> · </span>
                    <Link href="/terms" className="underline-offset-2 hover:underline">Terms of service</Link>
                </p>
            </main>
        </div>
    );
}
