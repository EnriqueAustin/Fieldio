# Daily-use screen audit vs competitors (2026-11-27)

**Scope:** the 20 screens a small SA trade business (1–15 people) uses day to day, in order of how much they're used. It covers branch `feat/business-ready`, including this week's redesign.

**Method:** I walked each screen in the running app with the right role, on demo data (AquaFlow Plumbing):
- tech: Sipho, phone viewport (375px);
- office and owner: admin, 1440px desktop.

I backed up what I saw by reading the code. The competitor comparisons come from public product knowledge of ServCraft, Jobber, ServiceM8, Tradify, Fergus, simPRO and Housecall Pro, not from hands-on trials. I didn't click through competitor apps.

**Scores** are out of 100 for the **daily job the screen does**, not for features in general. Roughly:
- 85+ is on par with or better than the best competitor;
- 70 means usable with clear gaps;
- under 60 will annoy users in week one.

## Summary

| # | Screen | Who | Score | Biggest gap |
|---|---|---|---|---|
| 1 | Tech: Jobs home | Tech | **82** | 32 stale overdue jobs bury today's work (office has no clean-up tool) |
| 2 | Tech: Job → Work tab | Tech | **76** | Long scroll; no office attachments (plans, quote PDF) |
| 3 | Tech: Job → Done tab | Tech | **80** | No in-person card payment (Yoco / SnapScan) |
| 4 | Tech: Job → Media tab | Tech | **68** | No photo markup / before-after tagging |
| 5 | Tech: Schedule | Tech | **48** | Agenda buried under stat cards and 32 undated overdue cards |
| 6 | Tech: Van stock | Tech | **72** | No restock request, scan or van-to-van transfer |
| 7 | Tech: Hours | Tech | **74** | Shows 0h with a job "on site for 20 days" (needs a check) |
| 8 | Office: Today home | Office | **76** | No "who is where right now" strip or call-back to-dos |
| 9 | Office: Dispatch board | Office | **56** | Board shows only ~36% of the day at 1440px; no week-by-tech view |
| 10 | Office: Jobs list | Office | **82** | No bulk actions (reschedule, close, invoice) |
| 11 | Office: Job detail | Office | **78** | No multi-visit / visit history on one job |
| 12 | Office: New job (quick create) | Office | **58** | Raw date boxes; no "who's free when" |
| 13 | Office: Customers list | Office | **64** | Card grid with no balance, last job, filters or sort |
| 14 | Office: Customer record | Office | **80** | No Call / WhatsApp / New quote buttons |
| 15 | Office: Bookings | Office | **58** | No acknowledgement to the customer; urgent requests not flagged; 20-day-old "NEW" |
| 16 | Owner: Business dashboard | Owner | **70** | No aged debtors (30/60/90) or revenue per tech |
| 17 | Owner: Invoices | Owner | **76** | "Billed (this page)" total is misleading; no ageing buckets |
| 18 | Owner: Quotes | Owner | **64** | **Quotes never auto-expire, so an expired quote can still be converted at old prices** |
| 19 | Owner: Job costing | Owner | **70** | Every price-book cost price is blank, so margins are always "incomplete" |
| 20 | Setup: Price book / Forms / Team | Owner | **70** | No markup rules or kits; cost-price gap not surfaced |

**Weighted by daily use: about 70/100.** The tech core loop (screens 1–4, 7) and the office job flow (screens 10–11) are now at or near competitor level. Five screens hold the score down, and they're the ones used most:

- the **dispatch board** (9);
- the **tech Schedule** (5);
- **quick create** (12);
- **bookings** (15);
- **quotes** (18).

---

## Technician (phone)

### 1. Jobs home: 82
**Good:**
- The day summary shows left today, done and overdue.
- The "Up next" card has a progress stepper and Navigate / Waze / Call / WhatsApp buttons.
- When completion is blocked, "Finish closeout" opens the tab with the blocker.
- Job rows lead with the time, grouped Overdue / Today / Upcoming; overdue and upcoming collapse to 3.
- Today's route, offline-first, pull to refresh, live updates when the office moves a job.

This matches or beats Jobber and ServiceM8 on the "what's next" moment.

