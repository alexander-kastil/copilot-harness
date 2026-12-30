import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, test } from 'node:test';
import {
  analyzeClaudeHarness,
  convertMcpServerForCopilot,
  convertRuleGlobs,
  formatAnalysisSummary,
  formatImportReport,
  importClaudeItems,
  mapClaudeAgentTools,
  parseClaudeHooks,
  parseMarkdown,
} from '../../src/readers/claude-import';

const temps: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-claude-import-'));
  temps.push(dir);
  return dir;
}

function writeFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

afterEach(() => {
  while (temps.length) {
    fs.rmSync(temps.pop()!, { recursive: true, force: true });
  }
});

test('mapClaudeAgentTools maps Claude tools and MCP patterns to GitHub Copilot tools', () => {
  const res = mapClaudeAgentTools('Read, Glob, Grep, Edit, Write, Bash, WebFetch, Task, mcp__github__create_issue, UnknownTool');
  assert.deepEqual(res.tools, ['read', 'search', 'edit', 'execute', 'web', 'agent', 'github/*']);
  assert.deepEqual(res.dropped, ['UnknownTool']);
});

test('convertRuleGlobs expands braces and normalizes separators', () => {
  assert.deepEqual(convertRuleGlobs(['./src/**/*.{ts,tsx}', 'docs\\*.md']), ['src/**/*.ts', 'src/**/*.tsx', 'docs/*.md']);
});

test('parseClaudeHooks converts command hooks to Copilot events and skips JS modules', () => {
  const parsed = parseClaudeHooks({
    modules: ['../mods/guard.mjs'],
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: 'echo hello', timeout: 5 }] }],
      PreToolUse: [{ matcher: 'Bash|Edit', hooks: [{ type: 'command', command: '${CLAUDE_PLUGIN_ROOT}/scripts/check.sh' }] }],
      Stop: [{ type: 'command', command: 'echo done' }],
      UnknownEvent: [{ type: 'command', command: 'echo skip' }],
    },
  }, './');

  assert.deepEqual(parsed.modules, ['../mods/guard.mjs']);
  assert.deepEqual(parsed.skippedEvents, ['UnknownEvent']);
  assert.equal(parsed.entries.length, 3);
  assert.equal(parsed.entries[0].event, 'sessionStart');
  assert.equal(parsed.entries[0].timeoutSec, 5);
  assert.equal(parsed.entries[1].event, 'preToolUse');
  assert.equal(parsed.entries[1].matcher, 'run_in_terminal|replace_string_in_file');
  assert.equal(parsed.entries[1].command, './scripts/check.sh');
  assert.equal(parsed.entries[2].event, 'agentStop');
});

test('convertMcpServerForCopilot converts stdio and HTTP servers with VS Code inputs and CLI shapes', () => {
  const wsConv = convertMcpServerForCopilot(
    {
      command: 'npx',
      args: ['-y', '@modelcontextprotocol/server-github'],
      env: { GITHUB_TOKEN: '${GITHUB_TOKEN}' },
    },
    { shape: 'vscode-workspace', homeDir: '/home/dev', workspacePath: '/repo' },
  );
  assert.equal(wsConv.importable, true);
  assert.equal(wsConv.server?.type, 'stdio');
  assert.deepEqual(wsConv.server?.env, { GITHUB_TOKEN: '${input:github_token}' });
  assert.equal(wsConv.inputs.length, 1);
  assert.equal(wsConv.inputs[0].id, 'github_token');
  assert.equal(wsConv.inputs[0].password, true);

  const cliConv = convertMcpServerForCopilot(
    {
      type: 'http',
      url: 'https://mcp.example.com/v1',
      headers: { Authorization: 'Bearer secret-token-value' },
    },
    { shape: 'cli-user', homeDir: '/home/dev' },
  );
  assert.equal(cliConv.importable, true);
  assert.equal(cliConv.server?.type, 'http');
  assert.deepEqual(cliConv.server?.tools, ['*']);
  assert.equal(cliConv.summary, 'https://mcp.example.com/v1');
});

