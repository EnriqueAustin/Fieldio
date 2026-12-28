import { whatsapp } from "@/lib/site/content";
import { Logo } from "./logo";

const link = "inline-flex min-h-11 items-center whitespace-nowrap underline decoration-white/30 underline-offset-4 hover:text-white hover:decoration-white";

export function SiteFooter() {
    return (
        <footer className="bg-ink text-white/70">
            <div className="mx-auto flex max-w-[84rem] flex-col gap-6 px-5 pb-12 pt-12 sm:px-8 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-col items-start gap-4">
                    <Logo dark />
                    <p className="max-w-[46ch] text-[0.95rem]">
                        Job management for South African trades. Screens show the Ridgeway Plumbing &amp; Gas demo company.
                    </p>
                </div>
                <nav aria-label="Footer" className="flex flex-wrap gap-x-6 text-[0.95rem] lg:max-w-[36rem]">
                    <a href={whatsapp.href} target="_blank" rel="noopener" className={link}>
                        WhatsApp {whatsapp.display}
                    </a>
                    <a href="/free-quote-maker" className={link}>
                        Free quote maker
                    </a>
                    <a href="/hourly-rate-calculator" className={link}>
                        Hourly rate calculator
                    </a>
                    <a href="/privacy" className={link}>
                        Privacy
                    </a>
                    <a href="/terms" className={link}>
                        Terms
                    </a>
                </nav>
            </div>
        </footer>
    );
}
