#!/usr/bin/env bash
set -euo pipefail

SOURCE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/agy-voice"
CONFIG_ROOT="${XDG_CONFIG_HOME:-$HOME/.config}/agy-voice"
UNIT_ROOT="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
VENV_DIR="$DATA_ROOT/workstation-venv"
APP_DIR="$DATA_ROOT/app"
STATE_DIR="$DATA_ROOT/state"
UNIT_NAME="agy-voice-workstation.service"
UNIT_PATH="$UNIT_ROOT/$UNIT_NAME"

COMPUTE_HOST=""
COMPUTE_USER=""
SSH_IDENTITY=""
REMOVE=0

usage() {
    cat <<'EOF'
Usage: install-workstation-linux.sh [options]

Install or remove the Antigravity voice-agent workstation companion as a
systemd user service on Linux desktops (Fedora, Debian/Ubuntu, Arch).

Options:
  --compute-host HOST    SSH host for the compute service
  --compute-user USER    SSH user for the compute service
  --ssh-identity PATH    SSH private key path for the compute tunnel
  --remove               Disable and remove the systemd unit without deleting recordings
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --compute-host)
            [[ $# -ge 2 ]] || { printf 'missing value for --compute-host\n' >&2; exit 2; }
            COMPUTE_HOST="$2"
            shift 2
            ;;
        --compute-user)
            [[ $# -ge 2 ]] || { printf 'missing value for --compute-user\n' >&2; exit 2; }
            COMPUTE_USER="$2"
            shift 2
            ;;
        --ssh-identity)
            [[ $# -ge 2 ]] || { printf 'missing value for --ssh-identity\n' >&2; exit 2; }
            SSH_IDENTITY="$2"
            shift 2
            ;;
        --remove)
            REMOVE=1
            shift
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            printf 'unknown option: %s\n' "$1" >&2
            usage >&2
            exit 2
            ;;
    esac
done

if [[ "$REMOVE" -eq 1 ]]; then
    if command -v systemctl >/dev/null 2>&1; then
        systemctl --user disable --now "$UNIT_NAME" >/dev/null 2>&1 || true
        rm -f "$UNIT_PATH"
        systemctl --user daemon-reload >/dev/null 2>&1 || true
    else
        rm -f "$UNIT_PATH"
    fi
    printf 'Removed systemd user unit %s.\n' "$UNIT_NAME"
    printf 'Recordings, configuration, and venv remain in %s and %s.\n' "$DATA_ROOT" "$CONFIG_ROOT"
    exit 0
fi

if ! command -v python3 >/dev/null 2>&1; then
    printf 'python3 is required.\n' >&2
    if command -v dnf >/dev/null 2>&1; then
        printf 'Install on Fedora: sudo dnf install python3 python3-pip portaudio-devel\n' >&2
    elif command -v apt-get >/dev/null 2>&1; then
        printf 'Install on Debian/Ubuntu: sudo apt-get install python3 python3-venv python3-pip libportaudio2 portaudio19-dev\n' >&2
    elif command -v pacman >/dev/null 2>&1; then
        printf 'Install on Arch: sudo pacman -S python python-pip portaudio\n' >&2
    fi
    exit 1
fi

if ! command -v systemctl >/dev/null 2>&1; then
    printf 'systemctl is required to install %s.\n' "$UNIT_NAME" >&2
    exit 1
fi

check_portaudio() {
    if command -v ldconfig >/dev/null 2>&1; then
        ldconfig -p 2>/dev/null | grep -q 'libportaudio\.so' && return 0
    fi
    if [[ -f /usr/lib64/libportaudio.so.2 || -f /usr/lib/libportaudio.so.2 || -f /usr/lib/x86_64-linux-gnu/libportaudio.so.2 ]]; then
        return 0
    fi
    return 1
}

if ! check_portaudio; then
    printf 'Warning: libportaudio was not detected. sounddevice requires PortAudio.\n' >&2
    if command -v dnf >/dev/null 2>&1; then
        printf 'Fedora: sudo dnf install portaudio portaudio-devel\n' >&2
    elif command -v apt-get >/dev/null 2>&1; then
        printf 'Debian/Ubuntu: sudo apt-get install libportaudio2 portaudio19-dev\n' >&2
    elif command -v pacman >/dev/null 2>&1; then
        printf 'Arch: sudo pacman -S portaudio\n' >&2
    fi
fi

mkdir -p "$APP_DIR" "$STATE_DIR" "$CONFIG_ROOT" "$UNIT_ROOT"

if [[ ! -x "$VENV_DIR/bin/python" ]]; then
    python3 -m venv "$VENV_DIR"
fi

"$VENV_DIR/bin/python" -m pip install --disable-pip-version-check --no-cache-dir -r "$SOURCE/requirements-workstation.txt"

install -m 0644 "$SOURCE/common.py" "$SOURCE/recorder.py" "$SOURCE/workstation.py" "$APP_DIR/"

COMPUTE_TOKEN="$STATE_DIR/compute-token"
if [[ ! -f "$COMPUTE_TOKEN" ]]; then
    "$VENV_DIR/bin/python" -c 'import secrets,sys; open(sys.argv[1], "w", encoding="utf-8").write(secrets.token_urlsafe(48)+"\n")' "$COMPUTE_TOKEN"
    chmod 0600 "$COMPUTE_TOKEN"
fi

CONFIG_PATH="$CONFIG_ROOT/workstation.json"
if [[ ! -f "$CONFIG_PATH" ]]; then
    "$VENV_DIR/bin/python" - "$SOURCE/workstation.example.json" "$CONFIG_PATH" "$COMPUTE_TOKEN" "$COMPUTE_HOST" "$COMPUTE_USER" "$SSH_IDENTITY" <<'PY'
import json
import sys
from pathlib import Path

src, dst, token_path, ssh_host, ssh_user, ssh_identity = sys.argv[1:]
cfg = json.loads(Path(src).read_text(encoding='utf-8'))
cfg['computeTokenFile'] = token_path
if ssh_host:
    cfg['sshHost'] = ssh_host
if ssh_user:
    cfg['sshUser'] = ssh_user
if ssh_identity:
    cfg['sshIdentity'] = ssh_identity
Path(dst).write_text(json.dumps(cfg, indent=2) + '\n', encoding='utf-8')
PY
fi

cat > "$UNIT_PATH" <<EOF
[Unit]
Description=Antigravity voice-agent workstation companion
After=network.target sound.target pipewire.service pulseaudio.service

[Service]
Type=simple
WorkingDirectory=$APP_DIR
ExecStart=$VENV_DIR/bin/python $APP_DIR/workstation.py --state-root $STATE_DIR --config $CONFIG_PATH --log $STATE_DIR/companion.log
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now "$UNIT_NAME"

printf 'Installed %s.\n' "$UNIT_NAME"
printf 'Venv: %s\n' "$VENV_DIR"
printf 'Config: %s\n' "$CONFIG_PATH"
printf 'State/recordings: %s\n' "$STATE_DIR"
printf 'Compute token: %s (match this with the compute service token; do not paste into source or logs)\n' "$COMPUTE_TOKEN"
printf 'List capture devices: %s %s/workstation.py --list-devices\n' "$VENV_DIR/bin/python" "$APP_DIR"
printf 'Check status: systemctl --user status %s\n' "$UNIT_NAME"
printf 'Remove unit only: %s --remove\n' "$SOURCE/install-workstation-linux.sh"
