import { ChevronDown, Menu, X } from "lucide-react";
import { HOME_PATH } from "@/lib/home-path";
import { whatsapp } from "@/lib/site/content";
import { featureLinks, toolLinks, tradeLinks, type NavLink } from "@/lib/site/nav";
import { Logo } from "./logo";

const link = "min-h-11 items-center text-ink-soft hover:text-ink";
const pill =
    "min-h-11 items-center whitespace-nowrap rounded-full border border-ink/25 bg-white px-4 font-semibold text-ink transition-colors hover:border-ink sm:px-5";

function Dropdown({ href, label, links }: { href: string; label: string; links: NavLink[] }) {
    return (
        <div className="group/menu relative">
            <a href={href} className={`inline-flex gap-1 ${link}`}>
                {label}
                <ChevronDown aria-hidden="true" className="size-4 text-mute" />
            </a>
            <div className="invisible absolute left-1/2 top-full z-40 w-[21rem] -translate-x-1/2 pt-2 opacity-0 transition-opacity duration-150 group-focus-within/menu:visible group-focus-within/menu:opacity-100 group-hover/menu:visible group-hover/menu:opacity-100 motion-reduce:transition-none">
                <ul className="rounded-2xl bg-white p-2 shadow-[0_24px_50px_-20px_rgb(15_23_42/0.35)] ring-1 ring-line">
                    {links.map((l) => (
                        <li key={l.href}>
                            <a href={l.href} className="block rounded-xl px-4 py-2.5 hover:bg-paper">
                                <span className="block font-semibold text-ink">{l.label}</span>
                                <span className="block text-[0.9rem] font-normal text-mute">{l.blurb}</span>
                            </a>
                        </li>
                    ))}
                </ul>
            </div>
        </div>
    );
}

function MobileGroup({ title, links }: { title: string; links: { href: string; label: string }[] }) {
    return (
        <div>
            <p className="text-[0.95rem] font-medium text-mute">{title}</p>
            <ul className="mt-1">
                {links.map((l) => (
                    <li key={l.href}>
                        <a href={l.href} className="flex min-h-11 items-center text-lg font-semibold">
                            {l.label}
                        </a>
                    </li>
                ))}
            </ul>
        </div>
    );
}

// Plain links, not next/link: prefetching would pull the app's code into the website.
export function SiteHeader() {
    return (
        <header className="relative z-40 mx-auto flex w-full max-w-[84rem] items-center justify-between gap-3 px-5 pt-5 sm:px-8 sm:pt-7">
            <a href="/" rel="home" aria-label="Fieldio home" className="inline-flex min-h-11 items-center">
                <Logo />
            </a>
            <nav aria-label="Main" className="hidden items-center gap-8 text-base font-medium lg:flex">
                <Dropdown href="/features" label="Features" links={featureLinks} />
                <Dropdown href="/trades" label="Trades" links={tradeLinks} />
                <a href="/pricing" className={`inline-flex ${link}`}>
                    Pricing
                </a>
                <a href="/guides" className={`inline-flex ${link}`}>
                    Guides
                </a>
            </nav>
            <div className="flex items-center gap-2 text-base font-medium">
                <a
                    href={whatsapp.href}
                    target="_blank"
                    rel="noopener"
                    className="hidden min-h-11 items-center whitespace-nowrap rounded-full bg-brand px-5 font-semibold text-white transition-colors hover:bg-brand-deep lg:inline-flex"
                >
                    Start free trial
                </a>
                <a href="/login" className={`inline-flex group-data-[signed-in]/root:hidden ${pill}`}>
                    Log in
                </a>
                <a href={HOME_PATH} className={`hidden group-data-[signed-in]/root:inline-flex ${pill}`}>
                    Open Fieldio
                </a>
                <details className="group/nav lg:hidden">
                    <summary
                        aria-label="Menu"
                        className="grid size-11 cursor-pointer list-none place-items-center rounded-full bg-ink text-white [&::-webkit-details-marker]:hidden"
                    >
                        <Menu aria-hidden="true" className="size-5 group-open/nav:hidden" />
                        <X aria-hidden="true" className="hidden size-5 group-open/nav:block" />
                    </summary>
                    <nav
                        aria-label="Menu"
                        className="absolute inset-x-3 top-full mt-3 grid max-h-[calc(100svh-6rem)] gap-6 overflow-y-auto rounded-3xl bg-white p-6 shadow-[0_30px_60px_-20px_rgb(15_23_42/0.45)] ring-1 ring-line sm:grid-cols-2"
                    >
                        <MobileGroup title="Features" links={featureLinks} />
                        <MobileGroup title="Trades" links={tradeLinks} />
                        <MobileGroup
                            title="More"
                            links={[
                                { href: "/pricing", label: "Pricing" },
                                { href: "/getting-started", label: "Getting started" },
                                { href: "/guides", label: "Guides" },
                                { href: "/contact", label: "Contact" },
                            ]}
                        />
                        <MobileGroup title="Free tools" links={toolLinks} />
                    </nav>
                </details>
            </div>
        </header>
    );
}
