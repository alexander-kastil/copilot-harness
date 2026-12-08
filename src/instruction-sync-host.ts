// Host side of the Sync instructions page: lists the scopes (Global and every repository the nav knows), reads the plan, opens
// the side-by-side compare, and writes after the webview's confirm card. The files an overwrite replaces are backed up first.
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { navListing, onNavBuilt } from './nav-host';
import { HarnessPanel } from './panel';
import { planInstructionSync, syncData, writeInstructionSync, type SyncPlan } from './readers/instruction-sync';
import { currentEnv } from './readers/paths';
import type { SyncData, SyncScope } from './shared/instruction-sync';

/** Folders a command picked that the nav does not list (yet). */
const extraDirs = new Set<string>();
const key = (p: string) => path.resolve(p).toLowerCase();

export const addScopeDir = (dir: string): void => void extraDirs.add(dir);

/** Global plus every listed repository plus the folders a command picked. */
export function syncScopes(): SyncScope[] {
  const repos = (navListing()?.repos ?? []).map((r) => ({ id: r.path, label: r.name }));
  const seen = new Set(repos.map((r) => key(r.id)));
  const extra = [...extraDirs].filter((d) => !seen.has(key(d))).map((d) => ({ id: d, label: path.basename(d) }));
  return [{ id: 'global', label: 'Global' }, ...repos, ...extra];
}

/** The repository folder a scope id names; undefined for Global or an id the host does not know. */
export const scopeDir = (scope: string): string | undefined => syncScopes().find((s) => s.id !== 'global' && key(s.id) === key(scope))?.id;
export const knownScope = (scope: string): boolean => scope === 'global' || scopeDir(scope) !== undefined;

export function registerInstructionSync(context: vscode.ExtensionContext): void {
  const backupRoot = () => path.join(context.globalStorageUri.fsPath, 'backups');

  const plan = (scope: string, source?: string): SyncPlan | undefined => {
    if (scope === 'global') return planInstructionSync(scope, undefined, currentEnv(), source);
    const dir = scopeDir(scope);
    return dir ? planInstructionSync(dir, dir, currentEnv(), source) : undefined;
  };
  const postScopes = () => HarnessPanel.post({ type: 'syncInstrScopes', scopes: syncScopes() });
  const postData = (scope: string, source?: string, wrote?: string[]) => {
    const p = plan(scope, source);
    const data: SyncData = p
      ? syncData(p, wrote)
      : { scope, global: false, source: { id: '', label: 'instructions', file: '', exists: false, chars: 0, imports: 0 }, sources: [], targets: [], scoped: 0, error: 'This repository has no folder here.' };
    HarnessPanel.post({ type: 'syncInstr', data });
  };

  context.subscriptions.push(
    onNavBuilt(postScopes),
    HarnessPanel.onMessage((m) => {
      if (m.type === 'ready') postScopes();
      if (m.type === 'syncInstrRead') postData(m.scope, m.source);
      if (m.type === 'syncInstrDiff') void diff(m.scope, m.source, m.target);
      if (m.type === 'syncInstrWrite') {
        const p = plan(m.scope, m.source);
        const todo = p ? p.targets.filter((t) => m.targets.includes(t.id) && t.state !== 'same').map((t) => t.id) : [];
        let wrote: string[] = [];
        try {
          if (p && todo.length) wrote = writeInstructionSync(p, todo, path.join(backupRoot(), new Date().toISOString().replace(/[:.]/g, '-'), 'instruction-sync'));
        } catch (e) {
          void vscode.window.showErrorMessage(`Sync failed: ${(e as Error).message}`);
        }
        postData(m.scope, m.source, wrote);
      }
    })
  );

  async function diff(scope: string, source: string | undefined, target: string): Promise<void> {
    const t = plan(scope, source)?.targets.find((x) => x.id === target);
    if (!t) return;
    // What the sync would write goes to a file in the extension's storage, so the target and the result sit side by side.
    const dir = path.join(context.globalStorageUri.fsPath, 'instruction-sync-diff');
    fs.mkdirSync(dir, { recursive: true });
    const after = path.join(dir, `${t.id.replace(/[^A-Za-z0-9.]+/g, '_')}-after`);
    fs.writeFileSync(after, t.expected);
    const before = t.exists ? t.file : path.join(dir, 'empty');
    if (!t.exists) fs.writeFileSync(before, '');
    await vscode.commands.executeCommand('vscode.diff', vscode.Uri.file(before), vscode.Uri.file(after), `${t.label}: now, after sync`, { preview: false });
  }
}
