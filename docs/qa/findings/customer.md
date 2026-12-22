# Customer findings (phone 390x844, no login)

## Summary
Played the five customers on a phone through the links Fieldio sends: tracking link, job summary and CoC PDFs, customer portal, invoice pay page and PDF, quote approval, and the public booking page (including junk input). Security spot checks (tampered tokens, other customers' IDs, replayed approvals, JSON inspection) found no leaks and no cross-customer access. The portal quote signature is still broken (blocker, re-verified with a real signature), and invoices only reach customers who have an email address, which is 3 of the 5 test customers. Everything else is mostly polish, but several customer-facing details would confuse a 60-year-old homeowner. Not covered: the live "on the way" state (no job was EN_ROUTE while I tested) and card payment (keys off).

Counts: 1 blocker, 3 major, 10 minor.

## Issues

### CUSTOMER-01: Customer cannot sign and accept a quote on the portal (400)
- Severity: blocker
- Blocks first sale: yes
- Where: /portal/<token> > Estimates > Approve quote > Approve & sign (re-verified on Q3, Umhlanga Ridge Body Corporate)
- Steps: 1. Open the body corporate portal link on a phone. 2. Estimates tab, tap "Approve quote". 3. Type "Mr Pillay", draw a signature, tap "Approve & sign".
- Expected: quote becomes APPROVED and a job is created.
- Actual: red banner "Validation failed". API returns 400 `signatureUrl: String must contain at most 5000 character(s)`. The request body was 18.8 KB (PNG data URL from the canvas). Nothing changes; the customer has no way to continue and no hint what is wrong. Q3 is still SENT. Workaround is the office approving on the customer's behalf (no real signature).
- Evidence: screenshots/customer/q3-signed-before-submit.jpg, screenshots/customer/q3-after-submit.jpg
- Code pointer: apps/api/src/modules/portal/portal.controller.ts:22 (max 5000) vs apps/web/src/app/portal/[token]/page.tsx:69 (canvas.toDataURL PNG). The tech signature path allows 400,000 (digital-forms.service.ts:40).

### CUSTOMER-02: The portal quote shows totals only, no line items
- Severity: major
- Blocks first sale: yes (customer signs without seeing what they are agreeing to)
- Where: /portal/<token> > Estimates
- Steps: open any quote in the portal.
- Expected: list of items, quantities and prices, and the notes (as on the invoice page).
- Actual: only Subtotal, VAT and Total plus Approve/Decline. The API already returns `items` (name, quantity, unitPrice) but the page does not render them. There is also no option to ask for changes, no deposit, and "Estimate #f3648f07" is the only reference (no quote number).
- Evidence: screenshots/customer/q3-estimate.jpg, screenshots/customer/portal-naidoo-estimates.jpg

### CUSTOMER-03: Invoices are only sent by email; customers with just a phone number never get a link
- Severity: major
- Blocks first sale: yes (3 of 5 test customers, and WhatsApp-first SA households, have no email)
- Where: office "Send invoice" and the customer portal
- Steps: 1. Customer has phone only (van der Merwe, Khumalo, Spice Route). 2. Office sends the invoice (INV-00003 is SENT). 3. Check NotificationLog and the customer's portal.
- Expected: SMS/WhatsApp with the pay link, as the quote and "job complete" messages do.
- Actual: only `invoice_sent` EMAIL rows exist (Naidoo, Pillay). Nothing is sent to phone-only customers. Their invoice has `publicToken: null`, so the portal row for INV-00003 shows just "Total / Due / SENT" with no "Pay now" and no way to open or download it. The office sees status SENT.
- Evidence: screenshots/customer/portal-vdm-invoices.jpg
- Code pointer: Invoice.publicToken is only created on email send (see NotificationLog template invoice_sent).

### CUSTOMER-04: The portal has no job detail, so "view full set of photos in the portal" leads nowhere
- Severity: major
- Blocks first sale: no
- Where: job summary PDF and /portal/<token> Jobs tab
- Steps: 1. Open the job summary PDF ("7 photos captured on site. View full set in the customer portal."). 2. Open the portal and tap the completed job.
- Expected: a job page with photos, items and the CoC download.
- Actual: job cards are not tappable. The API endpoint `/public/portal/<token>/jobs/<id>` exists and returns photos, items and the invoice, but the UI never calls it. The CoC and summary PDFs can only be reached through the one-off message link.
- Evidence: screenshots/customer/summary-pdf.jpg, screenshots/customer/portal-naidoo.jpg

### CUSTOMER-05: Booking page accepts any phone text, long text gives a bare "Validation failed", and Christmas Day is bookable
- Severity: minor (phone), minor (error text), minor (holiday)
- Blocks first sale: no
- Where: /book/<companyId>
- Steps: 1. Enter "abcdefg" as the mobile number, fill address and issue, submit. 2. Paste 20,000 characters in "What's going on?". 3. Look at the day strip.
- Actual: 1. Accepted (201), stored as "abcdefg"; no confirmation SMS is possible, the office cannot call the customer. 2. API 400 "String must contain at most 2000 character(s)" but the page only shows "Validation failed" (no field, no limit shown, no maxlength on the textarea). 3. Fri 25 Dec (public holiday) and every other holiday is offered as a normal day with 4 slots; Sat/Sun are correctly absent and slots stay inside 07:30-15:30 arrival windows. Empty phone and missing address/suburb are blocked by the browser (required).
- Evidence: screenshots/customer/book-initial.jpg, screenshots/customer/junk-long-text.jpg, screenshots/customer/junk-letters-phone.jpg

### CUSTOMER-06: Invoice line-item columns collide on a 390px phone
- Severity: minor
- Blocks first sale: no
- Where: /pay/<token>
- Actual: with 4-digit amounts the QTY, PRICE and TOTAL columns run together ("1R 5 450,00R 5 450,00", "R 520,00R 2 080,00"). Readable for small amounts only.
- Evidence: screenshots/customer/pay-naidoo.jpg

### CUSTOMER-07: Invoice PDF header text overlaps
- Severity: minor
- Blocks first sale: no
- Where: invoice PDF download (/public/payments/invoices/<token>/pdf)
- Actual: the company email line is printed on top of the "Bill to" label above the customer name; both unreadable. The rest of the PDF (VAT number, VAT 15%, EFT details, reference, amount paid, balance due) is correct. No customer VAT number is shown (needed on tax invoices over R5,000 when the buyer is VAT-registered, e.g. the body corporate).
- Evidence: screenshots/customer/invoice-pdf.jpg

### CUSTOMER-08: Portal money and balance presentation
- Severity: minor
- Blocks first sale: no
- Where: /portal/<token>
- Actual: amounts shown as "R 11488.50" and "R 8488.50" (no thousands separator) while the pay page uses "R 11 488,50". The invoice row of a PARTIAL invoice shows "Total R 11488.50" but not the balance (the header "Outstanding" does show it). "Pay now" is shown even though card and PayFast are off; it opens the EFT details page, which is fine, but the label promises a payment. A paid invoice (INV-00001) has no link at all.
- Evidence: screenshots/customer/portal-naidoo-invoices.jpg

### CUSTOMER-09: Overdue invoice and expired link pages give the customer nothing to act on
- Severity: minor
- Blocks first sale: no
- Where: /pay/<token> for the back-dated INV-00006; /portal/<token> with an expired token
- Actual: the overdue invoice page looks exactly like a fresh one (no "overdue" notice, still due 2026/11/04 in black). An expired portal link shows only "Portal unavailable / Invalid or expired link" (HTTP 410) with no company name, phone or way to request a new link.
- Evidence: screenshots/customer/pay-bc-overdue.jpg, screenshots/customer/portal-expired.jpg

### CUSTOMER-10: Tracking page after the job: stale "Scheduled" label, first name only
- Severity: minor
- Blocks first sale: no
- Where: /track/<token>
- Actual: after completion it shows "Job complete ... You'll receive a summary shortly", technician "Bongani" (first name, no photo), and a row "SCHEDULED Sat, 19 Dec, 21:00". The "Call company" button and address work. The live ETA/map state could not be tested (no EN_ROUTE job during my run; API returns `eta.basis: "none"`, no location without a GPS ping).
- Evidence: screenshots/customer/track-j1.jpg

### CUSTOMER-11: Job summary PDF shows ex-VAT subtotal and internal quote wording
- Severity: minor
- Blocks first sale: no
- Where: job summary PDF (link in the WhatsApp/SMS "job_summary" message)
- Actual: it ends at "Subtotal R 9,990.00" (no VAT or total) while the invoice later is R 11,488.50, and the description includes the internal "PIRB CoC required." text. Customer may think the price changed. The link goes to a 7-day signed storage URL.
- Evidence: screenshots/customer/summary-pdf.jpg

### CUSTOMER-12: CoC PDF layout and what it claims
- Severity: minor (layout), see product notes for the compliance question
- Blocks first sale: no for layout
- Where: CoC PDF (`/public/certificates/<id>.<sig>/pdf`, 4 pages)
- Actual: "Required photos" heading is stranded at the bottom of page 1 and page 4 holds only the "Issued by" block. The document calls itself "the contractor's record of the inspection and tests behind the certificate. The official certificate is identified by the certificate number above." The certificate number is a Fieldio sequence (CoC-2026-045512) and the "PIRB CoC number" row repeats it. (The photos in the PDF are screenshots of the technician app because the test technician used screenshots as photos; that is test data, not a defect.) A tampered signature returns 404.
- Evidence: screenshots/customer/coc-pdf.jpg

### CUSTOMER-13: Office is not told about a new web booking unless they are looking
- Severity: minor
- Blocks first sale: no
- Where: public booking form to office
- Actual: the request appears in Bookings (status NEW, 1 min ago) and in the "New bookings" tile on the dispatcher home, so it is not lost. But no stored notification row and no email/SMS to the office was created (live socket event only), so nobody who is out of the office or not on the screen is told. The customer gets an SMS "booking_received". The new customer is not created (customerId null) until converted.
- Evidence: screenshots/customer/office-bookings.jpg, screenshots/customer/office-booking-detail.jpg

### CUSTOMER-14: POPIA notice is generic and not shown at the point of capture
- Severity: minor
- Blocks first sale: no
- Where: /book/<companyId> footer, /privacy
- Actual: the booking form collects name, phone, email and address with only a small footer link to the privacy notice, no consent line next to the button. The notice is Fieldio's own and does not name the plumbing firm (the responsible party) or give its contact details. Opt-out: STOP handling exists for SMS and the privacy page says so; the reminder, dunning and review templates add "Reply STOP to opt out", booking and job messages do not. There is no opt-out control in the portal.
- Evidence: screenshots/customer/privacy.jpg

## Product notes (what a small SA plumbing firm and its customers would find confusing, missing or not pay for)
- Quote acceptance is the money step and it does not work from the customer's phone (CUSTOMER-01), and even when fixed it shows totals only (CUSTOMER-02). Naidoo and Pillay would have to phone Sipho. There is no "ask for changes" and no deposit.
- Invoice delivery by email only does not fit the customer base. Firms will expect an SMS/WhatsApp with a short pay link, and a "Copy payment link" for the office. Spice Route, Khumalo and van der Merwe are exactly the customers who pay on time if reminded on WhatsApp.
- EFT-only is fine for first firms: the pay page shows bank, account, branch, type and the invoice number as reference, the PDF has it too, and the balance updates after the office records a part payment. It lacks a "copy account number" button and a proof-of-payment upload/"I have paid" button, which firms chasing EFT would want.
- CoC: a geyser customer or insurer wants the PIRB-issued CoC number. Check with PIRB whether a Fieldio-generated number plus "contractor's record" wording is acceptable; a firm that sells on "PIRB CoC included" will be asked. The customer receives it as a separate PDF by message link and cannot find it again in the portal.
- Money text differs between pages (portal "R 11488.50", invoice "R 11 488,50", dunning/summary other forms). Pick one South African format.
- A homeowner on a cheap Android gets: tracking page with first name only and no photo, a small grey "Powered by Fieldio" footer, and no company logo on portal, pay page or tracking page (the logo appears in the PDFs).
- No public-holiday awareness anywhere in the customer flow (booking page offers Christmas Day).

## What worked well
- Security: portal tokens (64 hex), invoice tokens (48 hex), CoC URLs (signed) all returned 404 when changed by one character or when an internal ID or job tracking token was used instead; another customer's job/estimate IDs under my token returned 404 "not found"; re-approving an approved quote, approving a declined one, or declining an approved one are all refused with a clear error. Expired portal token returns 410. No cost prices, internal notes, tech-only data or other customers' data appear in the portal, invoice, tracking or job-detail JSON (they carry only the customer's own sell prices, email and phone). Portal link expires after 30 days.
- Public booking page: mobile layout is clean, big tap targets, required fields stop empty submissions, double-tap creates one row (button disables while sending), script tags and HTML in name/type/description are stored as text and displayed escaped in the office Bookings page (no script ran), the customer gets an SMS acknowledgement (rate-limited, name stripped to letters), and the office sees it under Bookings and on the home tile within a minute. Saturday/Sunday are not offered and arrival windows sit inside 07:30-15:30.
- Pay page: correct VAT lines (R 9,990.00 + 15% = R 1,498.50 = R 11,488.50), supplier VAT and reg numbers, banking details with INV number as reference, payments shown ("Paid ... -R 3 000,00", balance R 8 488,50), PDF download works and matches, and with PayFast/card off there is no broken card button.
- Customer portal reflects the office's part payment immediately (Outstanding went R 11,488.50 to R 8,488.50). Declined quote shows correctly to van der Merwe; approved quote shows "You approved this quote".
- Tracking page after completion is sensible, with phone call button and address.

## Harness steps
- Read links from "NotificationLog" (payload.smsFallback holds job-summary and CoC links) and the state file; read-only.
- Opened invoice, summary and CoC PDFs in a headed Chromium PDF viewer to check layout.
- Expired-link test: `update "CustomerPortalToken" set "expiresAt" = now() - 1 day` for van der Merwe's token, loaded the page, then restored the original value (2027-01-18 18:29:52.147). Verified link works again.
- Direct API calls (curl) for security spot checks only: replaying approve/decline on approved/declined quotes and a cross-customer estimate ID (all refused, no data changed), and tampered tokens/IDs.
- Created junk BookingRequest rows through the public form (not DB).

## Data created
- BookingRequest 92f1528b-08c6-46b6-af38-1eaae869babf: Mr Sibusiso Ndlovu, 072 555 0606, 5 Innes Rd Morningside, "geyser dripping from overflow pipe", Tue 22 Dec 07:30-09:30, status NEW, convertible by the office.
- Junk BookingRequests (status NEW, to reject): "Test Letters Phone" (phone abcdefg), "<script>alert(1)</script>Evil", "Test Double Tap".
- Q3 (body corp) was NOT approved by me (signing failed); it is still SENT. Q1/Q2 untouched.
