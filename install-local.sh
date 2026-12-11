#!/bin/bash
# Build, then install the plugin from the local package as Unraid would (survives reboot).
# Uninstall with: plugin remove omnisearch.plg
set -euo pipefail
cd "$(dirname "$0")"
./build.sh "$@"
VERSION=$(grep -oP '(?<=ENTITY version   ")[^"]+' omnisearch.plg)
mkdir -p /boot/config/plugins/omnisearch
cp "archive/omnisearch-$VERSION.txz" /boot/config/plugins/omnisearch/   # plugin skips the download when the MD5 matches
plugin install "$PWD/omnisearch.plg"
