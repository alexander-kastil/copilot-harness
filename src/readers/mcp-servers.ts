// The MCP servers page's host side: the servers of `.vscode/mcp.json`, the user `mcp.json` of VS Code and the Copilot CLI's
// `~/.copilot/mcp-config.json`, and the edits that keep the rest of each file as it was: add a server, copy one between the
// files, and the Copilot CLI's on/off switch (`disabledMcpServers` in ~/.copilot/settings.json, the key the CLI itself writes).
// VS Code keeps its own on/off state outside the files, so only a CLI server has a switch. No vscode import.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { McpAddSpec, McpFileInfo, McpFileRef, McpServerRow, McpState, McpTarget } from '../shared/mcp-servers';
import { editJsonFile, isRecord, readJsonFile, stringList, type JsonEdit } from './json-edit';
import { copilotHome, userDataDirs, userDir, type Env } from './paths';

export interface McpRepo {
  path: string;
  name: string;
}

const SERVERS_KEY: Record<McpTarget, string> = { 'vscode-workspace': 'servers', 'vscode-user': 'servers', 'cli-user': 'mcpServers' };

export const TARGET_LABEL: Record<McpTarget, string> = {
  'vscode-workspace': '.vscode/mcp.json',
  'vscode-user': 'VS Code user mcp.json',
  'cli-user': 'Copilot CLI mcp-config.json',
};

/** The settings file of the Copilot CLI; its `disabledMcpServers` and `enabledMcpServers` are the on/off lists. */
export const cliSettingsFile = (env: Env): string => path.join(copilotHome(env), 'settings.json');

/** The user `mcp.json` of the first VS Code variant that has a User folder; VS Code (`Code`) when none does. */
export function vscodeUserMcpFile(env: Env): string {
  const dirs = userDataDirs(env);
  const found = dirs.find((d) => fs.existsSync(userDir(d.dir))) ?? dirs[0];
  return path.join(userDir(found.dir), 'mcp.json');
}

/** The file of a reference; undefined for a repository the page did not list. */
export function mcpFile(env: Env, ref: McpFileRef, repos: McpRepo[]): string | undefined {
  if (ref.target === 'cli-user') return path.join(copilotHome(env), 'mcp-config.json');
  if (ref.target === 'vscode-user') return vscodeUserMcpFile(env);
  const repo = repos.find((r) => samePath(r.path, ref.repo ?? ''));
  return repo ? path.join(repo.path, '.vscode', 'mcp.json') : undefined;
}

