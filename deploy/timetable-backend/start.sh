#!/usr/bin/env bash
set -euo pipefail

export TIMETABLE_ENGINE_URL="http://127.0.0.1:8001"
export PORT="${PORT:-5001}"

echo "Starting Python OR-Tools CP-SAT Engine on 127.0.0.1:8001..."
(
  cd /app/timetable-engine
  exec uvicorn app.main:app --host 127.0.0.1 --port 8001
) &

PY_PID=$!

# Wait briefly for FastAPI health before starting Express
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8001/health >/dev/null 2>&1; then
    echo "Python CP-SAT Engine is healthy."
    break
  fi
  sleep 1
done

echo "Starting Node.js Express Timetable API on 0.0.0.0:${PORT}..."
cd /app/server
exec node src/index.js
