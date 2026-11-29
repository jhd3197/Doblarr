#!/usr/bin/env bash
# Smoke-test a standalone tree: --version, imports, ffmpeg, and a short-lived
# server that answers the health (or status) endpoint and serves the UI.
#
# Required env: TREE (path to the unpacked asset folder), PACKAGE_NAME, PYTHON_MODULE
# Optional: PORT (default 7471), HEALTH_PATH (default /api/v1/health)
set -euo pipefail

TREE=${TREE:?}
PACKAGE_NAME=${PACKAGE_NAME:?}
PYTHON_MODULE=${PYTHON_MODULE:-$PACKAGE_NAME}
PORT=${PORT:-7471}
HEALTH_PATH=${HEALTH_PATH:-/api/v1/health}
TREE=$(CDPATH= cd -- "$TREE" && pwd)

cmd="$TREE/$PACKAGE_NAME"
py="$TREE/python/bin/python"
test -x "$cmd"
test -x "$py"
test -x "$TREE/ffmpeg/ffmpeg"
test -x "$TREE/ffmpeg/ffprobe"

tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT
export MARCARR_CONFIG="$tmpdir/config.yaml"
export MARCARR_DATA_DIR="$tmpdir/data"
export PATH="$TREE/ffmpeg:$PATH"
# The launchers also set this; the direct `python -I -c import cv2` check below
# needs it too, or musl trees fail with a missing libjpeg (etc.).
if [ -d "$TREE/lib" ]; then
  LD_LIBRARY_PATH="$TREE/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  export LD_LIBRARY_PATH
fi
cd "$tmpdir"

"$cmd" --version
"$py" -I -c "import ${PYTHON_MODULE}, ${PYTHON_MODULE}.server, cv2, numpy, PIL, prompture; print('imports ok')"
"$TREE/ffmpeg/ffmpeg" -version > "$tmpdir/ffmpeg.ver"
"$TREE/ffmpeg/ffprobe" -version > "$tmpdir/ffprobe.ver"
head -n1 "$tmpdir/ffmpeg.ver" "$tmpdir/ffprobe.ver"

log="$tmpdir/serve.log"
"$cmd" serve --host 127.0.0.1 --port "$PORT" >"$log" 2>&1 &
pid=$!
cleanup_server() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  rm -rf "$tmpdir"
}
trap cleanup_server EXIT

ok=0
for i in $(seq 1 60); do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "server exited early:" >&2
    tail -n 30 "$log" >&2
    exit 1
  fi
  if curl -fsS "http://127.0.0.1:${PORT}${HEALTH_PATH}" -o "$tmpdir/health.json" 2>/dev/null; then
    ok=1
    break
  fi
  if curl -fsS "http://127.0.0.1:${PORT}/api/v1/status" -o "$tmpdir/health.json" 2>/dev/null; then
    ok=1
    break
  fi
  sleep 1
done
if [ "$ok" != 1 ]; then
  echo "the API did not come up:" >&2
  tail -n 40 "$log" >&2
  exit 1
fi
echo "health: $(cat "$tmpdir/health.json")"
page=$(curl -fsS "http://127.0.0.1:${PORT}/")
if ! printf '%s' "$page" | grep -q 'id="root"'; then
  echo "the web UI is not served. First bytes:" >&2
  printf '%s' "$page" | head -c 500 >&2
  echo >&2
  exit 1
fi
echo "smoke ok"
