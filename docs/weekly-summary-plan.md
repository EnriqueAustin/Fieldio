# Owner's weekly summary: plan

A short message to the owner every Monday morning: money in, unpaid invoices, jobs done. The email version is built (`apps/api/src/modules/owner-emails`) and stays off until an owner turns it on. WhatsApp is not built.

## Who gets it
Active `ADMIN` users only, because it shows money. Never office staff, dispatchers or technicians. Each owner can switch it off for themselves.

## When
Monday 07:00 in the company's timezone, for the Monday to Sunday that just ended. A company that is read-only (trial over or unpaid) doesn't get one.

## The figures
All of them come from `analyticsService.getPeriodSummary`, so the message always matches the Business tab on the dashboard for the same dates.

| Line | Field | Meaning |
|---|---|---|
| Money in | `cashCollected` | Payments received in the week, including deposits, less refunds. VAT included |
| Unpaid invoices | `outstanding.amount`, `outstanding.count` | Everything still owed when the message is made, not only that week's |
| Of that, overdue | `outstanding.overdueAmount`, `outstanding.overdueCount` | Past the due date |
| Jobs done | `jobsCompleted` | Jobs finished in the week |

Two extras need a small query each, and are left out when they are zero:
- Money in the week before, for "up from" or "down from".
- Jobs done but not invoiced yet, using the same rule as the Ready to invoice card.

Profit is left out. It depends on every job having its costs filled in, and a wrong profit figure is worse than none.

## Channel
Email first. It costs nothing extra per message, has room for the figures and keeps money off a lock screen. WhatsApp comes second: it needs a template approved by Meta and is charged per message. No SMS.

## Wording: email
Subject: `Your week at {{companyName}}: {{moneyIn}} in, {{overdueAmount}} overdue`
Subject when nothing is overdue: `Your week at {{companyName}}: {{moneyIn}} in`

> Hi {{firstName}},
>
> Here is your week, {{weekStart}} to {{weekEnd}}.
>
> **Money in:** {{moneyIn}} (the week before: {{moneyInBefore}})
> **Unpaid invoices:** {{unpaidAmount}} on {{unpaidCount}} invoices
> **Overdue:** {{overdueAmount}} on {{overdueCount}} invoices
> **Jobs done:** {{jobsDone}}
>
> {{notInvoicedCount}} finished jobs still need an invoice.
>
> [See who owes you]
>
> You get this every Monday because you own {{companyName}} on Fieldio. Turn it off in Settings, under Notifications.

Example with made-up figures:

> Hi Riaan,
>
> Here is your week, 14 to 20 December.
>
> **Money in:** R 18 450,00 (the week before: R 12 300,00)
> **Unpaid invoices:** R 60 806,25 on 8 invoices
> **Overdue:** R 37 133,50 on 4 invoices
> **Jobs done:** 9
>
> 3 finished jobs still need an invoice.

Other versions:
- One of something: "1 invoice", "1 finished job still needs an invoice."
- Nothing unpaid: "**Unpaid invoices:** none. Everyone has paid."
- Nothing overdue: leave the Overdue line out.
- A week with no money in and no jobs: "It was a quiet week: no payments and no finished jobs." The unpaid lines still show. If nothing is unpaid either, don't send.
- Refunds larger than payments: "**Money in:** R -500,00 after refunds".

## Wording: WhatsApp
For later, as a utility template:

> Your week at {{1}}, {{2}}: money in {{3}}, unpaid invoices {{4}} of which {{5}} is overdue, jobs done {{6}}. Open Fieldio to see who owes you.

## How it would be built
1. A setting `ownerSummary: { enabled }` on the company, **off** by default, and a per-person switch.
2. A scheduler like the appointment reminders: check every 15 minutes, and send when it is Monday 07:00 or later in the company's timezone. If the server was down, it still sends until Monday 12:00, then skips that week.
3. A record per person and week with a unique key, written before sending, so a restart can't send twice. This needs one small migration.
4. Each send goes in the existing message log (`NotificationLog`). A failed email is tried once more at the next check, then left as failed.
5. The button opens the statements page and asks for sign-in as normal. No sign-in link in the email.
6. A "Send me a preview" button in Settings, so an owner sees it before switching it on.

## Tests to write
- Figures equal `getPeriodSummary` for the same company and dates.
- One company's figures never reach another's owner; no other role ever gets the message.
- Week boundaries in the company's timezone, across a month and a year end.
- A second run in the same week sends nothing.
- Each wording version above.

## To decide before building
- Is email enough to start with? Suggested: yes.
- On for new companies? Suggested: off until a few owners have used it, then on for new companies.
- Monday 07:00? Suggested: yes.
