// Claude Code marketplace bridge for GitHub Copilot (Dual-Use + Convert & Sync).
// Discovers local Claude marketplaces (from ~/.claude/plugins/known_marketplaces.json or any local folder) and supports:
//   1. Dual-Use in Place: adds non-conflicting Copilot sidecar files (.github/plugin/marketplace.json,
//      .github/plugin/plugin.json, com.github.copilot/agents/*.agent.md, com.github.copilot/commands/*.prompt.md,
//      com.github.copilot/hooks/hooks.json) while leaving every Claude file untouched, and registers the directory
//      marketplace live in ~/.copilot/settings.json (extraKnownMarketplaces + enabledPlugins) or in workspace
//      .vscode/settings.json (chat.pluginLocations).
//   2. Convert & Sync: copies and converts selected plugins into ~/.copilot/installed-plugins/<marketplace>/<name>/
//      (with config.json + settings.json registration) or <workspace>/.github/plugins/<name>/ without modifying the
//      Claude repo, tracking SHA-256 source content hashes for incremental re-syncing.
// Zero vscode dependency so every operation is unit-testable directly under Node.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { editJsonFile, isRecord, readJsonFile, type JsonEdit } from './json-edit';
import {
  buildCopilotHooksJson,
  inspectPluginDir,
  listMarkdownRecursive,
  oneLine,
  parseClaudeHooks,
  parseMarkdown,
  readJsonc,
  readText,
  sanitizeAuthor,
  sanitizeHttpsUrl,
  summarizePluginContents,
  toAssetName,
  toSkillSlug,
  writeCopilotAgentFromClaude,
  writeCopilotPluginFromClaude,
  writeCopilotPromptFromCommand,
  type ClaudePluginContents,
} from './claude-import';

export const MARKETPLACES_REGISTRY_FILE = '.claude-marketplaces.json';

export type MarketplaceMode = 'dual-use' | 'convert';
export type MarketplaceScope = 'global' | 'workspace';

export interface DiscoveredMarketplace {
  name: string;
  dir: string;
  source: 'claude' | 'custom';
  manifestPath?: string;
  pluginCount: number;
}

export interface MarketplacePluginInfo {
  folder: string;
  name: string;
  targetName: string;
  dir: string;
  version?: string;
  description: string;
  contents: ClaudePluginContents;
  /** Usable in Dual-Use mode (has skills, commands, agents, rules, MCP servers, or standard command hooks). */
  usable: boolean;
  /** Usable in Convert & Sync mode. */
  convertible: boolean;
  hasCopilotManifest: boolean;
  hasCopilotNamespace: boolean;
  notes: string[];
  skipReason?: string;
}

export interface MarketplaceInspection {
  name: string;
  slug: string;
  dir: string;
  pluginsRoot: string;
  manifestPath?: string;
  description: string;
  plugins: MarketplacePluginInfo[];
}

export interface DualUseOptions {
  /** Target scope: 'global' registers in ~/.copilot/settings.json; 'workspace' registers in <workspacePath>/.vscode/settings.json. */
  scope: MarketplaceScope;
  /** Target root holding .claude-marketplaces.json and Copilot config (~/.copilot for global, or <ws>/.github for workspace). */
  targetRoot: string;
  /** Workspace root when scope === 'workspace'. */
  workspacePath?: string;
  /** Optional subset of plugin folder names to enable. Defaults to all usable plugins. */
  selectedFolders?: string[];
  /** Home directory override for tests. */
  homeDir?: string;
}

export interface DualUsePluginResult {
  plugin: MarketplacePluginInfo;
  status: 'enabled' | 'updated' | 'unchanged' | 'skipped' | 'failed';
  filesWritten: string[];
  notes: string[];
  reason?: string;
}

export interface DualUseReport {
  mode: 'dual-use';
  scope: MarketplaceScope;
  marketplaceName: string;
  marketplaceDir: string;
  pluginsRoot: string;
  registrationFile: string;
  registryPath: string;
  results: DualUsePluginResult[];
  excludedFolders: string[];
  catalogWritten: boolean;
  registrationUpdated: boolean;
}

export interface ConvertSyncOptions {
  scope: MarketplaceScope;
  /** Target root (~/.copilot for global, or <ws>/.github for workspace). */
  targetRoot: string;
  /** Workspace root when scope === 'workspace'. */
  workspacePath?: string;
  /** Optional subset of plugin folder names to convert. Defaults to all convertible plugins. */
  selectedFolders?: string[];
  /** Re-convert even when source folder hash matches the recorded state (default false). */
  force?: boolean;
  /** Home directory override for tests. */
  homeDir?: string;
}

export interface ConvertSyncPluginResult {
  plugin: MarketplacePluginInfo;
  status: 'converted' | 'updated' | 'unchanged' | 'skipped' | 'failed';
  targetDir: string;
  notes: string[];
  reason?: string;
}

