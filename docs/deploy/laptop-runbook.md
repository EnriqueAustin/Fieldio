# Fieldio laptop go-live runbook

2026-12-19 · Austin · updated 2026-12-24 after a rehearsal of sections 8, 9 and 13 on a PC

Fieldio’s first paying firms can run on one always-on Ubuntu laptop behind a Cloudflare Tunnel, with photos in Cloudflare R2 and encrypted nightly backups in Backblaze B2, for about R15 a month plus a once-off mini UPS of about R790. Work top to bottom and tick each box as you go. Every step is based on the Fieldio repo: `deploy/docker-compose.prod.yml`, `deploy/docker-compose.laptop.yml`, `deploy/fieldio.sh`, `deploy/.env.prod.example`, `deploy/backup.sh` and `DEPLOY.md`. This copy lives in the repo at `docs/deploy/laptop-runbook.md`, so it changes with the code.

## What runs where

| Piece | Where | Cost |
|---|---|---|
| Web app, API, Postgres, nightly database dump | Laptop, Docker Compose | R0 |
| HTTPS and the public app and api hostnames | Cloudflare Tunnel, free | R0 |
| Domain | Local .co.za registrar, DNS on Cloudflare | About R15 a month |
| Job photos, logos, PDFs, expense slips | Cloudflare R2, free tier | R0 up to 10 GB |
| Encrypted off-site backups | Backblaze B2 | R0 up to 10 GB |
| Uptime and backup alerts | UptimeRobot and Healthchecks.io free plans | R0 |
| Power for fibre box and router | Mini DC UPS | About R790 once |

## 1. Before you start

- [ ] Laptop with 8 GB RAM or more, an SSD with 30 GB free, and a network port or USB ethernet adapter. Building the web image needs the RAM.
- [ ] Plug it into the router with a cable, and give it a fixed local IP with a DHCP reservation on the router.
- [ ] A password manager (Bitwarden’s free plan is fine) for every secret in this runbook. If `.env.prod` or the backup encryption passwords are lost, the backups can’t be used.
- [ ] The mini DC UPS for the fibre box (ONT) and router. The laptop’s own battery is its UPS.
- [ ] Pick the domain name. Cloudflare doesn’t sell .co.za names, so buy it at a local registrar and point it at Cloudflare in section 5.

## 2. Install and harden Ubuntu Server

- [ ] Install Ubuntu Server 24.04 LTS. Tick Install OpenSSH server during setup, and name the machine `fieldio-01`.
- [ ] Update and set the time zone, so cron times below are SAST:

```bash
sudo apt update && sudo apt full-upgrade -y
sudo timedatectl set-timezone Africa/Johannesburg
sudo reboot
```

- [ ] SSH with keys only. From your own PC run `ssh-copy-id enrique@LAPTOP-IP` and check you get in without a password. Then on the laptop, with your first SSH window still open:

```bash
sudo tee /etc/ssh/sshd_config.d/10-fieldio.conf >/dev/null <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
sudo sshd -t && sudo systemctl reload ssh
```

Open a second SSH window to prove you can still get in before you close the first.

