#!/usr/bin/env bash
# Start backend + frontend dev servers concurrently.
# Ctrl+C stops both processes.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

BACKEND_PORT="${INSIGHT_BACKEND_PORT:-8000}"
FRONTEND_PORT="${VITE_PORT:-5173}"

echo "=== ZenMux Insight dev servers ==="
echo "Backend  → http://localhost:${BACKEND_PORT}"
echo "Frontend → http://localhost:${FRONTEND_PORT}"
echo ""

# Run Alembic migrations before starting
echo ">> Running Alembic migrations..."
cd "$ROOT_DIR/backend"
if command -v uv &>/dev/null; then
    uv run alembic upgrade head
else
    alembic upgrade head
fi

# Start backend in background
echo ">> Starting backend..."
if command -v uv &>/dev/null; then
    uv run uvicorn app.main:app --reload --port "$BACKEND_PORT" &
else
    uvicorn app.main:app --reload --port "$BACKEND_PORT" &
fi
BACKEND_PID=$!

# Start frontend in background
echo ">> Starting frontend..."
cd "$ROOT_DIR/frontend"
if command -v pnpm &>/dev/null; then
    pnpm dev &
elif command -v npm &>/dev/null; then
    npm run dev &
else
    echo "ERROR: pnpm or npm not found" >&2
    kill "$BACKEND_PID" 2>/dev/null || true
    exit 1
fi
FRONTEND_PID=$!

# Trap Ctrl+C and kill both servers
trap 'echo ""; echo "Stopping servers..."; kill "$BACKEND_PID" "$FRONTEND_PID" 2>/dev/null || true' INT TERM

wait "$BACKEND_PID" "$FRONTEND_PID"
