import { CHECKED, planFor, rand, rivals } from "@/lib/site/compare";
import { pageMetadata } from "@/lib/site/seo";
import { CheckList, ClosingCta, MoreLink, TrialActions, h1Class, h2Class, wrap } from "@/components/site/ui";

export const metadata = pageMetadata({
    title: "Fieldio, ServCraft and Tradify compared | Fieldio",
    description: "An honest look at Fieldio next to ServCraft and Tradify: price for your team size, accounting links and where each one is the better choice.",
    path: "/compare",
});

const per = (users: number) => [
    `${rand(planFor(users).price)} (${planFor(users).name})`,
    `${rand(rivals.servcraft.perUser * users)} excl. VAT`,
    `From ${rand(rivals.tradify.perUser * users)} excl. VAT`,
];

const rows: [string, ...string[]][] = [
    ["How you pay", "Flat price per business", `${rand(rivals.servcraft.perUser)} per user`, `From ${rand(rivals.tradify.perUser)} per user`],
    ["2 users, a month", ...per(2)],
    ["5 users, a month", ...per(5)],
    ["15 users, a month", ...per(15)],
    ["Free trial", "30 days", "14 days", "14 days"],
    ["Accounting", "Sage-ready file exports", "Links to Sage, Xero and QuickBooks", "Links to Xero and QuickBooks"],
    ["Extra branches", "Included", "R999 for each branch", "Not listed"],
];

const columns = ["Fieldio", "ServCraft", "Tradify"];

export default function ComparePage() {
    return (
        <>
            <section className={`${wrap} py-12 lg:py-20`}>
                <h1 className={`${h1Class} max-w-[17ch]`}>Fieldio next to ServCraft and Tradify</h1>
                <p className="text-pretty mt-6 max-w-[56ch] text-xl leading-normal text-ink-soft">
                    All three run quotes, jobs, schedules and invoices. The real differences are how you pay, what they connect to, and how long they have been
                    around.
                </p>

                <div className="mt-12 hidden overflow-hidden rounded-3xl bg-white ring-1 ring-line md:block">
                    <table className="w-full text-left">
                        <caption className="sr-only">Fieldio, ServCraft and Tradify compared</caption>
                        <thead>
                            <tr className="border-b border-ink text-lg">
                                <td className="px-6 py-5" />
                                {columns.map((c) => (
                                    <th key={c} scope="col" className={`px-6 py-5 font-semibold ${c === "Fieldio" ? "bg-brand-wash" : ""}`}>
                                        {c}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                            {rows.map(([label, ...cells]) => (
                                <tr key={label}>
                                    <th scope="row" className="px-6 py-4 font-semibold">
                                        {label}
                                    </th>
                                    {cells.map((cell, i) => (
                                        <td key={columns[i]} className={`px-6 py-4 tabular-nums ${i === 0 ? "bg-brand-wash" : "text-ink-soft"}`}>
                                            {cell}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                <dl className="mt-10 flex flex-col gap-4 md:hidden">
                    {rows.map(([label, ...cells]) => (
                        <div key={label} className="rounded-2xl bg-white p-5 ring-1 ring-line">
                            <dt className="text-lg font-semibold">{label}</dt>
                            {cells.map((cell, i) => (
                                <dd key={columns[i]} className={`mt-2 flex justify-between gap-4 ${i === 0 ? "font-semibold" : "text-ink-soft"}`}>
                                    <span>{columns[i]}</span>
                                    <span className="text-right tabular-nums">{cell}</span>
                                </dd>
                            ))}
                        </div>
                    ))}
                </dl>

                <p className="mt-6 max-w-[70ch] text-[0.95rem] leading-relaxed text-mute">
                    From the public pricing pages of{" "}
                    <a href={rivals.servcraft.source} target="_blank" rel="nofollow noopener" className="underline underline-offset-4">
                        ServCraft
                    </a>{" "}
                    and{" "}
                    <a href={rivals.tradify.source} target="_blank" rel="nofollow noopener" className="underline underline-offset-4">
                        Tradify
                    </a>
                    , checked on {CHECKED}. Prices and features change, so check with them before you decide. ServCraft and Tradify are trade marks of their
                    owners, who have no link to Fieldio.
                </p>
            </section>

            <section aria-labelledby="choose-title" className="border-y border-line bg-white">
                <div className={`${wrap} py-16 lg:py-24`}>
                    <h2 id="choose-title" className={h2Class}>
                        Which one should you choose?
                    </h2>
                    <div className="mt-10 grid gap-12 lg:grid-cols-2 lg:gap-20">
                        <div>
                            <h3 className="text-xl font-semibold">Fieldio may suit you if</h3>
                            <CheckList
                                className="mt-5 text-lg text-ink-soft"
                                items={[
                                    "You have 3 to 5 people, or 8 to 15, who need a login",
                                    "You want the CoC record to be part of the job",
                                    "Your techs must not see prices",
                                    "You want to be set up over WhatsApp",
                                ]}
                            />
                        </div>
                        <div>
                            <h3 className="text-xl font-semibold">One of the others may suit you better if</h3>
                            <CheckList
                                className="mt-5 text-lg text-ink-soft"
                                items={[
                                    "You need live sync with Xero, QuickBooks or Sage today",
                                    "You have more than 15 users",
                                    "You have 2 users, or 6 or 7, and price decides it",
                                    "You want a product with years of customer reviews. Fieldio is new",
                                ]}
                            />
                        </div>
                    </div>
                    <div className="mt-12 flex flex-col items-start gap-6">
                        <MoreLink href="/pricing">Work out the price for your team</MoreLink>
                        <TrialActions />
                    </div>
                </div>
            </section>
            <ClosingCta title="Test all three on real jobs" />
        </>
    );
}
