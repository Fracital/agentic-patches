#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLUGIN_ROOT="${GEMINI_PLUGINS_DIR:-$HOME/.gemini/config/plugins}"

sync_tree() {
  local rel="$1"
  local src="$REPO_ROOT/plugins/$rel"
  local dst="$PLUGIN_ROOT/$rel"
  if [[ ! -d "$src" ]]; then
    echo "missing source directory: $src" >&2
    exit 1
  fi
  mkdir -p "$dst"
  cp -a "$src/." "$dst/"
  echo "synced plugins/$rel -> $dst"
}

sync_tree "john-book"
sync_tree "vida-global/rules"
sync_tree "vida-global/skills/blunt-rotation"
