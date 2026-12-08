// Host side of the Permissions page: reads the Copilot CLI's permission files and VS Code's `chat.tools.*` settings, posts
// them, and writes the one change the page sends after its confirm card. VS Code settings go through the settings API into the
// user settings; the CLI files are edited in place. The page cannot name a file: the host knows every file itself.
import * as vscode from 'vscode';
import { HarnessPanel } from './panel';
import { currentEnv } from './readers/paths';
import { applyCliChange, nextVscodeMap, problemWith, readPermissions, VSCODE_KEYS } from './readers/permissions';
import type { PermissionsChange } from './shared/permissions';

const RULE_KEYS = new Set<string>([VSCODE_KEYS.terminal, VSCODE_KEYS.edits, VSCODE_KEYS.urls]);

/** A flag is read as VS Code applies it; a rule map as the person set it, so VS Code's built-in rules do not bury their own. */
const vs = (key: string): unknown => {
  const cfg = vscode.workspace.getConfiguration();
  return RULE_KEYS.has(key) ? cfg.inspect<Record<string, unknown>>(key)?.globalValue : cfg.get(key);
};

async function applyVscodeChange(change: Extract<PermissionsChange, { area: 'vscodeFlag' | 'vscodeRule' }>): Promise<string | undefined> {
  const cfg = vscode.workspace.getConfiguration();
  try {
    if (change.area === 'vscodeFlag') {
      await cfg.update(VSCODE_KEYS[change.flag], change.value, vscode.ConfigurationTarget.Global);
      return undefined;
    }
    // The user's own value, not the merged one with the defaults: the setting keeps only what the person set.
    const key = VSCODE_KEYS[change.map];
    await cfg.update(key, nextVscodeMap(cfg.inspect<Record<string, unknown>>(key)?.globalValue, change), vscode.ConfigurationTarget.Global);
  } catch (e) {
    return e instanceof Error ? e.message : 'The setting could not be written.';
  }
  return undefined;
}

export function registerPermissions(context: vscode.ExtensionContext): void {
  const post = (note?: string): void => {
    const state = readPermissions(currentEnv(), vs);
    HarnessPanel.post({ type: 'permissions', state: note ? { ...state, note } : state });
  };

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('chat.tools')) post();
    }),
    HarnessPanel.onMessage(async (m) => {
      if (m.type === 'ready' || m.type === 'permissionsRead') return post();
      if (m.type !== 'permissionsChange') return;
      const change = m.change;
      const bad = problemWith(change);
      if (bad) return post(bad);
      const note = change.area === 'vscodeFlag' || change.area === 'vscodeRule' ? await applyVscodeChange(change) : applyCliChange(currentEnv(), change);
      post(note);
    })
  );
}
