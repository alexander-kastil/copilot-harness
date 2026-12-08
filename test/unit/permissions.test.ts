import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { applyCliChange, nextVscodeMap, problemWith, readPermissions, vscodeRules } from '../../src/readers/permissions';
import type { Env } from '../../src/readers/paths';

const fixtureRoot = path.resolve(__dirname, '..', '..', '..', 'test', 'fixtures', 'permissions');

function sandbox(): { env: Env; copilot: string } {
  const dir = fs.mkdtempSync(path.join(process.env.TEST_TMP ?? os.tmpdir(), 'perm-'));
  fs.cpSync(fixtureRoot, dir, { recursive: true });
  return { env: { home: path.join(dir, 'home'), platform: 'win32' }, copilot: path.join(dir, 'home', '.copilot') };
}

const read = (file: string): Record<string, any> => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\/\/.*$/gm, ''));
const noVs = (): unknown => undefined;

test('reads the CLI files and the VS Code settings', () => {
  const { env } = sandbox();
  const vs = (k: string): unknown =>
    ({ 'chat.tools.global.autoApprove': true, 'chat.tools.terminal.autoApprove': { git: true, rm: false, 'git init': { approve: true, matchCommandLine: true } } })[k as 'chat.tools.global.autoApprove'];
  const s = readPermissions(env, vs);
  assert.equal(s.cli.permissionMode, 'manual');
  assert.equal(s.cli.agentMode, 'autopilot');
  assert.deepEqual(s.cli.allowedUrls, ['https://www.integrations.at']);
  assert.deepEqual(s.cli.deniedUrls, []);
  assert.deepEqual(s.cli.trustedFolders, ['D:\\git-classes\\github-copilot']);
  assert.equal(s.cli.locations[0].approvals.length, 3);
  assert.deepEqual(s.cli.locations[0].approvals[2], { kind: 'mcp', serverName: 'chrome-devtools', toolName: null });
  assert.deepEqual(s.cli.errors, []);
  assert.equal(s.vscode.global, true);
  assert.equal(s.vscode.terminalEnabled, true);
  assert.deepEqual(s.vscode.terminal.map((r) => [r.rule, r.approve]), [['git', true], ['rm', false], ['git init', true]]);
});

test('sets a CLI mode and removes it, keeping the other keys', () => {
  const { env, copilot } = sandbox();
  assert.equal(applyCliChange(env, { area: 'cliMode', key: 'defaultPermissionMode', value: 'allow-all' }), undefined);
  assert.equal(read(path.join(copilot, 'settings.json')).defaultPermissionMode, 'allow-all');
  assert.equal(read(path.join(copilot, 'settings.json')).theme, 'auto');
  assert.equal(applyCliChange(env, { area: 'cliMode', key: 'defaultMode', value: '' }), undefined);
  assert.equal(read(path.join(copilot, 'settings.json')).defaultMode, undefined);
  assert.match(applyCliChange(env, { area: 'cliMode', key: 'defaultMode', value: 'yolo' })!, /not a value/);
});

test('adds and removes trusted folders and URLs; config.json keeps its comment header', () => {
  const { env, copilot } = sandbox();
  assert.equal(applyCliChange(env, { area: 'cliList', list: 'trustedFolders', op: 'add', value: 'D:\\git-projects\\demo' }), undefined);
  assert.equal(applyCliChange(env, { area: 'cliList', list: 'trustedFolders', op: 'add', value: 'D:\\git-projects\\demo' }), undefined);
  const config = fs.readFileSync(path.join(copilot, 'config.json'), 'utf8');
  assert.match(config, /^\/\/ User settings belong in settings\.json\./);
  assert.deepEqual(read(path.join(copilot, 'config.json')).trustedFolders, ['D:\\git-classes\\github-copilot', 'D:\\git-projects\\demo']);
  assert.equal(read(path.join(copilot, 'config.json')).lastLoggedInUser.login, 'someone');
  assert.match(applyCliChange(env, { area: 'cliList', list: 'trustedFolders', op: 'add', value: 'relative' })!, /full path/);
  assert.equal(applyCliChange(env, { area: 'cliList', list: 'deniedUrls', op: 'add', value: 'https://example.com' }), undefined);
  assert.deepEqual(read(path.join(copilot, 'settings.json')).deniedUrls, ['https://example.com']);
  assert.equal(applyCliChange(env, { area: 'cliList', list: 'allowedUrls', op: 'remove', value: 'https://www.integrations.at' }), undefined);
  assert.deepEqual(read(path.join(copilot, 'settings.json')).allowedUrls, []);
});