- [ ] Firewall. Nothing needs to come in from the internet: the tunnel only makes outgoing connections, so there’s no port forwarding on the router. Change 192.168.1.0/24 to your home network.

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow from 192.168.1.0/24 to any port 22 proto tcp
sudo ufw enable
```

- [ ] Automatic security updates, with a reboot at 03:30 when an update needs one. The stack and the tunnel start again by themselves.

```bash
sudo apt install -y unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades
sudo tee /etc/apt/apt.conf.d/52fieldio >/dev/null <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "03:30";
EOF
```

Docker and cloudflared come from their own repositories and aren’t updated automatically. The monthly check in section 12 covers them.

- [ ] Swap of at least 4 GB, so a build can’t run the laptop out of memory. Check with `swapon --show`. If it’s smaller:

```bash
sudo swapoff -a
sudo fallocate -l 4G /swap.img && sudo chmod 600 /swap.img
sudo mkswap /swap.img && sudo swapon /swap.img
grep -q swap.img /etc/fstab || echo '/swap.img none swap sw 0 0' | sudo tee -a /etc/fstab
```

- [ ] Optional, for admin away from home: Tailscale’s free personal plan gives you SSH from anywhere without opening a port. After installing it, run `sudo ufw allow in on tailscale0 to any port 22 proto tcp`.
- [ ] Decide on disk encryption. Full-disk encryption (LUKS) protects customer data in Postgres if the laptop is stolen, which matters under POPIA. But it asks for a passphrase at every boot, so the laptop can’t come back alone after load-shedding. If the laptop has a TPM chip, Clevis can unlock it at boot without you. If not, skip encryption and keep the laptop out of sight in a locked room.

## 3. Make the laptop behave like a server

- [ ] Closing the lid must not put it to sleep:

```bash
sudo mkdir -p /etc/systemd/logind.conf.d
sudo tee /etc/systemd/logind.conf.d/fieldio-lid.conf >/dev/null <<'EOF'
[Login]
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
HandleLidSwitchDocked=ignore
EOF
sudo systemctl restart systemd-logind
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
```

- [ ] Screen off after a minute, for less heat: add `consoleblank=60` inside `GRUB_CMDLINE_LINUX_DEFAULT` in `/etc/default/grub`, then run `sudo update-grub`.
- [ ] Use the cable only. Leave Wi-Fi unconfigured, so the server never drops to a weaker link.
- [ ] Battery care. A battery kept at 100% all day wears out and can swell. If `/sys/class/power_supply/BAT0/charge_control_end_threshold` exists, cap charging at 80% with TLP: `sudo apt install -y tlp`, then set `STOP_CHARGE_THRESH_BAT0=80` in `/etc/tlp.conf`. Look at the battery for swelling every few months.
- [ ] BIOS: switch on the setting that powers the laptop on when charger power returns. The name varies: Power On with AC Attach (Lenovo), AC Recovery or Power On with AC (Dell), Power on when AC detected (HP). Test it: shut down, unplug the charger, plug it back in. If the laptop has no such setting, someone must press the power button after a long outage.
- [ ] Put it on a hard surface with air around it, not in a closed cupboard.

## 4. Install Docker and the Fieldio stack

- [ ] Docker from Docker’s own repository:

```bash
sudo apt install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
systemctl is-enabled docker
```

The last line must say enabled. Log out and back in so the docker group applies.

- [ ] Log limits. The API logs every request to the console with pino, and Docker keeps container logs forever unless told otherwise:

```bash
sudo tee /etc/docker/daemon.json >/dev/null <<'EOF'
{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "5" } }
EOF
sudo systemctl restart docker
sudo mkdir -p /etc/systemd/journald.conf.d
sudo tee /etc/systemd/journald.conf.d/fieldio.conf >/dev/null <<'EOF'
[Journal]
SystemMaxUse=500M
EOF
sudo systemctl restart systemd-journald
```

- [ ] Get the code:

```bash
sudo mkdir -p /opt/fieldio/bin && sudo chown -R $USER: /opt/fieldio
git clone https://github.com/EnriqueAustin/Fieldio.git /opt/fieldio/app
```

- [ ] Put the `fieldio` command on the path. The repo’s production stack runs Caddy on ports 80 and 443 to get Let’s Encrypt certificates. Behind a Cloudflare Tunnel you don’t need Caddy, and Docker’s published ports skip past ufw, so `deploy/docker-compose.laptop.yml` switches Caddy off and publishes the web app (3000) and API (3001) on the laptop itself only. `deploy/fieldio.sh` runs Docker Compose with that file and `.env.prod`, so `fieldio ps` and `fieldio logs -f api` just work:

```bash
sudo ln -sf /opt/fieldio/app/deploy/fieldio.sh /usr/local/bin/fieldio
```

Both files come with `git pull`, so there’s nothing to keep in step by hand. Always use `fieldio` in place of the `docker compose` lines in DEPLOY.md. Those leave the override out and would start Caddy.

## 5. Domain and Cloudflare

- [ ] Buy the domain. Add it to a free Cloudflare account, then change the nameservers at your registrar to the two that Cloudflare gives you. Wait until Cloudflare shows the site as Active.
- [ ] Use two hostnames under the same domain, for example `app.yourdomain.co.za` and `api.yourdomain.co.za`. The sign-in cookie is SameSite=Lax, so techs get logged out if the two don’t share a parent domain.
- [ ] SSL/TLS, then Edge Certificates: turn on Always Use HTTPS and set the minimum TLS version to 1.2.
- [ ] Security, then Bots: leave Bot Fight Mode off. It can challenge the WhatsApp and Stripe webhooks that call the API.
- [ ] Network: check WebSockets is on (the default). Live job updates use Socket.io.
- [ ] Later in the same DNS zone: Resend’s records for sending email, and a Turnstile widget for the app hostname. Both are in DEPLOY.md.

## 6. Cloudflare Tunnel

- [ ] Install cloudflared from Cloudflare’s repository (or copy the exact lines the tunnel page shows you):

```bash
sudo mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt update && sudo apt install -y cloudflared
```

- [ ] In the Cloudflare dashboard open Zero Trust, then Networks, then Tunnels (some accounts show it as Connectors). Create a tunnel of type Cloudflared named `fieldio-laptop`. If it asks for a plan, pick Free. Run the `sudo cloudflared service install TOKEN` line it shows on the laptop. That makes cloudflared a system service that starts at boot. Save the token in your password manager.
- [ ] Add two public hostnames to the tunnel. Cloudflare creates the DNS records and HTTPS certificates itself.

| Public hostname | Service |
|---|---|
| app.yourdomain.co.za | HTTP, localhost:3000 |
| api.yourdomain.co.za | HTTP, localhost:3001 |

- [ ] Check: `systemctl status cloudflared` shows active, and the tunnel shows Healthy in the dashboard.

## 7. Cloudflare R2 for photos and files

Fieldio has no local-disk fallback. Without object storage, uploading a job photo, a company logo, an expense slip or a document fails with a storage-not-configured error. The code already talks to R2 through its S3 settings.

- [ ] In the dashboard, open R2 and switch it on. Cloudflare may ask for a payment method, but use inside the free tier costs nothing: 10 GB stored, 1 million writes and 10 million reads a month, and free downloads.
- [ ] Create a bucket named `fieldio-files` with location hint Western Europe. R2 has no Africa region, and Europe is closest by undersea cable. Leave public access off and don’t switch on the r2.dev address: Fieldio hands out signed links that expire, which is what POPIA needs for photos of customers’ homes.
- [ ] Under Manage API tokens, create a token named `fieldio-app` with Object Read and Write on this bucket only. Note its Access Key ID, Secret Access Key and the endpoint `https://ACCOUNT_ID.r2.cloudflarestorage.com`.
- [ ] Create a second token named `fieldio-backup-read` with Object Read only on the same bucket, for the off-site copy in section 10.
- [ ] If a photo opens in its own tab but not inside the app, add a CORS rule to the bucket that allows GET from `https://app.yourdomain.co.za`.

