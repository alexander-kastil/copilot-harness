import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { addMcpServer, convertEntry, readMcpServers, syncMcpServer, toggleMcpServer } from '../../src/readers/mcp-servers';
import type { Env } from '../../src/readers/paths';

const fixtureRoot = path.resolve(__dirname, '..', '..', '..', 'test', 'fixtures', 'mcp-servers');

/** A fresh copy of the fixture: the writers edit files in place. */
function sandbox(): { env: Env; repo: string; repos: { path: string; name: string }[] } {
  const dir = fs.mkdtempSync(path.join(process.env.TEST_TMP ?? os.tmpdir(), 'mcp-'));
  fs.cpSync(fixtureRoot, dir, { recursive: true });
  const repo = path.join(dir, 'repo');
  return { env: { home: path.join(dir, 'home'), platform: 'win32', appData: path.join(dir, 'appdata') }, repo, repos: [{ path: repo, name: 'repo' }] };
}

const read = (file: string): Record<string, any> => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, ''));

test('lists the servers of the three files with their switch state and no secrets', () => {
  const { env, repos } = sandbox();
  const state = readMcpServers(env, repos);
  const by = (n: string) => state.servers.find((s) => s.name === n)!;
  assert.deepEqual(state.servers.map((s) => s.name).sort(), ['chrome-devtools', 'github', 'microsoft-learn', 'playwright']);
  assert.equal(by('microsoft-learn').disabled, true);
  assert.equal(by('microsoft-learn').canToggle, true);
  assert.equal(by('chrome-devtools').disabled, false);
  assert.equal(by('github').canToggle, false);
  assert.equal(by('chrome-devtools').summary, 'npx -y chrome-devtools-mcp@latest');
  assert.equal(by('playwright').transport, 'stdio');
  assert.equal(by('playwright').repoName, 'repo');
  assert.ok(!JSON.stringify(state).includes('secret-value'));
});

test('the switch edits only disabledMcpServers of the CLI settings and keeps the file as it was', () => {
  const { env } = sandbox();
  const file = path.join(env.home, '.copilot', 'settings.json');
  assert.equal(toggleMcpServer(env, 'chrome-devtools', false), undefined);
  let text = fs.readFileSync(file, 'utf8');
  assert.match(text, /\/\/ user settings/);
  assert.deepEqual(read(file).disabledMcpServers, ['microsoft-learn', 'chrome-devtools']);
  assert.equal(toggleMcpServer(env, 'microsoft-learn', true), undefined);
  assert.deepEqual(read(file).disabledMcpServers, ['chrome-devtools']);
  assert.equal(toggleMcpServer(env, 'chrome-devtools', true), undefined);
  text = fs.readFileSync(file, 'utf8');
  assert.equal(read(file).disabledMcpServers, undefined);
  assert.equal(read(file).theme, 'auto');
});

test('adds a server in the shape of each file and refuses a duplicate or a bad entry', () => {
  const { env, repo, repos } = sandbox();
  assert.equal(addMcpServer(env, repos, { target: 'cli-user' }, { name: 'docs', transport: 'http', url: 'https://example.com/mcp' }), undefined);
  assert.deepEqual(read(path.join(env.home, '.copilot', 'mcp-config.json')).mcpServers.docs, { type: 'http', url: 'https://example.com/mcp', tools: ['*'] });
  assert.equal(addMcpServer(env, repos, { target: 'vscode-workspace', repo }, { name: 'tool', transport: 'stdio', command: 'node', args: ['a.js'] }), undefined);
  assert.deepEqual(read(path.join(repo, '.vscode', 'mcp.json')).servers.tool, { type: 'stdio', command: 'node', args: ['a.js'] });
  assert.match(addMcpServer(env, repos, { target: 'cli-user' }, { name: 'docs', transport: 'http', url: 'https://example.com/mcp' })!, /already/);
  assert.match(addMcpServer(env, repos, { target: 'cli-user' }, { name: 'x', transport: 'http', url: 'ftp://example.com' })!, /http/);
  assert.match(addMcpServer(env, repos, { target: 'cli-user' }, { name: 'a b', transport: 'stdio', command: 'node' })!, /name/);
  assert.match(addMcpServer(env, repos, { target: 'vscode-workspace', repo: path.join(repo, 'other') }, { name: 'y', transport: 'stdio', command: 'node' })!, /repository/);
});

test('copies a server between files, converting its shape', () => {
  const { env, repo, repos } = sandbox();
  const cli = path.join(env.home, '.copilot', 'mcp-config.json');
  const user = path.join(env.appData!, 'Code', 'User', 'mcp.json');
  // CLI to VS Code: local becomes stdio, tools go.
  assert.equal(syncMcpServer(env, repos, 'chrome-devtools', { target: 'cli-user' }, { target: 'vscode-workspace', repo }), undefined);
  const copied = read(path.join(repo, '.vscode', 'mcp.json')).servers['chrome-devtools'];
  assert.equal(copied.type, 'stdio');
  assert.equal(copied.tools, undefined);
  assert.deepEqual(copied.args, ['-y', 'chrome-devtools-mcp@latest']);
  // VS Code to CLI: stdio becomes local, tools appear, envFile goes.
  assert.equal(syncMcpServer(env, repos, 'playwright', { target: 'vscode-workspace', repo }, { target: 'cli-user' }), undefined);
  const back = read(cli).mcpServers.playwright;
  assert.equal(back.type, 'local');
  assert.deepEqual(back.tools, ['*']);
  assert.equal(back.envFile, undefined);
  // An entry that needs a VS Code input cannot go to the CLI.
  assert.match(syncMcpServer(env, repos, 'github', { target: 'vscode-user' }, { target: 'cli-user' })!, /input/);
  // VS Code to VS Code carries the input it names.
  assert.equal(syncMcpServer(env, repos, 'github', { target: 'vscode-user' }, { target: 'vscode-workspace', repo }), undefined);
  const ws = read(path.join(repo, '.vscode', 'mcp.json'));
  assert.equal(ws.inputs[0].id, 'Authorization');
  assert.ok(ws.servers.github.headers.Authorization.includes('${input:Authorization}'));
  assert.equal(read(user).servers.github.type, 'http');
  assert.match(syncMcpServer(env, repos, 'github', { target: 'vscode-user' }, { target: 'vscode-workspace', repo })!, /already/);
  assert.match(syncMcpServer(env, repos, 'missing', { target: 'vscode-user' }, { target: 'cli-user' })!, /not in/);
});

test('convertEntry refuses an entry with neither a command nor a URL', () => {
  assert.ok(convertEntry({ type: 'stdio' }, 'cli-user').error);
});

test('an invalid file is reported and left alone', () => {
  const { env, repos } = sandbox();
  const cli = path.join(env.home, '.copilot', 'mcp-config.json');
  fs.writeFileSync(cli, '{ "mcpServers": ', 'utf8');
  const state = readMcpServers(env, repos);
  assert.ok(state.files.find((f) => f.target === 'cli-user')!.error);
  assert.match(addMcpServer(env, repos, { target: 'cli-user' }, { name: 'docs', transport: 'http', url: 'https://example.com/mcp' })!, /not valid/);
  assert.equal(fs.readFileSync(cli, 'utf8'), '{ "mcpServers": ');
});
