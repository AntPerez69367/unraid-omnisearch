#!/bin/bash
# Usage: ./build.sh [version]     (default version: today's date, YYYY.MM.DD)
# Writes archive/omnisearch-<version>.txz and archive/omnisearch.plg. CHANGES (Markdown) fills the
# plugin's change notes; the release workflow takes it from the tag message.
set -euo pipefail
cd "$(dirname "$0")"
NAME=omnisearch
AUTHOR="${AUTHOR:-AntPerez69367}"
REPO="${REPO:-AntPerez69367/unraid-omnisearch}"
VERSION="${1:-$(date +%Y.%m.%d)}"
CHANGES="${CHANGES:-- See the release notes on GitHub.}"
[[ "$VERSION" =~ ^[0-9]{4}\.[0-9]{2}\.[0-9]{2}[a-z]?$ ]] || { echo "Version must look like 2026.12.11 or 2026.12.11a" >&2; exit 1; }
PKG="archive/$NAME-$VERSION.txz"
STAGE=build/stage

rm -rf "$STAGE" archive; mkdir -p archive "$STAGE"
cp -r src/. "$STAGE/"
node tools/build-translations.mjs "$STAGE/usr/local/emhttp/plugins/$NAME"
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
