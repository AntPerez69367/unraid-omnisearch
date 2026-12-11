#!/bin/bash
# Uninstall with: plugin remove omnisearch.plg
set -euo pipefail
cd "$(dirname "$0")"
./build.sh "$@"
VERSION=$(grep -oP '(?<=ENTITY version   ")[^"]+' archive/omnisearch.plg)
mkdir -p /boot/config/plugins/omnisearch
cp "archive/omnisearch-$VERSION.txz" /boot/config/plugins/omnisearch/   # plugin skips the download when the checksum matches
plugin install "$PWD/archive/omnisearch.plg"
