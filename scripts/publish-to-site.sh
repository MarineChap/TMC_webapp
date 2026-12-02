#!/usr/bin/env bash
# Construit la version Hostinger et la copie dans le site codingresearcher.
# Ensuite : commit + push du site, Hostinger déploie automatiquement.
#   ./scripts/publish-to-site.sh [chemin_du_site]
set -euo pipefail
cd "$(dirname "$0")/.."
SITE="${1:-../codingresearcher_site}"
DEST="$SITE/tmc-29ae5f7f"

./scripts/build-hostinger.sh
# Remplace le code, garde config.php et les images envoyées s'ils existent.
find "$DEST" -mindepth 1 \
  -not -path "$DEST/config.php" \
  -not -path "$DEST/assets/images" -not -path "$DEST/assets/images/*" \
  -not -path "$DEST/assets" -delete 2>/dev/null || true
mkdir -p "$DEST"
cp -r dist/hostinger/. "$DEST/"
rm -f "$DEST/README.md"
touch "$DEST/assets/images/.gitkeep"
echo "Copié dans $DEST. Il reste : cd $SITE && git add tmc-29ae5f7f && git commit && git push"
