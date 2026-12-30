// Analyzes a Claude Code harness across open workspaces, Global (~/.claude, ~/.claude.json) and installed Marketplace
// plugins (~/.claude/plugins), and imports selected items into GitHub Copilot's native layout (.github/, .vscode/mcp.json,
// ~/.copilot/) without modifying any Claude source files. Zero vscode dependency.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { editJsonFile, isRecord, readJsonFile, type JsonEdit } from './json-edit';
import { copilotHome, currentEnv, type Env } from './paths';

export type ClaudeScopeKind = 'workspace' | 'global' | 'marketplace';

export type ClaudeItemKind = 'instructions' | 'rule' | 'skill' | 'command' | 'agent' | 'hook' | 'mcp' | 'plugin';

export interface ClaudeWorkspace {
  name: string;
  path: string;
}

export interface ClaudePluginContents {
  skills: string[];
  commands: string[];
  agents: string[];
  rules: string[];
  mcpServers: string[];
  hooksCount: number;
  hookModules: string[];
}

export type CopilotHookEvent = 'sessionStart' | 'preToolUse' | 'postToolUse' | 'agentStop';

export interface ConvertedCopilotHookEntry {
  event: CopilotHookEvent;
  matcher?: string;
  command: string;
  timeoutSec?: number;
}

export interface VsCodeMcpInput {
  id: string;
  type: 'promptString';
  description: string;
  password?: boolean;
}

export interface ClaudeItem {
  id: string;
  scope: ClaudeScopeKind;
  scopeLabel: string;
  workspacePath?: string;
  marketplace?: string;
  pluginKey?: string;
  pluginScope?: 'user' | 'project' | 'local';
  version?: string;
  enabled?: boolean;
  pluginContents?: ClaudePluginContents;

  kind: ClaudeItemKind;
  name: string;
  targetName: string;
  description: string;
  sourcePath: string;
  targetPath: string;
  existsInCopilot: boolean;
  importable: boolean;
  notes: string[];

  /** Converted MCP server config ready for .vscode/mcp.json or ~/.copilot/mcp-config.json (never logged in plain text). */
  mcpConfig?: Record<string, unknown>;
  /** VS Code promptString inputs required by a converted workspace MCP server. */
  mcpInputs?: VsCodeMcpInput[];
  /** Target servers key ('servers' for VS Code, 'mcpServers' for Copilot CLI). */
  mcpServersKey?: 'servers' | 'mcpServers';
  /** Converted Copilot hook entries ready for .github/hooks/*.json. */
  hookEntries?: ConvertedCopilotHookEntry[];
}

export interface ClaudeMarketplaceInfo {
  name: string;
  source: string;
  installLocation: string;
  installedCount: number;
  availableCount: number;
}

export interface SkippedClaudeItem {
  scope: ClaudeScopeKind;
  scopeLabel: string;
  kind: ClaudeItemKind;
  name: string;
  sourcePath: string;
  reason: string;
}

export interface ClaudeAnalysis {
  claudeDir: string;
  copilotDir: string;
  workspaces: ClaudeWorkspace[];
  marketplaces: ClaudeMarketplaceInfo[];
  items: ClaudeItem[];
  skipped: SkippedClaudeItem[];
}

export interface AnalyzeOptions {
  env?: Env;
  homeDir?: string;
  copilotDir?: string;
  workspaces?: ClaudeWorkspace[];
}

export interface ImportOptions {
  overwrite?: boolean;
}

export interface ImportItemResult {
  item: ClaudeItem;
  status: 'imported' | 'skipped' | 'failed';
  targetPath: string;
  reason?: string;
  notes: string[];
}

export interface ImportReport {
  imported: ImportItemResult[];
  skipped: ImportItemResult[];
  failed: ImportItemResult[];
}

export interface ParsedMarkdown {
  data: Record<string, unknown>;
  body: string;
  hasFrontmatter: boolean;
}

type JsonObject = Record<string, unknown>;

const IGNORED_PLUGIN_ENTRIES = new Set(['.git', '.claude-plugin', '.github', '.gitignore', 'tests', 'test', 'mods', 'node_modules', '.DS_Store']);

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

export function readText(file: string): string {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

function tryReadText(file: string): string | undefined {
  try {
    return readText(file);
  } catch {
    return undefined;
  }
}

export function readJsonc(file: string): JsonObject {
  if (!isFile(file)) return {};
  try {
    const parsed = parseJsonc(readText(file), [], { allowTrailingComma: true });
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function parseMarkdown(text: string): ParsedMarkdown {
  const clean = text.replace(/^\uFEFF/, '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(clean);
  if (!match) return { data: {}, body: clean, hasFrontmatter: false };
  const body = clean.slice(match[0].length);
  const block = match[1];
  if (!block.trim()) return { data: {}, body, hasFrontmatter: true };
  try {
    const parsed = parseYaml(block);
    if (isObject(parsed)) return { data: parsed, body, hasFrontmatter: true };
  } catch {
    // Fall back to empty metadata if YAML is malformed.
  }
  return { data: {}, body, hasFrontmatter: true };
}

export function serializeMarkdown(data: Record<string, unknown>, body: string): string {
  const keys = Object.keys(data).filter((k) => data[k] !== undefined);
  const trimmedBody = body.replace(/^\r?\n/, '');
  if (!keys.length) return trimmedBody.endsWith('\n') ? trimmedBody : `${trimmedBody}\n`;
  const cleanData: Record<string, unknown> = {};
  for (const k of keys) cleanData[k] = data[k];
  const yamlBlock = stringifyYaml(cleanData, { lineWidth: 0 }).trimEnd();
  const content = trimmedBody ? `---\n${yamlBlock}\n---\n\n${trimmedBody}` : `---\n${yamlBlock}\n---\n`;
  return content.endsWith('\n') ? content : `${content}\n`;
}

function normalizePath(p: string): string {
  const resolved = path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function samePath(a: string, b: string): boolean {
  return normalizePath(a) === normalizePath(b);
}

/** Lowercase hyphenated slug matching the Agent Skills spec: /^[a-z0-9]+(-[a-z0-9]+)*$/, max 64 chars. */
export function toSkillSlug(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return slug || 'skill';
}

/** Valid Copilot asset/plugin name: /^[a-z0-9][a-z0-9._-]*$/. */
export function toAssetName(raw: string): string {
  const name = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '');
  return name || 'item';
}

export const oneLine = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

export function firstParagraph(body: string): string {
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('```') || line.startsWith('---')) continue;
    return line.replace(/^[-*]\s+/, '').slice(0, 240);
  }
  return '';
}

export function listMarkdownRecursive(dir: string, rel = ''): string[] {
  const current = rel ? path.join(dir, rel) : dir;
  if (!isDir(current)) return [];
  const out: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(current, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listMarkdownRecursive(dir, nextRel));
    else if (entry.isFile() && /\.md$/i.test(entry.name)) out.push(nextRel);
  }
  return out;
}

export function listSkillDirs(dir: string): { folder: string; dir: string; file: string }[] {
  if (!isDir(dir)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: { folder: string; dir: string; file: string }[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    const skillFile = path.join(full, 'SKILL.md');
    if (isDir(full) && isFile(skillFile)) out.push({ folder: entry.name, dir: full, file: skillFile });
  }
  return out;
}

function expandBraces(pattern: string): string[] {
  const match = /\{([^{}]+)\}/.exec(pattern);
  if (!match) return [pattern];
  const prefix = pattern.slice(0, match.index);
  const suffix = pattern.slice(match.index + match[0].length);
  return match[1].split(',').flatMap((part) => expandBraces(`${prefix}${part.trim()}${suffix}`));
}

/** Converts a Claude rule `paths:` / `globs:` frontmatter value into GitHub Copilot's `applyTo` glob list. */
export function convertRuleGlobs(raw: unknown): string[] {
  const list: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') list.push(item.trim());
    }
  } else if (typeof raw === 'string') {
    for (const part of raw.split(',')) list.push(part.trim());
  }
  const out: string[] = [];
  for (const item of list) {
    if (!item) continue;
    for (const expanded of expandBraces(item)) {
      const clean = expanded.replace(/\\/g, '/').replace(/^\.\//, '');
      if (!clean) continue;
      if (!out.includes(clean)) out.push(clean);
    }
  }
  return out;
}

/** Maps a Claude Code agent tool list into GitHub Copilot custom agent tool names. */
export function mapClaudeAgentTools(raw: unknown): { tools?: string[]; dropped: string[] } {
  if (raw === undefined || raw === null) return { tools: undefined, dropped: [] };
  const input: string[] = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) if (typeof entry === 'string') input.push(entry.trim());
  } else if (typeof raw === 'string') {
    for (const entry of raw.split(',')) input.push(entry.trim());
  }
  if (!input.filter(Boolean).length) return { tools: undefined, dropped: [] };

  const mapped: string[] = [];
  const dropped: string[] = [];
  const add = (tool: string) => {
    if (!mapped.includes(tool)) mapped.push(tool);
  };

  for (const entry of input.filter(Boolean)) {
    const base = entry.split('(')[0].trim();
    if (base.startsWith('mcp__')) {
      const parts = base.split('__').filter(Boolean);
      if (parts.length >= 2) {
        add(`${parts[1]}/*`);
        continue;
      }
    }
    switch (base) {
      case 'Read':
      case 'read_file':
      case 'read':
        add('read');
        break;
      case 'Glob':
      case 'Grep':
      case 'LS':
      case 'search':
        add('search');
        break;
      case 'Edit':
      case 'MultiEdit':
      case 'NotebookEdit':
      case 'Write':
      case 'edit_file':
      case 'write_file':
      case 'edit':
        add('edit');
        break;
      case 'Bash':
      case 'PowerShell':
      case 'run_command':
      case 'execute':
        add('execute');
        break;
      case 'WebSearch':
      case 'WebFetch':
      case 'search_web':
      case 'web':
        add('web');
        break;
      case 'Task':
      case 'Agent':
      case 'Subagent':
      case 'agent':
        add('agent');
        break;
      case 'TodoWrite':
      case 'TodoRead':
      case 'todo':
        add('todo');
        break;
      default:
        dropped.push(entry);
        break;
    }
  }
  return { tools: mapped.length ? mapped : ['read'], dropped };
}

