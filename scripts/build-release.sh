#!/usr/bin/env bash
# Release helper — build Meetly DMG for the current machine.
#
# Usage:
#   scripts/build-release.sh
#   scripts/build-release.sh --skip-tests    # skip npm test + cargo test
#
# Output: src-tauri/target/release/bundle/dmg/Meetly_<version>_<arch>.dmg

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

SKIP_TESTS=0
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=1 ;;
    *) echo "unknown flag: $arg" >&2; exit 2 ;;
  esac
done

log() { printf "\n\033[1;34m▸ %s\033[0m\n" "$*"; }

VERSION=$(node -p "require('./package.json').version")
ARCH=$(uname -m)
[ "$ARCH" = "arm64" ] && TAURI_ARCH="aarch64" || TAURI_ARCH="$ARCH"

log "Meetly release build"
echo "  version  : $VERSION"
echo "  arch     : $ARCH ($TAURI_ARCH)"
echo "  host OS  : $(uname -s) $(uname -r)"
echo

# --- 1. Preflight: stop dev processes so cargo doesn't lock target/
log "1. stop dev processes"
pkill -f "target/debug/meetly" 2>/dev/null || true
pkill -f "vite.*$(basename "$ROOT")" 2>/dev/null || true
sleep 2

# --- 2. Tests (optional)
if [ "$SKIP_TESTS" = 0 ]; then
  log "2. frontend tests"
  npm test -- --run
  log "   rust lib tests"
  cargo test --manifest-path src-tauri/Cargo.toml --lib
else
  log "2. tests skipped (--skip-tests)"
fi

# --- 3. Pre-fetch whisper model for bundling
log "3. fetch whisper model (skip if cached)"
npm run fetch-models

# --- 4. Release build
log "4. tauri build (this may take 5–10 minutes on a cold cache)"
tauri --version >/dev/null 2>&1 || npx tauri --version  # sanity
npm run tauri:build

# --- 5. Locate DMG
log "5. locate DMG"
BUNDLE_DIR="src-tauri/target/release/bundle/dmg"
DMG=$(ls -1t "$BUNDLE_DIR"/*.dmg 2>/dev/null | head -1 || true)

if [ -z "$DMG" ]; then
  echo "  ✗ no DMG found in $BUNDLE_DIR" >&2
  exit 1
fi

SIZE=$(du -h "$DMG" | cut -f1)
echo "  ✓ $DMG ($SIZE)"

# --- 6. Compute checksums
log "6. checksums"
CHECKSUM_FILE="$BUNDLE_DIR/$(basename "$DMG").sha256"
shasum -a 256 "$DMG" | tee "$CHECKSUM_FILE"

# --- 7. Done
log "DONE"
cat <<EOF
DMG:       $DMG
Size:      $SIZE
SHA256:    $(cut -d' ' -f1 "$CHECKSUM_FILE")

Distribute:
  1. Open the DMG to verify it mounts and Meetly.app drags to /Applications.
  2. Upload to GitHub Releases:
       gh release create v$VERSION "$DMG" "$CHECKSUM_FILE" \\
         --title "Meetly v$VERSION" --notes-file CHANGELOG.md
     (or drag the files into a new Release on the GitHub website)
  3. Tell users to open INSTALL.md for the xattr Gatekeeper bypass.
EOF
