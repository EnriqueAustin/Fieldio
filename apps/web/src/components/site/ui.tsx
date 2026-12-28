import { ArrowRight, Check, Plus } from "lucide-react";
import type { Faq } from "@/lib/site/content";
import { demoHref, whatsapp } from "@/lib/site/content";
import type { Shot } from "@/lib/site/features";
import { JsonLd } from "./json-ld";
import { Phone, Screenshot } from "./screenshot";
import { WhatsAppButton } from "./whatsapp-button";

export const wrap = "mx-auto w-full max-w-[84rem] px-5 sm:px-8";
export const h1Class = "text-balance text-[clamp(2.25rem,5.4vw,4.4rem)] font-[720] leading-[1] tracking-[-0.03em]";
export const h2Class = "text-balance text-[clamp(1.85rem,3.6vw,3rem)] font-[680] leading-[1.05] tracking-[-0.025em]";
export const linkClass = "font-semibold underline decoration-ink/30 underline-offset-4 hover:decoration-ink";

export const isPhoneShot = (shot: Shot) => shot.name.startsWith("phone-");

export function MoreLink({ href, children }: { href: string; children: React.ReactNode }) {
    return (
        <a href={href} className="group/more inline-flex min-h-11 items-center gap-2 font-semibold text-brand hover:text-brand-deep">
            {children}
            <ArrowRight aria-hidden="true" className="size-4 transition-transform group-hover/more:translate-x-1 motion-reduce:transition-none" />
        </a>
    );
}

export function TrialActions() {
    return (
        <div className="flex flex-col items-start gap-3">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <WhatsAppButton />
                <a href={demoHref} target="_blank" rel="noopener" className={`inline-flex min-h-11 items-center ${linkClass}`}>
                    Ask for a demo first
                </a>
            </div>
            <p className="text-[0.95rem] text-mute">14 days free. We set it up with you.</p>
        </div>
    );
}

export function CheckList({ items, className = "" }: { items: readonly string[]; className?: string }) {
    return (
        <ul className={`flex flex-col gap-3 leading-snug ${className}`}>
            {items.map((item) => (
                <li key={item} className="flex gap-3">
                    <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-brand" />
                    {item}
                </li>
            ))}
        </ul>
    );
}

/** A desktop screen in a plain frame, or a phone screen in the phone frame. */
export function ShotFrame({ shot, eager = false }: { shot: Shot; eager?: boolean }) {
    if (isPhoneShot(shot)) {
        return <Phone name={shot.name} alt={shot.alt} eager={eager} className="mx-auto w-full max-w-[18rem]" sizes="18rem" />;
    }
    return (
        <a href={`/site/${shot.name}-2400.webp`} target="_blank" rel="noopener" aria-label={`Open full size: ${shot.alt}`} className="block">
            <Screenshot
                name={shot.name}
                alt={shot.alt}
                eager={eager}
                sizes="(min-width: 1024px) 60vw, 100vw"
                className="block h-auto w-full rounded-xl bg-white shadow-[0_24px_50px_-34px_rgb(15_23_42/0.5)] ring-1 ring-line sm:rounded-2xl"
            />
        </a>
    );
}

export function FaqSection({ faqs, title = "Questions" }: { faqs: readonly Faq[]; title?: string }) {
    return (
        <section aria-labelledby="faq-title" className="border-t border-line bg-white">
            <JsonLd
                data={{
                    "@context": "https://schema.org",
                    "@type": "FAQPage",
                    mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
                }}
            />
            <div className={`${wrap} grid gap-8 py-16 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-20 lg:py-24`}>
                <h2 id="faq-title" className={h2Class}>
                    {title}
                </h2>
                <div className="border-t border-line">
                    {faqs.map((f) => (
                        <details key={f.q} className="group/q border-b border-line">
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                                {f.q}
                                <Plus
                                    aria-hidden="true"
                                    className="size-5 shrink-0 text-brand transition-transform duration-200 group-open/q:rotate-45 motion-reduce:transition-none"
                                />
                            </summary>
                            <p className="max-w-[62ch] pb-6 text-[1.05rem] leading-relaxed text-ink-soft">{f.a}</p>
                        </details>
                    ))}
                </div>
            </div>
        </section>
    );
}

export function ClosingCta({ title = "Try it on next week's jobs" }: { title?: string }) {
    return (
        <section aria-labelledby="close-title" className="bg-brand text-white">
            <div className={`${wrap} flex flex-col gap-8 py-16 lg:flex-row lg:items-end lg:justify-between lg:py-24`}>
                <div>
                    <h2 id="close-title" className="text-balance text-[clamp(2rem,4.8vw,4rem)] font-[720] leading-[1] tracking-[-0.03em]">
                        {title}
                    </h2>
                    <p className="mt-5 max-w-[44ch] text-lg leading-relaxed">
                        WhatsApp us on <span className="whitespace-nowrap tabular-nums">{whatsapp.display}</span>. We'll set up your company with you, and
                        you get 14 days free.
                    </p>
                </div>
                <WhatsAppButton variant="light" className="self-start lg:self-auto" />
            </div>
        </section>
    );
}

/** Shows where the page sits, on the page and to search engines. */
export function Crumbs({ origin, trail }: { origin: string; trail: { href: string; label: string }[] }) {
    return (
        <nav aria-label="Breadcrumb">
            <JsonLd
                data={{
                    "@context": "https://schema.org",
                    "@type": "BreadcrumbList",
                    itemListElement: trail.map((t, i) => ({ "@type": "ListItem", position: i + 1, name: t.label, item: `${origin}${t.href}` })),
                }}
            />
            <ol className="flex flex-wrap items-center gap-x-2 text-[0.95rem] text-mute">
                {trail.slice(0, -1).map((t) => (
                    <li key={t.href}>
                        <a href={t.href} className="inline-flex min-h-11 items-center font-medium underline decoration-mute/40 underline-offset-4 hover:text-ink">
                            {t.label}
                        </a>
                    </li>
                ))}
            </ol>
        </nav>
    );
}
