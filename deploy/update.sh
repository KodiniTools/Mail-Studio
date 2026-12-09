#!/usr/bin/env bash
# Mail-Studio auf dem VPS aus dem Repo aktualisieren:
#   bash /var/www/mail-studio/deploy/update.sh
#
# Die .env und der Ordner server/data/ stehen nicht im Repo und bleiben unberuehrt.
set -euo pipefail

cd "$(dirname "$0")/.."

echo "==> Code holen"
git pull --ff-only

echo "==> Backend bauen"
cd server
npm ci --no-audit --no-fund
npm run build

echo "==> Frontend bauen"
cd ../web
npm ci --no-audit --no-fund
npm run build

cd ../server
if [ ! -f .env ]; then
  echo "Noch keine .env: jetzt 'npm run setup' in $(pwd) ausfuehren."
  exit 0
fi

echo "==> Neustart"
pm2 startOrReload ../deploy/ecosystem.config.cjs --update-env
pm2 save

echo "==> Probe"
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS http://127.0.0.1:3090/api/health >/dev/null 2>&1; then
    echo "Fertig: $(git log -1 --format='%h %s')"
    exit 0
  fi
  sleep 1
done
echo "FEHLER: Die App antwortet nicht. Log ansehen: pm2 logs mail-studio --lines 40 --nostream" >&2
exit 1
