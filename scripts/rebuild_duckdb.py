#!/usr/bin/env python3
"""
Rebuild a DuckDB database from CSV files.

Usage examples:
  # Build from a single CSV
  ./scripts/rebuild_duckdb.py --csv docs/public/transactions.csv --duckdb docs/public/transactions.duckdb --table transactions --overwrite

  # Build from all CSVs in a directory (table names from filenames)
  ./scripts/rebuild_duckdb.py --csv-dir docs/public --duckdb docs/public/demo.duckdb --overwrite

Requires: Python 3, duckdb (pip install duckdb)
"""
import argparse
import os
import sys
import re

try:
    import duckdb  # type: ignore
except Exception as e:
    print("Error: Python 'duckdb' module is not installed.")
    print("Install it with: pip install duckdb")
    sys.exit(1)


def sanitize_table_name(name: str) -> str:
    # Lowercase, replace non-alphanumeric with underscores, collapse repeats
    name = name.lower()
    name = re.sub(r"[^a-z0-9_]", "_", name)
    name = re.sub(r"_+", "_", name)
    name = name.strip("_")
    if not name:
        name = "table"
    return name


def build_from_csvs(conn: duckdb.DuckDBPyConnection, csv_paths: list[str], table_names: list[str], overwrite: bool) -> None:
    for csv_path, table in zip(csv_paths, table_names):
        if not os.path.isfile(csv_path):
            print(f"Skipping missing file: {csv_path}")
            continue
        print(f"Importing {csv_path} -> table '{table}'")
        if overwrite:
            conn.execute(f"DROP TABLE IF EXISTS {table}")
        # Use read_csv_auto to infer schema. Create table if not exists and insert.
        # 'CREATE OR REPLACE TABLE' is supported in DuckDB 0.10+, fallback otherwise.
        try:
            conn.execute(f"CREATE OR REPLACE TABLE {table} AS SELECT * FROM read_csv_auto(?)", [csv_path])
        except Exception:
            # Fallback for older DuckDB: create if not exists, then insert
            conn.execute(f"CREATE TABLE IF NOT EXISTS {table} AS SELECT * FROM read_csv_auto(?) LIMIT 0", [csv_path])
            conn.execute(f"DELETE FROM {table}")
            conn.execute(f"INSERT INTO {table} SELECT * FROM read_csv_auto(?)", [csv_path])
        # Show a quick row count summary
        res = conn.execute(f"SELECT COUNT(*) AS cnt FROM {table}").fetchone()
        print(f"Loaded {res[0]} rows into '{table}'")


def main() -> None:
    parser = argparse.ArgumentParser(description="Rebuild a DuckDB database from CSV files")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--csv", help="Path to a single CSV file")
    group.add_argument("--csv-dir", help="Directory containing CSV files")
    parser.add_argument("--duckdb", required=True, help="Output DuckDB database file path (will be created)")
    parser.add_argument("--table", help="Table name to use for the single CSV case")
    parser.add_argument("--overwrite", action="store_true", help="Overwrite tables if they already exist")

    args = parser.parse_args()

    csv_paths: list[str] = []
    table_names: list[str] = []

    if args.csv:
        csv_path = args.csv
        if not os.path.isfile(csv_path):
            print(f"Error: CSV not found: {csv_path}")
            sys.exit(1)
        csv_paths = [csv_path]
        table_names = [sanitize_table_name(args.table or os.path.splitext(os.path.basename(csv_path))[0])]
    else:
        dir_path = args.csv_dir
        if not os.path.isdir(dir_path):
            print(f"Error: Directory not found: {dir_path}")
            sys.exit(1)
        for entry in sorted(os.listdir(dir_path)):
            if entry.lower().endswith(".csv"):
                csv_paths.append(os.path.join(dir_path, entry))
                table_names.append(sanitize_table_name(os.path.splitext(entry)[0]))
        if not csv_paths:
            print(f"Error: No CSV files found in {dir_path}")
            sys.exit(1)

    # Ensure output directory exists
    out_dir = os.path.dirname(os.path.abspath(args.duckdb)) or "."
    os.makedirs(out_dir, exist_ok=True)

    # Create DuckDB and import
    print(f"Creating DuckDB at: {args.duckdb}")
    conn = duckdb.connect(args.duckdb)
    try:
        build_from_csvs(conn, csv_paths, table_names, args.overwrite)
    finally:
        conn.close()
    print("Done.")


if __name__ == "__main__":
    main()
