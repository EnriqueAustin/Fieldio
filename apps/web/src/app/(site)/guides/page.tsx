import { guideLinks, toolLinks } from "@/lib/site/nav";
import { pageMetadata } from "@/lib/site/seo";
import { ClosingCta, MoreLink, h1Class, h2Class, wrap } from "@/components/site/ui";

export const metadata = pageMetadata({
    title: "Guides for South African trade businesses | Fieldio",
    description: "Short, practical guides on quoting, tax invoices, plumbing and electrical CoCs, getting paid on time and moving off paper job cards.",
    path: "/guides",
});

export default function GuidesPage() {
    const [first, ...rest] = guideLinks;
    return (
        <>
            <section className={`${wrap} py-12 lg:py-20`}>
                <h1 className={`${h1Class} max-w-[18ch]`}>Short guides for running a trade business</h1>
                <p className="text-pretty mt-6 max-w-[54ch] text-xl leading-normal text-ink-soft">
                    Written for South African firms. Where a rule comes from a law or SARS, we link to it so you can check.
                </p>
                <a href={first.href} className="group/first mt-12 block rounded-3xl bg-ink p-7 text-white sm:p-10 lg:mt-16 lg:p-14">
                    <h2 className="text-[clamp(2rem,4vw,3.4rem)] font-[700] leading-[1.02] tracking-[-0.025em] group-hover/first:underline group-hover/first:decoration-2 group-hover/first:underline-offset-8">
                        {first.label}
                    </h2>
                    <p className="mt-4 max-w-[50ch] text-lg leading-relaxed text-white/75">{first.blurb}</p>
                </a>
                <ul className="mt-6 grid gap-x-16 md:grid-cols-2">
                    {rest.map((g) => (
                        <li key={g.href} className="border-b border-line">
                            <a href={g.href} className="group/row block py-7">
                                <h2 className="text-2xl font-[680] leading-tight tracking-[-0.015em] group-hover/row:text-brand">{g.label}</h2>
                                <p className="mt-2 max-w-[50ch] text-lg leading-relaxed text-ink-soft">{g.blurb}</p>
                            </a>
                        </li>
                    ))}
                </ul>
            </section>
            <section aria-labelledby="tools-title" className="bg-copper-wash">
                <div className={`${wrap} flex flex-col gap-6 py-14 lg:flex-row lg:items-center lg:justify-between`}>
                    <h2 id="tools-title" className={h2Class}>
                        Free tools, no sign-up
                    </h2>
                    <div className="flex flex-wrap gap-x-8">
                        {toolLinks.map((t) => (
                            <MoreLink key={t.href} href={t.href}>
                                {t.label}
                            </MoreLink>
                        ))}
                    </div>
                </div>
            </section>
            <ClosingCta />
        </>
    );
}
