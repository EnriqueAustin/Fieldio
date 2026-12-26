# Deploying Fieldio (soft launch)

One small Linux server runs everything: the web app, the API, Postgres, HTTPS and nightly backups. A 2 vCPU / 4 GB VPS is enough for the first few companies. Pick a host in South Africa or nearby (for example, Johannesburg or Cape Town) for speed and POPIA comfort.

## 1. Before you start

You need:

- **A server:** Ubuntu 22.04 or 24.04 with Docker and the Docker Compose plugin.
- **A domain with two DNS A records pointing at the server**, both under the same parent domain:
  - `app.yourdomain.co.za` for the web app.
  - `api.yourdomain.co.za` for the API.

  They must share the parent domain, or techs get logged out (the sign-in cookie is `SameSite=Lax`).

- **Ports 80 and 443 open.** Caddy uses them to get and renew Let's Encrypt certificates automatically.
- **Accounts for the services you'll switch on:**
  - Resend (email).
  - An S3-compatible bucket (photos and PDFs), for example AWS `af-south-1` or Cloudflare R2.
  - Optional: Twilio (SMS), WhatsApp Cloud API, and Sentry (error alerts).

### Running on a home server or laptop behind a Cloudflare Tunnel

For the first few companies Fieldio can run on an always-on Ubuntu laptop with no open ports: a Cloudflare Tunnel brings in HTTPS, Caddy stays off, and the web app and API listen on the laptop only. Follow [docs/deploy/laptop-runbook.md](docs/deploy/laptop-runbook.md), which covers the tunnel, R2 storage, encrypted off-site backups, load-shedding and monitoring.

On such a server, use the `fieldio` command (`deploy/fieldio.sh`) everywhere this guide says `docker compose -f docker-compose.prod.yml --env-file .env.prod`. It adds `deploy/docker-compose.laptop.yml`, so Caddy never starts:

```bash
sudo ln -sf /opt/fieldio/app/deploy/fieldio.sh /usr/local/bin/fieldio
fieldio up -d --build
fieldio ps
```

## 2. First deploy

```bash
git clone <your repo> fieldio && cd fieldio/deploy
cp .env.prod.example .env.prod
nano .env.prod                                  # fill it in (see below)
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.prod ps
```

What to fill in, in `.env.prod`:

| Setting                                      | How                                                                                                                                                                                                                                                                                                             |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_DOMAIN`, `API_DOMAIN`, `ACME_EMAIL`     | Your two hostnames, and an email address for certificate notices.                                                                                                                                                                                                                                               |
| `POSTGRES_PASSWORD`                          | A long random value: `openssl rand -hex 24`.                                                                                                                                                                                                                                                                    |
| `JWT_SECRET`, `JWT_REFRESH_SECRET`           | Two **different** values, each from `openssl rand -hex 32`.                                                                                                                                                                                                                                                     |
| `DATA_ENCRYPTION_KEY` | `openssl rand -hex 32`. Encrypts PayFast keys and two-step sign-in secrets. Keep a copy: if it is lost, those must be entered again. |
| `BACKUP_PASSPHRASE` | `openssl rand -hex 32`. Encrypts the nightly backups. Keep a copy off the server, or the backups can't be restored. |
| `VAPID_*`                                    | Run `npx web-push generate-vapid-keys` once. Phone job alerts need these, and HTTPS.                                                                                                                                                                                                                            |
| `SENTRY_DSN`                                 | From sentry.io → your project → Client Keys. Leave it empty to switch Sentry off. Only server errors (5xx) are sent, without request bodies or cookies.                                                                                                                                                         |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Cloudflare dashboard → Turnstile → add a widget for `APP_DOMAIN` (free). This puts an "I am human" check on the public booking form, which can send SMS. Without it, the form still works but customers get no automatic "we've got your request" message.                                                                                                                     |
| `FIELDIO_CONTACT_EMAIL`, `FIELDIO_CONTACT_PHONE` | Your own sales contact. Account owners see it when their trial is ending or the account is read-only. The phone number is optional. |
| `TRIAL_ENDING_EMAILS` | `true` emails owners 3 days before their trial ends and again on the last day. Off by default. Set `FIELDIO_CONTACT_EMAIL` first: the email tells owners to write there. |
| `RESEND_API_KEY`, `EMAIL_FROM`               | Verify your sending domain in Resend first.                                                                                                                                                                                                                                                                     |
| `TWILIO_*`                                   | Customer texts (booking received, on the way, invoices). Use a South African number that can send SMS, or a registered sender ID.                                                                                                                                                                               |
| `WHATSAPP_*`                                 | Optional. Fill these in only after the templates in section 8 are approved. Until then leave them empty and everything goes by SMS. |
| `S3_*`                                       | The bucket and its keys. **The bucket must be private** (see "Photo and file storage" below). `S3_PUBLIC_URL` is optional: it only sets the form of the URL stored for each file, which the API reads the object key from. Nobody downloads from it. |

The API applies database migrations by itself on every start.

### Photo and file storage

Job photos show customers' homes, so under POPIA they must not sit on permanent public links.

- Keep the bucket **private**: turn on "Block all public access" (AWS) or leave public access off (R2), and add no public-read bucket policy or ACL.
- The API hands out signed links that expire: 1 hour for photos and files in the app and the customer portal, and 7 days for the job-summary link sent to the customer. The server reads photos the same way when it builds a CoC PDF.
- The access key needs `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on the bucket.
- If a bucket used to be public, switch public access off. Old links stop working, and the app signs fresh ones from the same stored URLs.

