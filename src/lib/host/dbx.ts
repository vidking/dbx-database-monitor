/**
 * Typed view of the parts of the `window.dbxPlugin` bridge this plugin uses.
 * Mirrors DBX `apps/desktop/src/lib/plugins/pluginHostBridge.ts` (v0.6.77).
 */

export interface QueryDataRequest {
  connectionId: string;
  database?: string;
  sql: string;
  maxRows?: number;
  timeoutMs?: number;
}

export interface QueryDataResult {
  dbType: string;
  columns: { name: string; dataType?: string }[];
  rows: unknown[][];
  truncated: boolean;
  elapsedMs: number;
}

/** Secret-free connection summary returned by `getConnections()`. */
export interface HostConnection {
  id: string;
  name: string;
  dbType?: string;
  connected?: boolean;
  database?: string | null;
}

export interface DbxPlugin {
  ready: Promise<unknown>;
  readonly context: unknown;
  readonly locale: string;
  readonly capabilities: { dataApi?: boolean; [key: string]: unknown };
  queryData(request: QueryDataRequest): Promise<QueryDataResult>;
  getConnections(): Promise<HostConnection[]>;
  copy?(text: string): Promise<unknown>;
  /** Opens DBX's save dialog; resolves null when the user cancels. */
  saveFile?(options: { fileName?: string; contentType?: string }, data: ArrayBuffer): Promise<unknown>;
  storage?: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<unknown>;
  };
  executeCommand(commandId: string, context?: Record<string, unknown>): Promise<{ error?: string }>;
  onContext(listener: (context: unknown) => void): () => void;
  workbench?: {
    onClose(listener: () => void): () => void;
    setTitle(title: string | null): Promise<unknown>;
  };
}

declare global {
  interface Window {
    dbxPlugin?: DbxPlugin;
  }
}

export const DOCK_COMMAND_ID = "io.github.vidking.database-monitor.open-dock";
