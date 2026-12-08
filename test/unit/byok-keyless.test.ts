import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';

// The BYOK modules import vscode, which exists only inside the editor; a stub is enough for the header and fetch code.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');
const realLoad = Module._load;
const stub: unknown = new Proxy(function () {}, {
  get: (_t, p) => {
    if (p === 'then') return undefined;
    if (p === 'version') return '0.0.0';
    if (p === 'extensions') return { getExtension: () => undefined };
    return stub;
  },
  construct: () => ({}),
  apply: () => stub,
});
Module._load = function (request: string, ...rest: unknown[]) {
  return request === 'vscode' ? stub : realLoad.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { CommonApi } = require('../../src/byok/common-api');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fetchModels } = require('../../src/byok/provide-model');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { OllamaApi } = require('../../src/byok/ollama/ollama-api');
Module._load = realLoad;

test('an empty key sends no key header in any API mode', () => {
  for (const mode of ['openai', 'openai-responses', 'ollama', 'gemini', 'anthropic']) {
    const h = CommonApi.prepareHeaders('', mode) as Record<string, string>;
    assert.equal(h['Authorization'], undefined, mode);
    assert.equal(h['x-api-key'], undefined, mode);
    assert.equal(h['x-goog-api-key'], undefined, mode);
  }
});

test('a stored key is still sent as before', () => {
  assert.equal(CommonApi.prepareHeaders('k', 'openai')['Authorization'], 'Bearer k');
  assert.equal(CommonApi.prepareHeaders('k', 'anthropic')['x-api-key'], 'k');
  assert.equal(CommonApi.prepareHeaders('k', 'gemini')['x-goog-api-key'], 'k');
  assert.equal(CommonApi.prepareHeaders('k', 'ollama')['Authorization'], 'Bearer k');
});

test('the model list of a local server is fetched without Authorization', async () => {
  const seen: Array<string | undefined> = [];
  const server = http.createServer((req, res) => {
    seen.push(req.headers.authorization);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data: [{ id: 'qwen-local', object: 'model' }] }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = (server.address() as AddressInfo).port;
    const keyless = await fetchModels(`http://127.0.0.1:${port}/v1`, '', 'openai');
    assert.deepEqual(keyless.models.map((m: { id: string }) => m.id), ['qwen-local']);
    await fetchModels(`http://127.0.0.1:${port}/v1`, 'abc', 'openai');
    assert.deepEqual(seen, [undefined, 'Bearer abc']);
  } finally {
    server.close();
  }
});

test('local setup on Ollama sends num_ctx next to the sampling options', () => {
  const { addModelsTo } = require('../../src/shared/byok-models');
  const provider = { id: 'ollama', baseUrl: 'http://localhost:11434', apiMode: 'ollama', modelCount: 0 };
  const { models } = addModelsTo([], provider, ['qwen3-coder:30b'], { contextLength: 32768, maxTokens: 8192, vision: false, numCtx: 32768 });
  assert.deepEqual(models[0].extra, { options: { num_ctx: 32768 } });
  const plain = addModelsTo([], provider, ['x'], { contextLength: 32768, maxTokens: 8192, vision: false }).models[0];
  assert.equal(plain.extra, undefined);
  const api = new OllamaApi('qwen3-coder:30b');
  const body = api.prepareRequestBody({ model: 'qwen3-coder:30b', messages: [], stream: true }, { ...models[0], temperature: 0.2 }, undefined);
  assert.deepEqual(body.options, { temperature: 0.2, num_predict: 8192, num_ctx: 32768 });
});