Check it's up:

- `https://api.yourdomain.co.za/health` returns `{"status":"ok"}`.
- `https://api.yourdomain.co.za/health/storage` returns `{"status":"ok","storage":"ok"}`. It answers 503 with `not_configured` or `unreachable` when photo storage isn't working, so point an uptime monitor at it too. The API also logs a warning at startup when the `S3_*` settings are missing.
- `https://app.yourdomain.co.za` shows the sign-in page.

## 3. Add a company (each demo customer)

Public sign-up is off (`ALLOW_PUBLIC_REGISTRATION=false`), so you create each company yourself:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod exec api \
  node dist/create-company.js --company "Mthembu Plumbing" --email owner@mthembu.co.za --first Sipho --last Mthembu \
  --plan team --trade plumbing
```

| Option | What it does |
| --- | --- |
| `--plan solo\|team\|crew` | Plan and its user limit: 1, 5 or 15 people. Default: team |
| `--trial-days 14` | Length of the free trial. Default: 14 |
| `--trade plumbing\|electrical` | Loads the starter pack: job types with the CoC required, price book and customer messages. The owner can also add it in the app |

The command prints a **temporary password once** and the company's public booking link. Send the owner the login details, and ask them to change the password after signing in.

Then, with the owner, in the app:

1. **Settings → Company:** upload the logo, add the VAT number, bank (EFT) details and business hours. Business hours drive the online booking windows.
2. **Settings → Team:**
   - Add technicians. A cellphone number is enough: the app gives you a link to send on WhatsApp, and they choose a PIN.
   - If the owner also does jobs, open **Edit** on their name and tick **Also does jobs**. They then get a switch between the office and field views.
   - Tick **Issue CoC** for qualified people.
   - Set **Cost / hour** so job costing shows real profit.
3. **Price book:** starter pack prices are only a guide, excluding VAT, so go through them with the owner before the first quote. Add cost prices as well as sell prices. Without cost prices, job costing flags the profit as incomplete.
4. **Forms:** the starter pack adds its CoC form and requires it on the right job types. Without a pack, switch on the SANS 10142-1 or PIRB certificate templates yourself. If a form should be required, limit it to the job types that need it.
5. Put the booking link (`https://app.yourdomain.co.za/book/<company id>`) on their website or Google profile.

### Plans, trials and payment

Fieldio doesn't collect subscriptions itself. When a firm pays, or doesn't, you set it here:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod exec api \
  node dist/set-plan.js --company owner@mthembu.co.za --paid
