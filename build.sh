#!/bin/bash
# Usage: ./build.sh [version]     (default version: today's date, YYYY.MM.DD)
set -euo pipefail
cd "$(dirname "$0")"
NAME=omnisearch
AUTHOR="${AUTHOR:-AntPerez69367}"
REPO="${REPO:-AntPerez69367/unraid-omnisearch}"
VERSION="${1:-$(date +%Y.%m.%d)}"
PKG="archive/$NAME-$VERSION.txz"

STAGE=build/stage
rm -rf "$STAGE"; mkdir -p archive "$STAGE"
cp -r src/. "$STAGE/"
php tools/build-translations.php "$STAGE/usr/local/emhttp/plugins/$NAME"
find "$STAGE" -type f -name '*.sh' -exec chmod 755 {} +
tar --owner=root --group=root --mode='u+rwX,go+rX,go-w' -C "$STAGE" -cJf "$PKG" usr
MD5=$(md5sum "$PKG" | cut -d' ' -f1)
sed -e "s|@VERSION@|$VERSION|" -e "s|@MD5@|$MD5|" -e "s|@AUTHOR@|$AUTHOR|" -e "s|@REPO@|$REPO|" \
  "$NAME.plg.in" > "$NAME.plg"
echo "Built $PKG ($MD5) and $NAME.plg"
