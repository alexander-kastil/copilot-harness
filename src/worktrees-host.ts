// Host side of the Worktrees page: lists the git worktrees of a repository the nav knows, with the Copilot sessions that ran in
// each, and removes or prunes one after the webview's confirm card.
// The host acts only on a repository the nav lists and a worktree path its own listing holds.
import * as vscode from 'vscode';
import { navListing, onNavBuilt } from './nav-host';
import { HarnessPanel } from './panel';
import { listWorktrees, pruneWorktrees, removeWorktree, same, sessionsLookup, type OpResult } from './readers/worktrees';
import type { SessionService } from './session-service';
import { DEFAULT_STALE_DAYS, type WorktreeInfo, type WorktreeRepo, type WorktreesState } from './shared/worktrees';

export function registerWorktrees(context: vscode.ExtensionContext, sessions: SessionService): void {
  let repo: string | undefined;
  let days = DEFAULT_STALE_DAYS;
  let list: WorktreeInfo[] = [];
  let note: string | undefined;
  let failed = false;
  let busy = false;

  const repos = (): WorktreeRepo[] => (navListing()?.repos ?? []).map((r) => ({ path: r.path, name: r.name }));
  const listed = (p: string | undefined): WorktreeRepo | undefined => (p ? repos().find((r) => same(r.path, p)) : undefined);

  const post = (): void => {
    const state: WorktreesState = { repos: repos(), repo, days, list, note, failed: failed || undefined, sessionsReady: sessions.latest !== undefined };
    HarnessPanel.post({ type: 'worktrees', state });
  };

  const read = async (result?: OpResult): Promise<void> => {
    note = result?.note;
    failed = !!result?.failed;
    if (!repo) {
      list = [];
      post();
      return;
    }
    try {
      list = await listWorktrees(repo, days, { sessionsOf: sessionsLookup(sessions.latest) });
      if (!result) note = undefined;
    } catch (e) {
      list = [];
      note = (e as Error).message;
      failed = true;
    }
    post();
  };

  // One request at a time: a second press while git runs would race the first one's listing.
  const run = async (work: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await work();
    } finally {
      busy = false;
    }
  };

  const select = (p: string | undefined, d: number): void => {
    if (Number.isFinite(d) && d > 0) days = Math.round(d);
    repo = listed(p)?.path ?? listed(repo)?.path ?? repos()[0]?.path;
  };

  context.subscriptions.push(
    onNavBuilt(() => {
      if (!repo || !listed(repo)) {
        select(undefined, days);
        void run(() => read());
      } else post();
    }),
    sessions.onDidRead(() => void run(() => read(note ? { note, failed } : undefined))),
    HarnessPanel.onMessage((m) => {
      switch (m.type) {
        case 'ready':
          select(repo, days);
          void run(() => read());
          break;
        case 'worktreesRead':
          select(m.repo, m.days);
          void run(() => read());
          break;
        case 'worktreesRemove':
          select(m.repo, m.days);
          void run(async () => {
            const target = list.find((w) => same(w.path, m.path));
            if (!repo || !target) return read({ note: 'That worktree is not in the list any more.', failed: true });
            return read(await removeWorktree(repo, target));
          });
          break;
        case 'worktreesPrune':
          select(m.repo, m.days);
          void run(async () => (repo ? read(await pruneWorktrees(repo)) : read()));
          break;
      }
    })
  );
}