```

- `--paid`: full access with no end date.
- `--trial-days 14`: a trial that ends that many days from today.
- `--unpaid`: read-only straight away.
- `--plan solo|team|crew` changes the plan and its user limit. `--users 8` or `--users none` sets a different limit.
- With only `--company`, it shows the current plan and changes nothing.

When a trial ends unpaid, the account becomes **read-only** by itself. Nothing is deleted. The firm can still sign in, see everything and export its books, and its customers can still open and pay invoices. Nobody can change anything, automatic messages and recurring jobs stop, and the online booking page closes. Work that technicians record meanwhile stays on their phones and sends once you mark the firm as paid.

Companies that existed before plans were added count as paid with no user limit, so they are not affected.

## 4. Backups

- **What runs:** the `backup` container writes `deploy/backups/fieldio-YYYYmmdd-HHMM.sql.gz` once when it starts, then every night (default 00:00 UTC, which is 02:00 SAST). It keeps 14 days.
- **Get an email when one fails or doesn't run:** set `BACKUP_PING_URL` in `.env.prod` to a Healthchecks.io check with a 1-day period. The container pings it after each good backup, and pings its `/fail` address when a backup fails.
- **Copy them off the server.** A backup on the same disk won't survive losing the server. For example, a nightly cron job on the host:

  ```bash
  rclone copy /path/to/fieldio/deploy/backups remote:fieldio-backups --max-age 48h
  ```

- **Encryption:** with `BACKUP_PASSPHRASE` set, files end in `.sql.gz.enc`. Decrypt one before restoring it:

  ```bash
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE \
    -in fieldio-YYYYmmdd-HHMM.sql.gz.enc -out fieldio-YYYYmmdd-HHMM.sql.gz
  ```

- **Test a restore** before you rely on it. This restores into a scratch database:

  ```bash
  docker compose -f docker-compose.prod.yml --env-file .env.prod exec -T postgres \
    sh -c 'createdb -U "$POSTGRES_USER" restore_test && gunzip -c | psql -U "$POSTGRES_USER" -d restore_test' \
    < backups/fieldio-YYYYmmdd-HHMM.sql.gz
  ```

## 5. Updating

```bash
cd fieldio && git pull
cd deploy && docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Migrations run when the API starts. Every migration so far only adds things, so an update doesn't take anything away.

**Quote expiry.** Every 6 hours the API marks sent quotes as Expired once their valid-until date has passed. Customers get no message about it, and re-sending a quote renews it. On a server that ran an older version, the first check can expire many old quotes at once. To see how many, before you update:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod exec -T postgres \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select c.name, count(*) from \"Estimate\" e join \"Company\" c on c.id = e.\"companyId\" where e.status = '\''SENT'\'' and e.\"validUntil\" < now() - interval '\''1 day'\'' group by c.name;"'
```

## 6. Day-to-day checks

| What      | Where                                              |
| --------- | -------------------------------------------------- |
| Is it up? | `docker compose ... ps`, and `/health` on the API. |
| API logs  | `docker compose ... logs -f api`                   |
| Errors    | Sentry (an email arrives for each new error).      |
| Backups   | `ls -lh deploy/backups` shows one file per night.  |

## 7. Before the first real customer

Do a real-phone test on the production URL:

1. Install the app to the home screen (Android Chrome, or iOS Safari → Share → Add to Home Screen).
2. Turn on job alerts. Assign a job from the office and check the alert arrives with the app closed.
3. Switch airplane mode on, then work the job: start the route, arrive, tick the checklist, take a photo, get a signature. Switch airplane mode off and check everything syncs and the customer gets their messages.
4. Log out with nothing waiting to sync, and check the app opens empty.

## 8. Turning on WhatsApp

Messages Fieldio starts (on the way, invoice, quote, booking received, certificates) go out as Meta-approved templates. If WhatsApp refuses one, or Meta later reports it undelivered, the same message goes by SMS instead. Replies in the Inbox are plain text, which Meta only delivers within 24 hours of the customer's last message.

1. In Meta Business Manager, set up the WhatsApp Business number and create a permanent access token.
2. Under **Message templates**, create each template below: category **Utility**, language **English** (code `en`; set `WHATSAPP_TEMPLATE_LANG` if you pick another). The name and the `{{n}}` order must match exactly.

   | Name | Body |
   | --- | --- |
   | `fieldio_job_en_route` | Your {{1}} technician {{2}} is on the way. {{3}} |
   | `fieldio_job_started` | {{1}} has arrived and started work on your service request. |
   | `fieldio_job_completed` | Your job "{{1}}" is complete. Thank you for choosing {{2}}. |
   | `fieldio_invoice` | Invoice {{1}} for {{2}} from {{3}} is ready. View and pay: {{4}} |
   | `fieldio_appointment_reminder` | Reminder: your appointment with {{1}} is on {{2}}. Reply to confirm or reschedule. |
   | `fieldio_estimate` | Your quote from {{1}} for {{2}} is ready. View it here: {{3}} |
   | `fieldio_review_request` | Thanks for choosing {{1}}! We would love your feedback: {{2}} |
   | `fieldio_update` | Message from {{1}}: {{2}} |

3. When they show **Approved**, set `WHATSAPP_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET` (App settings → Basic) and a random `WHATSAPP_VERIFY_TOKEN` in `.env.prod`, then redeploy.
4. In the Meta app, under **WhatsApp → Configuration**, set the webhook URL to `https://api.yourdomain.co.za/webhooks/whatsapp` with the same verify token, and subscribe to **messages**. This is how failed deliveries fall back to SMS.
5. In Fieldio, turn on WhatsApp under Settings → Integrations for each company, then send yourself a test quote.
