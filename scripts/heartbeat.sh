#!/usr/bin/env bash
# Envoie un signal à healthchecks.io toutes les 5 min (voir tmc-heartbeat.timer).
# Si tmc-app est down, envoie /fail pour déclencher l'alerte email immédiatement
# plutôt que d'attendre le délai de grâce sur un silence.
set -euo pipefail
cd "$(dirname "$0")/.."

set -a
[ -f .env ] && . .env
set +a

if [ -z "${HEALTHCHECK_URL:-}" ]; then
    echo "HEALTHCHECK_URL non défini dans .env — heartbeat désactivé" >&2
    exit 1
fi

if systemctl is-active --quiet tmc-app; then
    curl -fsS -m 10 --retry 2 "$HEALTHCHECK_URL" -o /dev/null
else
    curl -fsS -m 10 --retry 2 "$HEALTHCHECK_URL/fail" -o /dev/null
fi