const samePath = (a: string, b: string): boolean => (process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

export function transportOf(entry: unknown): 'stdio' | 'http' | 'sse' | 'unknown' {
  if (!isRecord(entry)) return 'unknown';
  const type = typeof entry.type === 'string' ? entry.type.toLowerCase() : '';
  if (type === 'stdio' || type === 'local') return 'stdio';
  if (type === 'http' || type === 'streamable-http') return 'http';
  if (type === 'sse') return 'sse';
  if (typeof entry.command === 'string') return 'stdio';
  if (typeof entry.url === 'string') return 'http';
  return 'unknown';
}

/** The command line or the URL of an entry; never an env value or a header. */
export function summaryOf(entry: unknown): string {
  if (!isRecord(entry)) return '';
  if (typeof entry.url === 'string') return entry.url;
  if (typeof entry.command === 'string') return [entry.command, ...stringList(entry.args)].join(' ');
  return '';
}

export function disabledServers(env: Env): string[] {
  const read = readJsonFile(cliSettingsFile(env));
  return read.data ? stringList(read.data.disabledMcpServers) : [];
}

/** Every server of the three files, plus the files' state. `repos` are the folders the nav lists. */
export function readMcpServers(env: Env, repos: McpRepo[]): McpState {
  const off = new Set(disabledServers(env));
  const servers: McpServerRow[] = [];
  const files: McpFileInfo[] = [];
  const refs: McpFileRef[] = [{ target: 'cli-user' }, { target: 'vscode-user' }, ...repos.map((r) => ({ target: 'vscode-workspace' as const, repo: r.path }))];
  for (const ref of refs) {
    const file = mcpFile(env, ref, repos)!;
    const read = readJsonFile(file);
    if (ref.target === 'vscode-workspace' && !read.exists) continue;
    const info: McpFileInfo = { ...ref, file, exists: read.exists, ...(read.error ? { error: read.error } : {}) };
    files.push(info);
    const list = read.data?.[SERVERS_KEY[ref.target]];
    if (!isRecord(list)) continue;
    const repoName = ref.repo ? repos.find((r) => samePath(r.path, ref.repo!))?.name : undefined;
    for (const name of Object.keys(list).sort((a, b) => a.localeCompare(b))) {
      const entry = list[name];
      servers.push({
        name,
        target: ref.target,
        ...(ref.repo ? { repo: ref.repo } : {}),
        ...(repoName ? { repoName } : {}),
        file,
        transport: transportOf(entry),
        summary: summaryOf(entry),
        canToggle: ref.target === 'cli-user',
        disabled: ref.target === 'cli-user' && off.has(name),
        ...(isRecord(entry) ? {} : { invalid: true }),
      });
    }
  }
  return { servers, files, repos: repos.map((r) => ({ path: r.path, name: r.name })) };
}

// ---- Entries ----

const INPUT_REF = /\$\{input:([^}]+)\}/g;
const VSCODE_ONLY = ['envFile', 'dev', 'sandbox', 'sandboxEnabled', 'inputs'];

const inputIds = (entry: unknown): string[] => [...JSON.stringify(entry).matchAll(INPUT_REF)].map((m) => m[1]);

/** The entry in the shape of the target file, or why it cannot be written there. */
export function convertEntry(entry: Record<string, unknown>, to: McpTarget): { entry?: Record<string, unknown>; error?: string } {
  const transport = transportOf(entry);
  if (transport === 'unknown' || (transport === 'stdio' ? typeof entry.command !== 'string' : typeof entry.url !== 'string')) return { error: 'The server has neither a command nor a URL.' };
  const out: Record<string, unknown> = { ...entry };
  if (to === 'cli-user') {
    if (inputIds(entry).length) return { error: 'The server uses an input that VS Code asks for, which the Copilot CLI cannot.' };
    for (const k of VSCODE_ONLY) delete out[k];
    out.type = transport === 'stdio' ? 'local' : transport;
    if (!Array.isArray(out.tools)) out.tools = ['*'];
    return { entry: out };
  }
  delete out.tools;
  out.type = transport;
  return { entry: out };
}

export function entryFromSpec(spec: McpAddSpec, to: McpTarget): { entry?: Record<string, unknown>; error?: string } {
  if (spec.transport === 'stdio') {
    const command = spec.command?.trim();
    if (!command) return { error: 'A command is needed.' };
    const args = (spec.args ?? []).map((a) => a.trim()).filter(Boolean);
    return { entry: to === 'cli-user' ? { type: 'local', command, args, tools: ['*'] } : { type: 'stdio', command, args } };
  }
  const url = spec.url?.trim() ?? '';
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'The URL starts with http:// or https://.' };
  } catch {
    return { error: 'A URL is needed.' };
  }
  return { entry: to === 'cli-user' ? { type: 'http', url, tools: ['*'] } : { type: 'http', url } };
}