## 8. Production settings in .env.prod

- [ ] Copy the example and lock it down: `cd /opt/fieldio/app/deploy && cp .env.prod.example .env.prod && chmod 600 .env.prod`. Then fill it in:

| Setting | Value on the laptop |
|---|---|
| APP_DOMAIN, API_DOMAIN | app.yourdomain.co.za, api.yourdomain.co.za |
| ACME_EMAIL | Any address. Only Caddy used it, and Caddy is off |
| POSTGRES_PASSWORD | Output of `openssl rand -hex 24` |
| JWT_SECRET, JWT_REFRESH_SECRET | Two different outputs of `openssl rand -hex 32`. The API refuses to start with placeholders or two equal values |
| DATA_ENCRYPTION_KEY | Another output of `openssl rand -hex 32`. Encrypts payment keys and two-step sign-in secrets in the database. Without it they are stored readable; if it is lost they must be entered again |
| BACKUP_PASSPHRASE | Another output of `openssl rand -hex 32`. Encrypts the nightly dumps. Without it they are written readable; if it is lost they can’t be restored |
| FIELDIO_CONTACT_EMAIL, FIELDIO_CONTACT_PHONE | Your own contact details, shown to owners when a trial is ending. The phone is optional |
| ALLOW_PUBLIC_REGISTRATION | false. You create each company by hand |
| S3_ENDPOINT | `https://ACCOUNT_ID.r2.cloudflarestorage.com` |
| S3_REGION | auto |
| S3_BUCKET | fieldio-files |
| S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY | The fieldio-app token |
| S3_PUBLIC_URL | Leave empty |
| VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY | From `docker run --rm node:20-alpine npx -y web-push generate-vapid-keys` |
| VAPID_SUBJECT | mailto: plus your address |
| RESEND_API_KEY, EMAIL_FROM | After you verify the domain in Resend |
| TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY | The Turnstile widget for the app hostname. Rebuild web after changing them |
| BACKUP_KEEP_DAYS, BACKUP_HOUR_UTC | 14 and 0, which is 02:00 SAST |
| BACKUP_PING_URL | Optional: the `fieldio-db-dump` check’s ping URL from section 10 |
| CLIENT_IP_HEADER | Leave empty for now (see the next box) |
| FIELDIO_IMAGE_OWNER, FIELDIO_IMAGE_TAG | Leave empty to build on the laptop (see section 14) |
| SENTRY_DSN, TWILIO, WHATSAPP settings | Optional. Leave empty until you set them up |