**Gaps:**
- **Stale work drowns today.** The demo tech has 32 overdue ASSIGNED jobs dating back weeks. That's a data problem, but the office has no tool to fix it: no bulk reschedule, close or unassign. Real companies will build up the same backlog. *(Office fix, see screen 10.)*
- There's no small map of today's stops on the home screen. ServiceM8 and Housecall Pro show one; this app shows only the route list.
- The "Up next" pick puts *any* ON_SITE job first. A 20-day-old multi-day job beats today's 08:00 job. Prefer jobs scheduled today, then paused multi-day work.

### 2. Job → Work tab: 76
**Good:** site history at the address, a checklist with a progress bar, forms and CoCs with offline photos, parts from the price book (no prices shown), optional field quoting, expenses with a receipt photo. Prices never reach the phone.

**Gaps:**
- **No documents from the office.** There's no place for plans, the accepted quote PDF, or a COC from a previous visit. Fergus, simPRO and ServCraft all attach job files.
- It's one long scroll: site history, then checklist, forms, parts, quote, expenses. A short "what to do" summary card at the top would help: the office's notes, the checklist count and required forms.
- No barcode or QR scan to add parts (simPRO, ServiceM8).

### 3. Job → Done tab: 80
**Good:** four numbered steps (checklist, signature, summary, invoice plus pay link), a status-driven clock, and the signature pad folds away once signed. ServCraft and Tradify need more taps for the same job.

**Gaps:**
- **No in-person card payment.** In SA, Yoco and SnapScan on site are normal. Jobber and Housecall Pro have tap-to-pay. A pay link the customer opens later is weaker for a "pay before I leave" customer.
- No customer rating or Google review prompt at sign-off. A review scheduler exists, but it isn't visible to the tech.

### 4. Job → Media tab: 68
**Good:** camera-first capture, offline queue, resized on the phone, captions, notes, dictation in en-ZA, and refused uploads now show "Not uploaded".

**Gaps:**
- **No photo markup** (arrows, circles, text on a DB board or leak photo). CompanyCam-style markup is standard in ServiceM8 and Housecall Pro.
- No before / during / after tag. The customer summary and CoC can't pick "after" photos automatically.
- No video clips.

### 5. Schedule: 48 (worst tech screen)
**What it does:** four stat cards, then **all overdue jobs, uncollapsed, showing a time but no date** ("1:00 PM Johannesburg"), then a day-by-day agenda.

**Problems:**
- With a backlog, the agenda the screen exists for sits below 32 cards.
- An overdue card without a date reads like a job *today*.
- There's no day strip (Mon to Sun) to jump to a day, no "tomorrow" shortcut, and no week map.

**Competitors:** Jobber, ServiceM8 and Tradify open the schedule on a date strip and that day's visits.

**Fix:**
- Lead with a 7-day date strip and the selected day's agenda.
- Move overdue into a single collapsed "Overdue (32)" line with dates.
- Drop the stat cards, or shrink them to one line.

### 6. Van stock: 72
**Good:** stock count, low stock, minimum levels, quick +/−, "Use on job".

**Gaps:**
- No "request restock" to the office (ServiceM8, simPRO).
- No barcode scan.
- No van-to-van transfer from the phone. The API has `InventoryTransfer`; the tech UI doesn't use it.

### 7. Hours: 74
**Good:** automatic from job status, travel vs on-site split, and techs can't edit hours (matches your rule).

**To check:** the demo tech shows "Clock is off, 0h this week" while a job reads "On site for 20 days". That's most likely the 12-hour auto-cut plus old seed data, but confirm that a genuinely running on-site job shows a running clock here. "On site for 20 days" on the job card is also odd: cap the label (for example, "On site since 6 Nov").

---

## Office (desktop)

### 8. Today home: 76
**Good:**
- today's run with progress;
- unassigned work, new bookings and emergencies;
- **Ready to invoice** (34 jobs) linked to the To invoice tab;
- a Today / Business switch.

This matches Jobber's home.

**Gaps:**
- **No "who is where right now" strip.** Each tech's status (on site at X, en route, free, on leave) belongs on Today, not only on the dispatch board.
- No to-dos or call-backs: "phone Mrs X back about the quote", follow-ups due. Jobber's home is built around this.
- No "quotes awaiting reply" or "overdue invoices" tiles. Owners check these daily.

### 9. Dispatch board: 56 (the office's main screen; top priority)
**Good:**
- tech and van lanes, drag and drop from Unscheduled, click a slot to create;
- suggest-tech with skills, clashes and leave;
- live map, fullscreen wall board, business-hours window;
- "On leave" status, and a calendar view as an alternative.

