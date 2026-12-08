// Provider keys given in the copilotHarness.byok.providerKeys setting are moved into SecretStorage on first use.
import * as vscode from 'vscode';
import { providerSecretName } from '../shared/byok-models';

function settingKeys(): Record<string, string> {
  const raw = vscode.workspace.getConfiguration().get<unknown>('copilotHarness.byok.providerKeys', {});
  const out: Record<string, string> = {};
  if (raw && typeof raw === 'object') {
    for (const [name, value] of Object.entries(raw)) {
      if (typeof value === 'string' && value.trim()) out[name.trim().toLowerCase()] = value.trim();
    }
  }
  return out;
}

/** Stores and returns the setting's key for the provider when SecretStorage has none. */
export async function adoptSettingKey(secrets: vscode.SecretStorage, provider: string): Promise<string | undefined> {
  const name = provider.trim().toLowerCase();
  if (!name) return undefined;
  const existing = await secrets.get(providerSecretName(name));
  if (existing) return existing;
  const key = settingKeys()[name];
  if (key) await secrets.store(providerSecretName(name), key);
  return key;
}

export async function adoptAllSettingKeys(secrets: vscode.SecretStorage): Promise<void> {
  for (const name of Object.keys(settingKeys())) await adoptSettingKey(secrets, name);
}