- [ ] Leave TRUST_PROXY as the compose file sets it, “1”. cloudflared is the one proxy in front of the API, and Cloudflare puts the customer’s IP last in X-Forwarded-For. After go-live, open the app from your phone on mobile data and look at `fieldio logs api | grep -o '"clientIp":"[^"]*"' | tail`. If every request shows the same private address (172.x or 127.0.0.1) instead of your phone’s public one, set `CLIENT_IP_HEADER=cf-connecting-ip` and run `fieldio up -d`. That’s safe here only because the API listens on localhost and the tunnel is the one way in.
- [ ] Save a copy of the whole `.env.prod` in your password manager.

## 9. First start and checks

- [ ] Build and start. The first build takes a while on a laptop.

```bash
fieldio build
fieldio up -d
fieldio ps
```

Postgres and the API should show healthy. The API applies database migrations itself on every start (every one so far only adds things).

- [ ] From your phone on mobile data: `https://api.yourdomain.co.za/health` shows status ok, `https://api.yourdomain.co.za/health/db` shows db ok, and `https://app.yourdomain.co.za` shows the sign-in page.
- [ ] Create a test company. It prints a temporary password once.

```bash
fieldio exec api node dist/create-company.js --company "Test Plumbing" --email you@yourdomain.co.za --first Enrique --last Austin --plan team --trade plumbing
```

`--plan` is solo, team or crew, `--trade` is plumbing or electrical and loads that trade’s starter pack, and `--trial-days` changes the 30-day trial.

- [ ] Upload one job photo and check it shows. That proves R2 works.
- [ ] Do the real-phone test in DEPLOY.md section 7: install to the home screen, get a job alert with the app closed, work a job in airplane mode with a photo and a signature, then check it syncs.
- [ ] Reboot test: run `sudo reboot`, wait, and check the app comes back without you touching anything.

## 10. Nightly encrypted off-site backups

The repo already has a `backup` container. It writes `deploy/backups/fieldio-YYYYmmdd-HHMM.sql.gz` (ending in `.sql.gz.enc` when `BACKUP_PASSPHRASE` is set in `.env.prod`) at 02:00 SAST, and once more every time it starts, and keeps 14 days on the laptop. Job signatures are stored in the database, so they’re in these dumps. Photos and files are in R2. These steps copy both off the laptop, encrypted.

