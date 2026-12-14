latest := `sed -n 's/^## \([0-9.]*[a-z]\?\)$/\1/p' CHANGELOG.md | head -1`
branch := `git rev-parse --abbrev-ref HEAD | tr -c 'a-zA-Z0-9\n' '-'`

[private]
default:
    @just --list

# Create a change file in changes/ (default name: the branch)
change name=branch:
    #!/usr/bin/env bash
    set -euo pipefail
    mkdir -p changes
    file="changes/{{name}}.md"
    n=2
    while [[ -e "$file" ]]; do file="changes/{{name}}-$n.md"; n=$((n + 1)); done
    echo "- Replace this line with the change details." > "$file"
    echo "Created $file. Replace the boilerplate in it with the change details, as they must show in Unraid."

# Run the tests
test:
    cd tests && npm ci --no-audit --no-fund && npm test

# Run the tests that need an Unraid server
test-unraid:
    cd tests && npm run test:unraid

# Build archive/ (default: the latest version in CHANGELOG.md)
build version=latest:
    ./build.sh {{version}}

# Copy src/ into the running webGui
sync:
    ./dev-sync.sh

# Take the synced files out again
unsync:
    ./dev-sync.sh remove

# Build and install the plugin on this server
install version=latest:
    ./install-local.sh {{version}}

# Start the release workflow on main
release:
    gh workflow run release.yml --ref main
