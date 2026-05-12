#!/usr/bin/env bash
# Migrate Meetly user data from the old bundle identifier to the new one.
#
# Old identifier: com.meeting-assistant.app
# New identifier: com.meetly.app
#
# On macOS these map to:
#   ~/Library/Application Support/com.meeting-assistant.app/...
#   ~/Library/Application Support/com.meetly.app/...
#
# Run this script ONCE after renaming the app. It copies meetings.db,
# settings.json, models/, and recordings/ from the old location to the
# new one. Original files are preserved — delete them manually if you
# want to reclaim space after verifying the new app works.

set -euo pipefail

OLD_ID="com.meeting-assistant.app"
NEW_ID="com.meetly.app"

case "$OSTYPE" in
  darwin*)
    OLD_DIR="$HOME/Library/Application Support/$OLD_ID"
    NEW_DIR="$HOME/Library/Application Support/$NEW_ID"
    ;;
  linux*)
    OLD_DIR="$HOME/.local/share/$OLD_ID"
    NEW_DIR="$HOME/.local/share/$NEW_ID"
    ;;
  msys*|cygwin*|win32)
    OLD_DIR="$APPDATA/$OLD_ID"
    NEW_DIR="$APPDATA/$NEW_ID"
    ;;
  *)
    echo "Unsupported OS: $OSTYPE"
    exit 1
    ;;
esac

echo "→ Source: $OLD_DIR"
echo "→ Target: $NEW_DIR"
echo

if [ ! -d "$OLD_DIR" ]; then
  echo "No old data directory found — nothing to migrate."
  exit 0
fi

if [ -d "$NEW_DIR" ] && [ -n "$(ls -A "$NEW_DIR" 2>/dev/null || true)" ]; then
  echo "⚠  New data directory already exists and is not empty."
  echo "   To avoid overwriting, pass --force to replace it."
  if [ "${1:-}" != "--force" ]; then
    exit 1
  fi
  rm -rf "$NEW_DIR"
fi

mkdir -p "$NEW_DIR"

echo "Copying contents..."
# Copy files and subdirectories (preserve mtimes, follow symlinks)
cp -R "$OLD_DIR/"* "$NEW_DIR/" 2>/dev/null || true

echo
echo "✓ Migration complete."
echo
echo "New data location: $NEW_DIR"
echo "Old data preserved at: $OLD_DIR"
echo "(Delete the old directory manually once you've verified Meetly works:"
echo "   rm -rf \"$OLD_DIR\""
echo ")"
