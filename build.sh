#!/bin/bash
# Build archive/omnisearch-<version>.txz and write omnisearch.plg with its version and MD5.
# Usage: ./build.sh [version]     (default version: today's date, YYYY.MM.DD)
set -euo pipefail
cd "$(dirname "$0")"
NAME=omnisearch
AUTHOR="${AUTHOR:-AntPerez69367}"
REPO="${REPO:-AntPerez69367/unraid-omnisearch}"
VERSION="${1:-$(date +%Y.%m.%d)}"
PKG="archive/$NAME-$VERSION.txz"

mkdir -p archive
find src -type f -name '*.sh' -exec chmod 755 {} +
tar --owner=root --group=root --mode='u+rwX,go+rX,go-w' -C src -cJf "$PKG" usr
MD5=$(md5sum "$PKG" | cut -d' ' -f1)
sed -e "s|@VERSION@|$VERSION|" -e "s|@MD5@|$MD5|" -e "s|@AUTHOR@|$AUTHOR|" -e "s|@REPO@|$REPO|" \
  "$NAME.plg.in" > "$NAME.plg"
echo "Built $PKG ($MD5) and $NAME.plg"
