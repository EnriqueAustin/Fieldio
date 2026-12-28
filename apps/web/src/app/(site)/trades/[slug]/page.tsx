import { notFound } from "next/navigation";
import { guideLinks } from "@/lib/site/nav";
import { SITE_URL, pageMetadata } from "@/lib/site/seo";
import { tradePages } from "@/lib/site/trades";
import { CheckList, ClosingCta, Crumbs, FaqSection, MoreLink, ShotFrame, TrialActions, h1Class, h2Class, wrap } from "@/components/site/ui";

type Props = { params: { slug: string } };

export const dynamicParams = false;
export const generateStaticParams = () => tradePages.map(({ slug }) => ({ slug }));

const find = (slug: string) => tradePages.find((t) => t.slug === slug) ?? notFound();

export function generateMetadata({ params }: Props) {
    const { title, description, slug } = find(params.slug);
    return pageMetadata({ title, description, path: `/trades/${slug}` });
}

export default function TradePage({ params }: Props) {
    const trade = find(params.slug);
    const guide = guideLinks.find((g) => g.href === trade.guide);
    const others = tradePages.filter((t) => t.slug !== trade.slug);

    return (
        <>
            <section className={`${wrap} pb-14 pt-6 lg:pb-24 lg:pt-10`}>
                <Crumbs
                    origin={SITE_URL}
                    trail={[
                        { href: "/trades", label: "Trades" },
                        { href: `/trades/${trade.slug}`, label: trade.name },
                    ]}
                />
                <div className="mt-2 grid gap-12 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-center lg:gap-20">
                    <div>
                        <h1 className={h1Class}>{trade.h1}</h1>
                        <p className="text-pretty mt-6 max-w-[54ch] text-xl leading-normal text-ink-soft">{trade.intro}</p>
                        <div className="mt-8">
                            <TrialActions />
                        </div>
                    </div>
                    <ShotFrame shot={trade.shot} eager />
                </div>
            </section>

            <section aria-labelledby="day-title" className="bg-ink text-white">
                <div className={`${wrap} py-16 lg:py-24`}>
                    <h2 id="day-title" className={h2Class}>
                        How it helps on a normal day
                    </h2>
                    <ul className="mt-10 grid gap-x-16 md:grid-cols-2 lg:mt-14">
                        {trade.day.map((d) => (
                            <li key={d.title} className="border-t border-white/20 py-7">
                                <h3 className="text-xl font-semibold">{d.title}</h3>
                                <p className="mt-2 max-w-[52ch] text-lg leading-relaxed text-white/75">{d.body}</p>
                                <a
                                    href={d.href}
                                    aria-label={`How it works: ${d.title}`}
                                    className="mt-2 inline-flex min-h-11 items-center font-semibold underline decoration-white/40 underline-offset-4 hover:decoration-white"
                                >
                                    How it works
                                </a>
                            </li>
                        ))}
                    </ul>
                </div>
            </section>

            <section aria-labelledby="pack-title" className="bg-copper-wash">
                <div className={`${wrap} grid gap-10 py-16 lg:grid-cols-2 lg:gap-20 lg:py-24`}>
                    <div>
                        <h2 id="pack-title" className={h2Class}>
                            {trade.pack.title}
                        </h2>
                        <p className="mt-5 max-w-[48ch] text-lg leading-relaxed text-ink-soft">{trade.pack.body}</p>
                        <div className="mt-4 flex flex-col items-start">
                            <MoreLink href="/getting-started">How setup works</MoreLink>
                            {guide && <MoreLink href={guide.href}>Guide: {guide.label}</MoreLink>}
                        </div>
                    </div>
                    <CheckList items={trade.pack.items} className="text-lg" />
                </div>
            </section>

            <FaqSection faqs={trade.faqs} />

            <nav aria-label="Other trades" className={`${wrap} flex flex-wrap items-center gap-x-8 py-10`}>
                <p className="text-lg font-semibold">Other trades</p>
                {others.map((t) => (
                    <MoreLink key={t.slug} href={`/trades/${t.slug}`}>
                        {t.name}
                    </MoreLink>
                ))}
            </nav>
            <ClosingCta />
        </>
    );
}
