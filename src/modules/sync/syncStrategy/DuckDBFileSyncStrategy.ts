import { App } from "obsidian";
import { ISyncStrategy } from "./abstractSyncStrategy";
import { ParserTableDefinition } from "./types";
import { FilepathHasher } from "../../../utils/hasher";
import { sanitise } from "../../../utils/sanitiseColumn";
import { exec, execFile } from "child_process";
import { promisify } from "util";
import { normalizeFilePath } from "./normalizeFilePath";

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);
const DEFAULT_FILE_HASH = ''

// Use the full path to Python that has duckdb installed
// This is needed because Obsidian may run with a different PATH than the terminal
const PYTHON_PATH = '/Library/Frameworks/Python.framework/Versions/3.14/bin/python3';

export class DuckDBFileSyncStrategy extends ISyncStrategy {

    static async fromParser(def: ParserTableDefinition, app: App): Promise<DuckDBFileSyncStrategy> {
        // Normalize file path: strip [[]] if present for backwards compatibility
        const tableSourceFile = normalizeFilePath(def.arguments[0])

        const path = app.metadataCache.getFirstLinkpathDest(tableSourceFile, def.sourceFile)
        if (!path) {
            throw new Error(`File not found: ${tableSourceFile}`)
        }
        const sourcePath = path.path

        // Determine target table name: only use second argument if explicitly provided
        // Do NOT default to alias; the alias is for the virtual table name, not the DuckDB table
        const explicitTableName = def.arguments[1] || undefined

        const hash = await FilepathHasher.sha256(`${sourcePath}_${explicitTableName || ''}`)
        const tableName = `duckdbfile_${hash}`

        return new DuckDBFileSyncStrategy({
            arguments: [sourcePath, explicitTableName],
            file_hash: DEFAULT_FILE_HASH,
            refresh_id: tableName,
            source_file: sourcePath,
            table_name: tableName,
            type: def.type
        }, app)
    }

    async returnData() {
        // Get the explicit table name from arguments[1] - check for both existence and truthy value
        const targetTable = (this.def.arguments.length > 1 && this.def.arguments[1]) ? this.def.arguments[1] : undefined

        // Get the file path
        const file = this.app.vault.getFileByPath(this.def.source_file)
        if (!file) {
            throw new Error(`File not found: ${this.def.source_file}`)
        }

        // Get absolute path to the file
        // @ts-ignore - accessing private API
        const adapter = this.app.vault.adapter;
        const basePath = adapter.basePath || '';
        const fullPath = `${basePath}/${this.def.source_file}`;

        // Get list of tables if no table specified
        if (!targetTable) {
            try {
                const { stdout } = await execAsync(
                    `"${PYTHON_PATH}" -c "import duckdb; conn = duckdb.connect('${fullPath.replace(/'/g, "\\'")}', read_only=True); tables = conn.execute(\\"SELECT table_name FROM information_schema.tables WHERE table_schema = 'main'\\").fetchall(); print([t[0] for t in tables])"`
                );
                const tables = JSON.parse(stdout.replace(/'/g, '"'));
                
                if (tables.length === 0) {
                    throw new Error(`No tables found in database: ${this.def.source_file}`)
                } else if (tables.length === 1) {
                    // Use the only table
                    return await this.queryTable(fullPath, tables[0]);
                } else {
                    throw new Error(
                        `Multiple tables found in ${this.def.source_file}. Please specify which table to use: ${tables.join(', ')}\n` +
                        `Usage: TABLE alias = file(${this.def.source_file}, "tablename")`
                    )
                }
            } catch (error: any) {
                throw new Error(`Failed to query DuckDB: ${error.message}`)
            }
        }

        return await this.queryTable(fullPath, targetTable);
    }

    private async queryTable(dbPath: string, tableName: string) {
        try {
            // Build Python code as a string
            const pythonCode = `
import json
import sys
import duckdb
from datetime import date, datetime

def json_serializer(obj):
    if isinstance(obj, (date, datetime)):
        return obj.isoformat()
    raise TypeError(f"Type {type(obj)} not serializable")

try:
    conn = duckdb.connect('${dbPath.replace(/'/g, "\\'")}', read_only=True)
    columns_result = conn.execute("""
        SELECT column_name, data_type
        FROM information_schema.columns
        WHERE table_schema = 'main' AND table_name = '${tableName.replace(/'/g, "\\'")}'
        ORDER BY ordinal_position
    """).fetchall()
    
    columns = [{'name': col[0], 'type': 'auto'} for col in columns_result]
    data = conn.execute('SELECT * FROM "${tableName.replace(/"/g, '\\"')}"').fetchall()
    col_names = [col[0] for col in columns_result]
    rows = []
    for row in data:
        row_dict = {}
        for i, col_name in enumerate(col_names):
            row_dict[col_name] = row[i]
        rows.append(row_dict)
    
    conn.close()
    result = {
        'success': True,
        'data': rows,
        'columns': columns
    }
    print(json.dumps(result, default=json_serializer))
except Exception as e:
    result = {
        'success': False,
        'error': str(e)
    }
    print(json.dumps(result))
    sys.exit(1)
`;

            const { stdout, stderr } = await execFileAsync(PYTHON_PATH, ['-c', pythonCode], {
                maxBuffer: 10 * 1024 * 1024 // 10MB buffer for large results
            });

            if (stderr && stderr.trim()) {
                console.warn('[DuckDB] Warning:', stderr);
            }

            if (!stdout.trim()) {
                throw new Error('Python script returned no output');
            }

            const result = JSON.parse(stdout);
            
            if (!result.success) {
                if (result.error && result.error.includes('does not exist')) {
                    // Get available tables for better error message
                    const { stdout: tablesOut } = await execAsync(
                        `"${PYTHON_PATH}" -c "import duckdb; conn = duckdb.connect('${dbPath.replace(/'/g, "\\'")}', read_only=True); tables = conn.execute(\\"SELECT table_name FROM information_schema.tables WHERE table_schema = 'main'\\").fetchall(); print([t[0] for t in tables])"`
                    );
                    const availableTables = JSON.parse(tablesOut.replace(/'/g, '"'));
                    throw new Error(
                        `Table "${tableName}" not found in ${this.def.source_file}. Available tables: ${availableTables.join(', ')}`
                    );
                }
                throw new Error(result.error || 'Unknown error querying DuckDB');
            }

            // Sanitize column names
            const sanitizedData = result.data.map((row: Record<string, unknown>) => {
                const sanitized: Record<string, unknown> = {};
                for (const key of Object.keys(row)) {
                    sanitized[sanitise(key)] = row[key];
                }
                return sanitized;
            });

            const sanitizedColumns = result.columns.map((col: any) => ({
                name: sanitise(col.name),
                type: col.type
            }));

            return {
                data: sanitizedData,
                columns: sanitizedColumns
            };

        } catch (error: any) {
            if (error.message.includes('ENOENT') || error.message.includes('python3 not found') || error.message.includes('command not found')) {
                throw new Error(
                    'Python 3 is required to query DuckDB files. Please install Python 3 and the duckdb module: pip install duckdb'
                );
            }
            throw new Error(`Failed to query DuckDB table "${tableName}": ${error.message}`)
        }
    }
}
