# Tech Bongani (phone) findings
## Summary
Phone (390x844) run as Bongani on J1 (Naidoo geyser), J7 (CoC gate), J4 (crew job, note + part only). Covered: today list, navigate/call/WhatsApp links, start route + tracking SMS, arrive, parts from price book, photos, PIRB CoC form + PDF, customer signature, completion, the full offline scenario (offline for note/photo/part/signature/completion, reopen offline, resync), CoC completion gate, pricing leak sweep, office-URL access, hours, log out offline.
Verdict: the tech console is strong. Offline-first works end to end with exactly-once sync and honours the phone's completion time; the CoC gate blocks completion with a clear reason; no price/cost leaks in any response I inspected (prices stripped server-side). Biggest problem: the CoC "Submit form" button is hidden behind the bottom nav on a 390x844 phone (BON-03), plus the wrong office job page showing "RNaN" if a tech reaches /jobs/<id> (BON-01). Not run: J5 (Thu), checklist tick/blocked test (no job had a checklist), photo markup (not offered), server-side CoC gate bypass probe.
## Issues
### BON-01: Office job page /jobs/<id> opens for a technician: "RNaN" prices, 551px-wide page, Finance/Expenses tabs
- Severity: minor
- Blocks first sale: no
- Where: /jobs/<id> on the phone as TECHNICIAN
- Steps: 1. Sign in as Bongani. 2. Open /jobs/f47afe8f-... directly (or via search results / links).
- Expected: techs are kept on the field console at "/", or the office page degrades cleanly.
- Actual: the office job page renders. Prices are stripped server-side (no leak) but the UI prints "Total: RNaN", "1 × RNaN", "RNaN" on every line item. document scrollWidth is 551 at a 390 viewport (horizontal scroll). Tabs Finance and Expenses are shown; Expenses call returns 403 (console error "You do not have permission").
- Evidence: screenshots/tech-bongani/02-job-j1.jpg, 03-tab-lineitems.jpg
### BON-02: Location ping fires before status change and returns 409 on "Start route"
- Severity: minor
- Blocks first sale: no
- Where: field console, Start route
- Actual: POST /tracking/ping -> 409 "Location is only shared while you're on the way to a job" at 20:46:05.324, the status change (and tracking SMS) lands 86 ms later. Console shows "Failed to load resource: 409". Harmless but the first location point of every trip is lost.
- Code pointer: apps/api/src/modules/tracking/tracking.controller.ts:31
### BON-03: CoC form "Submit form" button sits behind the bottom nav bar (390x844)
- Severity: major (possible blocker on short phones)
- Blocks first sale: yes (every plumber submits this form on every geyser job)
- Where: field console > job > Forms & compliance > Plumbing CoC record, bottom of the form
- Steps: 1. On the phone open the CoC form, fill it in. 2. Scroll to the very bottom.
- Expected: Submit form is fully visible and tappable above the bottom nav.
- Actual: after scrolling to the end the button is at y=780..832 and the nav bar at y=784..844, so only a ~4px sliver of the button shows. Playwright's normal tap is refused ("mobile-nav-bar subtree intercepts pointer events"); I could only submit through a script (DOM click). A real thumb would hit Jobs/Schedule/Hours instead. The form has no bottom padding for the nav.
- Evidence: screenshots/tech-bongani/22b-form-bottom.jpg
### BON-04: Reopening a submitted CoC shows a blank form (and allows a second submission)
- Severity: major
- Blocks first sale: no
- Where: job > Forms & compliance after "Submitted ..."
- Steps: 1. Submit the CoC. 2. Tap the form card again.
- Expected: read-only view of what was submitted, or an "edit" path; at least a warning before a second certificate record.
- Actual: the card says "Submitted Dec 19, 8:53 PM" plus "View certificate PDF", but tapping the card opens an empty form, no warning that one exists.
- Evidence: screenshots/tech-bongani/24-coc-reopen.jpg
### BON-05: Line item quantity cannot be corrected by the technician
- Severity: minor
- Blocks first sale: no
- Where: job > Work > Line Items
- Actual: quoted labour is 4 h, I worked 3 h; rows only offer delete (bin icon). Fix = delete the row and re-add 3 h. Tapping the row does nothing.
- Evidence: screenshots/tech-bongani/14-tap-qty.jpg
### BON-06: Stuck "Waiting" duplicate thumbnail after a photo uploads
- Severity: minor
- Blocks first sale: no
- Where: Media tab, right after adding a photo from gallery
- Actual: two thumbnails appear for one photo (one "Waiting" with upload icon, one BEFORE) for at least 4 s; only one JobPhoto row exists in the DB and a reload shows one. Looks like a duplicate to the user.
- Evidence: screenshots/tech-bongani/16-photo-before.jpg, 17-photos-after-reload.jpg
### BON-07: Offline banner says "Syncing 5 changes..." while the phone is still offline
- Severity: minor
- Blocks first sale: no
- Where: home screen after closing and reopening the app with no signal
- Actual: banner reads "Syncing 5 changes..." (spinner), whereas inside the job it correctly said "You're offline: 5 changes will sync when you reconnect". Misleading, a plumber may think it is uploading.
- Evidence: screenshots/tech-bongani/39-offline-reopened.jpg
### BON-08: Crew/van job J4 does not say who else is on it
- Severity: minor
- Blocks first sale: no
- Where: field console > J4 "Burst pipe in roof - Block A" (van job, no individual tech)
- Steps: 1. Sign in as Bongani. 2. Open J4 from Upcoming (it does appear on his list, good).
- Expected: the job shows the crew ("with Lerato, Crew bakkie") and, ideally, a teammate's notes/parts carry their name.
- Actual: no crew, van or teammate shown anywhere on the job screen, so Bongani cannot tell Lerato is also on it. Own note shows "Bongani Zulu, Dec 19, 9:18 PM" (author name is shown on notes). Lerato had added nothing to J4 yet when I looked, so "her updates appear" is untested.
- Evidence: screenshots/tech-bongani/70-j4-open.jpg, 71-j4-note-part.jpg
### BON-09: Log out while offline does nothing and says nothing
- Severity: minor
- Blocks first sale: no
- Where: Account menu > Log out with the phone offline and 1 queued change
- Actual: tapping Log out leaves the drawer open, no toast, no "you have unsynced changes" explanation. (Not losing the queue is good, but the user will tap repeatedly.)
- Evidence: screenshots/tech-bongani/81-logout-offline.jpg
### BON-10: Office pages open for a technician and show misleading empty states
- Severity: minor (no data leaks; APIs return 403)
- Blocks first sale: no
- Where: /invoices, /reports, /customers, /estimates, /jobs typed into the phone as TECHNICIAN
- Actual: the office page shell renders with its action buttons ("Generate invoices", "Record EFT batch", "Sage Invoices ...") and, for /customers and /estimates, an empty state "No customers yet / Add your first customer" while the API answers 403. /settings, /settings/team, /price-book, /dispatch, /analytics, /payments render a blank page. Nothing should show a tech an invitation to add customers; redirect to Jobs or show "not available for your role".
- Evidence: screenshots/tech-bongani/60-url_customers.jpg, 60-url_invoices.jpg, 60-url_settings_team.jpg
### BON-11: "Complete job" hint mentions a checklist even when the job has none, and no job in the week had a checklist
- Severity: minor
- Blocks first sale: no
- Where: job footer text "Finish the checklist and capture a signature to complete." on J1/J4/J7
- Actual: J1, J4 and J7 have no checklist items (office UI could not add any per the Monday findings), so the "tick items / try to complete with a required item unticked" test could not be run. Done tab correctly says "No checklist on this job". The footer wording is misleading when there is nothing to tick.
- Evidence: screenshots/tech-bongani/10b-job-onsite-full.jpg
## Product notes
- CoC form is a record of the official PIRB certificate: the plumber must type the number from the PIRB portal. Plumbers will ask "does Fieldio issue the CoC to PIRB or do I still log it on their site?" Needs one line of copy on the form. The PDF is titled "Plumbing Certificate of Compliance Record", states the official certificate is the PIRB one, and carries company logo, reg no, certificate no, customer/site, geyser details, 7 pass/fail checks, 5 photos, declaration, signature and "Issued by Bongani Zulu, Licensed Plumber, PIRB-..." (4 pages; "Required photos" heading is orphaned at the bottom of page 1, page 4 holds only the Issued-by block). Reasonable certificate, a bit long.
- Photos placed in the PDF are tiny and uncaptioned beyond the field label; with real site photos they will be fine.
- Required CoC photos (5) are uploaded into the normal job photo gallery too (Media tab shows 6) with caption "Plumbing CoC record ... - Geyser rating plate"; tidy but noisy.
- Time shown on job ("Total time on job, started 20:46") counts from "Start route" (driving) not arrival. Hours page splits travel vs on-site correctly (0h 00m travel, 0h 14m on site). Wording "Total time on job" overstates it.
- Times on one screen mix 12h ("9:00 PM - 11:00 PM") and 24h ("21:00", "23:00") formats.
- Every stop shows "No map location" (addresses are not geocoded); route-order suggestion then has nothing to work with. Navigate/Waze links work from the text address, fine for a plumber.
- Call link is tel:082 555 0101 (local format with spaces); works on phones. WhatsApp link wa.me/27825550101 is correct.
- Start route says it texts a live tracking link; the customer SMS is sent when status changes (logged). Message wording is good ("Bongani Zulu is on the way. Track live: ...").
- Quote request flow for techs ("Ask the office for a quote") is clear and sensible with field quoting off.
- Hours tab exists for techs but is read-only and auto-counted, good (matches "no manual timesheets").
- A plumber in sun with wet hands: Start route and Complete job are 52px tall full-width buttons, nav/line item buttons 44px, good.
## What worked well
- Offline-first (see Offline test): clear banner with exact pending count, optimistic UI, reopen offline from cache, resync exactly once, customer SMS/WhatsApp summary only after everything arrived, server records the phone's completion time (J7 tested with a 78 s offline gap: actualEnd = click time 19:05:23, not sync time 19:06:41).
- CoC gate: J7 shows "Required before completion" up front, Complete job is disabled with "A required form must be submitted before this job can be completed" and again after signing "Submit the required compliance form in the Work tab before completing this job". After the CoC is submitted the button enables; completion then worked (offline too).
- Tech price hiding: GET /price-book, /jobs/assigned/me and line-item POST responses contain no price or cost fields; a tech-supplied unitPrice is ignored and the server prices the line from the price book (copper 3 m stored at R160, cost R95). Line items, forms and the CoC PDF show quantities only.
- Photo capture with caption and Before/After tag, plus gallery option; camera input uses capture=environment.
- Customer sign-off, signed state and re-capture option are clear. Completion summary: "Customer was sent the completion summary automatically".
- Home screen: big "Up next" card with Navigate, Waze, Call, WhatsApp (wa.me/27825550101 is correct E.164), Start route. Van crew job J4 does appear on Bongani's Upcoming list.
## Harness steps
- Re-logged in through the real login form several times: my scripts exited without saving the rotated refresh cookie, so the saved session went stale (my test harness, not an app bug).
- Submitted the CoC form by dispatching a DOM click on the Submit button, because the real tap is blocked by the bottom nav (BON-03). Form data, signature and photos were entered through the UI.
- DB reads only (fieldio_qa): JobLineItem, JobPhoto, JobSignature, DigitalFormSubmission, JobTimelineEvent, AuditLog, NotificationLog. No DB writes.
## Data created
- J1 f47afe8f-...: COMPLETED 21:00 SAST, line items added: 22mm copper pipe x3, Geyser blanket x1 (offline); photos: Before, After (offline) and 5 CoC photos; signature Priya Naidoo; note (offline); CoC submission e0a72bf3-2e06-4cb5-97d1-7abea21b07b1 (number CoC-2026-045512), PDF via "View certificate PDF".
- J7 bb5e3d7a-...: signature Zanele Khumalo, CoC CoC-2026-045513, COMPLETED offline.
- J4 fa0b60e2-...: line item 22mm copper pipe x2, note by Bongani; NOT completed. J4 still ASSIGNED for Lerato.
- Tracking link for J1 (en route): http://localhost:3020/track/1658ceeec5c0f2b440a78247534e8879ff9af659
- Left an offline note on J4 in a context that was then closed (never synced; the browser context was discarded, so no row exists).
## Offline test (J1, key test) - result: PASSED
- Online first, visited tabs, then context.setOffline(true). Banner: "You're offline - 5 changes will sync when you reconnect" (count was exact: note, After photo, part, signature, completion).
- While offline: note saved ("will sync"), After photo added with caption, "Geyser blanket" found in the price-book search (cached) and added, customer name + drawn signature saved ("Signed by Priya Naidoo"), Complete job worked and the card showed "Job completed" and 14:44 total time.
- Closed the page and opened a new one in the same offline context: app shell loaded from the service worker, home showed J1 as Done and "Syncing 5 changes..." (see BON-07).
- Back online: after ~20 s DB shows exactly one of each: JOB_NOTE_ADDED audit row, After photo, Geyser blanket line item, JobSignature (Priya Naidoo), status COMPLETED. Completion SMS/email/WhatsApp summary logged once in NotificationLog after everything arrived.
- Not yet confirmed: whether actualEnd uses the phone's time or the sync time for a long offline period (see below).
