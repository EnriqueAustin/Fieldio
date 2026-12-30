import { notFound } from "next/navigation";
import { featurePages } from "@/lib/site/features";
import { featureLinks, guideLinks } from "@/lib/site/nav";
import { SITE_URL, pageMetadata } from "@/lib/site/seo";
import { CheckList, ClosingCta, Crumbs, FaqSection, MoreLink, ShotFrame, TrialActions, h1Class, h2Class, isPhoneShot, wrap } from "@/components/site/ui";

type Props = { params: { slug: string } };

export const dynamicParams = false;
export const generateStaticParams = () => featurePages.map(({ slug }) => ({ slug }));

const find = (slug: string) => featurePages.find((f) => f.slug === slug) ?? notFound();

export function generateMetadata({ params }: Props) {
    const { title, description, slug } = find(params.slug);
    return pageMetadata({ title, description, path: `/features/${slug}` });
}

export default function FeatureDetailPage({ params }: Props) {
    const page = find(params.slug);
    const path = `/features/${page.slug}`;
    const phoneHero = isPhoneShot(page.hero);
    const next = [...featureLinks, ...guideLinks].filter((l) => page.next.includes(l.href));

    return (
        <>
            <section className={`${wrap} pb-14 pt-6 lg:pb-20 lg:pt-10`}>
                <Crumbs
                    origin={SITE_URL}
                    trail={[
                        { href: "/features", label: "Features" },
                        { href: path, label: page.h1 },
                    ]}
                />
                <div className={`mt-2 grid gap-10 ${phoneHero ? "lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-center lg:gap-20" : "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-center lg:gap-14"}`}>
                    <div>
                        <h1 className={phoneHero ? h1Class : `${h1Class} lg:text-[clamp(2.6rem,3.9vw,3.7rem)]`}>{page.h1}</h1>
                        <p className="text-pretty mt-6 max-w-[48ch] text-xl leading-normal text-ink-soft">{page.intro}</p>
                        <div className="mt-8">
                            <TrialActions />
                        </div>
                    </div>
                    <ShotFrame shot={page.hero} eager />
                </div>
            </section>

            {page.blocks.map((b, i) => {
                const phone = !!b.shot && isPhoneShot(b.shot);
                const flip = i % 2 === 0;
                const columns = phone
                    ? flip
                        ? "lg:grid-cols-[20rem_minmax(0,1fr)]"
                        : "lg:grid-cols-[minmax(0,1fr)_20rem]"
                    : flip
                      ? "lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
                      : "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]";
                return (
                    <section key={b.title} className={flip ? "border-y border-line bg-white" : ""}>
                        <div className={`${wrap} grid items-center gap-10 py-14 lg:gap-20 lg:py-24 ${columns}`}>
                            <div className={flip ? "lg:order-2" : ""}>
                                <h2 className={h2Class}>{b.title}</h2>
                                <p className="mt-5 max-w-[52ch] text-lg leading-relaxed text-ink-soft">{b.body}</p>
                                {b.points && <CheckList items={b.points} className="mt-7 text-lg" />}
                            </div>
                            {b.shot && <ShotFrame shot={b.shot} />}
                        </div>
                    </section>
                );
            })}

            <section aria-labelledby="also-title" className="bg-copper-wash">
                <div className={`${wrap} py-14 lg:py-20`}>
                    <h2 id="also-title" className={h2Class}>
                        Also included
                    </h2>
                    <dl className="mt-10 grid gap-x-12 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
                        {page.also.map((a) => (
                            <div key={a.title}>
                                <dt className="text-lg font-semibold">{a.title}</dt>
                                <dd className="mt-1.5 leading-relaxed text-ink-soft">{a.body}</dd>
                            </div>
                        ))}
                    </dl>
                    <div className="mt-10 flex flex-wrap gap-x-8">
                        {next.map((l) => (
                            <MoreLink key={l.href} href={l.href}>
                                {l.label}
                            </MoreLink>
                        ))}
                        <MoreLink href="/pricing">Pricing</MoreLink>
                    </div>
                </div>
            </section>

            <FaqSection faqs={page.faqs} />
            <ClosingCta />
        </>
    );
}