function mapHookMatcher(matcher: string): string {
  const trimmed = matcher.trim();
  if (!trimmed || trimmed === '*') return '*';
  const parts = trimmed
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);
  const mapped: string[] = [];
  const add = (v: string) => {
    if (!mapped.includes(v)) mapped.push(v);
  };
  for (const part of parts) {
    switch (part) {
      case 'Bash':
      case 'PowerShell':
        add('run_in_terminal');
        break;
      case 'Read':
      case 'Glob':
      case 'Grep':
        add('read_file');
        break;
      case 'Edit':
      case 'MultiEdit':
        add('replace_string_in_file');
        break;
      case 'Write':
        add('create_file');
        break;
      case 'WebSearch':
      case 'WebFetch':
        add('fetch_webpage');
        break;
      default:
        add(part);
        break;
    }
  }
  return mapped.join('|');
}

const HOOK_EVENT_MAP: Record<string, CopilotHookEvent> = {
  SessionStart: 'sessionStart',
  'session.start': 'sessionStart',
  sessionStart: 'sessionStart',
  PreToolUse: 'preToolUse',
  'tool.call': 'preToolUse',
  preToolUse: 'preToolUse',
  PostToolUse: 'postToolUse',
  postToolUse: 'postToolUse',
  Stop: 'agentStop',
  'classic.Stop': 'agentStop',
  agentStop: 'agentStop',
};

function quoteArg(arg: string): string {
  return /\s/.test(arg) && !/^["'].*["']$/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

function formatHookCommand(handler: JsonObject, pluginRootReplacement?: string): string | undefined {
  if (typeof handler.type === 'string' && handler.type !== 'command') return undefined;
  const cmd =
    typeof handler.command === 'string'
      ? handler.command.trim()
      : typeof handler.bash === 'string'
        ? handler.bash.trim()
        : typeof handler.powershell === 'string'
          ? handler.powershell.trim()
          : '';
  if (!cmd) return undefined;
  const replaceRoot = (text: string) =>
    pluginRootReplacement !== undefined ? text.replace(/\$\{CLAUDE_PLUGIN_ROOT\}[\\/]?/g, pluginRootReplacement) : text;
  const args = Array.isArray(handler.args)
    ? handler.args.filter((a): a is string => typeof a === 'string').map((a) => quoteArg(replaceRoot(a)))
    : [];
  const head = replaceRoot(cmd);
  return args.length ? `${head} ${args.join(' ')}` : head;
}

/** Parses Claude Code hooks (`settings.json`'s `hooks` or a plugin's `hooks/hooks.json`) into Copilot hook entries. */
export function parseClaudeHooks(
  raw: unknown,
  pluginRootReplacement?: string,
): { entries: ConvertedCopilotHookEntry[]; modules: string[]; skippedEvents: string[]; skippedHandlers: number } {
  const entries: ConvertedCopilotHookEntry[] = [];
  const modules: string[] = [];
  const skippedEvents: string[] = [];
  let skippedHandlers = 0;
  if (!isObject(raw)) return { entries, modules, skippedEvents, skippedHandlers };

  if (Array.isArray(raw.modules)) {
    for (const mod of raw.modules) if (typeof mod === 'string' && mod.trim()) modules.push(mod.trim());
  }

  const map = isObject(raw.hooks) ? raw.hooks : raw;
  for (const [eventName, eventEntries] of Object.entries(map)) {
    if (eventName === 'modules' || eventName === 'description' || eventName === 'version' || !Array.isArray(eventEntries)) continue;
    const targetEvent = HOOK_EVENT_MAP[eventName];
    if (!targetEvent) {
      if (!skippedEvents.includes(eventName)) skippedEvents.push(eventName);
      continue;
    }
    for (const item of eventEntries) {
      if (!isObject(item)) continue;
      if (Array.isArray(item.hooks)) {
        const matcher = typeof item.matcher === 'string' ? mapHookMatcher(item.matcher) : undefined;
        for (const handler of item.hooks) {
          if (!isObject(handler)) continue;
          const command = formatHookCommand(handler, pluginRootReplacement);
          if (!command) {
            skippedHandlers++;
            continue;
          }
          const timeoutSec =
            typeof handler.timeoutSec === 'number'
              ? handler.timeoutSec
              : typeof handler.timeout === 'number'
                ? handler.timeout
                : undefined;
          entries.push({
            event: targetEvent,
            matcher: targetEvent === 'preToolUse' || targetEvent === 'postToolUse' ? matcher : undefined,
            command,
            timeoutSec,
          });
        }
      } else {
        const command = formatHookCommand(item, pluginRootReplacement);
        if (!command) {
          skippedHandlers++;
          continue;
        }
        const matcher = typeof item.matcher === 'string' ? mapHookMatcher(item.matcher) : undefined;
        const timeoutSec =
          typeof item.timeoutSec === 'number' ? item.timeoutSec : typeof item.timeout === 'number' ? item.timeout : undefined;
        entries.push({
          event: targetEvent,
          matcher: targetEvent === 'preToolUse' || targetEvent === 'postToolUse' ? matcher : undefined,
          command,
          timeoutSec,
        });
      }
    }
  }
  return { entries, modules, skippedEvents, skippedHandlers };
}

/** Builds a GitHub Copilot hooks JSON document (`{ version: 1, hooks: { ... } }`). */
export function buildCopilotHooksJson(entries: ConvertedCopilotHookEntry[]): Record<string, unknown> {
  const hooks: Record<string, Record<string, unknown>[]> = {};
  for (const e of entries) {
    const bucket = hooks[e.event] ?? [];
    const entry: Record<string, unknown> = {
      type: 'command',
      bash: e.command,
      powershell: e.command,
    };
    if (e.matcher && e.matcher !== '*') entry.matcher = e.matcher;
    if (e.timeoutSec !== undefined) entry.timeoutSec = e.timeoutSec;
    bucket.push(entry);
    hooks[e.event] = bucket;
  }
  return { version: 1, hooks };
}

function readableTitle(varName: string): string {
  return varName
    .split(/[_-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function toInputId(varName: string): string {
  return varName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'secret';
}

function looksSecret(varName: string): boolean {
  return /(?:KEY|TOKEN|SECRET|PASS|PWD|AUTH|CREDENTIAL)/i.test(varName);
}

function rewriteVsCodeInputs(value: string, inputs: Map<string, VsCodeMcpInput>): string {
  const register = (varName: string, def?: string): string => {
    const id = toInputId(varName);
    if (!inputs.has(id)) {
      inputs.set(id, {
        id,
        type: 'promptString',
        description: def ? `${readableTitle(varName)} (default: ${def})` : readableTitle(varName),
        ...(looksSecret(varName) ? { password: true } : {}),
      });
    }
    return `\${input:${id}}`;
  };
  let out = value.replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => register(name));
  out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*):-([^}]*)\}/g, (_, name: string, def: string) => register(name, def));
  out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => {
    if (name === 'workspaceFolder' || name === 'CLAUDE_PLUGIN_ROOT') return `\${${name}}`;
    return register(name);
  });
  return out;
}

