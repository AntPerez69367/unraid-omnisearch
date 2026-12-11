#!/bin/bash
# Copy src/ straight into the running webGui for quick testing. Not persistent: a reboot clears it.
# Usage: ./dev-sync.sh          copy files in (then reload the browser tab)
#        ./dev-sync.sh remove   take them out again
set -euo pipefail
cd "$(dirname "$0")"
DEST=/usr/local/emhttp/plugins/omnisearch
if [[ "${1:-}" == remove ]]; then rm -rf "$DEST"; echo "Removed $DEST"; exit 0; fi
mkdir -p "$DEST"
cp -r src/usr/local/emhttp/plugins/omnisearch/. "$DEST/"
chown -R root:root "$DEST"; find "$DEST" -type d -exec chmod 755 {} +; find "$DEST" -type f -exec chmod 644 {} +
echo "Synced to $DEST. Reload the webGui and press Ctrl+Space."
