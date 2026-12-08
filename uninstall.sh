#!/usr/bin/env bash
set -euo pipefail

TARGET_DIR="${1:-$HOME/.gemini/config/plugins/antigravity-file-context-menu}"
if [ -d "$TARGET_DIR" ]; then
  rm -rf "$TARGET_DIR"
  echo "Removed antigravity-file-context-menu from: $TARGET_DIR"
else
  echo "Plugin directory not found: $TARGET_DIR"
fi
