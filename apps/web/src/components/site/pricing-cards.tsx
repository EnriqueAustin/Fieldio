import { foundingHref, plans } from "@/lib/site/content";
import { rand } from "@/lib/site/compare";

export function PricingCards() {
    return (
        <div className="grid gap-4 md:grid-cols-3">
            {plans.map((p) => {
                const featured = "founding" in p;
                return (
                    <div key={p.name} className={`flex min-w-0 flex-col rounded-3xl p-6 sm:p-8 ${featured ? "bg-ink text-white" : "bg-white ring-1 ring-line"}`}>
                        <h3 className="text-xl font-semibold">{p.name}</h3>
                        <p className={`mt-1 ${featured ? "text-white/70" : "text-mute"}`}>{p.users}</p>
                        <p className="mt-8 flex flex-wrap items-baseline gap-x-1.5">
                            <span className="tabular-nums text-[2.8rem] font-[720] leading-none tracking-[-0.02em]">{rand(p.price)}</span>
                            <span className={featured ? "text-white/70" : "text-mute"}>per month</span>
                        </p>
                        <p className={`mt-5 leading-relaxed ${featured ? "text-white/80" : "text-ink-soft"}`}>{p.fit}</p>
                        {"founding" in p && (
                            <p className="mt-6 rounded-2xl bg-copper-deep px-4 py-3.5 leading-snug text-white">
                                <strong className="font-semibold">Founding offer:</strong> the first 10 firms get Team at{" "}
                                <span className="tabular-nums font-semibold">{rand(p.founding)}</span> a month for the first 12 months, then{" "}
                                <span className="tabular-nums font-semibold">R749</span> for as long as they stay.
                                <a
                                    href={foundingHref}
                                    target="_blank"
                                    rel="noopener"
                                    className="mt-2 flex min-h-11 w-fit items-center font-semibold underline decoration-white/60 underline-offset-4 hover:decoration-white"
                                >
                                    Ask for the founding offer
                                </a>
                            </p>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
