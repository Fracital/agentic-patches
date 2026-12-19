#!/usr/bin/env bash
set -euo pipefail

PROFILE_DIR="/home/dev/.local/share/agy-chrome-cdp-chromium"
CHROME_CFG_DIR="/home/dev/.config/google-chrome"
ACTIVE_PORT_FILE="${CHROME_CFG_DIR}/DevToolsActivePort"
CDP_PORT="9222"
PATCHRIGHT_DIR="${AGY_CDP_PATCHRIGHT_DIR:-/home/dev/.local/share/agy-patchright}"
NODE_BIN="$(command -v node || echo /home/dev/.local/opt/node/bin/node)"
if [[ -n "${AGY_CDP_CHROME_BIN:-}" ]]; then
  CHROME_BIN="${AGY_CDP_CHROME_BIN}"
elif [[ -x "/usr/bin/google-chrome-stable" ]]; then
  CHROME_BIN="/usr/bin/google-chrome-stable"
else
  CHROME_BIN="/home/dev/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome"
fi

mkdir -p "${PROFILE_DIR}" "${CHROME_CFG_DIR}"
rm -f "${PROFILE_DIR}/SingletonLock" "${PROFILE_DIR}/SingletonCookie" "${PROFILE_DIR}/SingletonSocket" 2>/dev/null || true
if [[ -L "${ACTIVE_PORT_FILE}" ]]; then
  rm -f "${ACTIVE_PORT_FILE}"
fi

XVFB_PID=""
CHROME_PID=""

cleanup() {
  rm -f "${ACTIVE_PORT_FILE}" 2>/dev/null || true
  if [[ -n "${CHROME_PID}" ]]; then
    kill "${CHROME_PID}" 2>/dev/null || true
    wait "${CHROME_PID}" 2>/dev/null || true
  fi
  if [[ -n "${XVFB_PID}" ]]; then
    kill "${XVFB_PID}" 2>/dev/null || true
    wait "${XVFB_PID}" 2>/dev/null || true
  fi
}
trap cleanup INT TERM EXIT

if [[ "${AGY_CDP_USE_XVFB:-1}" != "0" ]]; then
  if ! command -v Xvfb >/dev/null 2>&1; then
    echo "agy-chrome-cdp: Xvfb not found; set AGY_CDP_USE_XVFB=0 to use DISPLAY" >&2
    exit 1
  fi
  if [[ -n "${AGY_CDP_DISPLAY:-}" ]]; then
    XVFB_DISPLAY="${AGY_CDP_DISPLAY}"
    DISPLAY_NUM="${XVFB_DISPLAY#:}"
    DISPLAY_NUM="${DISPLAY_NUM%%.*}"
  else
    XVFB_DISPLAY=""
    DISPLAY_NUM=""
    for n in $(seq 250 400); do
      if [[ ! -e "/tmp/.X${n}-lock" && ! -S "/tmp/.X11-unix/X${n}" ]]; then
        XVFB_DISPLAY=":${n}"
        DISPLAY_NUM="${n}"
        break
      fi
    done
    if [[ -z "${XVFB_DISPLAY}" ]]; then
      echo "agy-chrome-cdp: no free Xvfb display found in :250..:400" >&2
      exit 1
    fi
  fi
  Xvfb "${XVFB_DISPLAY}" -screen 0 "${XVFB_SCREEN:-1280x900x24}" -nolisten tcp -noreset </dev/null >/dev/null 2>&1 &
  XVFB_PID=$!
  XVFB_READY=0
  for _ in $(seq 1 100); do
    if ! kill -0 "${XVFB_PID}" 2>/dev/null; then
      echo "agy-chrome-cdp: Xvfb exited early on ${XVFB_DISPLAY}" >&2
      exit 1
    fi
    if [[ -S "/tmp/.X11-unix/X${DISPLAY_NUM}" ]]; then
      XVFB_READY=1
      break
    fi
    sleep 0.05
  done
  if [[ "${XVFB_READY}" -ne 1 ]]; then
    echo "agy-chrome-cdp: timed out waiting for Xvfb socket /tmp/.X11-unix/X${DISPLAY_NUM}" >&2
    exit 1
  fi
  export DISPLAY="${XVFB_DISPLAY}"
  unset XAUTHORITY
