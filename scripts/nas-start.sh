#!/bin/sh
set -eu

APP_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
NODE_BIN="${NODE_BIN:-/usr/local/bin/node}"
HOST="${HOST:-0.0.0.0}"
PORT="${PORT:-8961}"
PID_FILE="$APP_DIR/weiyu.pid"
LOG_FILE="$APP_DIR/weiyu.log"

if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  echo "weiyu-calendar is already running: pid $(cat "$PID_FILE")"
  exit 0
fi

cd "$APP_DIR"
HOST="$HOST" PORT="$PORT" nohup "$NODE_BIN" server.js >> "$LOG_FILE" 2>&1 &
echo "$!" > "$PID_FILE"
echo "weiyu-calendar started: http://$(hostname -I 2>/dev/null | awk '{print $1}'):$PORT"
echo "pid: $(cat "$PID_FILE")"
echo "log: $LOG_FILE"