- [ ] Backblaze B2: make a free account (the first 10 GB are free), a private bucket named `fieldio-offsite`, and an application key limited to that bucket with Read and Write access.
- [ ] B2 lifecycle rules on the bucket, so old dumps clear themselves: prefix `db/daily/` hidden after 35 days, prefix `db/monthly/` hidden after 400 days, both deleted 1 day after hiding. No rule for `files/`, so photos stay.
- [ ] Healthchecks.io: make a free account and add two checks. `fieldio-offsite-backup` with a period of 1 day and a grace of 3 hours. `fieldio-mains-power` with a period of 1 minute and a grace of 15 minutes, for section 11. Copy both ping URLs.
- [ ] Optional third check, `fieldio-db-dump`, period 1 day and grace 2 hours. Put its ping URL in `BACKUP_PING_URL` in `.env.prod` and run `fieldio up -d backup`. The backup container then reports each nightly dump itself, and pings the check’s fail address when a dump fails.
- [ ] rclone: run `sudo apt install -y rclone`, then `sudo rclone config`, and create three remotes:
   - `r2`: type s3, provider Cloudflare, the fieldio-backup-read keys, and the R2 endpoint.
   - `b2`: type b2, with the B2 key ID and key.
   - `offsite`: type crypt, remote `b2:fieldio-offsite`, filename encryption standard, directory name encryption false (so the lifecycle prefixes still match), and let rclone generate both passwords.
- [ ] Check the dumps are encrypted: `ls /opt/fieldio/app/deploy/backups` shows names ending in `.sql.gz.enc`. Put `BACKUP_PASSPHRASE` in your password manager too: encrypted dumps can’t be restored without it.
- [ ] Put both crypt passwords in your password manager now. Without them nobody, you included, can read the backups.
- [ ] Check both ends: `sudo rclone ls r2:fieldio-files | head` lists files once you’ve uploaded a photo, and `sudo rclone lsd b2:fieldio-offsite` answers without an error.
- [ ] Save this as `/opt/fieldio/bin/offsite-backup.sh`, paste in your backup check’s ping URL, and run `sudo chmod 700` on it:

```bash
#!/usr/bin/env bash
# Copies the newest Postgres dump, all R2 files and .env.prod to encrypted B2.
set -euo pipefail
DEPLOY=/opt/fieldio/app/deploy
HC=https://hc-ping.com/PASTE-BACKUP-CHECK-ID
hc() { curl -fsS -m 10 --retry 3 "$HC$1" >/dev/null || true; }
die() { echo "$(date -Is) FAILED: $1"; hc /fail; exit 1; }
trap 'die "command failed on line $LINENO"' ERR
hc /start

# 1. The newest dump must exist, be under 26 hours old, unbroken and not tiny.
latest=$(ls -1t "$DEPLOY"/backups/fieldio-*.sql.gz* 2>/dev/null | head -n1 || true)
[ -n "$latest" ] || die "no dump in $DEPLOY/backups"
age=$(( $(date +%s) - $(stat -c %Y "$latest") ))
[ "$age" -lt 93600 ] || die "newest dump is stale: $latest"
case "$latest" in
  *.enc) [ "$(head -c 8 "$latest")" = "Salted__" ] || die "encrypted dump is corrupt: $latest" ;;
  *) gzip -t "$latest" || die "dump is corrupt: $latest" ;;
esac
[ "$(stat -c %s "$latest")" -gt 10000 ] || die "dump is suspiciously small: $latest"

# 2. Database: every night, plus a monthly copy on the 1st.
rclone copy "$latest" offsite:db/daily/
if [ "$(date +%d)" = "01" ]; then rclone copy "$latest" offsite:db/monthly/; fi

# 3. Photos and files. copy never deletes anything in B2.
rclone copy r2:fieldio-files offsite:files/ --fast-list --transfers 8 --checkers 16

# 4. The settings file, so a dead laptop can be rebuilt.
rclone copy "$DEPLOY/.env.prod" offsite:config/

echo "$(date -Is) OK: $(basename "$latest")"
hc ""
```