else
  export DISPLAY="${DISPLAY:-:11}"
  export XAUTHORITY="${XAUTHORITY:-/home/dev/.Xauthority}"
fi

# Respect AMD Raphael Xorg safety guard and software GL for Xvnc/Xvfb.
/usr/local/libexec/devbox-browser-display-guard || exit $?
export LIBGL_ALWAYS_SOFTWARE=1
export GALLIUM_DRIVER=llvmpipe

CHROME_ARGS=(
  --remote-debugging-port="${CDP_PORT}"
  --remote-debugging-address=127.0.0.1
  --disable-gpu
  --disable-gpu-compositing
  --disable-features=Vulkan,VulkanFromANGLE,WebGPU,VaapiVideoDecoder,Translate,MediaRouter,OptimizationHints
  --disable-blink-features=AutomationControlled
  --disable-extensions
  --disable-sync
  --disable-background-networking
  --disable-component-update
  --disable-default-apps
  --disable-breakpad
  --disable-crash-reporter
  --mute-audio
  --no-pings
  --metrics-recording-only
  --disk-cache-size=67108864
  --renderer-process-limit=4
  --window-size=1280,900
  --no-first-run
  --no-default-browser-check
  --disable-dev-shm-usage
  --disable-background-timer-throttling
  --password-store=basic
)

if [[ "${AGY_CDP_USE_PATCHRIGHT:-1}" != "0" && -d "${PATCHRIGHT_DIR}/node_modules/patchright" && -x "${NODE_BIN}" ]]; then
  echo "agy-chrome-cdp: launching via Patchright (${CHROME_BIN}) on DISPLAY=${DISPLAY}" >&2
  NODE_PATH="${PATCHRIGHT_DIR}/node_modules" \
  AGY_CDP_PROFILE_DIR="${PROFILE_DIR}" \
  AGY_CDP_EXEC_PATH="${CHROME_BIN}" \
  "${NODE_BIN}" -e '
const { chromium } = require("patchright");
(async () => {
  const profileDir = process.env.AGY_CDP_PROFILE_DIR;
  const executablePath = process.env.AGY_CDP_EXEC_PATH;
  const args = process.argv.slice(1);
  const context = await chromium.launchPersistentContext(profileDir, {
    executablePath,
    headless: false,
    viewport: null,
    ignoreDefaultArgs: ["--enable-automation"],
    args,
  });
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try { await context.close(); } catch {}
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  context.on("close", () => {
    if (!closing) process.exit(0);
  });
})().catch((err) => {
  console.error("agy-chrome-cdp: patchright launch failed:", err && err.stack ? err.stack : err);
  process.exit(1);
});
' -- "${CHROME_ARGS[@]}" </dev/null &
  CHROME_PID=$!
else
  echo "agy-chrome-cdp: launching directly (${CHROME_BIN}) on DISPLAY=${DISPLAY}" >&2
  "${CHROME_BIN}" \
    --user-data-dir="${PROFILE_DIR}" \
    "${CHROME_ARGS[@]}" \
    about:blank </dev/null &
  CHROME_PID=$!
fi

# Publish DevToolsActivePort atomically from /json/version so chrome-devtools-mcp --autoConnect
# always finds the live loopback WebSocket endpoint (Chromium 158 skips writing the file when
# launched with --remote-debugging-port on a custom --user-data-dir).
python3 - "${CDP_PORT}" "${ACTIVE_PORT_FILE}" "${CHROME_PID}" <<'PY' &
import json, os, sys, time, urllib.request

port = sys.argv[1]
out_path = sys.argv[2]
chrome_pid = int(sys.argv[3])
url = f"http://127.0.0.1:{port}/json/version"

for _ in range(100):
    try:
        os.kill(chrome_pid, 0)
    except OSError:
        sys.exit(0)
    try:
        with urllib.request.urlopen(url, timeout=1.5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        ws = data.get("webSocketDebuggerUrl", "")
        if "/devtools/browser/" in ws:
            ws_path = "/" + ws.split("/", 3)[3]
            tmp = out_path + ".tmp"
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            try:
                os.write(fd, f"{port}\n{ws_path}\n".encode("utf-8"))
            finally:
                os.close(fd)
            os.replace(tmp, out_path)
            sys.exit(0)
    except Exception:
        time.sleep(0.2)
PY

wait "${CHROME_PID}"
