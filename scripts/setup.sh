#!/usr/bin/env bash
# One-shot setup: install backend and frontend dependencies.
# Run once after cloning or when dependencies change.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "=== ZenMux Insight setup ==="

# --- Backend ---
echo ""
echo ">> Backend: installing Python dependencies..."
cd "$ROOT_DIR/backend"

if command -v uv &>/dev/null; then
    uv sync
else
    pip install -e ".[dev]" --quiet
fi

echo ">> Backend: running Alembic migrations..."
if command -v uv &>/dev/null; then
    uv run alembic upgrade head
else
    alembic upgrade head
fi

# --- Frontend ---
echo ""
echo ">> Frontend: installing Node dependencies..."
cd "$ROOT_DIR/frontend"

if command -v pnpm &>/dev/null; then
    pnpm install
elif command -v npm &>/dev/null; then
    npm install
else
    echo "ERROR: pnpm or npm not found" >&2
    exit 1
fi

echo ""
echo "=== Setup complete. Run ./scripts/dev.sh to start development servers. ==="
