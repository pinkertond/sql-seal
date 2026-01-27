/**
 * Normalize a file path from TABLE file() syntax.
 * Syntax: file(example.duckdb, "table")
 */
export function normalizeFilePath(filePath: string): string {
    return filePath.trim();
}
