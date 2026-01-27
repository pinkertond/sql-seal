#!/bin/bash
set -euo pipefail

# Copy a DuckDB file into the Obsidian vault for SQLSeal queries.
# Usage:
#   ./scripts/deploy_duckdb.sh [source_duckdb] [vault_target_dir]
# Defaults:
#   source_duckdb=docs/public/transactions.duckdb
#   vault_target_dir="/Users/David/Library/Mobile Documents/iCloud~md~obsidian/Documents/BSL GPT <26/SQLSeal Test"

SRC_DUCKDB=${1:-docs/public/transactions.duckdb}
VAULT_DIR=${2:-"/Users/David/Library/Mobile Documents/iCloud~md~obsidian/Documents/BSL GPT <26/SQLSeal Test"}

if [ ! -f "$SRC_DUCKDB" ]; then
  echo "Error: Source DuckDB not found: $SRC_DUCKDB" >&2
  exit 1
fi

mkdir -p "$VAULT_DIR"

BASENAME=$(basename "$SRC_DUCKDB")
DEST="$VAULT_DIR/$BASENAME"
cp -f "$SRC_DUCKDB" "$DEST"

echo "✓ Copied $SRC_DUCKDB -> $DEST"
