// The MCP servers page: data and messages shared by the host (src/mcp-servers-host.ts, src/readers/mcp-servers.ts) and the
// page (src/webview/mcp-servers.ts). No vscode import. Change only by adding optional fields or union members.
// Holds names, paths and one-line summaries, never an env value or a header.

/** The three files that define MCP servers: `.vscode/mcp.json` of a repo, the user `mcp.json` of VS Code, and the Copilot CLI's `~/.copilot/mcp-config.json`. */
export type McpTarget = 'vscode-workspace' | 'vscode-user' | 'cli-user';

export interface McpFileRef {
  target: McpTarget;
  /** The repository folder; set for `vscode-workspace` only. */
  repo?: string;
}

export interface McpServerRow {
  name: string;
  target: McpTarget;
  repo?: string;
  repoName?: string;
  file: string;
  /** stdio, http, sse, or unknown. */
  transport: string;
  /** The command line or the URL, without env or headers. */
  summary: string;
  /** True for a server of the Copilot CLI: its switch is `disabledMcpServers` in ~/.copilot/settings.json. */
  canToggle: boolean;
  disabled: boolean;
  /** True when the entry is not an object, so it cannot be copied. */
  invalid?: boolean;
}

export interface McpFileInfo extends McpFileRef {
  file: string;
  exists: boolean;
  /** Why the file cannot be read or edited. */
  error?: string;
}

export interface McpState {
  servers: McpServerRow[];
  files: McpFileInfo[];
  /** Repositories the nav lists: the places `.vscode/mcp.json` can be picked. */
  repos: { path: string; name: string }[];
  /** Why the last write was refused, shown as one muted line. */
  note?: string;
}

export interface McpAddSpec {
  name: string;
  transport: 'stdio' | 'http';
  command?: string;
  args?: string[];
  url?: string;
}

export type McpServersToWebview = { type: 'mcpServers'; state: McpState };

export type McpServersToHost =
  | { type: 'mcpServersRead' }
  /** Turns a Copilot CLI server on or off by name. */
  | { type: 'mcpToggle'; name: string; on: boolean }
  | { type: 'mcpAdd'; to: McpFileRef; spec: McpAddSpec }
  /** Copies one server from one file to another, converting its shape to the file's own. */
  | { type: 'mcpSync'; name: string; from: McpFileRef; to: McpFileRef };