**Problems:**
- **The board gets the leftover width.** The unscheduled panel (left), the map (right) and four stat tiles leave the timeline **449px of a 1,232px day at 1440px**, about 36% of 07:00–18:00. Dispatchers scroll sideways all day. ServiceM8, Housecall Pro and Jobber give the board the full width, with collapsible side panels.
- **No week-by-tech view** (techs as rows, days as columns). It's the standard for planning more than one day and for builders. The calendar view is FullCalendar week/month, not per tech.
- No drive time or gaps between jobs on a lane. Travel is only on the tech's "Today's route".
- No multi-select or bulk move ("rain day: shift all of Pieter's jobs to tomorrow").

**Fix:**
- Make the side panels collapsible (default collapsed under 1600px) and move the stat tiles into one line.
- Add a "Week" board mode with techs as rows, days as columns and job chips.
- Show the drive gap between consecutive jobs on each lane.

### 10. Jobs list: 82
**Good** (after this week): server-side search covering title, customer, address and job #; tabs with counts (Unscheduled, In progress, To invoice, Canceled); tech and date filters; names instead of emails; mobile cards; export follows filters.

**Gaps:**
- **No bulk actions:** select, then reschedule, reassign, close or cancel, or create invoices. That's the missing tool for the 32-overdue backlog (screen 1).
- No job value column for office roles. Fergus and simPRO show it.
- No saved views ("My Pretoria jobs").

### 11. Job detail: 78
**Good:**
- "Next step" banner (assign, invoice, send draft, chase payment with a copy pay-link button, paid);
- Call / WhatsApp / Email, follow-up job, office controls (edit, reassign, reopen, cancel, mark complete);
- line items, checklist, finance, expenses, photos, forms and certificates;
- honest job costing.

**Gaps:**
- One job equals one visit. There's no visit list for "back tomorrow with the part" (Fergus, Tradify, simPRO). Pause and follow-up cover part of this.
- No job-level documents for the tech (see screen 2).
- The stepper doesn't show PAUSED.

