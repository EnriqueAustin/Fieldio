import type { ReactNode } from "react";

export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
    return (
        <article className="mx-auto w-full max-w-[84rem] px-5 py-14 sm:px-8 lg:py-20">
            <h1 className="text-[clamp(2.25rem,5vw,3.6rem)] font-[720] leading-none tracking-[-0.03em]">{title}</h1>
            <p className="mt-4 text-mute">Last updated {updated}</p>
            <div className="mt-10 max-w-[44rem] space-y-10 text-[1.0625rem] leading-relaxed text-ink-soft [&_h2]:mb-3 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-ink [&_li]:pl-1 [&_p+p]:mt-3 [&_p+ul]:mt-3 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
                {children}
            </div>
        </article>
    );
}
