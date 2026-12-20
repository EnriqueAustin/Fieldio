#!/usr/bin/env bash
# Short command for the laptop stack: `fieldio ps`, `fieldio logs -f api`, ...
# Runs docker compose with the production file, the laptop override (no Caddy,
# localhost-only ports) and .env.prod. Install once:
#   sudo ln -sf /opt/fieldio/app/deploy/fieldio.sh /usr/local/bin/fieldio
# If .env.prod sets FIELDIO_IMAGE_TAG, prebuilt images from GitHub's registry
# are used instead of building on this machine (docker-compose.images.yml).
set -euo pipefail
DEPLOY_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
cd "$DEPLOY_DIR"

if [ ! -f .env.prod ]; then
    echo "fieldio: $DEPLOY_DIR/.env.prod is missing (copy .env.prod.example and fill it in)" >&2
    exit 1
fi

files=(-f docker-compose.prod.yml -f docker-compose.laptop.yml)
if grep -Eq '^FIELDIO_IMAGE_TAG=.+' .env.prod; then
    files+=(-f docker-compose.images.yml)
fi

exec docker compose "${files[@]}" --env-file .env.prod "$@"
