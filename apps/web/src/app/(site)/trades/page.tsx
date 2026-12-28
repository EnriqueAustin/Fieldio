import { ArrowRight } from "lucide-react";
import { tradePages } from "@/lib/site/trades";
import { pageMetadata } from "@/lib/site/seo";
import { ClosingCta, TrialActions, h1Class, wrap } from "@/components/site/ui";

export const metadata = pageMetadata({
    title: "Job management software by trade | Fieldio",
    description: "Fieldio for plumbers, electricians, solar installers, air-con firms and property maintenance teams in South Africa. See how it fits your kind of work.",
    path: "/trades",
});

export default function TradesPage() {
    return (
        <>
            <section className={`${wrap} py-12 lg:py-20`}>
                <h1 className={`${h1Class} max-w-[16ch]`}>Set up for the work you do</h1>
                <p className="text-pretty mt-6 max-w-[56ch] text-xl leading-normal text-ink-soft">
                    Plumbers and electricians get a ready-made pack of job types, checklists and prices. For other trades, we help you build your own during the
                    trial.
                </p>
                <ul className="mt-12 border-t border-ink lg:mt-16">
                    {tradePages.map((t) => (
                        <li key={t.slug} className="border-b border-line">
                            <a
                                href={`/trades/${t.slug}`}
                                className="group/row grid gap-x-12 gap-y-2 py-7 md:grid-cols-[minmax(0,4fr)_minmax(0,7fr)_1.5rem] md:items-baseline"
                            >
                                <h2 className="text-[clamp(1.6rem,2.6vw,2.2rem)] font-[680] leading-tight tracking-[-0.02em] group-hover/row:text-brand">{t.name}</h2>
                                <p className="max-w-[60ch] text-lg leading-relaxed text-ink-soft">{t.intro}</p>
                                <ArrowRight aria-hidden="true" className="hidden size-6 self-center text-brand md:block" />
                            </a>
                        </li>
                    ))}
                </ul>
                <div className="mt-12">
                    <p className="mb-6 max-w-[56ch] text-lg leading-relaxed text-ink-soft">
                        Don't see your trade? If you send people to jobs and invoice afterwards, Fieldio probably fits. Ask us and we'll tell you if it doesn't.
                    </p>
                    <TrialActions />
                </div>
            </section>
            <ClosingCta />
        </>
    );
}
