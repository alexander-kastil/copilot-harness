import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, test } from 'node:test';
import { parseMarkdown } from '../../src/readers/claude-import';
import {
  discoverClaudeMarketplaces,
  enableMarketplaceDualUse,
  formatConvertSyncReport,
  formatDualUseReport,
  inspectClaudeMarketplace,
  pluginSourceHash,
  readRegisteredMarketplaces,
  syncMarketplaceConvert,
  syncRegisteredMarketplaces,
} from '../../src/readers/claude-marketplace';
import { readWorkspace } from '../../src/readers/customizations';
import { readInstalledPlugins } from '../../src/readers/customization-plugins';
import { readMarkets } from '../../src/readers/markets';
import type { Env } from '../../src/readers/paths';

const temps: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-claude-mp-'));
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

function buildFixtureMarketplace(mpDir: string): void {
  writeFile(
    path.join(mpDir, '.claude-plugin', 'marketplace.json'),
    JSON.stringify(
      {
        name: 'team-marketplace',
        description: 'Internal Claude Code marketplace',
        plugins: [
          { name: 'dev-tools', source: './plugins/dev-tools', description: 'Dev skills, commands, agents and MCP' },
          { name: 'pure-mod', source: './plugins/pure-mod', description: 'Claude JS hook mod only' },
          { name: 'shell-hooked', source: './plugins/shell-hooked', description: 'Standard command hook plugin' },
        ],
      },
      null,
      2,
    ),
  );

  // 1. dev-tools: skill + command + Claude agent + .mcp.json
  const devDir = path.join(mpDir, 'plugins', 'dev-tools');
  writeFile(
    path.join(devDir, '.claude-plugin', 'plugin.json'),
    JSON.stringify(
      {
        name: 'dev-tools',
        version: '1.2.0',
        description: 'Developer workflow toolkit',
        author: { name: 'Alex', email: 'alex@example.com' },
      },
      null,
      2,
    ),
  );
  writeFile(
    path.join(devDir, 'skills', 'code-review', 'SKILL.md'),
    '---\nname: code-review\ndescription: Reviews diffs cleanly.\n---\n# Code Review\n',
  );
  writeFile(
    path.join(devDir, 'commands', 'ship-release.md'),
    '---\ndescription: Ship a release\n---\nRun release for $ARGUMENTS.\n',
  );
  writeFile(
    path.join(devDir, 'agents', 'reviewer.md'),
    '---\nname: reviewer\ndescription: Reviews PRs\ntools: Read, Edit, Bash\n---\nReview carefully.\n',
  );
  writeFile(
    path.join(devDir, '.mcp.json'),
    JSON.stringify(
      {
        mcpServers: {
          worktime: {
            type: 'http',
            url: 'https://worktime.example.com/mcp',
            headers: { 'X-API-Key': '${WORKTIME_KEY}' },
          },
        },
      },
      null,
      2,
    ),
  );

  // 2. pure-mod: only Claude JS hook module -> skipped
  const modDir = path.join(mpDir, 'plugins', 'pure-mod');
  writeFile(path.join(modDir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'pure-mod', version: '0.5.0' }));
  writeFile(path.join(modDir, 'hooks', 'hooks.json'), JSON.stringify({ modules: ['../mods/guard.mjs'] }));

  // 3. shell-hooked: skill + standard command hook
  const hookDir = path.join(mpDir, 'plugins', 'shell-hooked');
  writeFile(path.join(hookDir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'shell-hooked', version: '2.0.0' }));
  writeFile(path.join(hookDir, 'skills', 'lint-check', 'SKILL.md'), '---\nname: lint-check\ndescription: Runs lint.\n---\n# Lint\n');
  writeFile(
    path.join(hookDir, 'hooks', 'hooks.json'),
    JSON.stringify({
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './scripts/check.sh' }] }],
      },
    }),
  );
}

test('discoverClaudeMarketplaces reads local directory marketplaces from known_marketplaces.json', () => {
  const root = makeTempDir();
  const homeDir = path.join(root, 'home');
  const mpDir = path.join(root, 'team-marketplace');
  buildFixtureMarketplace(mpDir);

  writeFile(
    path.join(homeDir, '.claude', 'plugins', 'known_marketplaces.json'),
    JSON.stringify({
      'team-marketplace': { source: { source: 'directory', path: mpDir }, installLocation: mpDir },
      'missing-mp': { source: { source: 'directory', path: path.join(root, 'missing') }, installLocation: path.join(root, 'missing') },
    }),
  );

  const discovered = discoverClaudeMarketplaces(homeDir);
  assert.equal(discovered.length, 1);
  assert.equal(discovered[0].name, 'team-marketplace');
  assert.equal(discovered[0].dir, path.resolve(mpDir));
  assert.equal(discovered[0].pluginCount, 3);
});