test('keeps the snake_case spelling a file already uses', () => {
  const { env, copilot } = sandbox();
  fs.writeFileSync(path.join(copilot, 'config.json'), '{ "trusted_folders": ["D:\\\\a"] }', 'utf8');
  assert.equal(applyCliChange(env, { area: 'cliList', list: 'trustedFolders', op: 'add', value: 'D:\\b' }), undefined);
  const json = read(path.join(copilot, 'config.json'));
  assert.deepEqual(json.trusted_folders, ['D:\\a', 'D:\\b']);
  assert.equal(json.trustedFolders, undefined);
});

test('adds and removes approved tools of a folder', () => {
  const { env, copilot } = sandbox();
  const file = path.join(copilot, 'permissions-config.json');
  const loc = 'D:\\git-projects\\demo';
  assert.equal(applyCliChange(env, { area: 'cliApproval', location: loc, op: 'add', approval: { kind: 'commands', commandIdentifiers: [' npm:* '] } }), undefined);
  assert.equal(applyCliChange(env, { area: 'cliApproval', location: loc, op: 'add', approval: { kind: 'commands', commandIdentifiers: ['npm:*'] } }), undefined);
  assert.equal(read(file).locations[loc].tool_approvals.length, 4);
  assert.equal(applyCliChange(env, { area: 'cliApproval', location: loc, op: 'remove', approval: { kind: 'write' } }), undefined);
  assert.deepEqual(read(file).locations[loc].tool_approvals.map((a: any) => a.kind), ['commands', 'mcp', 'commands']);
  assert.equal(applyCliChange(env, { area: 'cliApproval', location: 'D:\\git-projects\\new', op: 'add', approval: { kind: 'mcp', serverName: 'github', toolName: '' } }), undefined);
  assert.deepEqual(read(file).locations['D:\\git-projects\\new'].tool_approvals, [{ kind: 'mcp', serverName: 'github', toolName: null }]);
  assert.match(applyCliChange(env, { area: 'cliApproval', location: loc, op: 'add', approval: { kind: 'commands', commandIdentifiers: [' '] } })!, /command/);
  assert.match(applyCliChange(env, { area: 'cliApproval', location: 'relative', op: 'add', approval: { kind: 'write' } })!, /full folder/);
});

test('a file that is not valid JSON is left alone', () => {
  const { env, copilot } = sandbox();
  fs.writeFileSync(path.join(copilot, 'settings.json'), '{ "defaultMode": ', 'utf8');
  assert.match(applyCliChange(env, { area: 'cliMode', key: 'defaultMode', value: 'plan' })!, /not valid/);
  assert.equal(fs.readFileSync(path.join(copilot, 'settings.json'), 'utf8'), '{ "defaultMode": ');
  assert.equal(readPermissions(env, noVs).cli.errors.length, 1);
});

test('VS Code rule maps: set, flip and remove, keeping the match options of an object rule', () => {
  const start = { git: true, 'git init': { approve: true, matchCommandLine: true } };
  assert.deepEqual(nextVscodeMap(start, { area: 'vscodeRule', map: 'terminal', op: 'set', rule: 'npm test', approve: true }), { ...start, 'npm test': true });
  assert.deepEqual(nextVscodeMap(start, { area: 'vscodeRule', map: 'terminal', op: 'set', rule: 'git init', approve: false })['git init'], { approve: false, matchCommandLine: true });
  assert.deepEqual(nextVscodeMap(start, { area: 'vscodeRule', map: 'terminal', op: 'remove', rule: 'git' }), { 'git init': start['git init'] });
  assert.deepEqual(nextVscodeMap(undefined, { area: 'vscodeRule', map: 'edits', op: 'set', rule: '**/.env', approve: false }), { '**/.env': false });
  assert.deepEqual(vscodeRules({ a: true, b: { approveRequest: false, approveResponse: true } }), [
    { rule: 'a', approve: true },
    { rule: 'b', approve: null, detail: 'approveRequest: false, approveResponse: true' },
  ]);
  assert.ok(problemWith({ area: 'vscodeRule', map: 'edits', op: 'set', rule: ' ', approve: true }));
});