### 12. New job (quick create): 58
**Good:** existing-customer search (server-side), site picker (auto when there's one), templates with durations, tech or van assignment, conflict checks on save.

**Problems:**
- **Scheduling is two raw date-time boxes** with no idea who's free. Jobber and Housecall Pro show availability, and ServCraft suggests slots. The office books a time, then learns about a clash from a 409.
- It's one long single-column form, with half the screen empty. Customer and site should sit on the left, and job and schedule on the right, so a phone booking fits on one screen.
- No address autocomplete or geocode check, which matters for rural plots that don't geocode.
- No "this is really a quote" path: turning the call into a quote request instead of a job.

**Fix:**
- A two-column layout.
- A "Next free" strip: the first three open slots per suitable tech for the template's duration, reusing the booking-window and clash logic.

### 13. Customers list: 64
**Good:** server search, import and export, site and job counts.

**Gaps:**
- It's a card grid. It needs a table with outstanding balance, last job date, next job and tags, plus sort and filters ("owes money", "no job in 12 months", for maintenance campaigns).

### 14. Customer record: 80
**Good:** lifetime value, outstanding, a full activity thread (calls, jobs, quotes, invoices, payments), sites and equipment, billing details for SARS invoices.

**Gaps:**
- The phone and email are plain text. Add Call / WhatsApp / Email buttons, plus **New quote** next to New job.
- No "send portal link" or statement action in the header.

### 15. Bookings: 58
**Good:** status tabs, request detail, convert to job (idempotent), and the new arrival-window booking page with SA fields.

**Problems:**
- **The customer gets no acknowledgement** ("Thanks, we've got your request for Fri 08:00–10:00"). Every competitor sends one.
- **No urgency handling.** "Burst pipe… water spraying everywhere. Please come urgently!" sits as an ordinary NEW request, and two NEW requests are 20 days old with no alert.
- Converting only makes a job. "Can you quote?" requests need **convert to quote**.

**Fix:**
- An auto-acknowledgement by WhatsApp or SMS.
- An "Emergency" checkbox on the booking page that flags the request.
- A NEW-request age badge and a Today-home alert after 1 working hour.
- Convert to quote.

---

## Owner

### 16. Business dashboard: 70
**Good:** revenue, outstanding, jobs, conversion, utilisation, a revenue trend, the quote funnel, jobs by status.

**Gaps:**
- No aged debtors (current / 30 / 60 / 90+).
- No revenue or gross profit per tech.
- No month-to-date vs last month.

### 17. Invoices: 76
**Good:** status tabs, search, outstanding total, record an EFT batch, generate invoices, export, VAT-correct tax invoices, pay links.

**Gaps:**
- "Billed R49 944 (this page)" is a page-only sum, which looks like a business total. Show a server-side total, or drop it.
- No ageing buckets.
- No multi-select "send reminder". Dunning exists as a separate module and is off by default.

### 18. Quotes: 64
**Good:** pipeline value, status tabs, automatic follow-ups every 6 hours, options (good / better / best), e-sign approval, convert with a site picker.

**Problems:**
- **Bug: nothing sets EXPIRED.** A quote past `validUntil` stays SENT. Peter Okonkwo's (valid until 21 Nov) is still SENT on 27 Nov, and it can still be approved and **converted at the old prices**.
- No "viewed" tracking: the estimate has `sentAt` but no `viewedAt`. Jobber and ServiceM8 show "Viewed 2×".
- No "won / lost reason" on decline.

### 19. Job costing: 70
**Good** (new this week): materials at cost, labour from clocked time × hourly cost, receipts, margin %, and it says when data is missing.

**Gaps:**
- **The price book has no cost prices at all in the demo** (the COST column shows "—" everywhere), so every job shows "Incomplete". Prompt for cost prices: highlight missing costs in the price book, and show "x items missing cost" on its header.
- No quoted vs actual (Fergus's headline feature).

### 20. Setup: Price book, Forms, Team, Company: 70
**Good:**
- **Price book:** CSV import, categories, cost and margin columns.
- **Forms:** builder with signature, photo and table fields; CoC restriction; required forms scoped to job types; customer-facing PDFs.
- **Team:** Issue CoC, cost per hour, leave, skills.
- **Company:** logo, VAT, EFT details, business hours.

**Gaps:**
- No markup rules (cost + %).
- No kits or bundles (a "geyser install kit" of 8 parts).
- No supplier price-list update.
- The demo company has no SANS 10142-1 electrical template installed, so add it from the library when onboarding electricians.

---

## What to build next, in order

| Priority | Item | Screens | Size |
|---|---|---|---|
| **P0** | Quote auto-expiry, and block approving or converting expired quotes (money correctness) | 18 | S |
| **P0** | Dispatch board: collapsible side panels, board full width, one-line stats | 9 | S |
| **P0** | Tech Schedule: date strip and day agenda first, collapsed dated overdue | 5 | S–M |
| **P0** | Bookings: customer acknowledgement, emergency flag, age alert, convert to quote | 15 | M |
| **P1** | Quick create: two columns, and "next free slots" from availability | 12 | M |
| **P1** | Jobs list bulk actions (reschedule, reassign, close, invoice) to clear stale backlogs | 10, 1 | M |
| **P1** | Dispatch week-by-tech board | 9 | M–L |
| **P1** | Customer record: Call / WhatsApp / New quote / portal link; customers table with balances | 13, 14 | S |
| **P1** | Price book: highlight missing cost prices, markup rules | 19, 20 | S–M |
| **P2** | Photo markup and before/after tags | 4 | M |
| **P2** | Job documents visible to the tech (plans, quote PDF) | 2, 11 | M |
| **P2** | In-person card payments (Yoco) on the Done tab | 3 | L (integration) |
| **P2** | Today home: tech status strip, call-back to-dos, quotes awaiting reply | 8 | M |
| **P2** | Quote viewed tracking, decline reasons | 18 | S |
| **P2** | Aged debtors on the dashboard and invoices | 16, 17 | S |
| Later | Multi-visit jobs, deposits / progress invoicing, variations (builders) | 11 | L |

The four P0s are small to medium, and they fix the screens the office and techs touch most. Doing them would lift the weighted score from about 70 to the high 70s.

## Notes and caveats
- **Speed on full page load:** a hard page load sat on "Loading access…" for about 20 seconds. Almost all of that was the dev server compiling the route on first visit; the sign-in refresh itself took 0.6 seconds. Recheck on the production build before calling it a problem.
- **Not tested here:** real phones, push alerts, offline replay on a device, and print layouts of PDFs.
- **Competitor claims** come from public product knowledge; verify the specific ones you plan to use in sales material.
