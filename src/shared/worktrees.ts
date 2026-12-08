// The Worktrees page: every git worktree of a repository with its state, the Copilot sessions that ran in it and whether it
// looks stale. Types shared by the reader, the host and the webview. No vscode import.

export interface WorktreeSession {
  id: string;
  title: string;
  /** ms since the epoch of the session's last activity. */
  end: number;
}

export interface WorktreeInfo {
  path: string;
  /** The branch checked out, without `refs/heads/`; absent when HEAD is detached. */
  branch?: string;
  /** The first seven characters of HEAD. */
  head: string;
  /** The repository's own folder, the first entry of the list. */
  main: boolean;
  bare: boolean;
  detached: boolean;
  /** Git's reason when the worktree can be pruned (its folder is gone). */
  prunable?: string;
  locked?: string;
  /** Changed or untracked files; undefined when the folder cannot be read. */
  changes?: number;
  upstream?: string;
  ahead?: number;
  behind?: number;
  /** The branch's upstream no longer exists. */
  branchGone: boolean;
  sessions: WorktreeSession[];
  /** Why it is tagged Stale, one plain sentence each; empty when it is not. */
  stale: string[];
}

export interface WorktreeRepo {
  path: string;
  name: string;
}

/** Host to webview, posted as { type: 'worktrees', state }. */
export interface WorktreesState {
  /** The repositories the nav lists. */
  repos: WorktreeRepo[];
  /** The repository the list belongs to; absent while none is chosen. */
  repo?: string;
  /** Days without a Copilot session after which a worktree is tagged Stale. */
  days: number;
  list: WorktreeInfo[];
  /** One plain line: what the last remove or prune did, or why nothing is listed. */
  note?: string;
  failed?: boolean;
  /** False until the first session read finished: the session columns may still fill in. */
  sessionsReady: boolean;
}

export type WorktreesToWebview = { type: 'worktrees'; state: WorktreesState };

/** Webview to host. The host acts only on a repository the nav lists and a worktree path its own listing holds. */
export type WorktreesToHost =
  | { type: 'worktreesRead'; repo?: string; days: number }
  | { type: 'worktreesRemove'; repo: string; path: string; days: number }
  | { type: 'worktreesPrune'; repo: string; days: number };

export const DEFAULT_STALE_DAYS = 14;
export const STALE_DAY_CHOICES = [7, 14, 30, 90];