export interface ConvertSyncReport {
  mode: 'convert';
  scope: MarketplaceScope;
  marketplaceName: string;
  marketplaceDir: string;
  pluginsRoot: string;
  targetPluginsRoot: string;
  registryPath: string;
  results: ConvertSyncPluginResult[];
  removedFolders: string[];
}

export type MarketplaceSyncReport = DualUseReport | ConvertSyncReport;

export interface ConvertedPluginState {
  targetName: string;
  version?: string;
  hash: string;
}

export interface RegisteredMarketplace {
  name: string;
  slug: string;
  dir: string;
  pluginsRoot: string;
  mode: MarketplaceMode;
  scope: MarketplaceScope;
  selectedFolders: string[];
  pluginStates?: Record<string, ConvertedPluginState>;
  updatedAt: string;
}

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject => isRecord(value);

const isFile = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

const isDir = (dir: string): boolean => {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
};

const toPosix = (p: string): string => path.resolve(p).replace(/\\/g, '/');

const normalizeKey = (p: string): string => {
  const resolved = path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
};

function writeIfChanged(file: string, content: string): boolean {
  if (isFile(file)) {
    try {
      if (fs.readFileSync(file, 'utf8') === content) return false;
    } catch {
      // Fall through and rewrite.
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return true;
}

/** Resolves the folder containing plugin subdirectories for a Claude marketplace root. */
function detectPluginsRoot(
  marketplaceDir: string,
  manifest: JsonObject,
): { pluginsRoot: string; pluginEntries: { folder: string; dir: string; description?: string }[] } {
  const root = path.resolve(marketplaceDir);
  const byDir = new Map<string, { folder: string; dir: string; description?: string }>();

  if (Array.isArray(manifest.plugins)) {
    for (const raw of manifest.plugins) {
      if (!isObject(raw)) continue;
      const source = oneLine(raw.source);
      if (!source || /^https?:\/\//i.test(source)) continue;
      const resolved = path.resolve(root, source);
      if (!isDir(resolved)) continue;
      byDir.set(normalizeKey(resolved), {
        folder: path.basename(resolved),
        dir: resolved,
        description: oneLine(raw.description) || undefined,
      });
    }
  }

  const candidatePluginsDir = path.join(root, 'plugins');
  if (isDir(candidatePluginsDir)) {
    for (const entry of fs.readdirSync(candidatePluginsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const dir = path.join(candidatePluginsDir, entry.name);
      const hasManifest =
        isFile(path.join(dir, '.claude-plugin', 'plugin.json')) ||
        isFile(path.join(dir, '.github', 'plugin', 'plugin.json')) ||
        isFile(path.join(dir, 'plugin.json'));
      if (!hasManifest) continue;
      const key = normalizeKey(dir);
      if (!byDir.has(key)) byDir.set(key, { folder: entry.name, dir });
    }
  }

  const entries = [...byDir.values()].sort((a, b) => a.folder.localeCompare(b.folder));
  let pluginsRoot = isDir(candidatePluginsDir) ? candidatePluginsDir : root;
  if (entries.length) {
    const parents = new Set(entries.map((e) => normalizeKey(path.dirname(e.dir))));
    if (parents.size === 1) pluginsRoot = path.dirname(entries[0].dir);
  }
  return { pluginsRoot, pluginEntries: entries };
}

/** Discovers local Claude Code marketplaces from ~/.claude/plugins/known_marketplaces.json. */
export function discoverClaudeMarketplaces(homeDir = os.homedir()): DiscoveredMarketplace[] {
  const knownFile = path.join(homeDir, '.claude', 'plugins', 'known_marketplaces.json');
  const doc = readJsonc(knownFile);
  const out: DiscoveredMarketplace[] = [];
  const seen = new Set<string>();

  for (const [name, raw] of Object.entries(doc)) {
    if (!isObject(raw)) continue;
    const installLocation = oneLine(raw.installLocation);
    const sourcePath = isObject(raw.source) ? oneLine(raw.source.path) : '';
    const dir = [installLocation, sourcePath].find((p) => p && isDir(p));
    if (!dir) continue;
    const key = normalizeKey(dir);
    if (seen.has(key)) continue;
    seen.add(key);

    const manifestPath = [
      path.join(dir, '.claude-plugin', 'marketplace.json'),
      path.join(dir, '.github', 'plugin', 'marketplace.json'),
      path.join(dir, 'marketplace.json'),
    ].find(isFile);
    const manifest = manifestPath ? readJsonc(manifestPath) : {};
    const { pluginEntries } = detectPluginsRoot(dir, manifest);
    if (!manifestPath && !pluginEntries.length) continue;

    out.push({
      name: oneLine(manifest.name) || name,
      dir: path.resolve(dir),
      source: 'claude',
      manifestPath,
      pluginCount: pluginEntries.length,
    });
  }

  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Inspects a local Claude marketplace directory and reports Dual-Use & Convert compatibility per plugin. */
export function inspectClaudeMarketplace(marketplaceDir: string, homeDir = os.homedir()): MarketplaceInspection {
  const root = path.resolve(marketplaceDir);
  if (!isDir(root)) throw new Error(`Marketplace folder does not exist: ${root}`);

  const manifestPath = [
    path.join(root, '.claude-plugin', 'marketplace.json'),
    path.join(root, '.github', 'plugin', 'marketplace.json'),
    path.join(root, 'marketplace.json'),
  ].find(isFile);
  const manifest = manifestPath ? readJsonc(manifestPath) : {};
  const { pluginsRoot, pluginEntries } = detectPluginsRoot(root, manifest);

  const plugins: MarketplacePluginInfo[] = pluginEntries.map((entry) => {
    const inspected = inspectPluginDir(entry.dir, entry.dir, homeDir);
    const c = inspected.contents;
    const notes = [...inspected.notes];

    const usable =
      c.skills.length > 0 ||
      c.commands.length > 0 ||
      c.agents.length > 0 ||
      c.rules.length > 0 ||
      c.mcpServers.length > 0 ||
      c.hooksCount > 0;
    let skipReason: string | undefined;
    if (!usable) {
      skipReason = c.hookModules.length
        ? `Mod-only plugin (${c.hookModules.length} Claude JS hook module${c.hookModules.length === 1 ? '' : 's'}; not supported in Copilot).`
        : 'Plugin has no Copilot-compatible skills, commands, agents, rules, MCP servers, or command hooks.';
    }

    const rawName = oneLine(inspected.manifest.name) || entry.folder;
    const targetName = toAssetName(entry.folder);
    const description = oneLine(inspected.manifest.description) || entry.description || summarizePluginContents(c);

    return {
      folder: entry.folder,
      name: rawName,
      targetName,
      dir: entry.dir,
      version: oneLine(inspected.manifest.version) || undefined,
      description,
      contents: c,
      usable,
      convertible: usable,
      hasCopilotManifest: isFile(path.join(entry.dir, '.github', 'plugin', 'plugin.json')),
      hasCopilotNamespace: isDir(path.join(entry.dir, 'com.github.copilot')),
      notes,
      skipReason,
    };
  });

  const name = oneLine(manifest.name) || path.basename(root);
  return {
    name,
    slug: toAssetName(name),
    dir: root,
    pluginsRoot,
    manifestPath,
    description: oneLine(manifest.description),
    plugins,
  };
}

function buildCopilotDualUseManifest(plugin: MarketplacePluginInfo): Record<string, unknown> {
  const claudeManifestPath = path.join(plugin.dir, '.claude-plugin', 'plugin.json');
  const existingCopilotPath = path.join(plugin.dir, '.github', 'plugin', 'plugin.json');
  const src = readJsonc(claudeManifestPath);
  const existing = readJsonc(existingCopilotPath);

  const manifest: Record<string, unknown> = { ...existing };
  manifest.name = plugin.targetName;
  manifest.version = plugin.version || oneLine(src.version) || oneLine(existing.version) || '1.0.0';
  const description = oneLine(src.description) || plugin.description;
  if (description) manifest.description = description;
  const author = sanitizeAuthor(src.author);
  if (author) manifest.author = author;
  const homepage = sanitizeHttpsUrl(src.homepage);
  if (homepage) manifest.homepage = homepage;
  const repoUrl =
    sanitizeHttpsUrl(src.repository) ?? (isObject(src.repository) ? sanitizeHttpsUrl(src.repository.url) : undefined);
  if (repoUrl) manifest.repository = repoUrl;
  return manifest;
}

function writeDualUseCatalog(inspection: MarketplaceInspection, enabledPlugins: MarketplacePluginInfo[]): boolean {
  const catalogPath = path.join(inspection.dir, '.github', 'plugin', 'marketplace.json');
  const srcCatalog = inspection.manifestPath ? readJsonc(inspection.manifestPath) : {};
  const existing = readJsonc(catalogPath);

  const next: Record<string, unknown> = {
    ...existing,
    name: inspection.slug,
  };
  if (inspection.description || oneLine(srcCatalog.description)) {
    next.description = inspection.description || oneLine(srcCatalog.description);
  }
  const owner = sanitizeAuthor(srcCatalog.owner ?? existing.owner);
  if (owner) next.owner = owner;
  next.plugins = enabledPlugins.map((p) => {
    const rel = path.relative(inspection.dir, p.dir).replace(/\\/g, '/');
    return {
      name: p.targetName,
      source: rel.startsWith('.') ? rel : `./${rel}`,
      ...(p.version ? { version: p.version } : {}),
      ...(p.description ? { description: p.description } : {}),
    };
  });
  return writeIfChanged(catalogPath, JSON.stringify(next, null, 2) + '\n');
}

function registerGlobalDualUse(
  copilotDir: string,
  inspection: MarketplaceInspection,
  enabledPlugins: MarketplacePluginInfo[],
): { file: string; updated: boolean } {
  const file = path.join(copilotDir, 'settings.json');
  const before = isFile(file) ? fs.readFileSync(file, 'utf8') : '';
  const read = readJsonFile(file);
  if (read.error) throw new Error(`${file} is not valid JSON.`);

  const edits: JsonEdit[] = [
    {
      path: ['extraKnownMarketplaces', inspection.slug],
      value: { source: { source: 'directory', path: toPosix(inspection.dir) } },
    },
  ];

  const enabledNames = new Set(enabledPlugins.map((p) => `${p.targetName}@${inspection.slug}`));
  const existingEnabled = isRecord(read.data?.enabledPlugins) ? (read.data!.enabledPlugins as Record<string, unknown>) : {};
  for (const key of Object.keys(existingEnabled)) {
    if (key.endsWith(`@${inspection.slug}`) && !enabledNames.has(key)) {
      edits.push({ path: ['enabledPlugins', key], value: false });
    }
  }
  for (const key of enabledNames) {
    edits.push({ path: ['enabledPlugins', key], value: true });
  }

  editJsonFile(file, edits);
  const after = fs.readFileSync(file, 'utf8');
  return { file, updated: after !== before };
}

function registerWorkspaceDualUse(
  workspacePath: string,
  enabledPlugins: MarketplacePluginInfo[],
  allPlugins: MarketplacePluginInfo[],
): { file: string; updated: boolean } {
  const file = path.join(workspacePath, '.vscode', 'settings.json');
  const before = isFile(file) ? fs.readFileSync(file, 'utf8') : '';
  const read = readJsonFile(file);
  if (read.error) throw new Error(`${file} is not valid JSON.`);

  const current = isRecord(read.data?.['chat.pluginLocations'])
    ? { ...(read.data!['chat.pluginLocations'] as Record<string, unknown>) }
    : {};
  const enabledKeys = new Set(enabledPlugins.map((p) => normalizeKey(p.dir)));
  const allKeys = new Set(allPlugins.map((p) => normalizeKey(p.dir)));

  // Remove previously registered plugins from this marketplace that are no longer enabled.
  for (const rawLoc of Object.keys(current)) {
    const resolved = path.isAbsolute(rawLoc) ? rawLoc : path.resolve(workspacePath, rawLoc);
    const k = normalizeKey(resolved);
    if (allKeys.has(k) && !enabledKeys.has(k)) delete current[rawLoc];
  }
  for (const plugin of enabledPlugins) {
    current[toPosix(plugin.dir)] = true;
  }

  editJsonFile(file, [{ path: ['chat.pluginLocations'], value: current }]);
  const after = fs.readFileSync(file, 'utf8');
  return { file, updated: after !== before };
}

function registerGlobalConvertedPlugins(
  copilotDir: string,
  marketplaceSlug: string,
  active: { targetName: string; version?: string; targetDir: string }[],
): void {
  const configFile = path.join(copilotDir, 'config.json');
  const cfgRead = readJsonFile(configFile);
  if (cfgRead.error) throw new Error(`${configFile} is not valid JSON.`);
  const existingList = Array.isArray(cfgRead.data?.installedPlugins) ? (cfgRead.data!.installedPlugins as unknown[]) : [];
  const kept = existingList.filter((e) => !(isRecord(e) && e.marketplace === marketplaceSlug));
  const nextList = [
    ...kept,
    ...active.map((p) => ({
      name: p.targetName,
      marketplace: marketplaceSlug,
      ...(p.version ? { version: p.version } : {}),
      cache_path: p.targetDir,
      enabled: true,
    })),
  ];
  editJsonFile(configFile, [{ path: ['installedPlugins'], value: nextList }]);

  const settingsFile = path.join(copilotDir, 'settings.json');
  const setRead = readJsonFile(settingsFile);
  if (setRead.error) throw new Error(`${settingsFile} is not valid JSON.`);
  const edits: JsonEdit[] = [];
  const activeKeys = new Set(active.map((p) => `${p.targetName}@${marketplaceSlug}`));
  const existingEnabled = isRecord(setRead.data?.enabledPlugins) ? (setRead.data!.enabledPlugins as Record<string, unknown>) : {};
  for (const key of Object.keys(existingEnabled)) {
    if (key.endsWith(`@${marketplaceSlug}`) && !activeKeys.has(key)) {
      edits.push({ path: ['enabledPlugins', key], value: undefined });
    }
  }
  for (const key of activeKeys) {
    edits.push({ path: ['enabledPlugins', key], value: true });
  }
  if (edits.length) editJsonFile(settingsFile, edits);
}

/** Computes a deterministic SHA-256 content hash of a Claude plugin directory (ignoring VCS/OS/node_modules noise). */
export function pluginSourceHash(pluginDir: string): string {
  const hash = crypto.createHash('sha256');
  const walk = (rel: string) => {
    const current = rel ? path.join(pluginDir, rel) : pluginDir;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === '.DS_Store') continue;
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        walk(next);
      } else if (e.isFile()) {
        hash.update(`F:${next}\0`);
        hash.update(fs.readFileSync(path.join(pluginDir, next)));
        hash.update('\0');
      }
    }
  };
  walk('');
  return hash.digest('hex');
}

/** Reads registered Claude marketplaces (both Dual-Use and Convert & Sync) from <targetRoot>/.claude-marketplaces.json. */
export function readRegisteredMarketplaces(targetRoot: string): RegisteredMarketplace[] {
  const file = path.join(targetRoot, MARKETPLACES_REGISTRY_FILE);
  const doc = readJsonc(file);
  if (!Array.isArray(doc.marketplaces)) return [];
  const out: RegisteredMarketplace[] = [];
  for (const raw of doc.marketplaces) {
    if (!isObject(raw)) continue;
    const dir = oneLine(raw.dir);
    const pluginsRoot = oneLine(raw.pluginsRoot);
    const name = oneLine(raw.name);
    if (!dir || !pluginsRoot || !name) continue;
    const slug = oneLine(raw.slug) || toAssetName(name);
    const mode: MarketplaceMode = raw.mode === 'convert' ? 'convert' : 'dual-use';
    const scope: MarketplaceScope = raw.scope === 'workspace' ? 'workspace' : 'global';
    const selectedFolders = Array.isArray(raw.selectedFolders) ? raw.selectedFolders.filter((v): v is string => typeof v === 'string') : [];
    let pluginStates: Record<string, ConvertedPluginState> | undefined;
    if (isObject(raw.pluginStates)) {
      pluginStates = {};
      for (const [folder, rawState] of Object.entries(raw.pluginStates)) {
        if (!isObject(rawState)) continue;
        const targetName = oneLine(rawState.targetName);
        const stateHash = oneLine(rawState.hash);
        if (!targetName || !stateHash) continue;
        pluginStates[folder] = {
          targetName,
          version: oneLine(rawState.version) || undefined,
          hash: stateHash,
        };
      }
    }
    out.push({
      name,
      slug,
      dir,
      pluginsRoot,
      mode,
      scope,
      selectedFolders,
      ...(pluginStates ? { pluginStates } : {}),
      updatedAt: oneLine(raw.updatedAt),
    });
  }
  return out;
}

function saveRegisteredMarketplace(targetRoot: string, record: RegisteredMarketplace): string {
  const file = path.join(targetRoot, MARKETPLACES_REGISTRY_FILE);
  const existing = readRegisteredMarketplaces(targetRoot);
  const targetKey = normalizeKey(record.dir);
  const next = existing.filter((m) => !(normalizeKey(m.dir) === targetKey && m.mode === record.mode));
  next.push(record);
  next.sort((a, b) => a.name.localeCompare(b.name) || a.mode.localeCompare(b.mode));
  writeIfChanged(file, JSON.stringify({ version: 1, marketplaces: next }, null, 2) + '\n');
  return file;
}

/**
 * Makes a local Claude Code marketplace Dual-Use for GitHub Copilot in place:
 * - Writes .github/plugin/plugin.json beside .claude-plugin/plugin.json
 * - Converts Claude agents into com.github.copilot/agents/<slug>.agent.md (leaving Claude agents untouched)
 * - Converts Claude commands into com.github.copilot/commands/<slug>.prompt.md (leaving Claude commands untouched)
 * - Converts standard command hooks into com.github.copilot/hooks/hooks.json (never touching Claude JS mods)
 * - Shares skills and .mcp.json 1:1 live
 * - Writes .github/plugin/marketplace.json at the marketplace root
 * - Registers live in ~/.copilot/settings.json (global) or <ws>/.vscode/settings.json chat.pluginLocations (workspace)
 */
export function enableMarketplaceDualUse(inspection: MarketplaceInspection, options: DualUseOptions): DualUseReport {
  const selectedSet = options.selectedFolders
    ? new Set(options.selectedFolders)
    : new Set(inspection.plugins.filter((p) => p.usable).map((p) => p.folder));

  const results: DualUsePluginResult[] = [];
  const enabledPlugins: MarketplacePluginInfo[] = [];

  for (const plugin of inspection.plugins) {
    if (!plugin.usable) {
      results.push({
        plugin,
        status: 'skipped',
        filesWritten: [],
        notes: plugin.notes,
        reason: plugin.skipReason ?? 'Not usable in Copilot.',
      });
      continue;
    }
    if (!selectedSet.has(plugin.folder)) {
      results.push({ plugin, status: 'skipped', filesWritten: [], notes: plugin.notes, reason: 'Not selected.' });
      continue;
    }

    const filesWritten: string[] = [];
    const notes: string[] = [...plugin.notes];
    const hadManifest = plugin.hasCopilotManifest;

    try {
      // 1. .github/plugin/plugin.json
      const copilotManifestFile = path.join(plugin.dir, '.github', 'plugin', 'plugin.json');
      const manifest = buildCopilotDualUseManifest(plugin);
      if (writeIfChanged(copilotManifestFile, JSON.stringify(manifest, null, 2) + '\n')) {
        filesWritten.push('.github/plugin/plugin.json');
      }

      // 2. Claude agents/*.md -> com.github.copilot/agents/<slug>.agent.md
      const agentsDir = path.join(plugin.dir, 'agents');
      for (const rel of listMarkdownRecursive(agentsDir)) {
        const srcAgent = path.join(agentsDir, rel);
        const doc = parseMarkdown(readText(srcAgent));
        const rawName = oneLine(doc.data.name) || rel.replace(/\.agent\.md$/i, '').replace(/\.md$/i, '').replace(/\//g, '-');
        const slug = toAssetName(rawName);
        const targetAgent = path.join(plugin.dir, 'com.github.copilot', 'agents', `${slug}.agent.md`);
        const before = isFile(targetAgent) ? fs.readFileSync(targetAgent, 'utf8') : undefined;
        writeCopilotAgentFromClaude(srcAgent, targetAgent, slug);
        const after = fs.readFileSync(targetAgent, 'utf8');
        if (before !== after) filesWritten.push(`com.github.copilot/agents/${slug}.agent.md`);
      }

      // 3. Claude commands/*.md -> com.github.copilot/commands/<slug>.prompt.md
      const commandsDir = path.join(plugin.dir, 'commands');
      for (const rel of listMarkdownRecursive(commandsDir)) {
        const slug = toSkillSlug(rel.replace(/\.md$/i, '').replace(/\//g, '-'));
        const targetPrompt = path.join(plugin.dir, 'com.github.copilot', 'commands', `${slug}.prompt.md`);
        const before = isFile(targetPrompt) ? fs.readFileSync(targetPrompt, 'utf8') : undefined;
        writeCopilotPromptFromCommand(path.join(commandsDir, rel), targetPrompt, slug);
        const after = fs.readFileSync(targetPrompt, 'utf8');
        if (before !== after) filesWritten.push(`com.github.copilot/commands/${slug}.prompt.md`);
      }

      // 4. Standard command hooks -> com.github.copilot/hooks/hooks.json (never touches Claude mods)
      const claudeHooksFile = path.join(plugin.dir, 'hooks', 'hooks.json');
      if (isFile(claudeHooksFile)) {
        const parsed = parseClaudeHooks(readJsonc(claudeHooksFile), './');
        if (parsed.entries.length) {
          const targetHooks = path.join(plugin.dir, 'com.github.copilot', 'hooks', 'hooks.json');
          if (writeIfChanged(targetHooks, JSON.stringify(buildCopilotHooksJson(parsed.entries), null, 2) + '\n')) {
            filesWritten.push('com.github.copilot/hooks/hooks.json');
          }
        }
      }

      enabledPlugins.push(plugin);
      const status = !hadManifest ? 'enabled' : filesWritten.length ? 'updated' : 'unchanged';
      results.push({ plugin, status, filesWritten, notes });
    } catch (err) {
      results.push({ plugin, status: 'failed', filesWritten, notes, reason: String((err as Error)?.message ?? err) });
    }
  }

  const catalogWritten = writeDualUseCatalog(inspection, enabledPlugins);
  const regResult =
    options.scope === 'workspace' && options.workspacePath
      ? registerWorkspaceDualUse(options.workspacePath, enabledPlugins, inspection.plugins)
      : registerGlobalDualUse(options.targetRoot, inspection, enabledPlugins);

  const enabledFolders = enabledPlugins.map((p) => p.folder);
  const enabledSet = new Set(enabledFolders);
  const excludedFolders: string[] = [];
  if (isDir(inspection.pluginsRoot)) {
    for (const entry of fs.readdirSync(inspection.pluginsRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      if (!enabledSet.has(entry.name)) excludedFolders.push(entry.name);
    }
  }

  const registryPath = saveRegisteredMarketplace(options.targetRoot, {
    name: inspection.name,
    slug: inspection.slug,
    dir: inspection.dir,
    pluginsRoot: inspection.pluginsRoot,
    mode: 'dual-use',
    scope: options.scope,
    selectedFolders: enabledFolders.sort((a, b) => a.localeCompare(b)),
    updatedAt: new Date().toISOString(),
  });

  return {
    mode: 'dual-use',
    scope: options.scope,
    marketplaceName: inspection.name,
    marketplaceDir: inspection.dir,
    pluginsRoot: inspection.pluginsRoot,
    registrationFile: regResult.file,
    registryPath,
    results,
    excludedFolders,
    catalogWritten,
    registrationUpdated: regResult.updated,
  };
}

/**
 * Converts and syncs a local Claude Code marketplace into native Copilot plugins without modifying the Claude repo:
 * - Global scope: writes into ~/.copilot/installed-plugins/<marketplace>/<name>/ and registers in config.json + settings.json.
 * - Workspace scope: writes into <ws>/.github/plugins/<name>/.
 * - Tracks SHA-256 content hashes in .claude-marketplaces.json for incremental re-syncing.
 */
export function syncMarketplaceConvert(inspection: MarketplaceInspection, options: ConvertSyncOptions): ConvertSyncReport {
  const homeDir = options.homeDir ?? os.homedir();
  const force = options.force === true;
  const targetPluginsRoot =
    options.scope === 'workspace'
      ? path.join(options.targetRoot, 'plugins')
      : path.join(options.targetRoot, 'installed-plugins', inspection.slug);

  const existingRecord = readRegisteredMarketplaces(options.targetRoot).find(
    (m) => m.mode === 'convert' && normalizeKey(m.dir) === normalizeKey(inspection.dir),
  );
  const prevStates = existingRecord?.pluginStates ?? {};
  const selectedSet = options.selectedFolders
    ? new Set(options.selectedFolders)
    : new Set(inspection.plugins.filter((p) => p.convertible).map((p) => p.folder));

  const results: ConvertSyncPluginResult[] = [];
  const nextStates: Record<string, ConvertedPluginState> = {};
  const activeFolders: string[] = [];
  const activeMeta: { targetName: string; version?: string; targetDir: string }[] = [];

  for (const plugin of inspection.plugins) {
    const targetDir = path.join(targetPluginsRoot, plugin.targetName);
    if (!plugin.convertible) {
      results.push({
        plugin,
        status: 'skipped',
        targetDir,
        notes: plugin.notes,
        reason: plugin.skipReason ?? 'Not convertible to Copilot.',
      });
      continue;
    }
    if (!selectedSet.has(plugin.folder)) {
      results.push({ plugin, status: 'skipped', targetDir, notes: plugin.notes, reason: 'Not selected.' });
      continue;
    }

    const srcHash = pluginSourceHash(plugin.dir);
    const prev = prevStates[plugin.folder];
    const targetExists = isFile(path.join(targetDir, '.github', 'plugin', 'plugin.json'));

    if (!force && targetExists && prev && prev.hash === srcHash) {
      activeFolders.push(plugin.folder);
      activeMeta.push({ targetName: plugin.targetName, version: plugin.version, targetDir });
      nextStates[plugin.folder] = prev;
      results.push({ plugin, status: 'unchanged', targetDir, notes: [] });
      continue;
    }

    try {
      const writtenNotes = writeCopilotPluginFromClaude(
        {
          sourcePath: plugin.dir,
          targetPath: targetDir,
          targetName: plugin.targetName,
          version: plugin.version,
          workspacePath: options.workspacePath,
          notes: plugin.notes,
        },
        homeDir,
      );
      activeFolders.push(plugin.folder);
      activeMeta.push({ targetName: plugin.targetName, version: plugin.version, targetDir });
      nextStates[plugin.folder] = { targetName: plugin.targetName, version: plugin.version, hash: srcHash };
      results.push({
        plugin,
        status: targetExists ? 'updated' : 'converted',
        targetDir,
        notes: writtenNotes,
      });
    } catch (err) {
      if (prev) nextStates[plugin.folder] = prev;
      results.push({
        plugin,
        status: 'failed',
        targetDir,
        notes: plugin.notes,
        reason: String((err as Error)?.message ?? err),
      });
    }
  }

  if (options.scope === 'global') {
    registerGlobalConvertedPlugins(options.targetRoot, inspection.slug, activeMeta);
  }

  const currentFolders = new Set(inspection.plugins.map((p) => p.folder));
  const removedFolders = [...selectedSet].filter((f) => !currentFolders.has(f)).sort((a, b) => a.localeCompare(b));

  const registryPath = saveRegisteredMarketplace(options.targetRoot, {
    name: inspection.name,
    slug: inspection.slug,
    dir: inspection.dir,
    pluginsRoot: inspection.pluginsRoot,
    mode: 'convert',
    scope: options.scope,
    selectedFolders: activeFolders.sort((a, b) => a.localeCompare(b)),
    pluginStates: nextStates,
    updatedAt: new Date().toISOString(),
  });

  return {
    mode: 'convert',
    scope: options.scope,
    marketplaceName: inspection.name,
    marketplaceDir: inspection.dir,
    pluginsRoot: inspection.pluginsRoot,
    targetPluginsRoot,
    registryPath,
    results,
    removedFolders,
  };
}

/** Re-syncs every registered marketplace (Dual-Use and Convert & Sync) under <targetRoot>/.claude-marketplaces.json. */
export function syncRegisteredMarketplaces(
  targetRoot: string,
  homeDir = os.homedir(),
  workspacePath?: string,
): { reports: MarketplaceSyncReport[]; missing: RegisteredMarketplace[] } {
  const registered = readRegisteredMarketplaces(targetRoot);
  const reports: MarketplaceSyncReport[] = [];
  const missing: RegisteredMarketplace[] = [];

  for (const reg of registered) {
    if (!isDir(reg.dir)) {
      missing.push(reg);
      continue;
    }
    const inspection = inspectClaudeMarketplace(reg.dir, homeDir);
    if (reg.mode === 'convert') {
      reports.push(
        syncMarketplaceConvert(inspection, {
          scope: reg.scope,
          targetRoot,
          workspacePath,
          selectedFolders: reg.selectedFolders.length ? reg.selectedFolders : undefined,
          homeDir,
        }),
      );
    } else {
      reports.push(
        enableMarketplaceDualUse(inspection, {
          scope: reg.scope,
          targetRoot,
          workspacePath,
          selectedFolders: reg.selectedFolders.length ? reg.selectedFolders : undefined,
          homeDir,
        }),
      );
    }
  }

  return { reports, missing };
}

/** Formats a Convert & Sync report for an OutputChannel (never logging secrets). */
export function formatConvertSyncReport(report: ConvertSyncReport): string {
  const converted = report.results.filter((r) => r.status === 'converted');
  const updated = report.results.filter((r) => r.status === 'updated');
  const unchanged = report.results.filter((r) => r.status === 'unchanged');
  const skipped = report.results.filter((r) => r.status === 'skipped');
  const failed = report.results.filter((r) => r.status === 'failed');

  const lines: string[] = [];
  lines.push(`Claude Marketplace Convert & Sync: ${report.marketplaceName}`);
  lines.push(`Source: ${report.marketplaceDir} (unmodified)`);
  lines.push(`Target: ${report.targetPluginsRoot}`);
  lines.push(
    `Result: ${converted.length} converted, ${updated.length} updated, ${unchanged.length} unchanged, ${skipped.length} skipped, ${failed.length} failed`,
  );

  for (const r of [...converted, ...updated]) {
    lines.push(`  + [${r.status}] ${r.plugin.folder} (${summarizePluginContents(r.plugin.contents)}) -> ${r.targetDir}`);
    for (const note of r.notes) lines.push(`      note: ${note}`);
  }
  if (unchanged.length) {
    lines.push(`  = [unchanged] ${unchanged.length} plugin${unchanged.length === 1 ? '' : 's'} already up to date`);
  }
  if (report.removedFolders.length) {
    lines.push(`  ~ [removed from source] ${report.removedFolders.join(', ')}`);
  }
  for (const r of skipped) {
    lines.push(`  - [skipped] ${r.plugin.folder}: ${r.reason ?? ''}`);
  }
  for (const r of failed) {
    lines.push(`  ! [failed] ${r.plugin.folder}: ${r.reason ?? ''}`);
  }
  return lines.join('\n');
}

/** Formats a Dual-Use report for an OutputChannel (never logging secrets). */
export function formatDualUseReport(report: DualUseReport): string {
  const enabled = report.results.filter((r) => r.status === 'enabled');
  const updated = report.results.filter((r) => r.status === 'updated');
  const unchanged = report.results.filter((r) => r.status === 'unchanged');
  const skipped = report.results.filter((r) => r.status === 'skipped');
  const failed = report.results.filter((r) => r.status === 'failed');

  const lines: string[] = [];
  lines.push(`Claude Marketplace Dual-Use: ${report.marketplaceName}`);
  lines.push(`Marketplace: ${report.marketplaceDir}`);
  lines.push(`Registration: ${report.registrationFile} (${report.registrationUpdated ? 'updated' : 'unchanged'})`);
  lines.push(
    `Result: ${enabled.length} enabled, ${updated.length} updated, ${unchanged.length} unchanged, ${skipped.length} skipped, ${failed.length} failed`,
  );

  for (const r of [...enabled, ...updated]) {
    lines.push(`  + [${r.status}] ${r.plugin.folder} (${summarizePluginContents(r.plugin.contents)})`);
    if (r.filesWritten.length) lines.push(`      wrote: ${r.filesWritten.join(', ')}`);
    for (const note of r.notes) lines.push(`      note: ${note}`);
  }
  if (unchanged.length) {
    lines.push(`  = [unchanged] ${unchanged.length} plugin${unchanged.length === 1 ? '' : 's'} already up to date`);
  }
  if (report.excludedFolders.length) {
    lines.push(`  - [excluded] ${report.excludedFolders.join(', ')}`);
  }
  for (const r of skipped) {
    lines.push(`  - [skipped] ${r.plugin.folder}: ${r.reason ?? ''}`);
  }
  for (const r of failed) {
    lines.push(`  ! [failed] ${r.plugin.folder}: ${r.reason ?? ''}`);
  }
  return lines.join('\n');
}

export function formatMarketplaceReport(report: MarketplaceSyncReport): string {
  return report.mode === 'convert' ? formatConvertSyncReport(report) : formatDualUseReport(report);
}
