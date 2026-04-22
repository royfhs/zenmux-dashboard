#!/usr/bin/env bash
# Reset the development database (delete + recreate via migrations).
# WARNING: destroys all data including stored API keys.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

DB_PATH="${INSIGHT_DB_PATH:-data/insight.db}"

echo "WARNING: This will delete $DB_PATH and all data inside it."
read -rp "Type 'yes' to confirm: " confirm
if [[ "$confirm" != "yes" ]]; then
    echo "Aborted."
    exit 0
fi

# Delete DB file
FULL_DB_PATH="$ROOT_DIR/backend/$DB_PATH"
if [[ -f "$FULL_DB_PATH" ]]; then
    rm -f "$FULL_DB_PATH" "${FULL_DB_PATH}-shm" "${FULL_DB_PATH}-wal"
    echo "Deleted $FULL_DB_PATH"
fi

# Recreate via migrations
echo "Running Alembic migrations..."
cd "$ROOT_DIR/backend"
if command -v uv &>/dev/null; then
    uv run alembic upgrade head
else
    alembic upgrade head
fi

echo "Database reset complete."
