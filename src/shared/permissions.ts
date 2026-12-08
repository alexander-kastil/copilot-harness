// The Permissions page: data and messages shared by the host (src/permissions-host.ts, src/readers/permissions.ts) and the page
// (src/webview/permissions.ts). No vscode import. Change only by adding optional fields or union members.

/** One entry of a folder's `tool_approvals` in ~/.copilot/permissions-config.json. */
export interface ToolApproval {
  /** `write`, `commands` or `mcp`; another kind the CLI wrote is shown and can be removed, never added. */
  kind: string;
  commandIdentifiers?: string[];
  serverName?: string;
  /** null approves every tool of the server. */
  toolName?: string | null;
}

export interface ModeOption {
  id: string;
  label: string;
  about: string;
}

/** A rule of a `chat.tools.*` map. `approve` is null for an object rule (match options, request or response only) that the page only shows. */
export interface VscodeRule {
  rule: string;
  approve: boolean | null;
  detail?: string;
}

export interface PermissionsState {
  cli: {
    files: { settings: string; config: string; approvals: string };
    /** `defaultPermissionMode` of ~/.copilot/settings.json, when set. */
    permissionMode?: string;
    /** `defaultMode` of ~/.copilot/settings.json, when set. */
    agentMode?: string;
    allowedUrls: string[];
    deniedUrls: string[];
    /** `trustedFolders` of ~/.copilot/config.json. */
    trustedFolders: string[];
    /** The folders of permissions-config.json with what they approve. */
    locations: { path: string; approvals: ToolApproval[] }[];
    /** Files that could not be read as JSON; the page leaves them as they are. */
    errors: string[];
  };
  vscode: {
    /** `chat.tools.global.autoApprove`. */
    global: boolean;
    /** `chat.tools.terminal.enableAutoApprove`. */
    terminalEnabled: boolean;
    terminal: VscodeRule[];
    edits: VscodeRule[];
    urls: VscodeRule[];
  };
  permissionModes: ModeOption[];
  agentModes: ModeOption[];
  /** Why the last write was refused, shown as one muted line. */
  note?: string;
}

export type CliList = 'allowedUrls' | 'deniedUrls' | 'trustedFolders';
export type VscodeFlag = 'global' | 'terminalEnabled';
export type VscodeMap = 'terminal' | 'edits' | 'urls';

export type PermissionsChange =
  | { area: 'cliMode'; key: 'defaultPermissionMode' | 'defaultMode'; value: string }
  | { area: 'cliList'; list: CliList; op: 'add' | 'remove'; value: string }
  | { area: 'cliApproval'; location: string; op: 'add' | 'remove'; approval: ToolApproval }
  | { area: 'vscodeFlag'; flag: VscodeFlag; value: boolean }
  | { area: 'vscodeRule'; map: VscodeMap; op: 'set' | 'remove'; rule: string; approve?: boolean };

export type PermissionsToWebview = { type: 'permissions'; state: PermissionsState };

export type PermissionsToHost = { type: 'permissionsRead' } | { type: 'permissionsChange'; change: PermissionsChange };
