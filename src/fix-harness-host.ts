// Host side of the Fix Harness page: reads every repository the nav lists (not only the open workspace), posts what is wrong,
// and applies the fixes the webview's confirm card approved. The host plans again on apply and changes only ids that are still
// in the plan; each original is copied to the extension's storage first.
import * as path from 'node:path';
import * as vscode from 'vscode';
import { navListing, onNavBuilt } from './nav-host';
import { HarnessPanel } from './panel';
import { applyFix, planRepo, type PlannedFix } from './readers/fix-harness';
import type { FixRepo, FixState } from './shared/fix-harness';

const stampOf = (): string => new Date().toISOString().replace(/[:.]/g, '-');

export function registerFixHarness(context: vscode.ExtensionContext): void {
  let scanning = false;
  let again = false;
  let plans = new Map<string, PlannedFix>();
  let last = '';
  let scannedPaths = '';

  const repoPaths = (): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const p of [...(navListing()?.repos ?? []).map((r) => r.path), ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)]) {
      const key = path.resolve(p).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(p);
      }
    }
    return out;
  };

  const post = (state: FixState): void => {
    const json = JSON.stringify(state);
    if (json === last) return;
    last = json;
    HarnessPanel.post({ type: 'fixState', state });
  };

  const scan = async (): Promise<void> => {
    if (scanning) {
      again = true;
      return;
    }
    scanning = true;
    try {
      do {
        again = false;
        const paths = repoPaths();
        scannedPaths = paths.join('|');
        last = '';
        post({ scanning: true, repos: [], scanned: 0 });
        const next = new Map<string, PlannedFix>();
        const repos: FixRepo[] = [];
        for (const p of paths) {
          const fixes = await planRepo(p).catch(() => []);
          for (const f of fixes) next.set(f.id, f);
          if (fixes.length) repos.push({ path: p, name: path.basename(p) || p, fixes: fixes.map(({ abs: _a, toAbs: _t, text: _x, ...item }) => item) });
        }
        plans = next;
        post({ scanning: false, repos, scanned: paths.length });
      } while (again);
    } finally {
      scanning = false;
    }
  };

  context.subscriptions.push(
    onNavBuilt(() => {
      // The nav lists repositories after the panel's first ready; read again only when that list is not the one last read.
      if (last && repoPaths().join('|') !== scannedPaths) void scan();
    }),
    HarnessPanel.onMessage((m) => {
      if (m.type === 'ready') void scan();
      if (m.type === 'fixScan') void scan();
      if (m.type === 'fixOpen') {
        const fix = [...plans.values()].find((f) => f.repo === m.repo && (f.file === m.file || f.to === m.file));
        if (fix) void vscode.window.showTextDocument(vscode.Uri.file(fix.abs), { preview: true });
        return;
      }
      if (m.type !== 'fixApply') return;
      void (async () => {
        // Plan again: a fix applies only while the file is as the page showed it.
        const repos = [...new Set(m.ids.map((id) => id.split('::')[0]))].filter((r) => repoPaths().some((p) => path.resolve(p).toLowerCase() === path.resolve(r).toLowerCase()));
        const fresh = new Map<string, PlannedFix>();
        for (const r of repos) for (const f of await planRepo(r).catch(() => [])) fresh.set(f.id, f);
        const backup = path.join(context.globalStorageUri.fsPath, 'fix-backups', stampOf());
        let applied = 0;
        const failed: { id: string; error: string }[] = [];
        for (const id of m.ids) {
          const fix = fresh.get(id);
          if (!fix) {
            failed.push({ id, error: 'The file changed since the page read it; scan again.' });
            continue;
          }
          try {
            await applyFix(fix, backup);
            applied++;
          } catch (e) {
            failed.push({ id, error: (e as Error).message });
          }
        }
        HarnessPanel.post({ type: 'fixResult', applied, failed, ...(applied ? { backup } : {}) });
        void scan();
      })();
    })
  );
}
