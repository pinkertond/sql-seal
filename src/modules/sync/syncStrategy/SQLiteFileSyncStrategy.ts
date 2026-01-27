import { App } from "obsidian";
// @ts-ignore
import initSqlJs from '@jlongster/sql.js';
// @ts-ignore
import wasmBinary from '../../../../node_modules/@jlongster/sql.js/dist/sql-wasm.wasm'
import type { Database } from 'sql.js';
import { ISyncStrategy } from "./abstractSyncStrategy";
import { ParserTableDefinition } from "./types";
import { FilepathHasher } from "../../../utils/hasher";
import { sanitise } from "../../../utils/sanitiseColumn";
import { normalizeFilePath } from "./normalizeFilePath";

const DEFAULT_FILE_HASH = ''

export class SQLiteFileSyncStrategy extends ISyncStrategy {

    static async fromParser(def: ParserTableDefinition, app: App): Promise<SQLiteFileSyncStrategy> {
        // Normalize file path: strip [[]] if present for backwards compatibility
        const tableSourceFile = normalizeFilePath(def.arguments[0])

        const path = app.metadataCache.getFirstLinkpathDest(tableSourceFile, def.sourceFile)
        if (!path) {
            throw new Error(`File not found: ${tableSourceFile}`)
        }
        const sourcePath = path.path

        // Determine target table name: second argument overrides, otherwise use alias
            const targetTable = def.arguments[1] || def.tableAlias

        const hash = await FilepathHasher.sha256(`${sourcePath}_${targetTable}`)
        const tableName = `dbfile_${hash}`

        return new SQLiteFileSyncStrategy({
                arguments: [sourcePath, targetTable],
            file_hash: DEFAULT_FILE_HASH,
            refresh_id: tableName,
            source_file: sourcePath,
            table_name: tableName,
            type: def.type
        }, app)
    }

    private async openDatabase(): Promise<Database> {
        const SQL = await initSqlJs({ wasmBinary })
        const file = this.app.vault.getFileByPath(this.def.source_file)
        if (!file) {
            throw new Error(`File not found: ${this.def.source_file}`)
        }
        const binary = await this.app.vault.readBinary(file)
        // Buffer is not available in Obsidian mobile; sql.js accepts Uint8Array directly
        const bytes = binary instanceof ArrayBuffer ? new Uint8Array(binary) : new Uint8Array(binary as any)
        return new SQL.Database(bytes)
    }

    async returnData() {
        const targetTable = this.def.arguments.length > 1 ? this.def.arguments[1] : undefined

        // Open the SQLite database file
        const sqlDb = await this.openDatabase()

        try {
            // Get all available tables in the database
            const tablesStmt = sqlDb.prepare(
                `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
            )
            const availableTables: string[] = []
            while (tablesStmt.step()) {
                const row = tablesStmt.getAsObject() as any
                if (row.name) {
                    availableTables.push(row.name)
                }
            }
            tablesStmt.free()

            if (availableTables.length === 0) {
                throw new Error(`No tables found in database: ${this.def.source_file}`)
            }

            // Determine which table to use
            let effectiveTable: string

            if (targetTable) {
                // User specified a table name
                if (!availableTables.includes(targetTable)) {
                    throw new Error(
                        `Table "${targetTable}" not found in ${this.def.source_file}. Available tables: ${availableTables.join(', ')}`
                    )
                }
                effectiveTable = targetTable
            } else {
                // No table specified - use first table if only one exists, otherwise require specification
                if (availableTables.length === 1) {
                    effectiveTable = availableTables[0]
                } else {
                    throw new Error(
                        `Multiple tables found in ${this.def.source_file}. Please specify which table to use: ${availableTables.join(', ')}\n` +
                        `Usage: TABLE alias = file(${this.def.source_file}, "tablename")`
                    )
                }
            }

            // Fetch rows
            const selectStmt = sqlDb.prepare(`SELECT * FROM "${effectiveTable}"`)
            const rows: Record<string, unknown>[] = []
            const colNames = selectStmt.getColumnNames()

            while (selectStmt.step()) {
                const obj = selectStmt.getAsObject()
                // Sanitize keys for internal SQLite
                const sanitized: Record<string, unknown> = {}
                for (const k of Object.keys(obj)) {
                    const sk = sanitise(k)
                    sanitized[sk] = (obj as any)[k]
                }
                rows.push(sanitized)
            }
            selectStmt.free()

            // Build column definitions
            const columns = colNames.map((c) => ({ name: sanitise(c), type: 'auto' as const }))

            return { data: rows, columns }
        } finally {
            sqlDb.close()
        }
    }
}
