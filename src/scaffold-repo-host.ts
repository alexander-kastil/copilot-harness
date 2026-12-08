// Host side of Scaffold Repo Harness: the command `copilotHarness.scaffoldRepoHarness` picks a folder and opens the Sync
// instructions page on it, where the form previews and creates the starter files. Only a folder the host knows is written.
import * as vscode from 'vscode';
import { addScopeDir, scopeDir } from './instruction-sync-host';
import { HarnessPanel } from './panel';
import { applyScaffold, planScaffold } from './readers/scaffold-repo';

export function registerScaffoldRepo(context: vscode.ExtensionContext): void {
  let pending: string | undefined;

  const reply = (dir: string, form: Parameters<typeof planScaffold>[1], applied: boolean, error?: string) => {
    try {
      HarnessPanel.post({ type: 'scaffoldPlan', dir, files: planScaffold(dir, form), applied, error });
    } catch (e) {
      HarnessPanel.post({ type: 'scaffoldPlan', dir, files: [], applied: false, error: (e as Error).message });
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('copilotHarness.scaffoldRepoHarness', async (arg?: unknown) => {
      let dir = typeof arg === 'string' ? arg : undefined;
      if (!dir) {
        const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Scaffold Repo Harness', title: 'Folder of the repository to scaffold' });
        dir = picked?.[0]?.fsPath;
      }
      if (!dir) return;
      addScopeDir(dir);
      pending = dir;
      HarnessPanel.show(context);
      HarnessPanel.post({ type: 'syncInstrOpen', scope: dir, scaffold: true });
      // A panel that was just created answers `ready` and gets the page then; an open one has it already.
      setTimeout(() => (pending = undefined), 10_000);
    }),
    HarnessPanel.onMessage((m) => {
      if (m.type === 'ready' && pending) {
        HarnessPanel.post({ type: 'syncInstrOpen', scope: pending, scaffold: true });
        pending = undefined;
      }
      if (m.type !== 'scaffoldPreview' && m.type !== 'scaffoldApply') return;
      const dir = scopeDir(m.dir);
      if (!dir) {
        HarnessPanel.post({ type: 'scaffoldPlan', dir: m.dir, files: [], applied: false, error: 'This folder is not a repository the panel knows.' });
        return;
      }
      if (m.type === 'scaffoldApply') {
        try {
          applyScaffold(dir, m.form);
          reply(m.dir, m.form, true);
        } catch (e) {
          reply(m.dir, m.form, false, (e as Error).message);
        }
      } else reply(m.dir, m.form, false);
    })
  );
}
