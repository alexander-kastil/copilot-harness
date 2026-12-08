// Command wizard: picks the model that writes commit messages and makes sure its provider has a key.
import * as vscode from 'vscode';
import { formatModelId, isProviderRow, sameModel } from '../../shared/byok-models';
import type { HFModelItem } from '../../shared/byok-types';
import type { ByokStore } from './store';

export const CONFIGURE_COMMIT_MODEL_COMMAND = 'copilotHarness.byok.configureCommitModel';

export async function configureCommitModel(store: ByokStore): Promise<void> {
  const models = store.models().filter((m) => !isProviderRow(m));
  if (models.length === 0) {
    const choice = await vscode.window.showWarningMessage(
      'No BYOK models are configured yet. Add one first.',
      'Manage BYOK Models',
    );
    if (choice) await vscode.commands.executeCommand('copilotHarness.byok.manage');
    return;
  }

  const picked = await vscode.window.showQuickPick(
    models.map((m) => ({
      label: m.displayName || formatModelId(m),
      description: m.owned_by,
      detail: m.useForCommitGeneration ? 'Current commit message model' : undefined,
      model: m,
    })),
    { title: 'Commit message model', placeHolder: 'Pick the model that writes commit messages' },
  );
  if (!picked) return;

  const target: HFModelItem = picked.model;
  const next = store.models().map((m) => {
    if (sameModel(m, target)) return { ...m, useForCommitGeneration: true };
    if (!m.useForCommitGeneration) return m;
    const { useForCommitGeneration: _drop, ...rest } = m;
    return rest as HFModelItem;
  });
  await store.setModels(next);

  const provider = target.owned_by;
  if (provider && !(await store.keyFor(provider))) {
    const key = await vscode.window.showInputBox({
      title: `API key for ${provider}`,
      prompt: `Enter the API key for ${provider}`,
      password: true,
      ignoreFocusOut: true,
    });
    if (key && key.trim()) await store.setProviderKey(provider, key);
  }

  void vscode.window.showInformationMessage(`Commit messages are written by ${picked.label}.`);
}
