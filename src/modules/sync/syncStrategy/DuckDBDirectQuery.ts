import { App } from "obsidian";
import { execFile } from "child_process";
import { promisify } from "util";
import { sanitise } from "../../../utils/sanitiseColumn";

const execFileAsync = promisify(execFile);

// Use the full path to Python that has duckdb installed
const PYTHON_PATH = '/Library/Frameworks/Python.framework/Versions/3.14/bin/python3';

export interface DuckDBTableMapping {
    alias: string;           // The alias used in the query (e.g., "orders")
    filePath: string;        // Absolute path to the .duckdb file
    tableName?: string;      // Optional: specific table within the DuckDB file
}

export interface DuckDBQueryResult {
    data: Record<string, unknown>[];
    columns: { name: string; type: string }[];
}

/**
 * Execute a SQL query directly against DuckDB file(s).
 * Supports multiple DuckDB files by ATTACHing them.
 */
export async function executeDuckDBQuery(
    query: string,
    tableMappings: DuckDBTableMapping[],
    app: App
): Promise<DuckDBQueryResult> {
    // Build Python code that:
    // 1. Connects to the first DuckDB file (or in-memory if multiple)
    // 2. ATTACHes additional files if needed
    // 3. Creates views/aliases for each table
    // 4. Executes the query
    // 5. Returns JSON results

    const attachStatements: string[] = [];
    const viewStatements: string[] = [];
    
    // For single file, connect directly; for multiple, use in-memory and attach all
    const useInMemory = tableMappings.length > 1 || tableMappings.some(m => m.tableName);
    
    for (let i = 0; i < tableMappings.length; i++) {
        const mapping = tableMappings[i];
        const dbAlias = `db${i}`;
        
        if (useInMemory || i > 0) {
            attachStatements.push(
                `conn.execute("ATTACH '${mapping.filePath.replace(/'/g, "''")}' AS ${dbAlias} (READ_ONLY)")`
            );
        }
        
        // Determine the actual table name in the DuckDB file
        const actualTable = mapping.tableName || await getFirstTable(mapping.filePath);
        
        // Create a view with the alias name
        if (useInMemory) {
            viewStatements.push(
                `conn.execute("CREATE OR REPLACE VIEW ${mapping.alias} AS SELECT * FROM ${dbAlias}.${actualTable}")`
            );
        } else {
            // Single file, direct connection - just create view
            viewStatements.push(
                `conn.execute("CREATE OR REPLACE VIEW ${mapping.alias} AS SELECT * FROM ${actualTable}")`
            );
        }
    }

    const connectPath = useInMemory ? ':memory:' : tableMappings[0].filePath.replace(/'/g, "''");
    const readOnlyArg = useInMemory ? '' : ', read_only=True';

    const pythonCode = `
import json
import sys
import duckdb
from datetime import date, datetime
from decimal import Decimal

def json_serializer(obj):
    if isinstance(obj, (date, datetime)):
        return obj.isoformat()
    if isinstance(obj, Decimal):
        return float(obj)
    if isinstance(obj, bytes):
        return obj.decode('utf-8', errors='replace')
    raise TypeError(f"Type {type(obj)} not serializable")

try:
    conn = duckdb.connect('${connectPath}'${readOnlyArg})
    
    # Attach additional databases
${attachStatements.map(s => '    ' + s).join('\n')}
    
    # Create views for aliases
${viewStatements.map(s => '    ' + s).join('\n')}
    
    # Execute the query
    result = conn.execute("""${query.replace(/"/g, '\\"').replace(/\n/g, '\\n')}""")
    
    # Get column names and types
    columns = [{'name': desc[0], 'type': 'auto'} for desc in result.description]
    
    # Fetch all data
    rows = result.fetchall()
    col_names = [desc[0] for desc in result.description]
    
    data = []
    for row in rows:
        row_dict = {}
        for i, col_name in enumerate(col_names):
            row_dict[col_name] = row[i]
        data.append(row_dict)
    
    conn.close()
    
    output = {
        'success': True,
        'data': data,
        'columns': columns
    }
    print(json.dumps(output, default=json_serializer))
    
except Exception as e:
    import traceback
    output = {
        'success': False,
        'error': str(e),
        'traceback': traceback.format_exc()
    }
    print(json.dumps(output))
    sys.exit(1)
`;

    const { stdout, stderr } = await execFileAsync(PYTHON_PATH, ['-c', pythonCode], {
        maxBuffer: 50 * 1024 * 1024 // 50MB buffer for large results
    });

    if (stderr && stderr.trim()) {
        console.warn('[DuckDB Direct] Warning:', stderr);
    }

    if (!stdout.trim()) {
        throw new Error('DuckDB query returned no output');
    }

    const result = JSON.parse(stdout);
    
    if (!result.success) {
        throw new Error(result.error || 'Unknown error executing DuckDB query');
    }

    // Sanitize column names
    const sanitizedData = result.data.map((row: Record<string, unknown>) => {
        const sanitized: Record<string, unknown> = {};
        for (const key of Object.keys(row)) {
            sanitized[sanitise(key)] = row[key];
        }
        return sanitized;
    });

    const sanitizedColumns = result.columns.map((col: { name: string; type: string }) => ({
        name: sanitise(col.name),
        type: col.type
    }));

    return {
        data: sanitizedData,
        columns: sanitizedColumns
    };
}

/**
 * Get the first (or only) table from a DuckDB file
 */
async function getFirstTable(filePath: string): Promise<string> {
    const pythonCode = `
import duckdb
import json
conn = duckdb.connect('${filePath.replace(/'/g, "''")}', read_only=True)
tables = conn.execute("SELECT table_name FROM information_schema.tables WHERE table_schema = 'main'").fetchall()
conn.close()
print(json.dumps([t[0] for t in tables]))
`;

    const { stdout } = await execFileAsync(PYTHON_PATH, ['-c', pythonCode], {
        maxBuffer: 1024 * 1024
    });

    const tables = JSON.parse(stdout);
    if (tables.length === 0) {
        throw new Error(`No tables found in DuckDB file: ${filePath}`);
    }
    return tables[0];
}
