#!/bin/sh
# Nightly Postgres backup loop (runs inside the postgres:16-alpine image).
# Writes /backups/fieldio-YYYYmmdd-HHMM.sql.gz and deletes ones older than
# BACKUP_KEEP_DAYS. Also takes one backup at container start.
#
# Optional BACKUP_PING_URL: a dead-man's-switch URL (for example a
# Healthchecks.io check). Each backup pings the URL on success and URL/fail on
# failure, so a missed or failed backup sends you an email.
set -eu
# Without pipefail a failing pg_dump is hidden by the commands after it.
set -o pipefail

KEEP="${BACKUP_KEEP_DAYS:-14}"
HOUR="${BACKUP_HOUR_UTC:-0}"
PING="${BACKUP_PING_URL:-}"

ping_monitor() {
    [ -n "$PING" ] || return 0
    # busybox wget; never let a monitoring hiccup stop the backup loop.
    wget -q -T 10 -O /dev/null "$PING$1" 2>/dev/null || echo "[backup] could not reach BACKUP_PING_URL" >&2
}

# With BACKUP_PASSPHRASE set, files are encrypted and end in .enc. If openssl
# can't be installed the backup fails rather than being written readable.
EXT=""
seal() { cat; }
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
    EXT=".enc"
    seal() {
        command -v openssl >/dev/null || apk add --no-cache openssl >/dev/null || return 1
        openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE
    }
else
    echo "[backup] warning: BACKUP_PASSPHRASE is not set, backups are not encrypted" >&2
fi

take_backup() {
    stamp="$(date -u +%Y%m%d-%H%M)"
    tmp="/backups/.fieldio-$stamp.sql.gz.part"
    out="/backups/fieldio-$stamp.sql.gz$EXT"
    if pg_dump --no-owner --no-privileges | gzip -9 | seal > "$tmp"; then
        mv "$tmp" "$out"
        echo "[backup] wrote $out ($(du -h "$out" | cut -f1))"
        ping_monitor ""
    else
        rm -f "$tmp"
        echo "[backup] FAILED at $stamp" >&2
        ping_monitor "/fail"
    fi
    find /backups -name 'fieldio-*.sql.gz*' -mtime +"$KEEP" -delete
}

mkdir -p /backups
take_backup
while true; do
    # Sleep until the next HOUR:00 UTC.
    now=$(date -u +%s)
    today=$(date -u +%Y-%m-%d)
    target=$(date -u -d "$today $HOUR:00:00" +%s 2>/dev/null || date -u -D "%Y-%m-%d %H:%M:%S" -d "$today $HOUR:00:00" +%s)
    [ "$target" -le "$now" ] && target=$((target + 86400))
    sleep $((target - now))
    take_backup
done
