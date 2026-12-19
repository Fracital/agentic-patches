#!/usr/bin/env bash
set -euo pipefail

PROFILE_DIR="/home/dev/.local/share/agy-chrome-cdp-chromium"
CHROME_CFG_DIR="/home/dev/.config/google-chrome"
ACTIVE_PORT_FILE="${CHROME_CFG_DIR}/DevToolsActivePort"
CDP_PORT="9222"
CHROME_BIN="/home/dev/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome"

mkdir -p "${PROFILE_DIR}" "${CHROME_CFG_DIR}"
rm -f "${PROFILE_DIR}/SingletonLock" "${PROFILE_DIR}/SingletonCookie" "${PROFILE_DIR}/SingletonSocket" 2>/dev/null || true
if [[ -L "${ACTIVE_PORT_FILE}" ]]; then
  rm -f "${ACTIVE_PORT_FILE}"
fi

export DISPLAY="${DISPLAY:-:11}"
export XAUTHORITY="${XAUTHORITY:-/home/dev/.Xauthority}"

# Respect AMD Raphael Xorg safety guard and software GL for Xvnc/Xvfb.
/usr/local/libexec/devbox-browser-display-guard || exit $?
export LIBGL_ALWAYS_SOFTWARE=1
export GALLIUM_DRIVER=llvmpipe

"${CHROME_BIN}" \
  --user-data-dir="${PROFILE_DIR}" \
  --remote-debugging-port="${CDP_PORT}" \
  --remote-debugging-address=127.0.0.1 \
  --disable-gpu \
  --disable-gpu-compositing \
  --disable-features=Vulkan,VulkanFromANGLE,WebGPU,VaapiVideoDecoder \
  --disable-blink-features=AutomationControlled \
  --window-size=1280,900 \
  --no-first-run \
  --no-default-browser-check \
  --disable-dev-shm-usage \
  --disable-background-timer-throttling \
  --password-store=basic \
  about:blank </dev/null &
CHROME_PID=$!

cleanup() {
  rm -f "${ACTIVE_PORT_FILE}" 2>/dev/null || true
  kill "${CHROME_PID}" 2>/dev/null || true
  wait "${CHROME_PID}" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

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
