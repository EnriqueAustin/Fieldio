import { HOME_PATH } from "@/lib/home-path";
import { Logo } from "./logo";

const link = "min-h-11 items-center text-ink-soft hover:text-ink";
const pill =
    "min-h-11 items-center whitespace-nowrap rounded-full border border-ink/25 bg-white px-5 font-semibold text-ink transition-colors hover:border-ink";

// Plain links, not next/link: prefetching would pull the app's code into the website.
export function SiteHeader() {
    return (
        <header className="mx-auto flex w-full max-w-[84rem] items-center justify-between gap-4 px-5 pt-5 sm:px-8 sm:pt-7">
            <a href="/" rel="home" aria-label="Fieldio home" className="inline-flex min-h-11 items-center">
                <Logo />
            </a>
            <nav aria-label="Main" className="flex items-center gap-4 text-base font-medium sm:gap-7">
                <a href="/#pricing" className={`inline-flex ${link}`}>
                    Pricing
                </a>
                <a href="/#questions" className={`hidden sm:inline-flex ${link}`}>
                    Questions
                </a>
                <a href="/login" className={`inline-flex group-data-[signed-in]/root:hidden ${pill}`}>
                    Log in
                </a>
                <a href={HOME_PATH} className={`hidden group-data-[signed-in]/root:inline-flex ${pill}`}>
                    Open Fieldio
                </a>
            </nav>
        </header>
    );
}
