#!/bin/sh
set -eu

APP_DIR="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
PID_FILE="$APP_DIR/weiyu.pid"

if [ ! -f "$PID_FILE" ]; then
  echo "weiyu-calendar is not running"
  exit 0
fi

PID="$(cat "$PID_FILE")"
if kill -0 "$PID" 2>/dev/null; then
  kill "$PID"
  echo "weiyu-calendar stopped: pid $PID"
else
  echo "stale pid removed: $PID"
fi

rm -f "$PID_FILE"
