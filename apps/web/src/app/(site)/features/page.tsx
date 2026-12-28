import { featureGroups } from "@/lib/site/content";
import { featurePages } from "@/lib/site/features";
import { featureLinks } from "@/lib/site/nav";
import { pageMetadata } from "@/lib/site/seo";
import { CheckList, ClosingCta, MoreLink, ShotFrame, TrialActions, h1Class, h2Class, wrap } from "@/components/site/ui";

export const metadata = pageMetadata({
    title: "Features: scheduling, quotes, CoC records and invoices | Fieldio",
    description: "Everything in Fieldio: dispatch board, technician app, quotes, invoices, CoC records, customer portal, stock and reports. Every plan includes all of it.",
    path: "/features",
});

export default function FeaturesPage() {
    return (
        <>
            <section className={`${wrap} py-12 lg:py-20`}>
                <h1 className={`${h1Class} max-w-[17ch]`}>One place for the whole job</h1>
                <p className="text-pretty mt-6 max-w-[54ch] text-xl leading-normal text-ink-soft">
                    The office, the techs and the customer all work from the same record. Every plan includes every feature, and you can switch off what you don't
                    need.
                </p>
                <div className="mt-8">
                    <TrialActions />
                </div>
            </section>

            <div className="border-y border-line bg-white">
                <ul className={`${wrap} divide-y divide-line`}>
                    {featurePages.map((f, i) => (
                        <li key={f.slug} className="grid items-center gap-8 py-12 md:grid-cols-2 lg:gap-20 lg:py-16">
                            <div className={i % 2 ? "md:order-2" : ""}>
                                <h2 className={h2Class}>{featureLinks[i].label}</h2>
                                <p className="mt-4 max-w-[48ch] text-lg leading-relaxed text-ink-soft">{f.intro}</p>
                                <div className="mt-4">
                                    <MoreLink href={`/features/${f.slug}`}>
                                        See how it works<span className="sr-only">: {featureLinks[i].label}</span>
                                    </MoreLink>
                                </div>
                            </div>
                            <div className={f.hero.name.startsWith("phone-") ? "max-h-[26rem] overflow-hidden rounded-3xl bg-paper pt-10" : ""}>
                                <ShotFrame shot={f.hero} />
                            </div>
                        </li>
                    ))}
                </ul>
            </div>

            <section aria-labelledby="all-title" className={`${wrap} py-16 lg:py-24`}>
                <h2 id="all-title" className={h2Class}>
                    The full list
                </h2>
                <div className="mt-10 grid gap-x-10 gap-y-12 sm:grid-cols-2 xl:grid-cols-4">
                    {featureGroups.map((g) => (
                        <div key={g.title}>
                            <h3 className="border-b border-ink pb-3 text-lg font-semibold">{g.title}</h3>
                            <CheckList items={g.items} className="mt-4 text-[0.98rem] text-ink-soft" />
                        </div>
                    ))}
                </div>
                <p className="mt-12 max-w-[62ch] leading-relaxed text-ink-soft">
                    <strong className="font-semibold text-ink">Not in Fieldio yet:</strong> live sync with Xero, QuickBooks or Sage, and an app in the App Store
                    or Google Play. Techs add Fieldio to their home screen from a link instead.
                </p>
            </section>
            <ClosingCta />
        </>
    );
}
