#!/usr/bin/env bash
# Construit la version Hostinger (PHP + MySQL) dans dist/hostinger/.
# Ce dossier s'envoie tel quel dans le sous-dossier choisi du site.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=dist/hostinger

npx vite build --base ./ --outDir "$OUT" --emptyOutDir
mv "$OUT/index.html" "$OUT/app.html"
cp -r hostinger/. "$OUT/"
rm -f "$OUT/config.php"           # le vrai config.php reste sur le serveur
mkdir -p "$OUT/assets/images" "$OUT/assets/branding"
cp assets/branding/* "$OUT/assets/branding/" 2>/dev/null || true
echo "OK : $OUT/ prêt à envoyer (sans config.php)."