- [ ] Schedule it for 02:40, after the 02:00 dump, with a weekly clean-up of old Docker images so builds don’t fill the disk:

```bash
sudo tee /etc/cron.d/fieldio >/dev/null <<'EOF'
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
40 2 * * * root /opt/fieldio/bin/offsite-backup.sh >> /var/log/fieldio-offsite.log 2>&1
* * * * * root /opt/fieldio/bin/power-guard.sh
15 4 * * 0 root docker image prune -f >/dev/null 2>&1; docker builder prune -f --filter until=168h >/dev/null 2>&1
EOF
sudo tee /etc/logrotate.d/fieldio >/dev/null <<'EOF'
/var/log/fieldio-*.log {
  weekly
  rotate 8
  compress
  missingok
  notifempty
}
EOF
sudo systemctl restart cron
```

The power-guard line needs the script from section 11; until it exists, cron just logs a missing-file error each minute.

- [ ] Run `fieldio restart backup` first. The dump made at the very first start is empty (about 400 bytes), because it runs before the API has made the tables, and the script rejects it as too small.
- [ ] Run the backup once by hand with `sudo /opt/fieldio/bin/offsite-backup.sh`, then check `sudo rclone ls offsite:db/daily/` shows the dump and Healthchecks shows a green ping.

## 11. When power or fibre drops

During load-shedding the laptop runs on its battery, the mini UPS keeps the fibre box and router up, and cloudflared reconnects by itself after any break. Techs keep working offline in the app and it syncs when the server is back, which the real-phone test in section 9 checks. While the laptop is unreachable, customers opening a link see a Cloudflare error page.

- [ ] Plug the fibre box and router into the mini DC UPS. Ask your fibre provider how long their network stays up during load-shedding, because the UPS can’t help if the street equipment goes down. Test at a quiet time by switching the mains off at the wall for 30 minutes.
- [ ] Save this as `/opt/fieldio/bin/power-guard.sh`, paste in your mains-power check’s ping URL, and run `sudo chmod 700` on it. While mains power is on it pings Healthchecks, so you get an email after 15 minutes on battery or offline. At 12% battery it stops Fieldio and shuts down, so Postgres is never cut off mid-write.

```bash
#!/usr/bin/env bash
# Runs every minute from /etc/cron.d/fieldio.
HC=https://hc-ping.com/PASTE-MAINS-POWER-CHECK-ID
BAT=$(ls -d /sys/class/power_supply/BAT* 2>/dev/null | head -n1)
[ -n "$BAT" ] || exit 0
status=$(cat "$BAT/status")
cap=$(cat "$BAT/capacity")
if [ "$status" != "Discharging" ]; then
  curl -fsS -m 10 "$HC" >/dev/null 2>&1 || true
elif [ "$cap" -le 12 ]; then
  logger -t fieldio "Battery at ${cap}% on battery power: stopping Fieldio and shutting down"
  /usr/local/bin/fieldio stop
  shutdown -h now
fi
```

- [ ] Test it: unplug the charger, check `cat /sys/class/power_supply/BAT*/status` says Discharging, and plug it back in.
- [ ] After power returns: if the battery ran flat, the BIOS setting from section 3 boots the laptop. Docker starts the stack again (every service has restart unless-stopped) and cloudflared reconnects. Check with `fieldio ps`.
- [ ] Fibre down with power on: nothing to do, cloudflared keeps retrying. A cheap LTE router as a second line is an option once several firms depend on it.

## 12. Uptime monitoring and the monthly check

- [ ] UptimeRobot’s free plan allows business use, with 50 monitors checked every 5 minutes. Add three monitors and send alerts to your email:

| Monitor | URL | Type |
|---|---|---|
| Fieldio API and database | https://api.yourdomain.co.za/health/db | Keyword, ok |
| Fieldio app | https://app.yourdomain.co.za/login | HTTP(s) |
| Fieldio photo storage | https://api.yourdomain.co.za/health/storage | Keyword, ok |

