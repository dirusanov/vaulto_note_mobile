#!/bin/bash
# Builds the whisper.cpp runner against the Metal xcframework of vaulto-note-mac.
# Override WHISPER_FRAMEWORK_DIR to point at another macOS whisper.framework parent.
set -euo pipefail
cd "$(dirname "$0")"
FW_DIR="${WHISPER_FRAMEWORK_DIR:-../../../vaulto-note-mac/Vendor/whisper.xcframework/macos-arm64_x86_64}"
mkdir -p .build
clang -O2 -o .build/whisper_eval whisper_eval.c \
  -F "$FW_DIR" -framework whisper \
  -Wl,-rpath,"$(cd "$FW_DIR" && pwd)"
echo "built $(pwd)/.build/whisper_eval"
