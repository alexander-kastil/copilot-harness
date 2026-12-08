// What the Share page shows and asks of the host. No vscode import.
// Change only by adding optional fields or union members. Holds names, relative paths and counts, never file text.

/** The kinds a bundle carries. `instruction` is a `.instructions.md` file, copilot-instructions.md or AGENTS.md. */
export type ShareKind = 'skill' | 'agent' | 'prompt' | 'instruction' | 'hook' | 'mcp';

export const SHARE_KINDS: ShareKind[] = ['skill', 'agent', 'prompt', 'instruction', 'hook', 'mcp'];

export const SHARE_LABEL: Record<ShareKind, string> = {
  skill: 'Skill',
  agent: 'Agent',
  prompt: 'Prompt',
  instruction: 'Instruction',
  hook: 'Hook',
  mcp: 'MCP server',
};

/** One customization the page offers for export. */
export interface ShareSource {
  /** `<kind>|<file>|<name>`: the host rebuilds the list from the nav and matches on it. */
  id: string;
  kind: ShareKind;
  name: string;
  /** `Global` or the repository's folder name. */
  scope: string;
  file: string;
}

/** Where an import writes: a repository, ~/.copilot, or the VS Code user folder. */
export interface ShareTarget {
  id: string;
  label: string;
  /** The folder, for the tooltip. */
  path: string;
}

/** One entry of a bundle that was opened for import. */
export interface ShareEntryView {
  /** `<kind>|<name>`. */
  key: string;
  kind: ShareKind;
  name: string;
  description: string;
  /** Files it carries, capped. */
  files: string[];
  fileCount: number;
  /** Why this entry cannot be imported (a name or a file that does not pass the checks). */
  problem?: string;
}

/** What importing one entry into the chosen target would write. */
export interface SharePlanRow {
  key: string;
  /** Absolute paths written (home shortened), capped; a merge names the file it merges into. */
  files: string[];
  fileCount: number;
  /** What already stands in the way. */
  exists?: string;
  /** Lines for the confirm card: entries merged, skipped, rewritten. */
  notes: string[];
  problem?: string;
}

export type ShareToWebview =
  | { type: 'shareState'; sources: ShareSource[]; targets: ShareTarget[] }
  /** The answer to `sharePreview`: what the bundle would hold and which values look like secrets (names only). */
  | { type: 'sharePreview'; ok: boolean; count: number; bytes: number; files: string[]; secrets: string[]; error?: string }
  | { type: 'shareSaved'; ok: boolean; message: string }
  /** The bundle the user picked; `token` names it for the next messages. */
  | { type: 'shareBundle'; token: string; file: string; entries: ShareEntryView[]; error?: string }
  | { type: 'sharePlan'; token: string; target: string; rows: SharePlanRow[] }
  | { type: 'shareApplied'; ok: boolean; message: string };

export type ShareToHost =
  | { type: 'sharePreview'; ids: string[] }
  | { type: 'shareSave'; ids: string[] }
  | { type: 'shareOpenBundle' }
  | { type: 'sharePlan'; token: string; target: string; keys: string[] }
  /** `replace` backs up what stands in the way first; without it a clash is skipped and reported. */
  | { type: 'shareApply'; token: string; target: string; keys: string[]; replace: boolean };
