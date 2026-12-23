#!/usr/bin/env bash
# Start the Antigravity host server.
#
#   ./run.sh                 serve on 127.0.0.1:8781
#   ./run.sh --port 8790     serve on another port
#
# The service unit is agy-host.service in this directory.
set -euo pipefail

exec node "$(dirname "$0")/main.js" --host 127.0.0.1 --port "${AGY_HOST_PORT:-8781}" "$@"