- [ ] Healthchecks.io already emails you when the nightly off-site backup doesn’t report in, and when the laptop is off mains power or offline (section 10).
- [ ] Optional: Sentry’s free tier for API errors, by filling SENTRY_DSN. Only server errors are sent, without request bodies or cookies.
- [ ] Once a month:
   - `fieldio ps` shows everything running, and `df -h` shows the disk under 70% full.
   - `ls -lh /opt/fieldio/app/deploy/backups` shows one dump a night.
   - `sudo apt update && sudo apt upgrade` picks up Docker and cloudflared updates. A Docker update restarts the containers, so do it in the evening.
   - Look at the battery for swelling.
   - Do the restore test below.

## 13. Restore test

Do this before the first paying firm, then on the first Monday of each month. A backup you’ve never restored is a guess.

- [ ] Pull the newest dump back from B2 and restore it into a throwaway Postgres. This doesn’t touch production.

```bash
mkdir -p ~/restore-test && cd ~/restore-test
sudo rclone copy offsite:db/daily/ . --max-age 26h
f=$(ls -1t fieldio-*.sql.gz* | head -n1)
# Encrypted dumps: asks for BACKUP_PASSPHRASE.
case "$f" in *.enc)
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in "$f" -out "${f%.enc}" && f="${f%.enc}" ;;
esac
docker run -d --name restore-pg -e POSTGRES_PASSWORD=test postgres:16-alpine
until docker exec restore-pg pg_isready -q -h 127.0.0.1 -U postgres; do sleep 1; done
gunzip -c "$f" | docker exec -i restore-pg psql -U postgres -q -v ON_ERROR_STOP=1 >/dev/null && echo restored
docker exec restore-pg psql -U postgres -c 'select count(*) from "Company"' -c 'select count(*) from "Job"' -c 'select count(*) from "Invoice"'
```

- [ ] It must print `restored`. If it stops with an error instead, the dump is not usable: keep it and look into it. The counts should match what the app shows, or be slightly lower if work came in today.
- [ ] Check a photo: `sudo rclone ls offsite:files/ | head` lists them with readable names. Copy one out with `sudo rclone copy "offsite:files/PATH-FROM-THE-LIST" .` and open it.
- [ ] Check the settings copy: `sudo rclone cat offsite:config/.env.prod | head -3`.
- [ ] Clean up: `docker rm -f -v restore-pg && rm -rf ~/restore-test`.
- [ ] Write down the date and the three counts.
- [ ] Once, before the first paying firm, rehearse a full rebuild on another PC: install Docker, clone the repo, copy `.env.prod` from B2, start Postgres alone with `fieldio up -d postgres`, restore the dump as below, then start the rest. This is the plan if the laptop dies.

Restoring production for real, only if the live database is lost or damaged. It replaces everything since that dump. If the dump ends in `.enc`, decrypt it first with the `openssl` command from the restore test above.

```bash
fieldio stop api web backup
fieldio exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -c "ALTER DATABASE \"$POSTGRES_DB\" RENAME TO \"${POSTGRES_DB}_before_restore\"" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
gunzip -c /path/to/fieldio-YYYYmmdd-HHMM.sql.gz | fieldio exec -T postgres sh -c 'psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null && echo restored
fieldio up -d
```

Run `fieldio up -d` only after it prints `restored`. The damaged database is kept beside the new one as `fieldio_before_restore` (your database name plus `_before_restore`), so nothing entered since the dump is lost for good. Remove it once you’re sure you don’t need it.

On a rebuilt laptop the database is new and empty, so skip the rename line and restore straight after `fieldio up -d postgres`.

To rehearse any of this on a PC that also runs the development databases, set a different project name first: `export COMPOSE_PROJECT_NAME=fieldio-rehearsal`. Both stacks are called `fieldio`, so without it `fieldio up` replaces the development database container.

## 14. Deploying updates safely

