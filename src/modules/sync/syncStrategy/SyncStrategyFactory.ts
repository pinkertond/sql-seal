import { App } from "obsidian";
import { ISyncStrategy } from "./abstractSyncStrategy";
import { CsvFileSyncStrategy } from "./CsvFileSyncStrategy";
import { MarkdownTableSyncStrategy } from "./MarkdownTableSyncStrategy";
import { JsonFileSyncStrategy } from "./JSONFileSyncStrategy";
import { SQLiteFileSyncStrategy } from "./SQLiteFileSyncStrategy";
import { DuckDBFileSyncStrategy } from "./DuckDBFileSyncStrategy";
import { ParserTableDefinition } from "./types";
import { TableDefinitionExternal } from "../repository/tableDefinitions";
import { getFileExtension } from "../../../utils/extractExtension";


const resolveFileStrategy = (filename: string) => {
    const extension = getFileExtension(filename)

    switch (extension) {
        case 'csv':
            return CsvFileSyncStrategy
        case 'json':
        case 'json5':
            return JsonFileSyncStrategy
        case 'sqlite':
        case 'db':
            return SQLiteFileSyncStrategy
        case 'duckdb':
            return DuckDBFileSyncStrategy
        default:
            throw new Error(`No file processor for extension ${extension}`)
    }
}

const resolveClass = (type: string, filename: string) => {
    switch (type) {
        case 'file':
            return resolveFileStrategy(filename)
        case 'table':
            return MarkdownTableSyncStrategy
        default:
            throw new Error(`Undefined strategy for type ${type}`)
    }
}

export class SyncStrategyFactory {
    static async getStrategyFromParser(def: ParserTableDefinition, app: App): Promise<ISyncStrategy> {
        // Normalize filename for 'file' type: resolve Obsidian links
        let filename = def.arguments[0];
        if (def.type === 'file') {
            const linkDest = app.metadataCache.getFirstLinkpathDest(filename, def.sourceFile);
            if (linkDest) {
                filename = linkDest.path;
            }
        }
        const Cls = resolveClass(def.type, filename)
        return Cls.fromParser(def, app)
    }

    static getStrategy(def: TableDefinitionExternal, app: App): ISyncStrategy {
        const Cls = resolveClass(def.type, def.source_file)
        return new Cls(def, app)
    }
}