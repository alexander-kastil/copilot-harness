// Messages and data of the Sync instructions page: one instruction file is the source, the other tools' files are the
// targets. No vscode import. Change only by adding optional fields or union members.

export type SyncState = 'missing' | 'same' | 'differs';

/** A place the page can sync: Global (the user-level files) or a repository folder. */
export interface SyncScope {
  /** 'global' or the repository path. */
  id: string;
  label: string;
}

export interface SyncSourceInfo {
  /** Stable id: the path below the folder with forward slashes, `~/...` for a global file. */
  id: string;
  label: string;
  file: string;
  exists: boolean;
  chars: number;
  /** @imports in it: the other tools do not follow them. */
  imports: number;
}

export interface SyncTargetInfo {
  id: string;
  tool: string;
  label: string;
  file: string;
  exists: boolean;
  state: SyncState;
}

/** What the webview gets: the plan without the texts. */
export interface SyncData {
  scope: string;
  global: boolean;
  source: SyncSourceInfo;
  /** Every instruction file of the scope that can be the source, with whether it exists. */
  sources: { id: string; label: string; exists: boolean }[];
  targets: SyncTargetInfo[];
  /** Path-scoped `*.instructions.md` files of the scope: listed, never overwritten by a sync. */
  scoped: number;
  /** Ids written by the last Sync. */
  wrote?: string[];
  /** Set when the scope has no folder to read. */
  error?: string;
}

export type InstructionSyncToWebview =
  | { type: 'syncInstrScopes'; scopes: SyncScope[] }
  | { type: 'syncInstr'; data: SyncData }
  /** The scaffold command or a link asks the panel to show the page for a scope. */
  | { type: 'syncInstrOpen'; scope: string; scaffold?: boolean };

export type InstructionSyncToHost =
  | { type: 'syncInstrRead'; scope: string; source?: string }
  | { type: 'syncInstrDiff'; scope: string; source?: string; target: string }
  | { type: 'syncInstrWrite'; scope: string; source?: string; targets: string[] };