- [ ] Deploy in the evening, never during a firm’s month-end invoicing. The API is down for about a minute while it restarts and runs migrations.
- [ ] See what’s coming, including new settings:

```bash
cd /opt/fieldio/app && git fetch
git log --oneline HEAD..origin/main
git diff HEAD origin/main -- deploy/ DEPLOY.md
```

- [ ] Take a fresh backup first: `fieldio restart backup` (it dumps as it starts), then `sudo /opt/fieldio/bin/offsite-backup.sh`.
- [ ] Note the version you’re on: `git rev-parse --short HEAD | tee ~/last-good-commit`.
- [ ] Update. Building first keeps the old version serving until the swap:

```bash
git pull --ff-only
fieldio build
fieldio up -d
fieldio ps
```

- [ ] Check `/health/db`, sign in on your phone and open a job with a photo.
- [ ] Roll back if it’s broken: `git checkout $(cat ~/last-good-commit) && fieldio up -d --build`. Migrations only add, so older code runs on the newer database. If data itself went wrong, restore the dump you took before the update.
- [ ] Deploy only commits you’ve tested locally, and tag them (for example `git tag v2027.01.05`), since several agents push to main.
- [ ] Optional, once builds on the laptop get too slow: let GitHub build the images. Set the repository variables `API_DOMAIN` and `APP_DOMAIN` (and `TURNSTILE_SITE_KEY` if you use it) under Settings, then Secrets and variables, then Actions, then Variables. Each pushed tag then builds `fieldio-api` and `fieldio-web` into GitHub’s container registry (`.github/workflows/images.yml`). The first push creates the packages as private: either make them public on the package page, or run `docker login ghcr.io` on the laptop with a token that has read:packages. Then set `FIELDIO_IMAGE_OWNER=enriqueaustin` and `FIELDIO_IMAGE_TAG=v2027.01.05` in `.env.prod`, and deploy with `fieldio pull && fieldio up -d` in place of `fieldio build`. Roll back by setting the old tag. Leave `FIELDIO_IMAGE_TAG` empty to go back to building on the laptop.

## Code changes this runbook relies on

All six were made on 20 Dec 2026 (branch `claude/laptop-tunnel-setup`), so the steps above use them directly.

1. Laptop files in the repo: `deploy/docker-compose.laptop.yml` (no Caddy, web and API on localhost) and `deploy/fieldio.sh` (the `fieldio` command), with a Cloudflare Tunnel section in DEPLOY.md.
2. Client IP behind the tunnel: an optional `CLIENT_IP_HEADER` setting. Set to `cf-connecting-ip`, the API takes the customer’s IP from Cloudflare’s header for rate limits and logs. Empty, nothing changes. Each request log line now carries `clientIp`, the address the rate limits use, so the check in section 8 is one command.
3. Backup alerts from the container: an optional `BACKUP_PING_URL`. `backup.sh` pings it after each good dump and pings its `/fail` address after a failed one. It also now catches a failing `pg_dump`, which it used to keep as an empty, good-looking file.
4. A warning in the API’s first log lines when production has no object storage settings, naming the missing ones.
5. `GET /health/storage`: answers ok when the bucket answers with the API’s keys, and `not_configured` or `unreachable` with status 503 otherwise. Results are reused for 30 seconds, so a monitor can’t run up storage requests.
6. Optional prebuilt images: `.github/workflows/images.yml` builds both images on each pushed tag, and `deploy/docker-compose.images.yml` makes the laptop pull them in place of building (section 14).

## Sources

- [Fieldio DEPLOY.md](https://github.com/EnriqueAustin/Fieldio/blob/main/DEPLOY.md) and the `deploy/` folder in the same repo, read 19 Dec 2026
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [UptimeRobot: who the free plan is for](https://help.uptimerobot.com/en/articles/11604710-who-is-uptimerobot-s-free-plan-for)
- [Fieldio hosting costs](https://claude.ai/artifact/DamWFnuQWkRzRjzzHkTwYc)
