import { before, test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { applyEntry, entryKey, packBundle, placeOf, planEntry, readBundle, sourceOf, type ImportEntry, type Target } from '../../src/readers/share';
import { readZip, writeZip } from '../../src/readers/zip';
import type { ShareSource } from '../../src/shared/share';

// Fixtures are written under out/test-tmp (inside the repo, never in a user folder).
const root = path.resolve(__dirname, '..', '..', '..');
const work = path.join(root, 'out', 'test-tmp', 'share');
const from = path.join(work, 'from');
const to = path.join(work, 'to');
const home = path.join(work, 'home', '.copilot');
const backup = path.join(work, 'backup');

const write = (file: string, text: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const src = (kind: ShareSource['kind'], name: string, file: string): ShareSource => ({ id: `${kind}|${file}|${name}`, kind, name, scope: 'from', file });
const repoTarget: Target = { id: 'repo', label: 'to', kind: 'repo', root: to };
const homeTarget: Target = { id: 'home', label: 'home', kind: 'copilotHome', root: home };
const userTarget: Target = { id: 'user', label: 'user', kind: 'userProfile', root: path.join(work, 'user') };

const files = {
  skill: path.join(from, '.github', 'skills', 'lint', 'SKILL.md'),
  agent: path.join(from, '.github', 'agents', 'reviewer.agent.md'),
  prompt: path.join(from, '.github', 'prompts', 'ship.prompt.md'),
  stack: path.join(from, '.github', 'instructions', 'ts.instructions.md'),
  general: path.join(from, '.github', 'copilot-instructions.md'),
  hook: path.join(from, '.github', 'hooks', 'audit.json'),
  mcp: path.join(from, '.vscode', 'mcp.json'),
};

const all = (): ShareSource[] => [
  src('skill', 'lint', files.skill),
  src('agent', 'reviewer', files.agent),
  src('prompt', 'ship', files.prompt),
  src('instruction', 'ts', files.stack),
  src('instruction', 'copilot-instructions.md', files.general),
  src('hook', 'audit', files.hook),
  src('mcp', 'docs', files.mcp),
];

before(() => {
  fs.rmSync(work, { recursive: true, force: true });
  write(files.skill, '---\nname: lint\ndescription: Lints things\n---\nRun scripts/run.sh\n');
  write(path.join(from, '.github', 'skills', 'lint', 'scripts', 'run.sh'), 'echo lint\n');
  write(files.agent, '---\nname: reviewer\ndescription: Reviews code\ntools: [read]\n---\nReview.\n');
  write(files.prompt, '---\ndescription: Ship it\n---\nShip.\n');
  write(files.stack, '---\napplyTo: "**/*.ts"\n---\nTypeScript.\n');
  write(files.general, '# Rules\nBe brief.\n');
  write(files.hook, '{"version":1,"hooks":{"preToolUse":[{"type":"command","command":"node .github/hooks/log.cjs"}]}}');
  write(path.join(from, '.github', 'hooks', 'log.cjs'), 'console.log(1)\n');
  write(files.mcp, '{\n  // docs\n  "servers": {\n    "docs": { "type": "http", "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer abcdefghijklmnop1234" } },\n    "other": { "type": "stdio", "command": "node" }\n  }\n}\n');
});

test('sourceOf offers what has a share format and leaves the rest', () => {
  const item = (name: string, file: string, extra = {}) => ({ name, file, readOnly: false, status: 'ok', ...extra });
  assert.equal(sourceOf('skill', item('lint', files.skill), 'r')?.name, 'lint');
  assert.equal(sourceOf('deterministic', item('lint', files.skill), 'r')?.kind, 'skill');
  assert.equal(sourceOf('stack', item('ts', files.stack), 'r')?.kind, 'instruction');
  assert.equal(sourceOf('instruction', item('copilot-instructions.md', files.general), 'r')?.name, 'copilot-instructions.md');
  assert.equal(sourceOf('instruction', item('CLAUDE.md', path.join(from, 'CLAUDE.md')), 'r'), undefined);
  assert.equal(sourceOf('hook', item('settings.json hooks', path.join(from, '.claude', 'settings.json')), 'r'), undefined);
  assert.equal(sourceOf('hook', item('x', path.join(from, '.github', 'hooks', 'x', 'hooks.json')), 'r')?.name, 'x');
  assert.equal(sourceOf('skill', item('lint', files.skill, { readOnly: true }), 'r'), undefined);
  assert.equal(sourceOf('skill', item('lint', files.skill, { pluginId: 'a@b' }), 'r'), undefined);
  assert.equal(sourceOf('plugin', item('p', from), 'r'), undefined);
});

test('a bundle holds every kind in its native format and reads back', async () => {
  const pack = await packBundle(all());
  assert.equal(pack.count, 7);
  const names = readZip(pack.data).map((e) => e.name);
  for (const n of ['manifest.json', 'skills/lint/SKILL.md', 'skills/lint/scripts/run.sh', 'agents/reviewer.agent.md', 'prompts/ship.prompt.md', 'instructions/ts.instructions.md', 'instructions/general/copilot-instructions.md', 'hooks/audit/hooks.json', 'hooks/audit/scripts/log.cjs', 'mcp/docs.json']) assert.ok(names.includes(n), n);
  const read = readBundle(pack.data);
  assert.ok('entries' in read);
  assert.equal(read.entries.length, 7);
  assert.deepEqual(read.entries.filter((e) => e.problem).map((e) => e.name), []);
  assert.equal(read.entries.find((e) => e.name === 'lint')!.description, 'Lints things');
  assert.equal(read.entries.find((e) => e.name === 'docs')!.description, 'https://example.com/mcp');
});

test('secrets are named, never shown', async () => {
  const pack = await packBundle([src('mcp', 'docs', files.mcp)]);
  assert.ok(pack.secrets.some((s) => /Authorization/.test(s)), pack.secrets.join(','));
  assert.ok(!pack.secrets.join(' ').includes('abcdefghijklmnop'));
  assert.deepEqual((await packBundle([src('agent', 'reviewer', files.agent)])).secrets, []);
});

test('a file that is not a bundle, or leaves its folder, is refused', () => {
  assert.ok('problem' in readBundle(Buffer.from('not a zip')));
  assert.ok('problem' in readBundle(writeZip([{ name: 'a.txt', data: Buffer.from('x') }])));
  const evil = readBundle(writeZip([{ name: '../x', data: Buffer.from('x') }]));
  assert.ok('problem' in evil && /leaves its folder/.test(evil.problem));
  const odd = readBundle(
    writeZip([
      { name: 'manifest.json', data: Buffer.from(JSON.stringify({ format: 'copilot-harness-share', version: 1, entries: [{ kind: 'agent', name: '../up', description: '' }, { kind: 'agent', name: 'noframe', description: '' }] })) },
      { name: 'agents/noframe.agent.md', data: Buffer.from('no frontmatter') },
    ])
  );
  assert.ok('entries' in odd);
  assert.ok(odd.entries.every((e) => e.problem));
});

const entries = async (): Promise<Map<string, ImportEntry>> => {
  const read = readBundle((await packBundle(all())).data);
  assert.ok('entries' in read);
  return new Map(read.entries.map((e) => [entryKey(e), e]));
};

test('placeOf names the Copilot location of each kind and refuses where Copilot does not read it', async () => {
  const e = await entries();
  assert.equal(placeOf(e.get('skill|lint')!, repoTarget).hasOwnProperty('path'), true);
  assert.equal((placeOf(e.get('agent|reviewer')!, repoTarget) as { path: string }).path, path.join(to, '.github', 'agents', 'reviewer.agent.md'));
  assert.equal((placeOf(e.get('agent|reviewer')!, userTarget) as { path: string }).path, path.join(userTarget.root, 'prompts', 'reviewer.agent.md'));
  assert.equal((placeOf(e.get('mcp|docs')!, homeTarget) as { path: string; mcpKey: string }).mcpKey, 'mcpServers');
  assert.ok('problem' in placeOf(e.get('prompt|ship')!, homeTarget));
  assert.ok('problem' in placeOf(e.get('skill|lint')!, userTarget));
  assert.ok('problem' in placeOf(e.get('hook|audit')!, userTarget));
});

test('import into a repository writes each kind, then skips a clash unless replace is set', async () => {
  const e = await entries();
  for (const entry of e.values()) {
    const plan = await planEntry(entry, repoTarget);
    assert.equal(plan.problem, undefined, entry.name);
    assert.equal(plan.exists, undefined, entry.name);
    assert.equal(await applyEntry(entry, repoTarget, false, backup), 'written');
  }
  assert.equal(fs.readFileSync(path.join(to, '.github', 'skills', 'lint', 'scripts', 'run.sh'), 'utf8'), 'echo lint\n');
  assert.equal(fs.readFileSync(path.join(to, '.github', 'agents', 'reviewer.agent.md'), 'utf8'), fs.readFileSync(files.agent, 'utf8'));
  assert.ok(fs.existsSync(path.join(to, '.github', 'prompts', 'ship.prompt.md')));
  assert.ok(fs.existsSync(path.join(to, '.github', 'instructions', 'ts.instructions.md')));
  assert.ok(fs.existsSync(path.join(to, '.github', 'copilot-instructions.md')));
  assert.equal(fs.readFileSync(path.join(to, '.github', 'hooks', 'log.cjs'), 'utf8'), 'console.log(1)\n');
  const mcp = fs.readFileSync(path.join(to, '.vscode', 'mcp.json'), 'utf8');
  assert.match(mcp, /"docs"/);

  const agent = e.get('agent|reviewer')!;
  assert.match((await planEntry(agent, repoTarget)).exists ?? '', /reviewer\.agent\.md/);
  fs.writeFileSync(path.join(to, '.github', 'agents', 'reviewer.agent.md'), 'mine');
  assert.equal(await applyEntry(agent, repoTarget, false, backup), 'skipped');
  assert.equal(fs.readFileSync(path.join(to, '.github', 'agents', 'reviewer.agent.md'), 'utf8'), 'mine');
  assert.equal(await applyEntry(agent, repoTarget, true, backup), 'written');
  assert.match(fs.readFileSync(path.join(to, '.github', 'agents', 'reviewer.agent.md'), 'utf8'), /Reviews code/);
  assert.equal(fs.readFileSync(path.join(backup, 'to', '.github', 'agents', 'reviewer.agent.md'), 'utf8'), 'mine');
});

test('an MCP import merges into the file and keeps its other servers and comments', async () => {
  const target: Target = { id: 'r2', label: 'r2', kind: 'repo', root: path.join(work, 'r2') };
  write(path.join(target.root, '.vscode', 'mcp.json'), '{\n  // mine\n  "servers": {\n    "keep": { "command": "x" }\n  }\n}\n');
  const e = (await entries()).get('mcp|docs')!;
  const plan = await planEntry(e, target);
  assert.equal(plan.exists, undefined);
  await applyEntry(e, target, false, backup);
  const text = fs.readFileSync(path.join(target.root, '.vscode', 'mcp.json'), 'utf8');
  assert.match(text, /\/\/ mine/);
  assert.match(text, /"keep"/);
  assert.match(text, /"docs"/);
  assert.match((await planEntry(e, target)).exists ?? '', /docs/);
  // Into ~/.copilot the server stands under mcpServers, with a note on the shape.
  const plan2 = await planEntry(e, homeTarget);
  assert.ok(plan2.notes.some((n) => /mcpServers/.test(n)));
  await applyEntry(e, homeTarget, false, backup);
  assert.match(fs.readFileSync(path.join(home, 'mcp-config.json'), 'utf8'), /"mcpServers"/);
});

test('a hook imported outside a repository points its scripts at the target folder', async () => {
  const e = (await entries()).get('hook|audit')!;
  await applyEntry(e, homeTarget, false, backup);
  const json = fs.readFileSync(path.join(home, 'hooks', 'audit.json'), 'utf8');
  assert.ok(json.includes(`${home.replace(/\\/g, '/')}/hooks/log.cjs`), json);
  assert.ok(fs.existsSync(path.join(home, 'hooks', 'log.cjs')));
});
