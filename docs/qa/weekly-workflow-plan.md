# QA plan: one working week at a small plumbing firm

**Goal:** run Fieldio the way a real customer would for one Monday-to-Friday week, and decide whether it is ready to sell to the first paying firms.

**Firm:** Mthembu Plumbing & Gas, Durban. Owner plus two office staff, two technicians, one bakkie each. Residential and small commercial work, PIRB-registered for geyser installs.

## User roles

| Person                                                                                                | Fieldio role | Device         | What they do in the week                                                                                 |
| ----------------------------------------------------------------------------------------------------- | ------------ | -------------- | -------------------------------------------------------------------------------------------------------- |
| Sipho Mthembu, owner                                                                                  | ADMIN        | Laptop         | Sets up the company, team, price book and forms; quotes big jobs; reads the Friday reports               |
| Thandi Nkosi, dispatcher                                                                              | DISPATCHER   | Laptop         | Books jobs, assigns techs, reschedules, slots in an emergency                                            |
| Nomsa Dlamini, office admin                                                                           | OFFICE       | Laptop         | Invoices, records EFT payments, chases the overdue body corporate, runs statements and the Sage export   |
| Bongani Zulu, plumber (PIRB, can issue CoC)                                                           | TECHNICIAN   | Phone, 390x844 | Geyser replacement with CoC, works part of the day with no signal                                        |
| Lerato Mokoena, plumber (no CoC permission)                                                           | TECHNICIAN   | Phone, 390x844 | Blocked drain, leaking tap, the emergency call-out, a two-person job with Bongani                        |
| Customers (Mrs Naidoo, Mr van der Merwe, Umhlanga Ridge Body Corporate, Ms Khumalo, Spice Route Café) | No login     | Phone          | Open the quote link, sign and accept (or decline), track the tech, view and pay the invoice, book online |

## The week

Jobs are booked on the real calendar for Mon 21 to Thu 24 Dec 2026. Fri 25 Dec is Christmas Day, a public holiday, so we check whether the app warns about it. When a tech works a future job, the dispatcher first moves it to today ("customer asked if we can come earlier"), which also tests rescheduling.

### Monday: set up and sell

1. Owner signs in with the temporary login from `create-company`.
2. Settings → Company: logo, VAT number, bank details for EFT, business hours, invoice terms.
3. Settings → Team: add the dispatcher, office admin and both techs. Tick Issue CoC for Bongani only. Set cost per hour. Check how each new user gets their password with email switched off.
4. Price book: about ten real items (geyser 150 L, valves, labour per hour, call-out fee) with cost and sell prices.
5. Forms: switch on the PIRB plumbing CoC and limit it to geyser jobs.
6. Customers: five customers, including a body corporate with two sites and 30-day terms.
7. Quotes: geyser replacement for Mrs Naidoo with good/better/best options, a drain quote for Mr van der Merwe, a maintenance quote for the body corporate. Send them.
8. Customer opens the quote link on a phone: Mrs Naidoo signs and accepts one option, Mr van der Merwe declines.
9. Turn the accepted quote into a job. Book and assign the week's jobs, including one two-person job.

### Tuesday: techs in the field

1. Bongani's phone: today's list, start route, arrive, checklist, PIRB CoC form, parts and labour from the price book, before and after photos, customer signature, complete. No prices visible anywhere.
2. Part of that job is done offline: checklist, photo, signature and completion with the network off, then back online. Everything must sync and the office must see it.
3. Lerato's phone: blocked drain, then tries to open the CoC form (must be refused). Asks the office for a quote.
4. Dispatcher watches the board update live.

### Wednesday: the day changes

1. Customer phones to move a job: dispatcher reschedules by drag and drop and by editing, with "tell the customer" on.
2. Emergency: Spice Route Café's drain is blocked. Dispatcher creates a priority job, uses suggest-a-tech or free-slot search, assigns Lerato.
3. A job is cancelled.
4. Two-person job: Bongani and Lerato both work it from their phones.
5. Customer opens the "on the way" tracking link.

### Thursday: get paid

1. Ready-to-invoice queue: invoice the completed jobs. Line items must match what the techs used, with correct prices and 15% VAT.
2. Send invoices. Customer opens the invoice link, downloads the PDF, sees how to pay (payment keys are off, so check the page handles that).
3. Record EFT payments: one in full, one part payment.
4. The body corporate invoice is moved past its due date (test step in the database, logged). Chase it: reminder, statement.
5. Issue a credit note for an overcharge.

### Friday: close the week

1. Aged debtors, KPI dashboard, job costing and margin, timesheets (driven by job status), tech earnings.
2. Sage export: download and open the files.
3. Owner's view: can Sipho see how the week went?
4. Public booking page: a new customer books for next week and it shows up for the office.

## How we run it

- **Separate database:** `fieldio_qa`, created fresh with migrations. The dev database and `fieldio_demo` are not touched, and no seed script runs.
- **Servers:** API on port 3021, production web build on port 3020 (`.next-qa`), started from `.claude/launch.json` (`qa-api`, `qa-web`, `qa-s3`).
- **Nothing goes out:** Stripe, Resend, Twilio, WhatsApp and push keys are empty, so the API logs each message as a dev stub in `NotificationLog`. PayFast is off in company settings. Photos go to a local file-backed S3 stand-in.
- **Browser:** Playwright Chromium, headless. Office at 1440x900, techs and customers at 390x844 with touch. Offline uses `context.setOffline(true)` on the production build so the service worker is real.
- **Agents, by role and day:**
  - Wave 1: Monday office set-up and sales (one agent, since everything later depends on it).
  - Wave 2, in parallel: Bongani's phone, Lerato's phone, the dispatcher.
  - Wave 3, in parallel: office finance and Friday reports, the customer on a phone.
- **Test steps outside the app** (setting a password, back-dating a due date, reading a customer link from the message log) are written down in the findings so they are not mistaken for app behaviour.
- **Output:** `docs/qa/weekly-workflow-report.md`, with screenshots in `docs/qa/screenshots/`.

## Severity

- **Blocker:** a firm cannot finish a core step of the week (or loses money, data or compliance), with no workaround.
- **Major:** the step can be done, but it is wrong, confusing or slow enough that a firm would complain or churn.
- **Minor:** cosmetic, wording or a small annoyance.

Each issue is also marked **Blocks first sale: yes/no**: would we be embarrassed or lose the deal if the first paying plumbing firm hit it in their first week?