export type CopilotMcpShape = 'vscode-workspace' | 'cli-user' | 'plugin';

/** Converts one Claude MCP server definition into VS Code `.vscode/mcp.json`, Copilot CLI `mcp-config.json`, or plugin `.mcp.json` schema. */
export function convertMcpServerForCopilot(
  raw: unknown,
  opts: { shape: CopilotMcpShape; homeDir: string; workspacePath?: string; pluginRoot?: string },
): { server?: Record<string, unknown>; inputs: VsCodeMcpInput[]; importable: boolean; summary: string; notes: string[] } {
  if (!isObject(raw)) return { inputs: [], importable: false, summary: '', notes: ['Invalid MCP server definition.'] };
  const notes: string[] = [];
  const rawType = typeof raw.type === 'string' ? raw.type.toLowerCase() : undefined;
  const rawUrl =
    typeof raw.url === 'string' ? raw.url.trim() : typeof raw.serverUrl === 'string' ? raw.serverUrl.trim() : undefined;

  if (raw.headersHelper !== undefined) notes.push('Dropped Claude-only headersHelper.');

  const resolveTokens = (text: string): string => {
    let next = text;
    if (opts.pluginRoot) next = next.replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, opts.pluginRoot);
    if (opts.workspacePath && opts.shape !== 'vscode-workspace') {
      next = next.replace(/\$\{workspaceFolder\}/g, opts.workspacePath);
    }
    return next;
  };

  const inputs = new Map<string, VsCodeMcpInput>();
  const transformStr = (text: string): string => {
    const resolved = resolveTokens(text);
    return opts.shape === 'vscode-workspace' ? rewriteVsCodeInputs(resolved, inputs) : resolved;
  };

  const out: Record<string, unknown> = {};
  let summary = '';

  if (typeof raw.command === 'string' && raw.command.trim()) {
    out.type = opts.shape === 'vscode-workspace' ? 'stdio' : 'local';
    out.command = transformStr(raw.command.trim());
    const args = Array.isArray(raw.args) ? raw.args.filter((a): a is string => typeof a === 'string').map(transformStr) : [];
    if (args.length) out.args = args;
    summary = [out.command, ...args].join(' ');
    if (typeof raw.cwd === 'string' && raw.cwd.trim()) {
      let cwd = resolveTokens(raw.cwd.trim())
        .replace(/^\$HOME(?=[\\/]|$)/, opts.homeDir)
        .replace(/^~(?=[\\/]|$)/, opts.homeDir);
      if (!path.isAbsolute(cwd) && opts.workspacePath && opts.shape !== 'vscode-workspace') {
        cwd = path.resolve(opts.workspacePath, cwd);
      }
      out.cwd = cwd;
    }
    if (isObject(raw.env)) {
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw.env)) {
        if (typeof v !== 'string') continue;
        env[k] = transformStr(v);
      }
      if (Object.keys(env).length) out.env = env;
    }
    if (opts.shape !== 'vscode-workspace') out.tools = ['*'];
  } else if (rawUrl) {
    out.type = rawType === 'sse' || /\/sse\/?$/i.test(rawUrl) ? 'sse' : 'http';
    out.url = transformStr(rawUrl);
    summary = rawUrl.split('?')[0];
    if (isObject(raw.headers)) {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw.headers)) {
        if (typeof v !== 'string') continue;
        headers[k] = transformStr(v);
      }
      if (Object.keys(headers).length) out.headers = headers;
    }
    if (opts.shape !== 'vscode-workspace') out.tools = ['*'];
  } else {
    return { inputs: [], importable: false, summary: '', notes: ['MCP server has neither command nor url.'] };
  }

  if (inputs.size) {
    notes.push(`Adds VS Code input prompt(s): ${[...inputs.keys()].join(', ')}.`);
  }

  return { server: out, inputs: [...inputs.values()], importable: true, summary, notes };
}

function existingMcpNames(file: string, key: 'servers' | 'mcpServers'): Set<string> {
  const doc = readJsonc(file);
  const servers = isObject(doc[key]) ? doc[key] : {};
  return new Set(Object.keys(servers));
}

function existingCopilotPlugin(dir: string): boolean {
  return (
    isFile(path.join(dir, '.github', 'plugin', 'plugin.json')) ||
    isFile(path.join(dir, '.claude-plugin', 'plugin.json')) ||
    isFile(path.join(dir, 'plugin.json'))
  );
}

export function readMcpServersFromPlugin(dir: string, manifest: JsonObject): Record<string, unknown> {
  const fromFile = readJsonc(path.join(dir, '.mcp.json'));
  const fileServers = isObject(fromFile.mcpServers) ? fromFile.mcpServers : {};
  const manifestServers = isObject(manifest.mcpServers) ? manifest.mcpServers : {};
  return { ...manifestServers, ...fileServers };
}

