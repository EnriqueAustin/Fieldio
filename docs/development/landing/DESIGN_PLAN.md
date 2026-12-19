# Fieldio landing page: design plan

## Who it's for and where they come from

Owners of South African plumbing, electrical and other trade businesses, mostly arriving from a Facebook group post on a phone. They give the page a few seconds. The one action: start a free 14-day trial on WhatsApp (073 859 5637).

## Stack

Chosen to sit next to Fieldio's own web app (Next.js 14, Tailwind, Radix/shadcn, lucide-react, cva) while staying a fast static site for Netlify:

| Piece         | Choice                                                                             | Why                                                                                             |
| ------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Framework     | Astro 7 (static output)                                                            | Ships HTML with no JS by default, so the page loads fast on mobile data. Netlify hosts it free. |
| Styling       | Tailwind CSS 4 (`@tailwindcss/vite`)                                               | Same utility language as the app. Brand tokens live in `src/styles/global.css` `@theme`.        |
| Components    | shadcn/ui pattern on Radix (Tabs, Accordion) + cva + tailwind-merge, React islands | Same component family as the app. Only the two interactive pieces hydrate (`client:visible`).   |
| Icons         | lucide-react / inline lucide SVG                                                   | Same icon set as the app, so the bolt logo matches.                                             |
| Images        | `astro:assets` with sharp                                                          | The real screenshots are 1170–2880px PNGs; Astro serves resized WebP with `srcset`.             |
| Share preview | 1200×630 PNG rendered from an HTML template with Playwright (`npm run og`)         | A good Facebook link card.                                                                      |

## Research: peer pages studied

Tradify, Fergus, ServCraft (local competitor), Jobber and Housecall Pro.

What we borrow:

- **A lifecycle walk-through** (Tradify's six steps): one job from booked to invoiced, each step with a real screenshot. This becomes the page's spine.
- **Local proof stated plainly** (ServCraft): offline use, rand pricing, Sage, CoC. Our version is stronger on compliance (PIRB CoC with permission control) and tech pricing privacy.
- **A reassurance line under the action**: "14 days free. We set it up with you on WhatsApp."
- **Pricing on the page** (Fergus) in rand, flat per business, which is a real difference from per-user peers.

What we avoid:

- Generic headlines ("Run a stronger service business").
- Promo bars, pop-ups, form-as-hero.
- Ratings, user counts, logo walls and testimonials. We have none yet and won't invent any.
- Demo-first actions. The only action is the WhatsApp trial.

## Art direction

- **Type:** Public Sans (variable, OFL, self-hosted). Sturdy, plain, readable on cheap Android screens. Tabular figures for prices.
- **Colour:** taken from the product. Ink `#0f172a` (the app sidebar), paper `#f7f8fa` (app background), Fieldio blue `#3a58f2` for actions only, copper `#c4703a` used sparingly for compliance and the founding offer. Logo: the app's lightning-bolt on its blue-to-indigo tile.
- **Imagery:** only real screenshots of the Ridgeway Plumbing & Gas demo company, in a simple phone frame. No stock photos, no illustrations.
- **Restraint:** no eyebrows, badges, glow, gradient text, card trios or numbered "01/02" labels.

## Page sequence (each section answers one new question)

1. **Opening.** What is it? "Job management for South African trades." One line of facts, the WhatsApp action, and the tech's Today screen on a phone.
2. **One job, booked to invoiced.** How does it work? A sticky phone whose screen changes as you scroll through seven steps (booked, scheduled, on the way, on site, CoC, signed off, invoiced). On phones it becomes a swipeable strip.
3. **The office.** What does the office see? A large desktop screenshot with tabs: Today, Dispatch, Quotes, Debtors (shadcn Tabs). Scale change: full-width.
4. **The van.** What do techs get? One-tap Waze/WhatsApp, status drives the clock (no timesheets), prices hidden, patchy signal.
5. **Compliance.** Can it do CoCs? PIRB CoC form, only permitted users can issue one.
6. **Getting paid.** How does money come in? Quotes with options and e-signature, 15% VAT invoices, pay links, debtors, Sage exports.
7. **Everything else.** What else is in it? A compact, scannable list grouped by area from FEATURES.md.
8. **Pricing.** What does it cost? Solo R349, Team R799, Crew R1,499, flat per business per month, with the founding offer (first 10 firms: Team at R499 for 12 months).
9. **Questions.** Trial, offline, techs and prices, CoC, Sage/Xero, payments (shadcn Accordion).
10. **Close.** Start the trial on WhatsApp, with the number written out.

Phones: a slim sticky WhatsApp bar appears after the opening scrolls away.

## Open items for the owner

- **VAT wording** on prices is undecided, so the page says nothing about VAT on prices yet. Add it in `src/data/site.ts` once decided.
- **Card details for the trial**: unknown, so the page doesn't claim "no credit card".
- **Site URL**: Open Graph tags use Netlify's `URL` build variable automatically. Set a custom domain later and it follows.
