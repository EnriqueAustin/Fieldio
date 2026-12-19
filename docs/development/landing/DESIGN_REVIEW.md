# Design review: 19 Dec 2026

Two independent passes ran with the impeccable critique method:

- **Design review:** Nielsen heuristics, personas and claim checks against `marketing/FEATURES.md`.
- **Technical audit:** impeccable detector on the source and at 390×844 and 1440×900, plus accessibility, performance, responsive layout and share metadata.

## Scores before fixes

- **Heuristics:** 22/36, rated Acceptable to Good. Heuristic 7 was marked n/a because this is a one-action page.
  - Strongest: match with the real world. The copy uses local language and real screenshots.
  - Weakest: error prevention, and help and documentation. Pricing and trial terms leave questions open.
- **Technical audit:** about 16/20, rated Good.
  - The source scan was clean.
  - No horizontal overflow at 320, 390, 768, 1024 or 1440.
  - The first view loads no JavaScript. The hero image is the largest element, and it is eager with high priority.
  - The share card is 1200×630 with absolute URLs.

## Fixed

| Finding                                                                       | Fix                                                                                                     |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| The main story was a sideways strip on phones, so most people saw only step 1 | Steps now stack vertically on every screen size, with a numbered rail and a cropped screenshot per step |
| Inactive step headings on desktop were at 2.2:1 contrast                      | Now `text-mute`, about 5.6:1                                                                            |
| Closing paragraph was at 4.4:1 on blue                                        | Now solid white                                                                                         |
| Electricians were left out, and "CoC" read as electrical                      | Now "Plumbing CoCs…", plus a line saying the checklists and forms work for other trades                 |
| Founding offer was buried in the middle price card                            | Added a note in the hero, plus an "Ask for the founding offer" WhatsApp link with a pre-filled message  |
| No fallback for desktop visitors without WhatsApp                             | The number is printed under the hero button                                                             |
| The offline claim went further than FEATURES.md                               | Now "keeps their jobs on hand when the signal drops"                                                    |
| "Follow a real job" (the screens show several jobs)                           | Now "Follow a job"                                                                                      |
| "You see when it's paid" isn't in FEATURES.md                                 | Removed. The step now names the PayFast or Stripe pay link                                              |
| Desktop screenshots were unreadable on phones                                 | Office tabs now show a zoomed crop on phones                                                            |
| Feature list was 31 items open on phones                                      | The four groups collapse on phones and stay open from tablet width up                                   |
| Desktop journey was mostly empty scroll, and the last sticky step was clipped | Steps are shorter (44vh) with bottom padding                                                            |
| Header and offer links were under 44px tall                                   | Now at least 44px                                                                                       |
| The sticky phone bar's link was focusable while hidden, before JS ran         | It now starts with `tabindex="-1"`                                                                      |
| Tab buttons were skipped by keyboard before the island loaded                 | The tabs island now loads with `client:idle`                                                            |
| Price row overflowed at 320px with large text                                 | The row now wraps                                                                                       |
| Hero heading was over the 6rem display limit                                  | Capped at 6rem                                                                                          |
| Two number formats                                                            | Prices now use the SA format with a space (R1 499)                                                      |

## Not fixed: needs the owner

1. **VAT wording on prices.** South African buyers will ask straight away. Add one line under the price cards in `src/data/site.ts` and `index.astro`.
2. **What happens on day 15.** Is there a card or debit order, a contract, and how do you cancel? Add an FAQ once decided.
3. **Who is behind Fieldio.** A name, face, town or company name in the footer is the strongest trust signal available while there are no testimonials. Don't add any of these unless they're true.
4. **Reply time on WhatsApp**, for example "we usually reply within a few hours on weekdays". Only add it if it's true.
5. **Whether every plan has every feature.** If so, say it under the pricing heading.
6. **Solo = 1 user.** The page says "1 user" for Solo. Confirm this.
7. **Demo data in the screenshots.** The office screens show 15 open emergencies, and the aged-debtors screen shows a large overdue total. Consider re-shooting with calmer demo data.
