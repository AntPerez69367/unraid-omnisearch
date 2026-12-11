#!/bin/bash
# Copies src/ into the running webGui. A reboot clears it.
# Usage: ./dev-sync.sh          copy files in (then reload the browser tab)
#        ./dev-sync.sh remove   take them out again
set -euo pipefail
cd "$(dirname "$0")"
DEST=/usr/local/emhttp/plugins/omnisearch
if [[ "${1:-}" == remove ]]; then rm -rf "$DEST"; echo "Removed $DEST"; exit 0; fi
rm -rf "$DEST"; mkdir -p "$DEST"
cp -r src/usr/local/emhttp/plugins/omnisearch/. "$DEST/"
node tools/build-translations.mjs "$DEST"
chown -R root:root "$DEST"; find "$DEST" -type d -exec chmod 755 {} +; find "$DEST" -type f -exec chmod 644 {} +
echo "Synced to $DEST. Reload the webGui and press Ctrl+Space."
