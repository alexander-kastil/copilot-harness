// Host side of the Share page: lists what can be exported from the nav's repositories and the global scope, packs the chosen
// items into a zip the user saves where they pick, reads a bundle the user picks, and writes it into a repository, ~/.copilot
// or the VS Code user folder after the page's confirm card. The webview names ids and keys; every path comes from this side.
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { navListing, onNavBuilt } from './nav-host';
import { HarnessPanel } from './panel';
import { copilotHome, currentEnv, userDataDirs, userDir } from './readers/paths';
import { applyEntry, entryKey, packBundle, planEntry, readBundle, sourceOf, viewOf, type ImportEntry, type Target } from './readers/share';
import type { ShareSource, ShareTarget, SharePlanRow } from './shared/share';

const stampOf = (): string => new Date().toISOString().replace(/[:.]/g, '-');
const FILE_CAP = 12;

const shorten = (p: string): string => {
  const home = os.homedir();
  return p.toLowerCase().startsWith(home.toLowerCase()) ? `~${p.slice(home.length)}` : p;
};

export function registerShare(context: vscode.ExtensionContext): void {
  let last = '';
  const bundles = new Map<string, { file: string; entries: ImportEntry[] }>();

  const sources = (): ShareSource[] => {
    const nav = navListing();
    if (!nav) return [];
    const out: ShareSource[] = [];
    const take = (groups: typeof nav.global, scope: string): void => {
      for (const g of groups) for (const item of g.items) {
        const s = sourceOf(g.kind, item, scope);
        if (s) out.push(s);
      }
    };
    take(nav.global, 'Global');
    for (const r of nav.repos) take(r.groups, r.name);
    return out;
  };

  const targets = async (): Promise<Target[]> => {
    const env = currentEnv();
    const out: Target[] = (navListing()?.repos ?? []).map((r) => ({ id: `repo:${r.path}`, label: r.name, kind: 'repo' as const, root: r.path }));
    out.push({ id: 'copilot-home', label: '~/.copilot (Copilot CLI and VS Code)', kind: 'copilotHome', root: copilotHome(env) });
    const variants = userDataDirs(env).map((v) => userDir(v.dir));
    let user = variants[0];
    for (const v of variants) {
      if (await fs.stat(v).then((s) => s.isDirectory(), () => false)) {
        user = v;
        break;
      }
    }
    out.push({ id: 'user-profile', label: 'VS Code user folder (prompts, agents, MCP)', kind: 'userProfile', root: user });
    return out;
  };

  const post = async (force = false): Promise<void> => {
    const s = sources();
    const t: ShareTarget[] = (await targets()).map((x) => ({ id: x.id, label: x.label, path: shorten(x.root) }));
    const json = JSON.stringify([s, t]);
    if (!force && json === last) return;
    last = json;
    HarnessPanel.post({ type: 'shareState', sources: s, targets: t });
  };

  const pick = (ids: string[]): ShareSource[] | undefined => {
    const all = new Map(sources().map((s) => [s.id, s]));
    const chosen = ids.map((id) => all.get(id));
    return chosen.every(Boolean) && chosen.length ? (chosen as ShareSource[]) : undefined;
  };

  const preview = async (ids: string[]): Promise<void> => {
    const chosen = pick(ids);
    if (!chosen) return void HarnessPanel.post({ type: 'sharePreview', ok: false, count: 0, bytes: 0, files: [], secrets: [], error: 'An item is not in the harness any more; pick again.' });
    try {
      const pack = await packBundle(chosen);
      HarnessPanel.post({ type: 'sharePreview', ok: true, count: pack.count, bytes: pack.data.length, files: pack.files.slice(0, FILE_CAP), secrets: pack.secrets });
    } catch (e) {
      HarnessPanel.post({ type: 'sharePreview', ok: false, count: 0, bytes: 0, files: [], secrets: [], error: (e as Error).message });
    }
  };

  const save = async (ids: string[]): Promise<void> => {
    const chosen = pick(ids);
    if (!chosen) return void HarnessPanel.post({ type: 'shareSaved', ok: false, message: 'An item is not in the harness any more; pick again.' });
    try {
      const pack = await packBundle(chosen);
      const uri = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(os.homedir(), 'Downloads', 'copilot-harness-share.zip')), filters: { 'Copilot Harness bundle': ['zip'] }, title: 'Save the bundle' });
      if (!uri) return void HarnessPanel.post({ type: 'shareSaved', ok: false, message: 'Nothing was saved.' });
      await fs.writeFile(uri.fsPath, pack.data);
      HarnessPanel.post({ type: 'shareSaved', ok: true, message: `Saved ${pack.count} ${pack.count === 1 ? 'item' : 'items'} to ${shorten(uri.fsPath)}.` });
    } catch (e) {
      HarnessPanel.post({ type: 'shareSaved', ok: false, message: `Could not share: ${(e as Error).message}` });
    }
  };

  const openBundle = async (): Promise<void> => {
    const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { 'Copilot Harness bundle': ['zip'] }, openLabel: 'Open bundle', title: 'Open a bundle someone shared' });
    const file = picked?.[0]?.fsPath;
    if (!file) return;
    let read;
    try {
      read = readBundle(await fs.readFile(file));
    } catch (e) {
      read = { problem: (e as Error).message };
    }
    if ('problem' in read) return void HarnessPanel.post({ type: 'shareBundle', token: '', file: path.basename(file), entries: [], error: read.problem });
    const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    bundles.set(token, { file, entries: read.entries });
    for (const old of [...bundles.keys()].slice(0, -3)) bundles.delete(old);
    HarnessPanel.post({ type: 'shareBundle', token, file: path.basename(file), entries: read.entries.map(viewOf) });
  };

  const resolve = async (token: string, targetId: string, keys: string[]): Promise<{ target: Target; entries: ImportEntry[] } | undefined> => {
    const bundle = bundles.get(token);
    const target = (await targets()).find((t) => t.id === targetId);
    if (!bundle || !target) return undefined;
    const entries = keys.map((k) => bundle.entries.find((e) => entryKey(e) === k));
    return entries.every(Boolean) ? { target, entries: entries as ImportEntry[] } : undefined;
  };

  const plan = async (token: string, targetId: string, keys: string[]): Promise<void> => {
    const r = await resolve(token, targetId, keys);
    if (!r) return;
    const rows: SharePlanRow[] = [];
    for (const e of r.entries) {
      const p = await planEntry(e, r.target);
      rows.push({ key: entryKey(e), files: p.files.slice(0, FILE_CAP).map(shorten), fileCount: p.files.length, ...(p.exists ? { exists: shorten(p.exists) } : {}), notes: p.notes, ...(p.problem ? { problem: p.problem } : {}) });
    }
    HarnessPanel.post({ type: 'sharePlan', token, target: targetId, rows });
  };

  const apply = async (token: string, targetId: string, keys: string[], replace: boolean): Promise<void> => {
    const r = await resolve(token, targetId, keys);
    if (!r) return void HarnessPanel.post({ type: 'shareApplied', ok: false, message: 'The bundle or the target is not available any more; open the bundle again.' });
    const backup = path.join(context.globalStorageUri.fsPath, 'share-backups', stampOf());
    let written = 0;
    const skipped: string[] = [];
    const failed: string[] = [];
    for (const e of r.entries) {
      try {
        if ((await applyEntry(e, r.target, replace, backup)) === 'written') written++;
        else skipped.push(e.name);
      } catch (err) {
        failed.push(`${e.name}: ${(err as Error).message}`);
      }
    }
    const parts = [`Imported ${written} into ${r.target.label}.`];
    if (skipped.length) parts.push(`Skipped ${skipped.join(', ')}: already there.`);
    if (failed.length) parts.push(`Failed: ${failed.join('; ')}`);
    if (replace && written) parts.push(`Replaced files are copied to ${shorten(backup)}.`);
    HarnessPanel.post({ type: 'shareApplied', ok: !failed.length, message: parts.join(' ') });
    void post(true);
  };

  context.subscriptions.push(
    onNavBuilt(() => void post()),
    HarnessPanel.onMessage((m) => {
      if (m.type === 'ready') void post(true);
      else if (m.type === 'sharePreview') void preview(m.ids);
      else if (m.type === 'shareSave') void save(m.ids);
      else if (m.type === 'shareOpenBundle') void openBundle();
      else if (m.type === 'sharePlan') void plan(m.token, m.target, m.keys);
      else if (m.type === 'shareApply') void apply(m.token, m.target, m.keys, m.replace);
    })
  );
}
