#!/bin/bash
# Usage: tools/collect-changes.sh <version>     moves the notes in changes/ into a new section of CHANGELOG.md
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="$1"
shopt -s nullglob
FILES=(changes/*.md)
(( ${#FILES[@]} )) || { echo "changes/ has no change files" >&2; exit 1; }
NOTES="$(for f in "${FILES[@]}"; do printf '%s\n' "$(sed '/./,$!d' "$f")"; done)"
NOTES="$NOTES" awk -v v="$VERSION" '
  !done && /^## / { print "## " v "\n\n" ENVIRON["NOTES"] "\n"; done = 1 }
  { print }' CHANGELOG.md > CHANGELOG.md.tmp
mv CHANGELOG.md.tmp CHANGELOG.md
rm "${FILES[@]}"
echo "Moved ${#FILES[@]} change file(s) into CHANGELOG.md as $VERSION"
