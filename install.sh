#!/usr/bin/env bash
set -euo pipefail

REPO_URL="${AGENTIC_PATCHES_REPO:-https://github.com/Fracital/agentic-patches.git}"
BRANCH="${AGENTIC_PATCHES_BRANCH:-main}"
INSTALL_DIR="${AGENTIC_PATCHES_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/agentic-patches-repo}"
BIN_DIR="${HOME}/.local/bin"

if [[ -d "${HOME}/bin" && ! -d "${BIN_DIR}" ]]; then
  BIN_DIR="${HOME}/bin"
fi

if ! command -v node >/dev/null 2>&1; then
  echo "error: Node.js 18+ is required" >&2
  exit 1
fi

NODE_MAJOR=$(node -p "Number(process.versions.node.split('.')[0])")
if [[ "${NODE_MAJOR}" -lt 18 ]]; then
  echo "error: Node.js 18+ is required (found $(node -v))" >&2
  exit 1
fi

mkdir -p "$(dirname "${INSTALL_DIR}")" "${BIN_DIR}"

if [[ -d "${INSTALL_DIR}/.git" ]]; then
  git -C "${INSTALL_DIR}" fetch origin "${BRANCH}"
  git -C "${INSTALL_DIR}" pull --ff-only origin "${BRANCH}"
else
  git clone --branch "${BRANCH}" --depth 1 "${REPO_URL}" "${INSTALL_DIR}"
fi

chmod +x "${INSTALL_DIR}/bin/agentic-patches.mjs" \
  "${INSTALL_DIR}/patches/antigravity/agy-account.mjs" \
  "${INSTALL_DIR}/patches/antigravity/agy-agents.mjs"

ln -sf "${INSTALL_DIR}/bin/agentic-patches.mjs" "${BIN_DIR}/agentic-patches"

node "${INSTALL_DIR}/bin/agentic-patches.mjs" apply
echo "Installed agentic-patches to ${INSTALL_DIR} (CLI: ${BIN_DIR}/agentic-patches)"
