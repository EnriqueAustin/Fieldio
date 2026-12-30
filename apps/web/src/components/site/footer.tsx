import { demoHref, whatsapp } from "@/lib/site/content";
import { companyLinks, featureLinks, guideLinks, toolLinks, tradeLinks } from "@/lib/site/nav";
import { Logo } from "./logo";

const link = "inline-flex min-h-11 items-center leading-snug hover:text-white hover:underline hover:underline-offset-4 lg:min-h-9";

function Column({ title, href, links }: { title: string; href?: string; links: { href: string; label: string }[] }) {
    return (
        <div>
            <h2 className="font-semibold text-white">{href ? <a href={href}>{title}</a> : title}</h2>
            <ul className="mt-2">
                {links.map((l) => (
                    <li key={l.href}>
                        <a href={l.href} className={link}>
                            {l.label}
                        </a>
                    </li>
                ))}
            </ul>
        </div>
    );
}

export function SiteFooter() {
    return (
        <footer className="bg-ink text-[0.95rem] text-white/70">
            <div className="mx-auto max-w-[84rem] px-5 pb-12 pt-14 sm:px-8 lg:pt-20">
                <nav aria-label="Footer" className="grid grid-cols-2 gap-x-6 gap-y-10 md:grid-cols-3 lg:grid-cols-5">
                    <Column title="Features" href="/features" links={featureLinks} />
                    <Column title="Trades" href="/trades" links={tradeLinks} />
                    <Column title="Guides" href="/guides" links={guideLinks} />
                    <Column
                        title="Prices and tools"
                        links={[{ href: "/pricing", label: "Pricing" }, { href: "/compare", label: "Compare Fieldio" }, ...toolLinks]}
                    />
                    <Column title="Fieldio" links={companyLinks} />
                </nav>
                <div className="mt-14 flex flex-col gap-6 border-t border-white/15 pt-8 md:flex-row md:items-center md:justify-between">
                    <div>
                        <Logo dark />
                        <p className="mt-3 max-w-[52ch]">Job management for South African trades. Screens show made-up demo companies.</p>
                    </div>
                    <div className="flex flex-wrap gap-x-6">
                        <a href={whatsapp.href} target="_blank" rel="noopener" className={`${link} font-semibold text-white`}>
                            WhatsApp {whatsapp.display}
                        </a>
                        <a href={demoHref} target="_blank" rel="noopener" className={`${link} font-semibold text-white`}>
                            Ask for a demo
                        </a>
                    </div>
                </div>
            </div>
        </footer>
    );
}
