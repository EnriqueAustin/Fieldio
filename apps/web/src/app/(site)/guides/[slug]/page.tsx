import { notFound } from "next/navigation";
import { guides } from "@/components/site/guides";
import { JsonLd } from "@/components/site/json-ld";
import { guideLinks } from "@/lib/site/nav";
import { SITE_URL, pageMetadata } from "@/lib/site/seo";
import { ClosingCta, Crumbs, MoreLink, wrap } from "@/components/site/ui";

type Props = { params: { slug: string } };

const PUBLISHED = "2026-12-28";

export const dynamicParams = false;
export const generateStaticParams = () => guides.map(({ slug }) => ({ slug }));

const find = (slug: string) => guides.find((g) => g.slug === slug) ?? notFound();

export function generateMetadata({ params }: Props) {
    const { title, description, slug } = find(params.slug);
    return pageMetadata({ title: `${title} | Fieldio`, description, path: `/guides/${slug}` });
}

export default function GuidePage({ params }: Props) {
    const guide = find(params.slug);
    const path = `/guides/${guide.slug}`;
    const more = guideLinks.filter((g) => g.href !== path);

    return (
        <>
            <JsonLd
                data={{
                    "@context": "https://schema.org",
                    "@type": "Article",
                    headline: guide.title,
                    description: guide.description,
                    datePublished: PUBLISHED,
                    dateModified: PUBLISHED,
                    inLanguage: "en-ZA",
                    mainEntityOfPage: `${SITE_URL}${path}`,
                    author: { "@type": "Organization", name: "Fieldio", url: SITE_URL },
                    publisher: { "@type": "Organization", name: "Fieldio", url: SITE_URL },
                }}
            />
            <div className={`${wrap} grid gap-14 pb-16 pt-6 lg:grid-cols-[minmax(0,44rem)_18rem] lg:justify-between lg:pb-24 lg:pt-10`}>
                <article>
                    <Crumbs
                        origin={SITE_URL}
                        trail={[
                            { href: "/guides", label: "Guides" },
                            { href: path, label: guide.title },
                        ]}
                    />
                    <h1 className="text-balance mt-2 text-[clamp(2.1rem,4.4vw,3.5rem)] font-[720] leading-[1.03] tracking-[-0.03em]">{guide.title}</h1>
                    <p className="mt-4 text-mute">Last checked 28 December 2026</p>
                    <div className="mt-8 space-y-5 text-[1.125rem] leading-relaxed text-ink-soft [&_a]:font-semibold [&_a]:text-ink [&_a]:underline [&_a]:decoration-ink/30 [&_a]:underline-offset-4 [&_h2]:pt-6 [&_h2]:text-[1.6rem] [&_h2]:font-[680] [&_h2]:leading-tight [&_h2]:tracking-[-0.015em] [&_h2]:text-ink [&_li]:pl-1 [&_ol]:list-decimal [&_ol]:space-y-2 [&_ol]:pl-6 [&_strong]:font-semibold [&_strong]:text-ink [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-6">
                        {guide.body}
                    </div>
                    {guide.sources && (
                        <div className="mt-12 border-t border-line pt-6 text-[0.95rem] leading-relaxed text-mute">
                            <h2 className="font-semibold text-ink">Where this comes from</h2>
                            <ul className="mt-2 space-y-1.5">
                                {guide.sources.map((s) => (
                                    <li key={s.href}>
                                        <a href={s.href} target="_blank" rel="noopener" className="underline underline-offset-4 hover:text-ink">
                                            {s.label}
                                        </a>
                                    </li>
                                ))}
                            </ul>
                            <p className="mt-4">This is general information, not legal or tax advice. Rules change, so check before you rely on it.</p>
                        </div>
                    )}
                </article>
                <aside className="lg:pt-14">
                    <h2 className="text-lg font-semibold">More guides</h2>
                    <ul className="mt-2">
                        {more.map((g) => (
                            <li key={g.href} className="border-b border-line">
                                <a href={g.href} className="flex min-h-13 items-center py-2 leading-snug hover:text-brand">
                                    {g.label}
                                </a>
                            </li>
                        ))}
                    </ul>
                    <div className="mt-6">
                        <MoreLink href={guide.related.href}>{guide.related.label}</MoreLink>
                    </div>
                </aside>
            </div>
            <ClosingCta />
        </>
    );
}
