#!/bin/bash
# scripts/setup-whisper-sidecar.sh
# Downloads or builds the whisper.cpp CLI binary for the current platform.
# Tauri externalBin expects: binaries/whisper-<target_triple>[.exe]
#
# Target triples:
#   macOS ARM:     aarch64-apple-darwin
#   macOS Intel:   x86_64-apple-darwin
#   Windows x64:   x86_64-pc-windows-msvc
#
# Usage: ./scripts/setup-whisper-sidecar.sh [target_triple]

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TAURI_DIR="$SCRIPT_DIR/../src-tauri"
BIN_DIR="$TAURI_DIR/binaries"

# Detect or use provided target triple
if [ -n "${1:-}" ]; then
    TARGET="$1"
else
    case "$(uname -s)-$(uname -m)" in
        Darwin-arm64)  TARGET="aarch64-apple-darwin" ;;
        Darwin-x86_64) TARGET="x86_64-apple-darwin" ;;
        MINGW*|MSYS*|CYGWIN*) TARGET="x86_64-pc-windows-msvc" ;;
        Linux-x86_64)  TARGET="x86_64-unknown-linux-gnu" ;;
        *) echo "Unsupported platform: $(uname -s)-$(uname -m)"; exit 1 ;;
    esac
fi

EXT=""
if [[ "$TARGET" == *"windows"* ]]; then
    EXT=".exe"
fi

OUTPUT="$BIN_DIR/whisper-${TARGET}${EXT}"

echo "Setting up whisper sidecar for target: $TARGET"
echo "Output: $OUTPUT"

mkdir -p "$BIN_DIR"

# Check if binary already exists
if [ -f "$OUTPUT" ]; then
    echo "Whisper sidecar already exists at $OUTPUT"
    exit 0
fi

# Build whisper.cpp CLI from source
WHISPER_CPP_DIR="/tmp/whisper.cpp"
WHISPER_TAG="v1.7.3"

if [ ! -d "$WHISPER_CPP_DIR" ]; then
    echo "Cloning whisper.cpp ($WHISPER_TAG)..."
    git clone --depth 1 --branch "$WHISPER_TAG" https://github.com/ggerganov/whisper.cpp.git "$WHISPER_CPP_DIR"
fi

echo "Building whisper.cpp CLI..."
cd "$WHISPER_CPP_DIR"
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release -j "$(nproc 2>/dev/null || sysctl -n hw.ncpu)"

# Copy the built binary
if [[ "$TARGET" == *"windows"* ]]; then
    cp build/bin/Release/whisper-cli.exe "$OUTPUT" 2>/dev/null || cp build/bin/whisper-cli.exe "$OUTPUT"
else
    cp build/bin/whisper-cli "$OUTPUT"
fi

chmod +x "$OUTPUT"
echo "Whisper sidecar ready: $OUTPUT"