const validName = (name: string): boolean => /^[^\s"\\]+$/.test(name) && !name.startsWith('__');

function writeServer(file: string, target: McpTarget, name: string, entry: Record<string, unknown>, extra: JsonEdit[] = []): string | undefined {
  const read = readJsonFile(file);
  if (read.error) return `${path.basename(file)} is not valid JSON, so it was left as it is.`;
  const list = read.data?.[SERVERS_KEY[target]];
  if (list !== undefined && !isRecord(list)) return `${path.basename(file)} has no usable "${SERVERS_KEY[target]}" object.`;
  if (isRecord(list) && name in list) return `${name} is already in ${TARGET_LABEL[target]}.`;
  try {
    editJsonFile(file, [{ path: [SERVERS_KEY[target], name], value: entry }, ...extra]);
  } catch (e) {
    return e instanceof Error ? e.message : 'The file could not be written.';
  }
  return undefined;
}

/** Adds one server to a file. Returns why nothing was written, or undefined. */
export function addMcpServer(env: Env, repos: McpRepo[], to: McpFileRef, spec: McpAddSpec): string | undefined {
  const file = mcpFile(env, to, repos);
  if (!file) return 'Pick a repository first.';
  const name = spec.name.trim();
  if (!validName(name)) return 'The name has no spaces or quotes.';
  const made = entryFromSpec(spec, to.target);
  if (!made.entry) return made.error;
  return writeServer(file, to.target, name, made.entry);
}

/** Copies one server between two files, converting its shape and carrying the VS Code inputs it names. */
export function syncMcpServer(env: Env, repos: McpRepo[], name: string, from: McpFileRef, to: McpFileRef): string | undefined {
  const fromFile = mcpFile(env, from, repos);
  const toFile = mcpFile(env, to, repos);
  if (!fromFile || !toFile) return 'Pick a repository first.';
  if (fromFile === toFile) return 'The server is already in that file.';
  const read = readJsonFile(fromFile);
  const list = read.data?.[SERVERS_KEY[from.target]];
  const entry = isRecord(list) ? list[name] : undefined;
  if (!isRecord(entry)) return `${name} is not in ${TARGET_LABEL[from.target]}.`;
  const made = convertEntry(entry, to.target);
  if (!made.entry) return made.error;
  const extra: JsonEdit[] = [];
  if (to.target !== 'cli-user' && from.target !== 'cli-user') {
    const wanted = new Set(inputIds(entry));
    const have = Array.isArray(read.data?.inputs) ? (read.data!.inputs as unknown[]) : [];
    const carry = have.filter((i) => isRecord(i) && typeof i.id === 'string' && wanted.has(i.id));
    if (carry.length) {
      const there = readJsonFile(toFile).data?.inputs;
      const existing = Array.isArray(there) ? there : [];
      const fresh = carry.filter((i) => !existing.some((e) => isRecord(e) && e.id === (i as Record<string, unknown>).id));
      if (fresh.length) extra.push({ path: ['inputs'], value: [...existing, ...fresh] });
    }
  }
  return writeServer(toFile, to.target, name, made.entry, extra);
}

/** Turns a Copilot CLI server on or off: `disabledMcpServers` of ~/.copilot/settings.json gains or loses its name. */
export function toggleMcpServer(env: Env, name: string, on: boolean): string | undefined {
  if (!name.trim()) return 'A server name is needed.';
  const file = cliSettingsFile(env);
  const read = readJsonFile(file);
  if (read.error) return `${path.basename(file)} is not valid JSON, so it was left as it is.`;
  const off = stringList(read.data?.disabledMcpServers);
  const enabled = stringList(read.data?.enabledMcpServers);
  if (on && !off.includes(name)) return undefined;
  const nextOff = on ? off.filter((n) => n !== name) : off.includes(name) ? off : [...off, name];
  const edits: JsonEdit[] = [{ path: ['disabledMcpServers'], value: nextOff.length ? nextOff : undefined }];
  if (!on && enabled.includes(name)) {
    const rest = enabled.filter((n) => n !== name);
    edits.push({ path: ['enabledMcpServers'], value: rest.length ? rest : undefined });
  }
  try {
    editJsonFile(file, edits);
  } catch (e) {
    return e instanceof Error ? e.message : 'The file could not be written.';
  }
  return undefined;
}
