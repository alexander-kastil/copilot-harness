// Set up a local model server (LM Studio, Ollama or another OpenAI-compatible one) as a keyless provider,
// then add its models. Built on the Add provider and Add model steps.
import * as vscode from 'vscode';
import { listProviders } from '../../shared/byok-models';
import type { HFApiMode } from '../../shared/byok-types';
import { MultiStepInput, type InputStep } from './multi-step-input';
import { addModels } from './models';
import { createProvider } from './ops';
import { checkKey, notify, type MenuContext, type ValueItem } from './prompts';

interface LocalServer {
  label: string;
  description: string;
  id: string;
  baseUrl: string;
  apiMode: HFApiMode;
  sendContext: boolean;
}

const SERVERS: LocalServer[] = [
  {
    label: 'LM Studio',
    description: 'OpenAI-compatible, http://localhost:1234/v1',
    id: 'lmstudio',
    baseUrl: 'http://localhost:1234/v1',
    apiMode: 'openai',
    sendContext: false,
  },
  {
    label: 'Ollama',
    description: 'Native API, http://localhost:11434, sends the context size to the server',
    id: 'ollama',
    baseUrl: 'http://localhost:11434',
    apiMode: 'ollama',
    sendContext: true,
  },
  {
    label: 'Other OpenAI-compatible server',
    description: 'llama.cpp, vLLM, LocalAI and others, you enter the URL',
    id: 'local',
    baseUrl: '',
    apiMode: 'openai',
    sendContext: false,
  },
];

const TITLE = 'Set up a local model';
const STEPS = 4;

interface LocalDraft {
  server: LocalServer;
  id: string;
  baseUrl: string;
  saveAnyway: boolean;
}

export async function setupLocalModel(ctx: MenuContext): Promise<void> {
  const draft: LocalDraft = { server: SERVERS[0], id: '', baseUrl: '', saveAnyway: false };

  const askServer: InputStep = async (input) => {
    const items: Array<vscode.QuickPickItem & { server: LocalServer }> = SERVERS.map((s) => ({
      label: s.label,
      description: s.description,
      server: s,
    }));
    const [picked] = await input.showQuickPick({
      title: TITLE,
      step: 1,
      totalSteps: STEPS,
      items,
      activeItem: items.find((i) => i.server === draft.server),
      placeholder: 'Which local server runs your models? No API key is needed.',
    });
    if (picked.server !== draft.server || !draft.baseUrl) {
      draft.server = picked.server;
      draft.id = picked.server.id;
      draft.baseUrl = picked.server.baseUrl;
    }
    return askUrl;
  };

  const askUrl: InputStep = async (input) => {
    draft.baseUrl = (
      await input.showInputBox({
        title: TITLE,
        step: 2,
        totalSteps: STEPS,
        value: draft.baseUrl,
        prompt:
          draft.server.apiMode === 'ollama'
            ? 'Base URL of the Ollama server'
            : 'Base URL of the server, including /v1 for LM Studio',
        validate: async (v) => (/^https?:\/\/\S+$/.test(v.trim()) ? undefined : 'The base URL must start with http:// or https://'),
      })
    ).trim();
    return askId;
  };

  const askId: InputStep = async (input) => {
    draft.id = (
      await input.showInputBox({
        title: TITLE,
        step: 3,
        totalSteps: STEPS,
        value: draft.id,
        prompt: 'Provider ID (an existing provider with this ID gets the new models)',
        validate: async (v) =>
          !v.trim() ? 'A provider ID is required.' : v.includes('::') ? 'The provider ID cannot contain "::".' : undefined,
      })
    )
      .trim()
      .toLowerCase();
    return checkServer;
  };

  const checkServer: InputStep = async (input) => {
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Contacting ${draft.baseUrl}` },
      () => checkKey(draft.baseUrl, draft.server.apiMode, undefined, ''),
    );
    if (result.ok) {
      draft.saveAnyway = true;
      return undefined;
    }
    const items: ValueItem<boolean>[] = [
      { label: '$(edit) Change the URL', value: false },
      { label: '$(save) Save the provider anyway', description: 'Start the server later, then use Add model', value: true },
    ];
    const [picked] = await input.showQuickPick({
      title: TITLE,
      step: 4,
      totalSteps: STEPS,
      items,
      placeholder: `Server not reachable: ${result.error}`,
    });
    draft.saveAnyway = picked.value;
    return picked.value ? undefined : askUrl;
  };

  if (!(await MultiStepInput.run(askServer)) || !draft.saveAnyway) return;

  const exists = listProviders(ctx.store.models(), '').some((p) => p.id.toLowerCase() === draft.id);
  if (!exists) {
    await createProvider(ctx.store, { id: draft.id, baseUrl: draft.baseUrl, apiMode: draft.server.apiMode });
    notify(`Provider ${draft.id} added without an API key.`);
  }
  await addModels(ctx, draft.id, {
    contextLength: '32768',
    maxTokens: '8192',
    sendContext: draft.server.sendContext && draft.server.apiMode === 'ollama',
  });
}
