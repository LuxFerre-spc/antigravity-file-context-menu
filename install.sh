#!/usr/bin/env bash
set -euo pipefail

TARGET_DIR="${1:-$HOME/.gemini/config/plugins/antigravity-file-context-menu}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 22.13) is required on PATH." >&2
  exit 1
fi

NODE_VER="$(node --version | sed 's/^v//')"
NODE_MAJOR="${NODE_VER%%.*}"
NODE_REST="${NODE_VER#*.}"
NODE_MINOR="${NODE_REST%%.*}"
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 13 ]; }; then
  echo "Error: Node.js >= 22.13 is required (found v$NODE_VER)." >&2
  exit 1
fi

mkdir -p "$TARGET_DIR"
for item in plugin.json package.json LICENSE README.md README_EN.md assets lib sidecars; do
  rm -rf "$TARGET_DIR/$item"
  cp -R "$REPO_ROOT/$item" "$TARGET_DIR/$item"
done

echo "Installed antigravity-file-context-menu to: $TARGET_DIR"
echo "Make sure Antigravity is launched with --remote-debugging-port=0, then restart Antigravity."
