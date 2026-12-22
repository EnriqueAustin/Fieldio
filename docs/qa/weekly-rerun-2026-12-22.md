# Weekly QA rerun, 22 December 2026

The [weekly workflow](weekly-workflow-plan.md) again, this time as scripts, against the merged `main` build (commit `3e675c0`) and then with the launch must-haves on top.

## Result on merged main

| Check | Result |
| --- | --- |
| API tests | 1,381 passed |
| All migrations on an empty database | Pass |
| A firm's week through the API (`qa-week.ts`) | 93 of 93 |
| The same week in a browser, laptop and phone (`qa-week-ui.mjs`) | 67 of 68 |

The one failure: the office job page scrolled sideways on a phone. It is fixed. No blockers were found.

## Found and fixed while adding the must-haves

- **Wrong password or PIN:** the sign-in page reloaded instead of saying what was wrong.
- **Refused field work:** a change the server refused dropped out of the technician's outbox after about five minutes. It now stays for a week, or until they discard it.
- **Discarded field work** could still be sent if the phone was between retries. Discarding now really stops it.
- **A form whose photo is gone** blocked everything queued behind it. It now fails with a clear message and the rest carries on.
- **Ended recurring plans** were never switched off. They made no jobs, but stayed listed as active.

## Result with the must-haves

| Check | Result |
| --- | --- |
| A firm's week through the API | 93 of 93 |
| The same week in a browser | 68 of 68 |
| Sign-in, view switch, plans and starter packs in a browser (`qa-access-ui.mjs`) | 39 of 39 |

## Run it again

Start `qa-s3`, `qa-api` and `qa-web` from `.claude/launch.json`. `qa-web` serves the build made with `NEXT_DIST_DIR=.next-qa` and `NEXT_PUBLIC_API_URL=http://localhost:3021`. Then, with `DATABASE_URL` pointing at the QA database:

```bash
cd apps/api && npx tsx scripts/qa-week.ts
cd ../web && node scripts/qa-week-ui.mjs && node scripts/qa-access-ui.mjs
```

Each run makes new QA firms, so nothing needs resetting.

## Not covered

- A real Android phone. The phone checks use a phone-sized Chromium.
- Live email, SMS, WhatsApp and card payments. The QA stack has no provider accounts.
