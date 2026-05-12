#!/usr/bin/env bash
# Download whisper model files for Tauri bundling.
#
# Usage:
#   scripts/fetch-models.sh [model_name]
#
# Default model is "small" (466 MB). Pass tiny/base/medium/large to override.
#
# Called automatically by `npm run fetch-models` (see package.json) and by the
# `beforeBundleCommand` hook in src-tauri/tauri.conf.json before `tauri build`.

set -euo pipefail

MODEL="${1:-small}"
DEST_DIR="$(cd "$(dirname "$0")/../src-tauri/models" && pwd)"
DEST_FILE="$DEST_DIR/ggml-${MODEL}.bin"
URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${MODEL}.bin"

# Skip if already present (idempotent — safe to re-run).
if [ -f "$DEST_FILE" ] && [ -s "$DEST_FILE" ]; then
  SIZE=$(du -h "$DEST_FILE" | cut -f1)
  echo "✓ Model already present at $DEST_FILE ($SIZE), skipping download."
  exit 0
fi

echo "→ Fetching ggml-${MODEL}.bin from HuggingFace..."
echo "  URL: $URL"
echo "  → $DEST_FILE"
echo

mkdir -p "$DEST_DIR"

# Use curl with progress bar + follow redirects. HuggingFace is a CDN redirect.
if ! curl --fail --location --progress-bar --output "$DEST_FILE.partial" "$URL"; then
  echo
  echo "✗ Download failed. You can manually place a model file at:"
  echo "  $DEST_FILE"
  rm -f "$DEST_FILE.partial"
  exit 1
fi

mv "$DEST_FILE.partial" "$DEST_FILE"

SIZE=$(du -h "$DEST_FILE" | cut -f1)
echo
echo "✓ Downloaded ggml-${MODEL}.bin ($SIZE)"
echo "  → $DEST_FILE"
echo
echo "This file will be bundled into the next \`npm run tauri build\`."