test('analyzeClaudeHarness and importClaudeItems migrate workspace and global Claude assets without modifying source files', () => {
  const root = makeTempDir();
  const homeDir = path.join(root, 'home');
  const wsDir = path.join(root, 'my-app');
  const copilotDir = path.join(homeDir, '.copilot');

  // Seed workspace Claude harness
  writeFile(path.join(wsDir, 'CLAUDE.md'), '# My App\n\nFollow strict TypeScript rules.\n');
  writeFile(
    path.join(wsDir, '.claude', 'rules', 'frontend.md'),
    '---\ndescription: Frontend rules\npaths:\n  - src/ui/**/*.tsx\n---\nUse semantic HTML.\n',
  );
  writeFile(
    path.join(wsDir, '.claude', 'skills', 'Code Review', 'SKILL.md'),
    '---\nname: Code Review\ndescription: Reviews pull requests\nargument-hint: "[pr]"\n---\nInspect the diff carefully.\n',
  );
  writeFile(
    path.join(wsDir, '.claude', 'commands', 'ship-release.md'),
    '---\ndescription: Prepare a release\n---\nShip version $ARGUMENTS cleanly.\n',
  );
  writeFile(
    path.join(wsDir, '.claude', 'agents', 'security-auditor.md'),
    '---\nname: Security Auditor\ndescription: Audits changes for vulnerabilities\ntools: Read, Grep, Bash\n---\nCheck for injection flaws.\n',
  );
  writeFile(
    path.join(wsDir, '.claude', 'settings.json'),
    JSON.stringify({
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './scripts/guard.sh' }] }],
      },
    }),
  );
  writeFile(
    path.join(wsDir, '.mcp.json'),
    JSON.stringify({
      mcpServers: {
        docs: { type: 'http', url: 'https://docs.example.com/mcp', headers: { 'X-Api-Key': '${DOCS_API_KEY}' } },
      },
    }),
  );
  // Pre-existing .vscode/mcp.json server to verify non-destructive merge
  writeFile(
    path.join(wsDir, '.vscode', 'mcp.json'),
    JSON.stringify({ servers: { existing: { type: 'stdio', command: 'node', args: ['srv.js'] } } }, null, 2),
  );

  // Seed global Claude harness
  writeFile(path.join(homeDir, '.claude', 'CLAUDE.md'), '# Global Preferences\n\nPrefer concise answers.\n');
  writeFile(
    path.join(homeDir, '.claude.json'),
    JSON.stringify({
      mcpServers: {
        localdb: { command: 'npx', args: ['-y', 'db-mcp'], env: { DB_SECRET: 'super-secret-value-123' } },
      },
    }),
  );

  const claudeMdBefore = fs.readFileSync(path.join(wsDir, 'CLAUDE.md'), 'utf8');
  const analysis = analyzeClaudeHarness({
    homeDir,
    copilotDir,
    workspaces: [{ name: 'my-app', path: wsDir }],
  });

  // Verify summary does not leak secret values
  const summaryText = formatAnalysisSummary(analysis);
  assert.doesNotMatch(summaryText, /super-secret-value-123/);
  assert.ok(analysis.items.length >= 9);

  const report = importClaudeItems(analysis.items, { overwrite: false }, homeDir);
  assert.equal(report.failed.length, 0);
  assert.equal(report.imported.length, analysis.items.length);

  // Verify source Claude file untouched
  assert.equal(fs.readFileSync(path.join(wsDir, 'CLAUDE.md'), 'utf8'), claudeMdBefore);

  // Verify workspace targets
  assert.match(fs.readFileSync(path.join(wsDir, '.github', 'copilot-instructions.md'), 'utf8'), /strict TypeScript rules/);

  const ruleDoc = parseMarkdown(fs.readFileSync(path.join(wsDir, '.github', 'instructions', 'frontend.instructions.md'), 'utf8'));
  assert.equal(ruleDoc.data.applyTo, 'src/ui/**/*.tsx');

  const skillDoc = parseMarkdown(fs.readFileSync(path.join(wsDir, '.github', 'skills', 'code-review', 'SKILL.md'), 'utf8'));
  assert.equal(skillDoc.data.name, 'code-review');
  assert.equal(skillDoc.data['argument-hint'], undefined);

  const promptDoc = parseMarkdown(fs.readFileSync(path.join(wsDir, '.github', 'prompts', 'ship-release.prompt.md'), 'utf8'));
  assert.equal(promptDoc.data.description, 'Prepare a release');
  assert.match(promptDoc.body, /\$\{input:arguments:Arguments\}/);

  const agentDoc = parseMarkdown(fs.readFileSync(path.join(wsDir, '.github', 'agents', 'security-auditor.agent.md'), 'utf8'));
  assert.deepEqual(agentDoc.data.tools, ['read', 'search', 'execute']);

  const hooksJson = JSON.parse(fs.readFileSync(path.join(wsDir, '.github', 'hooks', 'claude-hooks.json'), 'utf8'));
  assert.equal(hooksJson.version, 1);
  assert.equal(hooksJson.hooks.preToolUse[0].matcher, 'run_in_terminal');

  const wsMcp = JSON.parse(fs.readFileSync(path.join(wsDir, '.vscode', 'mcp.json'), 'utf8'));
  assert.ok(wsMcp.servers.existing, 'preserves pre-existing server');
  assert.equal(wsMcp.servers.docs.type, 'http');
  assert.equal(wsMcp.servers.docs.headers['X-Api-Key'], '${input:docs_api_key}');
  assert.equal(wsMcp.inputs[0].id, 'docs_api_key');

  // Verify global targets
  assert.match(fs.readFileSync(path.join(copilotDir, 'copilot-instructions.md'), 'utf8'), /Prefer concise answers/);
  const cliMcp = JSON.parse(fs.readFileSync(path.join(copilotDir, 'mcp-config.json'), 'utf8'));
  assert.equal(cliMcp.mcpServers.localdb.type, 'local');
  assert.deepEqual(cliMcp.mcpServers.localdb.tools, ['*']);

  // Second run without overwrite skips all existing items
  const secondAnalysis = analyzeClaudeHarness({
    homeDir,
    copilotDir,
    workspaces: [{ name: 'my-app', path: wsDir }],
  });
  const secondReport = importClaudeItems(secondAnalysis.items, { overwrite: false }, homeDir);
  assert.equal(secondReport.imported.length, 0);
  assert.equal(secondReport.skipped.length, secondAnalysis.items.length);

  const formattedReport = formatImportReport(report);
  assert.match(formattedReport, /Import Result:/);
  assert.doesNotMatch(formattedReport, /super-secret-value-123/);
});
