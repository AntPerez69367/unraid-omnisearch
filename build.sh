#!/bin/bash
# Usage: ./build.sh [version]     (default version: today's date, YYYY.MM.DD)
# Writes archive/omnisearch-<version>.txz, archive/omnisearch.plg and archive/CHANGES.md (the version's
# section of CHANGELOG.md, which must exist).
set -euo pipefail
cd "$(dirname "$0")"
NAME=omnisearch
AUTHOR="${AUTHOR:-AntPerez69367}"
REPO="${REPO:-AntPerez69367/unraid-omnisearch}"
VERSION="${1:-$(date +%Y.%m.%d)}"
[[ "$VERSION" =~ ^[0-9]{4}\.[0-9]{2}\.[0-9]{2}[a-z]?$ ]] || { echo "Version must look like 2026.12.11 or 2026.12.11a" >&2; exit 1; }
PKG="archive/$NAME-$VERSION.txz"
STAGE=build/stage

PLUGIN="$STAGE/usr/local/emhttp/plugins/$NAME"
rm -rf "$STAGE" archive; mkdir -p archive "$PLUGIN"
awk -v v="## $VERSION" '$0 == v { on = 1; next } on && /^## / { exit } on' CHANGELOG.md | sed '/./,$!d' > archive/CHANGES.md
[[ -s archive/CHANGES.md ]] || { echo "CHANGELOG.md has no section \"## $VERSION\"" >&2; exit 1; }
CHANGES="$(cat archive/CHANGES.md)"
cp -r src/. "$PLUGIN/"
node tools/build-translations.mjs "$PLUGIN"
tar --owner=root --group=root --mode='u+rwX,go+rX,go-w' --sort=name -C "$STAGE" -cJf "$PKG" usr
SHA256=$(sha256sum "$PKG" | cut -d' ' -f1)
NAME="$NAME" VERSION="$VERSION" SHA256="$SHA256" AUTHOR="$AUTHOR" REPO="$REPO" CHANGES="$CHANGES" \
  node -e '
    const fs = require("fs");
    const xml = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const env = process.env;
    let plg = fs.readFileSync(`${env.NAME}.plg.in`, "utf8");
    for (const k of ["VERSION", "SHA256", "AUTHOR", "REPO"]) plg = plg.split(`@${k}@`).join(env[k]);
    fs.writeFileSync(`archive/${env.NAME}.plg`, plg.split("@CHANGES@").join(xml(env.CHANGES)));'
echo "Built $PKG (sha256 $SHA256) and archive/$NAME.plg"