test('enableMarketplaceDualUse creates non-conflicting Copilot sidecars, keeps Claude files intact, and registers live in ~/.copilot/settings.json', () => {
  const root = makeTempDir();
  const homeDir = path.join(root, 'home');
  const copilotDir = path.join(homeDir, '.copilot');
  const mpDir = path.join(root, 'team-marketplace');
  buildFixtureMarketplace(mpDir);

  // Pre-seed unrelated setting to verify non-destructive edit
  writeFile(path.join(copilotDir, 'settings.json'), JSON.stringify({ defaultMode: 'interactive' }, null, 2));

  const claudeManifestBefore = fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', '.claude-plugin', 'plugin.json'), 'utf8');
  const claudeMcpBefore = fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', '.mcp.json'), 'utf8');
  const claudeAgentBefore = fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', 'agents', 'reviewer.md'), 'utf8');
  const claudeCmdBefore = fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', 'commands', 'ship-release.md'), 'utf8');
  const claudeSkillBefore = fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', 'skills', 'code-review', 'SKILL.md'), 'utf8');

  const inspection = inspectClaudeMarketplace(mpDir, homeDir);
  assert.equal(inspection.name, 'team-marketplace');
  assert.equal(inspection.plugins.length, 3);
  assert.equal(inspection.plugins.filter((p) => p.usable).length, 2);
  assert.equal(inspection.plugins.find((p) => p.folder === 'pure-mod')?.usable, false);

  const report = enableMarketplaceDualUse(inspection, { scope: 'global', targetRoot: copilotDir, homeDir });
  assert.equal(report.catalogWritten, true);
  assert.equal(report.registrationUpdated, true);
  assert.deepEqual(report.excludedFolders, ['pure-mod']);
  assert.equal(report.results.filter((r) => r.status === 'enabled').length, 2);
  assert.equal(report.results.find((r) => r.plugin.folder === 'pure-mod')?.status, 'skipped');

  // Verify ALL Claude source files remain 100% untouched.
  assert.equal(fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', '.claude-plugin', 'plugin.json'), 'utf8'), claudeManifestBefore);
  assert.equal(fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', '.mcp.json'), 'utf8'), claudeMcpBefore);
  assert.equal(fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', 'agents', 'reviewer.md'), 'utf8'), claudeAgentBefore);
  assert.equal(fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', 'commands', 'ship-release.md'), 'utf8'), claudeCmdBefore);
  assert.equal(fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', 'skills', 'code-review', 'SKILL.md'), 'utf8'), claudeSkillBefore);

  // Verify Copilot sidecar files (.github/plugin/* and com.github.copilot/*)
  const devManifest = JSON.parse(fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', '.github', 'plugin', 'plugin.json'), 'utf8'));
  assert.equal(devManifest.name, 'dev-tools');
  assert.equal(devManifest.version, '1.2.0');

  const copilotAgent = parseMarkdown(
    fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', 'com.github.copilot', 'agents', 'reviewer.agent.md'), 'utf8'),
  );
  assert.deepEqual(copilotAgent.data.tools, ['read', 'edit', 'execute']);

  const copilotPrompt = parseMarkdown(
    fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', 'com.github.copilot', 'commands', 'ship-release.prompt.md'), 'utf8'),
  );
  assert.equal(copilotPrompt.data.description, 'Ship a release');
  assert.match(copilotPrompt.body, /\$\{input:arguments:Arguments\}/);

  const copilotHooks = JSON.parse(
    fs.readFileSync(path.join(mpDir, 'plugins', 'shell-hooked', 'com.github.copilot', 'hooks', 'hooks.json'), 'utf8'),
  );
  assert.equal(copilotHooks.version, 1);
  assert.equal(copilotHooks.hooks.preToolUse[0].matcher, 'run_in_terminal');
  assert.equal(fs.existsSync(path.join(mpDir, 'plugins', 'pure-mod', '.github')), false);

  // Verify ~/.copilot/settings.json preserves existing settings and registers live directory marketplace.
  const settings = JSON.parse(fs.readFileSync(path.join(copilotDir, 'settings.json'), 'utf8'));
  assert.equal(settings.defaultMode, 'interactive');
  assert.equal(settings.extraKnownMarketplaces['team-marketplace'].source.source, 'directory');
  assert.equal(settings.enabledPlugins['dev-tools@team-marketplace'], true);
  assert.equal(settings.enabledPlugins['shell-hooked@team-marketplace'], true);

  // Verify Copilot Harness's own readMarkets() discovers the Dual-Use marketplace live!
  const env: Env = { home: homeDir, platform: process.platform };
  const markets = readMarkets(env);
  const team = markets.find((m) => m.name === 'team-marketplace');
  assert.ok(team, 'readMarkets discovers Dual-Use directory marketplace');
  assert.equal(team.kind, 'directory');
  assert.deepEqual(
    team.plugins.filter((p) => p.live && p.enabled).map((p) => p.name).sort(),
    ['dev-tools', 'shell-hooked'],
  );

  // Output report formatting works cleanly
  const text = formatDualUseReport(report);
  assert.match(text, /2 enabled/);
  assert.match(text, /pure-mod/);
});

test('enableMarketplaceDualUse in workspace scope registers chat.pluginLocations and is discovered by readWorkspace', async () => {
  const root = makeTempDir();
  const homeDir = path.join(root, 'home');
  const wsDir = path.join(root, 'project');
  const mpDir = path.join(root, 'team-marketplace');
  buildFixtureMarketplace(mpDir);

  const inspection = inspectClaudeMarketplace(mpDir, homeDir);
  const report = enableMarketplaceDualUse(inspection, {
    scope: 'workspace',
    targetRoot: path.join(wsDir, '.github'),
    workspacePath: wsDir,
    homeDir,
  });
  assert.equal(report.scope, 'workspace');
  assert.equal(report.registrationUpdated, true);

  const items = await readWorkspace({ workspaceFolders: [wsDir], parentLookup: false });
  assert.ok(items.some((i) => i.kind === 'plugin' && i.name === 'dev-tools'));
  assert.ok(items.some((i) => i.kind === 'skill' && i.name === 'code-review'));
  assert.ok(items.some((i) => i.kind === 'prompt' && i.name === 'ship-release'));
});

test('syncRegisteredMarketplaces is idempotent and updates manifests on version bump in Dual-Use mode', () => {
  const root = makeTempDir();
  const homeDir = path.join(root, 'home');
  const copilotDir = path.join(homeDir, '.copilot');
  const mpDir = path.join(root, 'team-marketplace');
  buildFixtureMarketplace(mpDir);

  enableMarketplaceDualUse(inspectClaudeMarketplace(mpDir, homeDir), { scope: 'global', targetRoot: copilotDir, homeDir });
  assert.equal(readRegisteredMarketplaces(copilotDir).length, 1);

  // First sync: everything unchanged.
  const firstSync = syncRegisteredMarketplaces(copilotDir, homeDir);
  assert.equal(firstSync.missing.length, 0);
  assert.equal(firstSync.reports[0].results.filter((r) => r.status === 'unchanged').length, 2);

  // Bump version in Claude manifest and re-sync.
  const claudeManifestFile = path.join(mpDir, 'plugins', 'dev-tools', '.claude-plugin', 'plugin.json');
  const manifest = JSON.parse(fs.readFileSync(claudeManifestFile, 'utf8'));
  manifest.version = '1.3.0';
  fs.writeFileSync(claudeManifestFile, JSON.stringify(manifest, null, 2), 'utf8');

  const secondSync = syncRegisteredMarketplaces(copilotDir, homeDir);
  const report0 = secondSync.reports[0];
  assert.equal(report0.mode, 'dual-use');
  if (report0.mode === 'dual-use') {
    const devResult = report0.results.find((r) => r.plugin.folder === 'dev-tools')!;
    assert.equal(devResult.status, 'updated');
    assert.deepEqual(devResult.filesWritten, ['.github/plugin/plugin.json']);
  }
  const updatedManifest = JSON.parse(fs.readFileSync(path.join(mpDir, 'plugins', 'dev-tools', '.github', 'plugin', 'plugin.json'), 'utf8'));
  assert.equal(updatedManifest.version, '1.3.0');
});

test('syncMarketplaceConvert copies & converts plugins without touching the Claude repo, integrates with readInstalledPlugins, and syncs by SHA-256 hash', async () => {
  const root = makeTempDir();
  const homeDir = path.join(root, 'home');
  const copilotDir = path.join(homeDir, '.copilot');
  const mpDir = path.join(root, 'team-marketplace');
  buildFixtureMarketplace(mpDir);

  const hashBefore = pluginSourceHash(mpDir);
  const inspection = inspectClaudeMarketplace(mpDir, homeDir);

  const report = syncMarketplaceConvert(inspection, { scope: 'global', targetRoot: copilotDir, homeDir });
  assert.equal(report.mode, 'convert');
  assert.equal(report.results.filter((r) => r.status === 'converted').length, 2);
  assert.equal(report.results.find((r) => r.plugin.folder === 'pure-mod')?.status, 'skipped');

  // Source Claude marketplace is completely unmodified!
  assert.equal(pluginSourceHash(mpDir), hashBefore);
  assert.equal(fs.existsSync(path.join(mpDir, '.github')), false);
  assert.equal(fs.existsSync(path.join(mpDir, 'plugins', 'dev-tools', '.github')), false);

  // Converted dev-tools has native Copilot layout
  const targetDev = path.join(copilotDir, 'installed-plugins', 'team-marketplace', 'dev-tools');
  assert.equal(fs.existsSync(path.join(targetDev, '.github', 'plugin', 'plugin.json')), true);
  assert.equal(fs.existsSync(path.join(targetDev, 'skills', 'code-review', 'SKILL.md')), true);
  assert.equal(fs.existsSync(path.join(targetDev, 'commands', 'ship-release.prompt.md')), true);
  assert.equal(fs.existsSync(path.join(targetDev, '.mcp.json')), true);
  const convertedAgent = parseMarkdown(fs.readFileSync(path.join(targetDev, 'agents', 'reviewer.agent.md'), 'utf8'));
  assert.deepEqual(convertedAgent.data.tools, ['read', 'edit', 'execute']);

  // Verify Copilot Harness's own readInstalledPlugins discovers the converted plugins natively!
  const env: Env = { home: homeDir, platform: process.platform };
  const installedItems = await readInstalledPlugins(env);
  assert.deepEqual(
    installedItems.filter((i) => i.kind === 'plugin').map((i) => i.name).sort(),
    ['dev-tools', 'shell-hooked'],
  );
  assert.ok(installedItems.some((i) => i.kind === 'skill' && i.name === 'code-review'));
  assert.ok(installedItems.some((i) => i.kind === 'agent' && i.name === 'reviewer'));
  assert.ok(installedItems.some((i) => i.kind === 'mcp' && i.name === 'worktime'));

  // Incremental hash sync: unchanged when nothing edited
  const firstSync = syncRegisteredMarketplaces(copilotDir, homeDir);
  assert.equal(firstSync.reports[0].mode, 'convert');
  assert.equal(firstSync.reports[0].results.filter((r) => r.status === 'unchanged').length, 2);

  // Edit one skill in dev-tools -> only dev-tools updates, shell-hooked stays unchanged
  writeFile(
    path.join(mpDir, 'plugins', 'dev-tools', 'skills', 'code-review', 'SKILL.md'),
    '---\nname: code-review\ndescription: Reviews diffs with extra rigor.\n---\n# Code Review v2\n',
  );
  const secondSync = syncRegisteredMarketplaces(copilotDir, homeDir);
  assert.equal(secondSync.reports[0].results.find((r) => r.plugin.folder === 'dev-tools')?.status, 'updated');
  assert.equal(secondSync.reports[0].results.find((r) => r.plugin.folder === 'shell-hooked')?.status, 'unchanged');

  // Remove a plugin from source -> reported in removedFolders
  fs.rmSync(path.join(mpDir, 'plugins', 'shell-hooked'), { recursive: true, force: true });
  const thirdSync = syncRegisteredMarketplaces(copilotDir, homeDir);
  assert.equal(thirdSync.reports[0].mode, 'convert');
  if (thirdSync.reports[0].mode === 'convert') {
    assert.deepEqual(thirdSync.reports[0].removedFolders, ['shell-hooked']);
    assert.match(formatConvertSyncReport(thirdSync.reports[0]), /removed from source/);
  }
});