export function inspectPluginDir(
  dir: string,
  targetDir: string,
  homeDir: string,
): {
  manifest: JsonObject;
  contents: ClaudePluginContents;
  notes: string[];
} {
  const manifestPath = [
    path.join(dir, '.claude-plugin', 'plugin.json'),
    path.join(dir, '.github', 'plugin', 'plugin.json'),
    path.join(dir, 'plugin.json'),
  ].find(isFile);
  const manifest = manifestPath ? readJsonc(manifestPath) : {};

  const skills = listSkillDirs(path.join(dir, 'skills')).map((s) => s.folder);
  const commands = listMarkdownRecursive(path.join(dir, 'commands')).map((rel) =>
    toSkillSlug(rel.replace(/\.md$/i, '').replace(/\//g, '-')),
  );
  const agents = listMarkdownRecursive(path.join(dir, 'agents')).map((rel) =>
    rel.replace(/\.agent\.md$/i, '').replace(/\.md$/i, '').replace(/\//g, '-'),
  );
  const rules = listMarkdownRecursive(path.join(dir, 'rules')).map((rel) => rel.replace(/\.md$/i, '').replace(/\//g, '-'));

  const notes: string[] = [];
  const mcpServers: string[] = [];
  const mcpRaw = readMcpServersFromPlugin(dir, manifest);
  for (const [name, cfg] of Object.entries(mcpRaw)) {
    mcpServers.push(name);
    const conv = convertMcpServerForCopilot(cfg, { shape: 'plugin', homeDir, pluginRoot: targetDir });
    if (!conv.importable) notes.push(`MCP "${name}": ${conv.notes[0]}`);
    else for (const n of conv.notes) notes.push(`MCP "${name}": ${n}`);
  }

  let hooksCount = 0;
  let hookModules: string[] = [];
  const hooksFile = [path.join(dir, 'hooks', 'hooks.json'), path.join(dir, 'hooks.json')].find(isFile);
  if (hooksFile) {
    const parsed = parseClaudeHooks(readJsonc(hooksFile), './');
    hooksCount = parsed.entries.length;
    hookModules = parsed.modules;
    if (hookModules.length) notes.push(`Skipped ${hookModules.length} Claude JS hook module(s) (not supported in Copilot).`);
    if (parsed.skippedEvents.length) notes.push(`Skipped unsupported hook event(s): ${parsed.skippedEvents.join(', ')}.`);
  }

  return {
    manifest,
    contents: { skills, commands, agents, rules, mcpServers, hooksCount, hookModules },
    notes,
  };
}

export function summarizePluginContents(contents: ClaudePluginContents): string {
  const parts: string[] = [];
  if (contents.skills.length) parts.push(`${contents.skills.length} skill${contents.skills.length === 1 ? '' : 's'}`);
  if (contents.commands.length) parts.push(`${contents.commands.length} command${contents.commands.length === 1 ? '' : 's'}`);
  if (contents.agents.length) parts.push(`${contents.agents.length} agent${contents.agents.length === 1 ? '' : 's'}`);
  if (contents.rules.length) parts.push(`${contents.rules.length} rule${contents.rules.length === 1 ? '' : 's'}`);
  if (contents.mcpServers.length) parts.push(`${contents.mcpServers.length} MCP`);
  if (contents.hooksCount) parts.push(`${contents.hooksCount} hook${contents.hooksCount === 1 ? '' : 's'}`);
  return parts.join(', ');
}

function readEnabledPluginsMap(file: string): Record<string, boolean> {
  const doc = readJsonc(file);
  const raw = doc.enabledPlugins;
  if (!isObject(raw)) return {};
  const out: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'boolean') out[k] = v;
  return out;
}

/** Scans and analyzes the Claude Code harness across open workspaces, Global (~/.claude, ~/.claude.json) and Marketplace plugins. */
export function analyzeClaudeHarness(options: AnalyzeOptions = {}): ClaudeAnalysis {
  const env = options.env ?? currentEnv();
  const homeDir = options.homeDir ?? env.home ?? os.homedir();
  const claudeDir = path.join(homeDir, '.claude');
  const claudeJsonFile = path.join(homeDir, '.claude.json');
  const copilotDir = options.copilotDir ?? copilotHome({ ...env, home: homeDir });
  const workspaces = options.workspaces ?? [];

  const items: ClaudeItem[] = [];
  const skipped: SkippedClaudeItem[] = [];
  const claudeJson = readJsonc(claudeJsonFile);

  const scanClaudeDir = (params: {
    scope: 'workspace' | 'global';
    scopeLabel: string;
    claudeRoot: string;
    instructionsDir: string;
    skillsDir: string;
    commandsTargetDir: string;
    commandsAsPrompts: boolean;
    agentsDir: string;
    hooksTargetFile: string;
    workspacePath?: string;
  }) => {
    const {
      scope,
      scopeLabel,
      claudeRoot,
      instructionsDir,
      skillsDir,
      commandsTargetDir,
      commandsAsPrompts,
      agentsDir,
      hooksTargetFile,
      workspacePath,
    } = params;

    // 1. Rules -> *.instructions.md
    const rulesDir = path.join(claudeRoot, 'rules');
    for (const rel of listMarkdownRecursive(rulesDir)) {
      const sourcePath = path.join(rulesDir, rel);
      const rawName = rel.replace(/\.md$/i, '').replace(/\//g, '-');
      const targetName = toAssetName(rawName);
      const targetPath = path.join(instructionsDir, `${targetName}.instructions.md`);
      const text = tryReadText(sourcePath);
      if (text === undefined) continue;
      const doc = parseMarkdown(text);
      const globs = convertRuleGlobs(doc.data.paths ?? doc.data.globs);
      items.push({
        id: `${scope}|${scopeLabel}|rule:${targetName}`,
        scope,
        scopeLabel,
        workspacePath,
        kind: 'rule',
        name: rawName,
        targetName,
        description: oneLine(doc.data.description) || (globs.length ? `applyTo: ${globs.join(', ')}` : 'applyTo: **'),
        sourcePath,
        targetPath,
        existsInCopilot: isFile(targetPath),
        importable: true,
        notes: [],
      });
    }

    // 2. Skills -> skills/<slug>/SKILL.md
    const srcSkillsDir = path.join(claudeRoot, 'skills');
    for (const skill of listSkillDirs(srcSkillsDir)) {
      const targetName = toSkillSlug(skill.folder);
      const targetPath = path.join(skillsDir, targetName);
      const skillText = tryReadText(skill.file);
      if (skillText === undefined) continue;
      const doc = parseMarkdown(skillText);
      const notes: string[] = [];
      if (targetName !== skill.folder) notes.push(`Folder renamed to "${targetName}" to match Agent Skills spec.`);
      if (!oneLine(doc.data.description)) notes.push('Missing description in frontmatter; will derive from body.');
      items.push({
        id: `${scope}|${scopeLabel}|skill:${targetName}`,
        scope,
        scopeLabel,
        workspacePath,
        kind: 'skill',
        name: skill.folder,
        targetName,
        description: oneLine(doc.data.description) || firstParagraph(doc.body),
        sourcePath: skill.dir,
        targetPath,
        existsInCopilot: isFile(path.join(targetPath, 'SKILL.md')),
        importable: true,
        notes,
      });
    }

    // 3. Commands -> .github/prompts/<slug>.prompt.md (workspace) or ~/.copilot/skills/<slug>/SKILL.md (global)
    const commandsDir = path.join(claudeRoot, 'commands');
    for (const rel of listMarkdownRecursive(commandsDir)) {
      const sourcePath = path.join(commandsDir, rel);
      const rawName = rel.replace(/\.md$/i, '').replace(/\//g, '-');
      const targetName = toSkillSlug(rawName);
      const targetPath = commandsAsPrompts
        ? path.join(commandsTargetDir, `${targetName}.prompt.md`)
        : path.join(commandsTargetDir, targetName);
      const cmdText = tryReadText(sourcePath);
      if (cmdText === undefined) continue;
      const doc = parseMarkdown(cmdText);
      const notes: string[] = [
        commandsAsPrompts
          ? 'Converted from Claude slash command to Copilot prompt file (.prompt.md).'
          : 'Converted from Claude slash command to Copilot global skill (SKILL.md).',
      ];
      items.push({
        id: `${scope}|${scopeLabel}|command:${targetName}`,
        scope,
        scopeLabel,
        workspacePath,
        kind: 'command',
        name: rawName,
        targetName,
        description: oneLine(doc.data.description) || firstParagraph(doc.body),
        sourcePath,
        targetPath,
        existsInCopilot: commandsAsPrompts ? isFile(targetPath) : isFile(path.join(targetPath, 'SKILL.md')),
        importable: true,
        notes,
      });
    }

    // 4. Agents -> *.agent.md
    const srcAgentsDir = path.join(claudeRoot, 'agents');
    for (const rel of listMarkdownRecursive(srcAgentsDir)) {
      const sourcePath = path.join(srcAgentsDir, rel);
      const agentText = tryReadText(sourcePath);
      if (agentText === undefined) continue;
      const doc = parseMarkdown(agentText);
      const rawName = oneLine(doc.data.name) || rel.replace(/\.md$/i, '').replace(/\//g, '-');
      const targetName = toAssetName(rawName);
      const { dropped } = mapClaudeAgentTools(doc.data.tools);
      const notes: string[] = [];
      if (dropped.length) notes.push(`Dropped unmapped Claude tool(s): ${dropped.join(', ')}.`);
      const targetPath = path.join(agentsDir, `${targetName}.agent.md`);
      items.push({
        id: `${scope}|${scopeLabel}|agent:${targetName}`,
        scope,
        scopeLabel,
        workspacePath,
        kind: 'agent',
        name: rawName,
        targetName,
        description: oneLine(doc.data.description) || firstParagraph(doc.body),
        sourcePath,
        targetPath,
        existsInCopilot: isFile(targetPath),
        importable: true,
        notes,
      });
    }

    // 5. Hooks from settings.json and settings.local.json
    const hookFiles = [path.join(claudeRoot, 'settings.json'), path.join(claudeRoot, 'settings.local.json')].filter(isFile);
    const allHookEntries: ConvertedCopilotHookEntry[] = [];
    const hookNotes: string[] = [];
    const hookSources: string[] = [];
    for (const hf of hookFiles) {
      const settings = readJsonc(hf);
      if (!isObject(settings.hooks)) continue;
      hookSources.push(hf);
      const parsed = parseClaudeHooks(settings.hooks);
      allHookEntries.push(...parsed.entries);
      if (parsed.modules.length) hookNotes.push(`Skipped ${parsed.modules.length} Claude JS hook module(s).`);
      if (parsed.skippedEvents.length) hookNotes.push(`Skipped unsupported event(s): ${parsed.skippedEvents.join(', ')}.`);
      if (parsed.skippedHandlers) hookNotes.push(`Skipped ${parsed.skippedHandlers} non-command hook handler(s).`);
    }
    if (allHookEntries.length) {
      const hookName = scope === 'workspace' ? 'claude-workspace-hooks' : 'claude-global-hooks';
      items.push({
        id: `${scope}|${scopeLabel}|hook:${hookName}`,
        scope,
        scopeLabel,
        workspacePath,
        kind: 'hook',
        name: `${hookName} (${allHookEntries.length})`,
        targetName: hookName,
        description: `${allHookEntries.length} command hook${allHookEntries.length === 1 ? '' : 's'}`,
        sourcePath: hookSources[0],
        targetPath: hooksTargetFile,
        existsInCopilot: isFile(hooksTargetFile),
        importable: true,
        notes: hookNotes,
        hookEntries: allHookEntries,
      });
    } else if (hookSources.length && hookNotes.length) {
      skipped.push({
        scope,
        scopeLabel,
        kind: 'hook',
        name: scope === 'workspace' ? 'claude-workspace-hooks' : 'claude-global-hooks',
        sourcePath: hookSources[0],
        reason: hookNotes.join(' '),
      });
    }
  };

  // === 1. WORKSPACE SCOPES ===
  for (const ws of workspaces) {
    const scopeLabel = `Workspace (${ws.name})`;
    const wsClaudeRoot = path.join(ws.path, '.claude');
    const wsGithubRoot = path.join(ws.path, '.github');
    const wsMcpTarget = path.join(ws.path, '.vscode', 'mcp.json');
    const existingWsMcp = existingMcpNames(wsMcpTarget, 'servers');

    const wsInstructions: { source: string; name: string; targetName: string; targetPath: string }[] = [
      {
        source: path.join(ws.path, 'CLAUDE.md'),
        name: 'CLAUDE.md',
        targetName: 'copilot-instructions.md',
        targetPath: path.join(wsGithubRoot, 'copilot-instructions.md'),
      },
      {
        source: path.join(wsClaudeRoot, 'CLAUDE.md'),
        name: '.claude/CLAUDE.md',
        targetName: 'claude-project',
        targetPath: path.join(wsGithubRoot, 'instructions', 'claude-project.instructions.md'),
      },
      {
        source: path.join(ws.path, 'CLAUDE.local.md'),
        name: 'CLAUDE.local.md',
        targetName: 'claude-local',
        targetPath: path.join(wsGithubRoot, 'instructions', 'claude-local.instructions.md'),
      },
    ];
    for (const inst of wsInstructions) {
      if (!isFile(inst.source)) continue;
      const text = tryReadText(inst.source);
      if (text === undefined) continue;
      items.push({
        id: `workspace|${scopeLabel}|instructions:${inst.targetName}`,
        scope: 'workspace',
        scopeLabel,
        workspacePath: ws.path,
        kind: 'instructions',
        name: inst.name,
        targetName: inst.targetName,
        description: firstParagraph(text) || 'Workspace Claude instructions',
        sourcePath: inst.source,
        targetPath: inst.targetPath,
        existsInCopilot: isFile(inst.targetPath),
        importable: true,
        notes: [],
      });
    }

    scanClaudeDir({
      scope: 'workspace',
      scopeLabel,
      claudeRoot: wsClaudeRoot,
      instructionsDir: path.join(wsGithubRoot, 'instructions'),
      skillsDir: path.join(wsGithubRoot, 'skills'),
      commandsTargetDir: path.join(wsGithubRoot, 'prompts'),
      commandsAsPrompts: true,
      agentsDir: path.join(wsGithubRoot, 'agents'),
      hooksTargetFile: path.join(wsGithubRoot, 'hooks', 'claude-hooks.json'),
      workspacePath: ws.path,
    });

    // Workspace MCP servers: <ws>/.mcp.json + ~/.claude.json projects[<ws>].mcpServers -> .vscode/mcp.json
    const wsMcpSources: { source: string; servers: Record<string, unknown> }[] = [];
    const dotMcp = path.join(ws.path, '.mcp.json');
    if (isFile(dotMcp)) {
      const doc = readJsonc(dotMcp);
      if (isObject(doc.mcpServers)) wsMcpSources.push({ source: dotMcp, servers: doc.mcpServers });
    }
    if (isObject(claudeJson.projects)) {
      for (const [projPath, projCfg] of Object.entries(claudeJson.projects)) {
        if (!samePath(projPath, ws.path) || !isObject(projCfg) || !isObject(projCfg.mcpServers)) continue;
        wsMcpSources.push({ source: claudeJsonFile, servers: projCfg.mcpServers });
      }
    }
    const seenWsMcp = new Set<string>();
    for (const src of wsMcpSources) {
      for (const [name, cfg] of Object.entries(src.servers)) {
        if (seenWsMcp.has(name)) continue;
        seenWsMcp.add(name);
        const conv = convertMcpServerForCopilot(cfg, { shape: 'vscode-workspace', homeDir, workspacePath: ws.path });
        if (!conv.importable) {
          skipped.push({ scope: 'workspace', scopeLabel, kind: 'mcp', name, sourcePath: src.source, reason: conv.notes.join(' ') });
          continue;
        }
        items.push({
          id: `workspace|${scopeLabel}|mcp:${name}`,
          scope: 'workspace',
          scopeLabel,
          workspacePath: ws.path,
          kind: 'mcp',
          name,
          targetName: name,
          description: conv.summary,
          sourcePath: src.source,
          targetPath: wsMcpTarget,
          existsInCopilot: existingWsMcp.has(name),
          importable: true,
          notes: conv.notes,
          mcpConfig: conv.server,
          mcpInputs: conv.inputs,
          mcpServersKey: 'servers',
        });
      }
    }

    // Repo-local Claude plugins -> .github/plugins/<name>
    const repoPluginDirs: { dir: string; fallbackName: string }[] = [];
    if (isFile(path.join(ws.path, '.claude-plugin', 'plugin.json'))) {
      repoPluginDirs.push({ dir: ws.path, fallbackName: ws.name });
    }
    const repoPluginsDir = path.join(ws.path, 'plugins');
    if (isDir(repoPluginsDir)) {
      for (const entry of fs.readdirSync(repoPluginsDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        const pDir = path.join(repoPluginsDir, entry.name);
        if (isFile(path.join(pDir, '.claude-plugin', 'plugin.json'))) repoPluginDirs.push({ dir: pDir, fallbackName: entry.name });
      }
    }
    for (const { dir: pDir, fallbackName } of repoPluginDirs) {
      const targetName = toAssetName(fallbackName);
      const targetPath = path.join(wsGithubRoot, 'plugins', targetName);
      const { manifest, contents, notes } = inspectPluginDir(pDir, targetPath, homeDir);
      items.push({
        id: `workspace|${scopeLabel}|plugin:${targetName}`,
        scope: 'workspace',
        scopeLabel,
        workspacePath: ws.path,
        kind: 'plugin',
        name: oneLine(manifest.name) || fallbackName,
        targetName,
        version: oneLine(manifest.version) || undefined,
        description: oneLine(manifest.description) || summarizePluginContents(contents),
        sourcePath: pDir,
        targetPath,
        existsInCopilot: existingCopilotPlugin(targetPath),
        importable: true,
        pluginContents: contents,
        notes,
      });
    }
  }

  // === 2. GLOBAL (USER) SCOPE ===
  const globalLabel = 'Global (~/.claude)';
  const globalMcpTarget = path.join(copilotDir, 'mcp-config.json');
  const existingGlobalMcp = existingMcpNames(globalMcpTarget, 'mcpServers');

  const globalClaudeMd = path.join(claudeDir, 'CLAUDE.md');
  if (isFile(globalClaudeMd)) {
    const text = tryReadText(globalClaudeMd);
    if (text !== undefined) {
      const targetPath = path.join(copilotDir, 'copilot-instructions.md');
      items.push({
        id: `global|${globalLabel}|instructions:copilot-instructions.md`,
        scope: 'global',
        scopeLabel: globalLabel,
        kind: 'instructions',
        name: 'CLAUDE.md',
        targetName: 'copilot-instructions.md',
        description: firstParagraph(text) || 'Global Claude instructions',
        sourcePath: globalClaudeMd,
        targetPath,
        existsInCopilot: isFile(targetPath),
        importable: true,
        notes: [],
      });
    }
  }

  scanClaudeDir({
    scope: 'global',
    scopeLabel: globalLabel,
    claudeRoot: claudeDir,
    instructionsDir: path.join(copilotDir, 'instructions'),
    skillsDir: path.join(copilotDir, 'skills'),
    commandsTargetDir: path.join(copilotDir, 'skills'),
    commandsAsPrompts: false,
    agentsDir: path.join(copilotDir, 'agents'),
    hooksTargetFile: path.join(copilotDir, 'hooks', 'claude-hooks.json'),
  });

  if (isObject(claudeJson.mcpServers)) {
    for (const [name, cfg] of Object.entries(claudeJson.mcpServers)) {
      const conv = convertMcpServerForCopilot(cfg, { shape: 'cli-user', homeDir });
      if (!conv.importable) {
        skipped.push({ scope: 'global', scopeLabel: globalLabel, kind: 'mcp', name, sourcePath: claudeJsonFile, reason: conv.notes.join(' ') });
        continue;
      }
      items.push({
        id: `global|${globalLabel}|mcp:${name}`,
        scope: 'global',
        scopeLabel: globalLabel,
        kind: 'mcp',
        name,
        targetName: name,
        description: conv.summary,
        sourcePath: claudeJsonFile,
        targetPath: globalMcpTarget,
        existsInCopilot: existingGlobalMcp.has(name),
        importable: true,
        notes: conv.notes,
        mcpConfig: conv.server,
        mcpServersKey: 'mcpServers',
      });
    }
  }

  // === 3. MARKETPLACE / INSTALLED PLUGINS SCOPE ===
  const pluginsRoot = path.join(claudeDir, 'plugins');
  const knownMarketplacesDoc = readJsonc(path.join(pluginsRoot, 'known_marketplaces.json'));
  const installedPluginsDoc = readJsonc(path.join(pluginsRoot, 'installed_plugins.json'));
  const globalEnabled = {
    ...readEnabledPluginsMap(path.join(claudeDir, 'settings.json')),
    ...readEnabledPluginsMap(path.join(claudeDir, 'settings.local.json')),
  };
  const wsEnabledByPath = new Map<string, Record<string, boolean>>();
  for (const ws of workspaces) {
    wsEnabledByPath.set(normalizePath(ws.path), {
      ...readEnabledPluginsMap(path.join(ws.path, '.claude', 'settings.json')),
      ...readEnabledPluginsMap(path.join(ws.path, '.claude', 'settings.local.json')),
    });
  }

  const marketplaceInfoMap = new Map<string, ClaudeMarketplaceInfo>();
  for (const [mpName, rawMp] of Object.entries(knownMarketplacesDoc)) {
    if (!isObject(rawMp)) continue;
    const installLocation = typeof rawMp.installLocation === 'string' ? rawMp.installLocation : '';
    const src = isObject(rawMp.source)
      ? typeof rawMp.source.repo === 'string'
        ? rawMp.source.repo
        : typeof rawMp.source.path === 'string'
          ? rawMp.source.path
          : String(rawMp.source.source ?? '')
      : '';
    let availableCount = 0;
    if (installLocation) {
      const mpManifest = readJsonc(path.join(installLocation, '.claude-plugin', 'marketplace.json'));
      if (Array.isArray(mpManifest.plugins)) availableCount = mpManifest.plugins.length;
    }
    marketplaceInfoMap.set(mpName, { name: mpName, source: src, installLocation, installedCount: 0, availableCount });
  }

  const installedPlugins = isObject(installedPluginsDoc.plugins) ? installedPluginsDoc.plugins : {};
  const seenPluginTargets = new Set<string>();

  for (const [pluginKey, rawEntries] of Object.entries(installedPlugins).sort(([a], [b]) => a.localeCompare(b))) {
    const entries = Array.isArray(rawEntries) ? rawEntries : isObject(rawEntries) ? [rawEntries] : [];
    const atIndex = pluginKey.lastIndexOf('@');
    const pluginName = atIndex > 0 ? pluginKey.slice(0, atIndex) : pluginKey;
    const marketplace = atIndex > 0 ? pluginKey.slice(atIndex + 1) : 'claude-import';

    for (const rawEntry of entries) {
      if (!isObject(rawEntry)) continue;
      const entryScope = (typeof rawEntry.scope === 'string' ? rawEntry.scope : 'user') as 'user' | 'project' | 'local';
      const projectPath = typeof rawEntry.projectPath === 'string' ? rawEntry.projectPath : undefined;

      let matchedWs: ClaudeWorkspace | undefined;
      if (entryScope === 'project' || entryScope === 'local') {
        if (!projectPath) continue;
        matchedWs = workspaces.find((w) => samePath(w.path, projectPath));
        if (!matchedWs) continue;
      }

      const targetName = toAssetName(pluginName);
      const mpSlug = toAssetName(marketplace);
      const targetPath = matchedWs
        ? path.join(matchedWs.path, '.github', 'plugins', targetName)
        : path.join(copilotDir, 'installed-plugins', mpSlug, targetName);
      const dedupKey = normalizePath(targetPath);
      if (seenPluginTargets.has(dedupKey)) continue;
      seenPluginTargets.add(dedupKey);

      let mpInfo = marketplaceInfoMap.get(marketplace);
      if (!mpInfo) {
        mpInfo = { name: marketplace, source: 'directory', installLocation: '', installedCount: 0, availableCount: 0 };
        marketplaceInfoMap.set(marketplace, mpInfo);
      }
      mpInfo.installedCount++;

      let installPath = typeof rawEntry.installPath === 'string' ? rawEntry.installPath : '';
      if (
        !isDir(installPath) &&
        mpInfo?.installLocation &&
        isObject(rawEntry.entryDeclarations) &&
        typeof rawEntry.entryDeclarations.relativeSource === 'string'
      ) {
        const fallback = path.resolve(mpInfo.installLocation, rawEntry.entryDeclarations.relativeSource);
        if (isDir(fallback)) installPath = fallback;
      }

      const scopeLabel = matchedWs ? `Marketplace (${marketplace} - ${matchedWs.name})` : `Marketplace (${marketplace})`;
      const enabledMap = matchedWs ? wsEnabledByPath.get(normalizePath(matchedWs.path)) ?? {} : globalEnabled;
      const enabled = pluginKey in enabledMap ? enabledMap[pluginKey] : true;

      if (!installPath || !isDir(installPath)) {
        skipped.push({
          scope: 'marketplace',
          scopeLabel,
          kind: 'plugin',
          name: pluginName,
          sourcePath: installPath || path.join(pluginsRoot, 'installed_plugins.json'),
          reason: 'Plugin cache folder does not exist on disk.',
        });
        continue;
      }

      const { manifest, contents, notes } = inspectPluginDir(installPath, targetPath, homeDir);
      const hasImportableContent =
        contents.skills.length > 0 ||
        contents.commands.length > 0 ||
        contents.agents.length > 0 ||
        contents.rules.length > 0 ||
        contents.mcpServers.length > 0 ||
        contents.hooksCount > 0;
      if (!hasImportableContent) {
        skipped.push({
          scope: 'marketplace',
          scopeLabel,
          kind: 'plugin',
          name: oneLine(manifest.name) || pluginName,
          sourcePath: installPath,
          reason: contents.hookModules.length
            ? `Only contains ${contents.hookModules.length} Claude JS hook module(s) (not supported in Copilot).`
            : 'Plugin has no Copilot-compatible skills, commands, agents, rules, hooks, or MCP servers.',
        });
        continue;
      }

      const version = oneLine(rawEntry.version) || oneLine(manifest.version) || undefined;
      const summary = summarizePluginContents(contents);
      const description = oneLine(manifest.description) || summary;
      if (!enabled) notes.push('Disabled in Claude settings.');

      items.push({
        id: `marketplace|${pluginKey}|${matchedWs ? matchedWs.name : 'user'}`,
        scope: 'marketplace',
        scopeLabel,
        workspacePath: matchedWs?.path,
        marketplace: mpSlug,
        pluginKey,
        pluginScope: entryScope,
        version,
        enabled,
        pluginContents: contents,
        kind: 'plugin',
        name: oneLine(manifest.name) || pluginName,
        targetName,
        description,
        sourcePath: installPath,
        targetPath,
        existsInCopilot: existingCopilotPlugin(targetPath),
        importable: true,
        notes,
      });
    }
  }

  return {
    claudeDir,
    copilotDir,
    workspaces,
    marketplaces: [...marketplaceInfoMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
    items,
    skipped,
  };
}

// ============================================================================
// Writers / Converters
// ============================================================================

export function writeCopilotInstructionFromRule(sourcePath: string, targetPath: string, forceAlwaysOn = false): void {
  const doc = parseMarkdown(readText(sourcePath));
  const nextData: Record<string, unknown> = {};
  const desc = oneLine(doc.data.description);
  if (desc) nextData.description = desc;
  const globs = forceAlwaysOn ? [] : convertRuleGlobs(doc.data.paths ?? doc.data.globs);
  nextData.applyTo = globs.length ? globs.join(', ') : '**';
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, serializeMarkdown(nextData, doc.body), 'utf8');
}

export function copySkillDir(sourceDir: string, targetDir: string, targetName: string): void {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(targetDir), { recursive: true });
  fs.cpSync(sourceDir, targetDir, {
    recursive: true,
    dereference: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== '.git' && base !== '.DS_Store';
    },
  });
  const skillFile = path.join(targetDir, 'SKILL.md');
  if (!isFile(skillFile)) return;
  const doc = parseMarkdown(readText(skillFile));
  const nextData: Record<string, unknown> = { ...doc.data };
  delete nextData['argument-hint'];
  nextData.name = targetName;
  const desc = oneLine(doc.data.description) || firstParagraph(doc.body) || `Imported skill ${targetName}.`;
  nextData.description = desc.slice(0, 1024);
  fs.writeFileSync(skillFile, serializeMarkdown(nextData, doc.body), 'utf8');
}

export function writeCopilotPromptFromCommand(sourcePath: string, targetPath: string, targetName: string): void {
  const doc = parseMarkdown(readText(sourcePath));
  const desc = (oneLine(doc.data.description) || firstParagraph(doc.body) || `Imported command ${targetName}.`).slice(0, 512);
  const body = doc.body
    .replace(/\$ARGUMENTS\b/g, '${input:arguments:Arguments}')
    .replace(/\$1\b/g, '${input:argument:Argument}');
  const nextData: Record<string, unknown> = { description: desc };
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, serializeMarkdown(nextData, body), 'utf8');
}

export function writeSkillFromCommand(sourcePath: string, targetDir: string, targetName: string): void {
  const doc = parseMarkdown(readText(sourcePath));
  const desc = (oneLine(doc.data.description) || firstParagraph(doc.body) || `Imported command ${targetName}.`).slice(0, 1024);
  const body = doc.body
    .replace(/\$ARGUMENTS\b/g, 'the argument the user gave')
    .replace(/\$1\b/g, 'the argument the user gave');
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'SKILL.md'), serializeMarkdown({ name: targetName, description: desc }, body), 'utf8');
}

export function writeCopilotAgentFromClaude(sourcePath: string, targetPath: string, targetName: string): void {
  const doc = parseMarkdown(readText(sourcePath));
  const name = oneLine(doc.data.name) || targetName;
  const desc = oneLine(doc.data.description) || firstParagraph(doc.body) || `Imported agent ${targetName}.`;
  const { tools } = mapClaudeAgentTools(doc.data.tools);
  const nextData: Record<string, unknown> = { name, description: desc };
  if (tools?.length) nextData.tools = tools;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, serializeMarkdown(nextData, doc.body), 'utf8');
}

function mergeMcpServer(
  targetFile: string,
  serversKey: 'servers' | 'mcpServers',
  name: string,
  serverConfig: Record<string, unknown>,
  inputs: VsCodeMcpInput[] | undefined,
  overwrite: boolean,
): boolean {
  const read = readJsonFile(targetFile);
  if (read.error) throw new Error(`${path.basename(targetFile)} is not valid JSON.`);
  const existingServers = isRecord(read.data?.[serversKey]) ? (read.data![serversKey] as Record<string, unknown>) : {};
  if (name in existingServers && !overwrite) return false;

  const edits: JsonEdit[] = [{ path: [serversKey, name], value: serverConfig }];
  if (serversKey === 'servers' && inputs?.length) {
    const existingInputs = Array.isArray(read.data?.inputs) ? (read.data!.inputs as unknown[]) : [];
    const fresh = inputs.filter((inp) => !existingInputs.some((e) => isRecord(e) && e.id === inp.id));
    if (fresh.length) edits.push({ path: ['inputs'], value: [...existingInputs, ...fresh] });
  }
  editJsonFile(targetFile, edits);
  return true;
}

export function sanitizeAuthor(raw: unknown): { name: string; email?: string; url?: string } | undefined {
  if (typeof raw === 'string' && raw.trim()) return { name: raw.trim() };
  if (!isObject(raw)) return undefined;
  const name = oneLine(raw.name);
  if (!name) return undefined;
  const email = typeof raw.email === 'string' && raw.email.includes('@') ? raw.email.trim() : undefined;
  const url = typeof raw.url === 'string' && raw.url.startsWith('https://') ? raw.url.trim() : undefined;
  return { name, ...(email ? { email } : {}), ...(url ? { url } : {}) };
}

export function sanitizeHttpsUrl(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim().startsWith('https://') ? raw.trim() : undefined;
}

/** Converts a Claude plugin directory into a native GitHub Copilot plugin directory (.github/plugin/plugin.json, skills, agents, commands, instructions, .mcp.json, hooks). */
export function writeCopilotPluginFromClaude(
  item: Pick<ClaudeItem, 'sourcePath' | 'targetPath' | 'targetName' | 'version' | 'workspacePath' | 'notes'>,
  homeDir: string,
): string[] {
  const srcDir = item.sourcePath;
  const destDir = item.targetPath;
  const notes: string[] = [...item.notes];

  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(destDir, '.github', 'plugin'), { recursive: true });

  // 1. .github/plugin/plugin.json
  const manifestPath = [
    path.join(srcDir, '.claude-plugin', 'plugin.json'),
    path.join(srcDir, '.github', 'plugin', 'plugin.json'),
    path.join(srcDir, 'plugin.json'),
  ].find(isFile);
  const srcManifest = manifestPath ? readJsonc(manifestPath) : {};
  const manifest: Record<string, unknown> = {
    name: item.targetName,
    version: item.version || oneLine(srcManifest.version) || '1.0.0',
  };
  const description = oneLine(srcManifest.description);
  if (description) manifest.description = description;
  const author = sanitizeAuthor(srcManifest.author);
  if (author) manifest.author = author;
  const homepage = sanitizeHttpsUrl(srcManifest.homepage);
  if (homepage) manifest.homepage = homepage;
  const repoUrl =
    sanitizeHttpsUrl(srcManifest.repository) ?? (isObject(srcManifest.repository) ? sanitizeHttpsUrl(srcManifest.repository.url) : undefined);
  if (repoUrl) manifest.repository = repoUrl;
  fs.writeFileSync(path.join(destDir, '.github', 'plugin', 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // 2. Skills
  for (const skill of listSkillDirs(path.join(srcDir, 'skills'))) {
    const slug = toSkillSlug(skill.folder);
    copySkillDir(skill.dir, path.join(destDir, 'skills', slug), slug);
  }

  // 3. Commands -> commands/<slug>.prompt.md (+ mirror to skills/<slug>/SKILL.md when no skill collides)
  const commandsDir = path.join(srcDir, 'commands');
  for (const rel of listMarkdownRecursive(commandsDir)) {
    const slug = toSkillSlug(rel.replace(/\.md$/i, '').replace(/\//g, '-'));
    writeCopilotPromptFromCommand(path.join(commandsDir, rel), path.join(destDir, 'commands', `${slug}.prompt.md`), slug);
    const skillDir = path.join(destDir, 'skills', slug);
    if (!isFile(path.join(skillDir, 'SKILL.md'))) {
      writeSkillFromCommand(path.join(commandsDir, rel), skillDir, slug);
    }
  }

  // 4. Agents -> agents/<slug>.agent.md
  const agentsDir = path.join(srcDir, 'agents');
  for (const rel of listMarkdownRecursive(agentsDir)) {
    const srcAgent = path.join(agentsDir, rel);
    const doc = parseMarkdown(readText(srcAgent));
    const rawName = oneLine(doc.data.name) || rel.replace(/\.agent\.md$/i, '').replace(/\.md$/i, '').replace(/\//g, '-');
    const agentName = toAssetName(rawName);
    writeCopilotAgentFromClaude(srcAgent, path.join(destDir, 'agents', `${agentName}.agent.md`), agentName);
  }

  // 5. Rules -> instructions/<slug>.instructions.md
  const rulesDir = path.join(srcDir, 'rules');
  for (const rel of listMarkdownRecursive(rulesDir)) {
    const ruleName = toAssetName(rel.replace(/\.md$/i, '').replace(/\//g, '-'));
    writeCopilotInstructionFromRule(path.join(rulesDir, rel), path.join(destDir, 'instructions', `${ruleName}.instructions.md`));
  }

  // 6. MCP servers -> .mcp.json
  const mcpRaw = readMcpServersFromPlugin(srcDir, srcManifest);
  const convertedServers: Record<string, unknown> = {};
  for (const [name, cfg] of Object.entries(mcpRaw)) {
    const conv = convertMcpServerForCopilot(cfg, {
      shape: 'plugin',
      homeDir,
      workspacePath: item.workspacePath,
      pluginRoot: destDir,
    });
    if (conv.importable && conv.server) convertedServers[name] = conv.server;
  }
  if (Object.keys(convertedServers).length) {
    fs.writeFileSync(path.join(destDir, '.mcp.json'), JSON.stringify({ mcpServers: convertedServers }, null, 2) + '\n', 'utf8');
  }

  // 7. Hooks -> hooks/hooks.json (+ helper scripts directory if hooks exist)
  const hooksFile = [path.join(srcDir, 'hooks', 'hooks.json'), path.join(srcDir, 'hooks.json')].find(isFile);
  if (hooksFile) {
    const parsed = parseClaudeHooks(readJsonc(hooksFile), './');
    if (parsed.entries.length) {
      fs.mkdirSync(path.join(destDir, 'hooks'), { recursive: true });
      fs.writeFileSync(path.join(destDir, 'hooks', 'hooks.json'), JSON.stringify(buildCopilotHooksJson(parsed.entries), null, 2) + '\n', 'utf8');
      const scriptsDir = path.join(srcDir, 'scripts');
      if (isDir(scriptsDir)) {
        fs.cpSync(scriptsDir, path.join(destDir, 'scripts'), {
          recursive: true,
          dereference: true,
          filter: (src) => !IGNORED_PLUGIN_ENTRIES.has(path.basename(src)),
        });
      }
    }
  }

  return notes;
}

/** Imports selected Claude items into GitHub Copilot. Source Claude files are never modified. */
export function importClaudeItems(items: ClaudeItem[], options: ImportOptions = {}, homeDir = os.homedir()): ImportReport {
  const overwrite = options.overwrite === true;
  const imported: ImportItemResult[] = [];
  const skipped: ImportItemResult[] = [];
  const failed: ImportItemResult[] = [];

  for (const item of items) {
    if (!item.importable) {
      skipped.push({ item, status: 'skipped', targetPath: item.targetPath, reason: item.notes.join(' ') || 'Not importable.', notes: item.notes });
      continue;
    }
    if (item.existsInCopilot && !overwrite) {
      skipped.push({ item, status: 'skipped', targetPath: item.targetPath, reason: 'Already exists in Copilot.', notes: item.notes });
      continue;
    }

    try {
      switch (item.kind) {
        case 'instructions': {
          fs.mkdirSync(path.dirname(item.targetPath), { recursive: true });
          if (item.targetPath.endsWith('.instructions.md')) {
            writeCopilotInstructionFromRule(item.sourcePath, item.targetPath, true);
          } else {
            fs.writeFileSync(item.targetPath, readText(item.sourcePath), 'utf8');
          }
          imported.push({ item, status: 'imported', targetPath: item.targetPath, notes: item.notes });
          break;
        }
        case 'rule': {
          writeCopilotInstructionFromRule(item.sourcePath, item.targetPath);
          imported.push({ item, status: 'imported', targetPath: item.targetPath, notes: item.notes });
          break;
        }
        case 'skill': {
          copySkillDir(item.sourcePath, item.targetPath, item.targetName);
          imported.push({ item, status: 'imported', targetPath: item.targetPath, notes: item.notes });
          break;
        }
        case 'command': {
          if (item.targetPath.endsWith('.prompt.md')) {
            writeCopilotPromptFromCommand(item.sourcePath, item.targetPath, item.targetName);
          } else {
            writeSkillFromCommand(item.sourcePath, item.targetPath, item.targetName);
          }
          imported.push({ item, status: 'imported', targetPath: item.targetPath, notes: item.notes });
          break;
        }
        case 'agent': {
          writeCopilotAgentFromClaude(item.sourcePath, item.targetPath, item.targetName);
          imported.push({ item, status: 'imported', targetPath: item.targetPath, notes: item.notes });
          break;
        }
        case 'mcp': {
          if (!item.mcpConfig) throw new Error('Missing converted MCP server configuration.');
          const written = mergeMcpServer(
            item.targetPath,
            item.mcpServersKey ?? 'servers',
            item.targetName,
            item.mcpConfig,
            item.mcpInputs,
            overwrite,
          );
          if (!written) {
            skipped.push({ item, status: 'skipped', targetPath: item.targetPath, reason: 'Already exists in Copilot.', notes: item.notes });
          } else {
            imported.push({ item, status: 'imported', targetPath: item.targetPath, notes: item.notes });
          }
          break;
        }
        case 'hook': {
          if (!item.hookEntries?.length) throw new Error('Missing converted hook entries.');
          fs.mkdirSync(path.dirname(item.targetPath), { recursive: true });
          fs.writeFileSync(item.targetPath, JSON.stringify(buildCopilotHooksJson(item.hookEntries), null, 2) + '\n', 'utf8');
          imported.push({ item, status: 'imported', targetPath: item.targetPath, notes: item.notes });
          break;
        }
        case 'plugin': {
          const notes = writeCopilotPluginFromClaude(item, homeDir);
          imported.push({ item, status: 'imported', targetPath: item.targetPath, notes });
          break;
        }
      }
    } catch (err) {
      failed.push({ item, status: 'failed', targetPath: item.targetPath, reason: String((err as Error)?.message ?? err), notes: item.notes });
    }
  }

  return { imported, skipped, failed };
}

/** Formats a plain-text analysis summary (never logging secret values). */
export function formatAnalysisSummary(analysis: ClaudeAnalysis): string {
  const lines: string[] = [];
  const counts = {
    workspace: analysis.items.filter((i) => i.scope === 'workspace').length,
    global: analysis.items.filter((i) => i.scope === 'global').length,
    marketplace: analysis.items.filter((i) => i.scope === 'marketplace').length,
  };
  lines.push('Claude Harness Analysis for GitHub Copilot');
  lines.push(`Workspaces: ${analysis.workspaces.length ? analysis.workspaces.map((w) => `${w.name} (${w.path})`).join(', ') : '(none)'}`);
  lines.push(`Global: ${analysis.claudeDir}`);
  lines.push(
    `Marketplaces: ${analysis.marketplaces.length} known (${analysis.marketplaces.map((m) => `${m.name}: ${m.installedCount} installed`).join(', ') || 'none'})`,
  );
  lines.push(
    `Discovered: ${counts.workspace} workspace, ${counts.global} global, ${counts.marketplace} marketplace (${analysis.skipped.length} skipped)`,
  );

  const groups = new Map<string, ClaudeItem[]>();
  for (const item of analysis.items) {
    const list = groups.get(item.scopeLabel) ?? [];
    list.push(item);
    groups.set(item.scopeLabel, list);
  }
  for (const [label, group] of groups) {
    lines.push('');
    lines.push(`[${label}] (${group.length})`);
    for (const item of group) {
      const status = item.existsInCopilot ? 'exists' : 'new';
      const extra = item.pluginContents ? ` [${summarizePluginContents(item.pluginContents)}]` : '';
      lines.push(`  - (${item.kind}, ${status}) ${item.name}${extra} -> ${item.targetPath}`);
      for (const note of item.notes) lines.push(`      note: ${note}`);
    }
  }
  if (analysis.skipped.length) {
    lines.push('');
    lines.push(`[Skipped / Not Importable] (${analysis.skipped.length})`);
    for (const s of analysis.skipped) {
      lines.push(`  - (${s.scopeLabel} / ${s.kind}) ${s.name}: ${s.reason}`);
    }
  }
  return lines.join('\n');
}

export function formatImportReport(report: ImportReport): string {
  const lines: string[] = [];
  lines.push(`Import Result: ${report.imported.length} imported, ${report.skipped.length} skipped, ${report.failed.length} failed`);
  if (report.imported.length) {
    lines.push('');
    lines.push('Imported:');
    for (const r of report.imported) {
      lines.push(`  + [${r.item.scopeLabel}] ${r.item.kind} ${r.item.name} -> ${r.targetPath}`);
      for (const note of r.notes) lines.push(`      note: ${note}`);
    }
  }
  if (report.skipped.length) {
    lines.push('');
    lines.push('Skipped:');
    for (const r of report.skipped) {
      lines.push(`  - [${r.item.scopeLabel}] ${r.item.kind} ${r.item.name}: ${r.reason ?? ''}`);
    }
  }
  if (report.failed.length) {
    lines.push('');
    lines.push('Failed:');
    for (const r of report.failed) {
      lines.push(`  ! [${r.item.scopeLabel}] ${r.item.kind} ${r.item.name}: ${r.reason ?? ''}`);
    }
  }
  return lines.join('\n');
}
