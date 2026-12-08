// Share and Import: skills, agents, prompts, instructions, hooks and MCP servers leave as one zip bundle and come back through
// the same checks. Ported from Claude Harness's share.ts (its elements, checks, secret scan and plan-then-apply import), with
// the Copilot locations: .github/skills|agents|prompts|instructions|hooks and .vscode/mcp.json in a repository, ~/.copilot, and
// the VS Code user folder. Inside the bundle every file keeps its native format, so a bundle also unpacks by hand. Reads and
// writes files only through the functions below; no vscode import.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { applyEdits, modify, parse as parseJsonc, type ParseError } from 'jsonc-parser';
import type { Kind } from '../shared/customizations';
import type { ShareEntryView, ShareKind, ShareSource } from '../shared/share';
import { parseFrontmatter } from './frontmatter';
import { readZip, writeZip, type ZipEntry } from './zip';

export const FORMAT = 'copilot-harness-share';
const SKIP = new Set(['.git', 'node_modules', '.DS_Store', '__pycache__']);
const MAX_FILES = 300;
const MAX_BYTES = 20 * 1024 * 1024;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const GENERAL = ['copilot-instructions.md', 'AGENTS.md'];

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const oneLine = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
const forward = (p: string): string => p.replace(/\\/g, '/');

// ---------------------------------------------------------------------------------------------------------------------
// What can be shared

/** A `.github/hooks/<name>/hooks.json`: a hook installed as a folder next to its scripts. */
const isHookFolder = (file: string): boolean => path.basename(file) === 'hooks.json' && path.basename(path.dirname(path.dirname(file))) === 'hooks';

/** An item of the nav as an export source; undefined for what has no share format (plugin items, settings hooks, CLAUDE.md, ...). */
export function sourceOf(kind: Kind, item: { name: string; file: string; readOnly: boolean; status: string; pluginId?: string }, scope: string): ShareSource | undefined {
  if (item.readOnly || item.pluginId || item.status === 'unreadable' || item.status === 'disabled') return undefined;
  const base = path.basename(item.file);
  const make = (k: ShareKind, name: string): ShareSource => ({ id: `${k}|${item.file}|${item.name}`, kind: k, name, scope, file: item.file });
  switch (kind) {
    case 'skill':
    case 'deterministic':
      return base === 'SKILL.md' ? make('skill', path.basename(path.dirname(item.file))) : undefined;
    case 'agent':
      return /\.md$/i.test(base) ? make('agent', base.replace(/\.agent\.md$|\.md$/i, '')) : undefined;
    case 'prompt':
      return /\.prompt\.md$/i.test(base) ? make('prompt', base.replace(/\.prompt\.md$/i, '')) : undefined;
    case 'stack':
      return /\.instructions\.md$/i.test(base) ? make('instruction', base.replace(/\.instructions\.md$/i, '')) : undefined;
    case 'instruction':
      return GENERAL.includes(base) ? make('instruction', base) : undefined;
    case 'hook': {
      if (!/\.json$/i.test(base) || /^settings(\.local)?\.json$/i.test(base)) return undefined;
      return make('hook', isHookFolder(item.file) ? path.basename(path.dirname(item.file)) : base.replace(/\.json$/i, ''));
    }
    case 'mcp':
      return /\.json$/i.test(base) ? make('mcp', item.name) : undefined;
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Secrets: names only, never values.

const SECRET_SHAPE = /\b(sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
const ASSIGN = /["']?([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[_-]?key|apikey|auth|credential|bearer|private[_-]?key|access[_-]?key)[A-Za-z0-9_.-]*)["']?\s*[:=]\s*["']?([^\s"',}]{8,})/gi;
const PLACEHOLDER = /^(\$|<|\{\{|\$\{|your[-_]|xxx|changeme|example|\*+$|\.\.\.)/i;

const isText = (data: Buffer): boolean => !data.subarray(0, 4096).includes(0);

/** Names of what the files carry that looks like a token, key or password, with the file it stands in. */
export function scanSecrets(entries: ZipEntry[]): string[] {
  const found = new Set<string>();
  for (const e of entries) {
    if (e.name === 'manifest.json' || !isText(e.data) || e.data.length > 1024 * 1024) continue;
    const text = e.data.toString('utf8');
    for (const m of text.matchAll(ASSIGN)) if (!PLACEHOLDER.test(m[2])) found.add(`${m[1]} in ${e.name}`);
    const shaped = SECRET_SHAPE.exec(text);
    if (shaped) found.add(`a token starting ${shaped[1].slice(0, 4)} in ${e.name}`);
  }
  return [...found].slice(0, 12);
}

// ---------------------------------------------------------------------------------------------------------------------
// Export

export interface Pack {
  data: Buffer;
  /** Entry paths inside the zip, manifest first. */
  files: string[];
  count: number;
  secrets: string[];
}

interface ManifestEntry {
  kind: ShareKind;
  name: string;
  description: string;
  /** instruction: `general` for copilot-instructions.md and AGENTS.md. hook: `folder` for a hooks/<name>/hooks.json folder. */
  variant?: 'general' | 'folder';
  /** mcp: the key the server stood under (`servers` or `mcpServers`). */
  key?: string;
}

const prefixOf = (e: ManifestEntry): string => {
  switch (e.kind) {
    case 'skill':
      return `skills/${e.name}/`;
    case 'hook':
      return `hooks/${e.name}/`;
    case 'agent':
      return `agents/${e.name}.agent.md`;
    case 'prompt':
      return `prompts/${e.name}.prompt.md`;
    case 'instruction':
      return e.variant === 'general' ? `instructions/general/${e.name}` : `instructions/${e.name}.instructions.md`;
    case 'mcp':
      return `mcp/${e.name}.json`;
  }
};

async function folderFiles(dir: string, base = dir, out: string[] = []): Promise<string[]> {
  for (const e of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await folderFiles(full, base, out);
    else if (e.isFile()) out.push(forward(path.relative(base, full)));
    if (out.length > MAX_FILES) throw new Error(`${path.basename(base)} holds more than ${MAX_FILES} files.`);
  }
  return out;
}

async function folderEntries(dir: string, prefix: string): Promise<ZipEntry[]> {
  const entries: ZipEntry[] = [];
  let bytes = 0;
  for (const rel of await folderFiles(dir)) {
    const data = await fs.readFile(path.join(dir, ...rel.split('/')));
    bytes += data.length;
    if (bytes > MAX_BYTES) throw new Error(`${path.basename(dir)} is larger than ${MAX_BYTES / 1024 / 1024} MB.`);
    entries.push({ name: `${prefix}${rel}`, data });
  }
  return entries;
}

/** The folder a hook file's scripts are named relative to: `.github/hooks`, or the folder holding the hook file. */
const hooksDirOf = (file: string): string => (isHookFolder(file) ? path.dirname(path.dirname(file)) : path.basename(path.dirname(file)) === 'hooks' ? path.dirname(file) : path.join(path.dirname(file), 'hooks'));

/** Scripts a hook file runs that live under `.github/hooks/`, relative to that folder, with `/`. */
export async function hookScripts(hookFile: string, text: string): Promise<string[]> {
  const out = new Set<string>();
  const dir = hooksDirOf(hookFile);
  for (const m of text.matchAll(/\.github[\\/]hooks[\\/]([^\s"'|;&<>)\\]+(?:[\\/][^\s"'|;&<>)\\]+)*)/g)) {
    const rel = forward(m[1]);
    if (rel.includes('..') || rel.toLowerCase().endsWith('.json')) continue;
    const file = path.join(dir, ...rel.split('/'));
    if (await fs.stat(file).then((s) => s.isFile(), () => false)) out.add(rel);
  }
  return [...out];
}

function problemOf(text: string): string | undefined {
  const errors: ParseError[] = [];
  parseJsonc(text, errors, { allowTrailingComma: true });
  return errors.length ? 'is not valid JSON' : undefined;
}

/** Packs the sources as one zip. Throws a sentence on a source that cannot be read or is too big. */
export async function packBundle(sources: ShareSource[]): Promise<Pack> {
  try {
    return await packSources(sources);
  } catch (e) {
    const gone = (e as NodeJS.ErrnoException).code === 'ENOENT';
    throw new Error(gone ? 'A file is gone from disk; refresh the nav and pick again.' : (e as Error).message);
  }
}

async function packSources(sources: ShareSource[]): Promise<Pack> {
  const manifest: ManifestEntry[] = [];
  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  for (const s of sources) {
    const key = `${s.kind}|${s.name}`;
    if (names.has(key)) throw new Error(`Two ${s.kind} entries are called ${s.name}; share one of them.`);
    names.add(key);
    switch (s.kind) {
      case 'skill': {
        const dir = path.dirname(s.file);
        const files = await folderEntries(dir, `skills/${s.name}/`);
        const fm = parseFrontmatter(await fs.readFile(s.file, 'utf8'));
        manifest.push({ kind: 'skill', name: s.name, description: oneLine(fm.data?.description) });
        entries.push(...files);
        break;
      }
      case 'agent':
      case 'prompt':
      case 'instruction': {
        const data = await fs.readFile(s.file);
        const fm = parseFrontmatter(data.toString('utf8'));
        const general = s.kind === 'instruction' && GENERAL.includes(s.name);
        const e: ManifestEntry = { kind: s.kind, name: s.name, description: oneLine(fm.data?.description), ...(general ? { variant: 'general' as const } : {}) };
        manifest.push(e);
        entries.push({ name: prefixOf(e), data });
        break;
      }
      case 'hook': {
        const text = await fs.readFile(s.file, 'utf8');
        const e: ManifestEntry = { kind: 'hook', name: s.name, description: '' };
        if (isHookFolder(s.file)) {
          manifest.push({ ...e, variant: 'folder' });
          entries.push(...(await folderEntries(path.dirname(s.file), `hooks/${s.name}/`)));
        } else {
          manifest.push(e);
          entries.push({ name: `hooks/${s.name}/hooks.json`, data: Buffer.from(text) });
          for (const rel of await hookScripts(s.file, text)) entries.push({ name: `hooks/${s.name}/scripts/${rel}`, data: await fs.readFile(path.join(hooksDirOf(s.file), ...rel.split('/'))) });
        }
        break;
      }
      case 'mcp': {
        const json = parseJsonc(await fs.readFile(s.file, 'utf8')) as Record<string, unknown> | undefined;
        const key = ['servers', 'mcpServers'].find((k) => isRecord(json?.[k]) && s.name in (json![k] as object));
        const config = key ? (json![key] as Record<string, unknown>)[s.name] : undefined;
        if (!key || !isRecord(config)) throw new Error(`${s.name} is not in ${path.basename(s.file)} any more.`);
        const e: ManifestEntry = { kind: 'mcp', name: s.name, description: oneLine(config.url) || oneLine(config.command), key };
        manifest.push(e);
        entries.push({ name: prefixOf(e), data: Buffer.from(`${JSON.stringify({ name: s.name, key, config }, null, 2)}\n`) });
        break;
      }
    }
  }
  const head: ZipEntry = { name: 'manifest.json', data: Buffer.from(`${JSON.stringify({ format: FORMAT, version: 1, entries: manifest }, null, 2)}\n`) };
  const all = [head, ...entries];
  const mcp = entries.filter((e) => e.name.startsWith('mcp/')).flatMap((e) => mcpSecrets(JSON.parse(e.data.toString('utf8')).config as Record<string, unknown>, e.name));
  const secrets = [...new Set([...mcp, ...scanSecrets(all)])].slice(0, 12);
  return { data: writeZip(all), files: all.map((e) => e.name), count: manifest.length, secrets };
}

/** The env values and headers of an MCP server that are not a variable reference or a placeholder. */
export function mcpSecrets(config: Record<string, unknown>, where: string): string[] {
  const out: string[] = [];
  for (const field of ['env', 'headers'] as const) {
    const map = config[field];
    if (!isRecord(map)) continue;
    for (const [k, v] of Object.entries(map)) if (typeof v === 'string' && v && !PLACEHOLDER.test(v) && !/^\$\{?[A-Za-z_]+\}?$/.test(v) && /token|secret|password|key|auth|credential|bearer/i.test(k)) out.push(`${field} ${k} in ${where}`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Import

export interface ImportEntry extends ManifestEntry {
  /** The entry's files, named relative to its own folder (a skill's SKILL.md is `SKILL.md`; a one-file entry is `<name>`). */
  files: ZipEntry[];
  problem?: string;
}

export type BundleRead = { entries: ImportEntry[] } | { problem: string };

const checkNames = (zip: ZipEntry[]): void => {
  for (const e of zip) if (e.name.startsWith('/') || e.name.split('/').includes('..') || /^[A-Za-z]:/.test(e.name)) throw new Error(`The zip holds a path that leaves its folder (${e.name}).`);
};

const textOf = (files: ZipEntry[], name: string): string | undefined => files.find((f) => f.name === name)?.data.toString('utf8');

function checkEntry(e: ImportEntry): string | undefined {
  if (!NAME_RE.test(e.name) || e.name.includes('..')) return `${e.name} is not a valid name.`;
  if (e.variant === 'general' && !GENERAL.includes(e.name)) return `${e.name} is not a general instructions file.`;
  switch (e.kind) {
    case 'skill': {
      const text = textOf(e.files, 'SKILL.md');
      if (text === undefined) return 'It has no SKILL.md at the top of the skill folder.';
      const fm = parseFrontmatter(text);
      if (!fm.ok || !fm.present || !oneLine(fm.data?.description)) return 'SKILL.md starts with frontmatter that has a description. This one does not.';
      return undefined;
    }
    case 'agent':
    case 'prompt':
    case 'instruction': {
      const text = e.files[0]?.data.toString('utf8');
      if (text === undefined) return 'The file is missing from the bundle.';
      const fm = parseFrontmatter(text);
      if (!fm.ok) return 'The frontmatter does not parse.';
      if (e.kind === 'agent' && !fm.present) return 'An agent file starts with frontmatter. This one has none.';
      return undefined;
    }
    case 'hook': {
      const text = textOf(e.files, 'hooks.json');
      if (text === undefined) return 'The bundle holds no hooks.json for it.';
      if (problemOf(text)) return 'hooks.json is not valid JSON.';
      const json = parseJsonc(text) as { hooks?: unknown } | undefined;
      return isRecord(json?.hooks) ? undefined : 'A hook file is JSON with a "hooks" object. This one has none.';
    }
    case 'mcp': {
      const text = e.files[0]?.data.toString('utf8');
      if (text === undefined || problemOf(text)) return 'The server file is not valid JSON.';
      const json = parseJsonc(text) as { config?: unknown } | undefined;
      const c = json?.config;
      return isRecord(c) && (typeof c.url === 'string' || typeof c.command === 'string') ? undefined : 'The server names neither a url nor a command.';
    }
  }
}

/** Reads a bundle and checks every entry; an entry that fails carries its `problem`, the others stay importable. */
export function readBundle(buf: Buffer): BundleRead {
  let zip: ZipEntry[];
  try {
    zip = readZip(buf);
    checkNames(zip);
  } catch (e) {
    return { problem: (e as Error).message };
  }
  const head = zip.find((z) => z.name === 'manifest.json');
  let manifest: { format?: unknown; entries?: unknown } | undefined;
  try {
    manifest = head ? (parseJsonc(head.data.toString('utf8')) as typeof manifest) : undefined;
  } catch {
    manifest = undefined;
  }
  if (!manifest || manifest.format !== FORMAT || !Array.isArray(manifest.entries)) return { problem: 'This is not a Copilot Harness bundle: manifest.json is missing or has another format.' };
  const entries: ImportEntry[] = [];
  const kinds: ShareKind[] = ['skill', 'agent', 'prompt', 'instruction', 'hook', 'mcp'];
  for (const m of manifest.entries as unknown[]) {
    if (!isRecord(m) || !kinds.includes(m.kind as ShareKind) || typeof m.name !== 'string') continue;
    const base: ManifestEntry = { kind: m.kind as ShareKind, name: m.name, description: oneLine(m.description), ...(m.variant === 'general' || m.variant === 'folder' ? { variant: m.variant } : {}), ...(typeof m.key === 'string' ? { key: m.key } : {}) };
    const bad = !NAME_RE.test(base.name) || base.name.includes('..');
    const prefix = bad ? '' : prefixOf(base);
    const files = bad
      ? []
      : zip
          .filter((z) => (prefix.endsWith('/') ? z.name.startsWith(prefix) : z.name === prefix))
          .map((z) => ({ name: prefix.endsWith('/') ? z.name.slice(prefix.length) : base.name, data: z.data }));
    const entry: ImportEntry = { ...base, files };
    entry.problem = checkEntry(entry);
    entries.push(entry);
  }
  return entries.length ? { entries } : { problem: 'The bundle lists no entries.' };
}

export const entryKey = (e: { kind: ShareKind; name: string }): string => `${e.kind}|${e.name}`;

export function viewOf(e: ImportEntry): ShareEntryView {
  return { key: entryKey(e), kind: e.kind, name: e.name, description: e.description, files: e.files.slice(0, 8).map((f) => f.name), fileCount: e.files.length, ...(e.problem ? { problem: e.problem } : {}) };
}

export interface Target {
  id: string;
  label: string;
  kind: 'repo' | 'copilotHome' | 'userProfile';
  /** The repository folder, ~/.copilot, or the VS Code user folder. */
  root: string;
}

interface Place {
  /** A file or folder; for an mcp entry, the file the server is merged into. */
  path: string;
  /** hook files: the folder scripts go in. */
  hooksDir?: string;
  /** mcp: the key of the target file. */
  mcpKey?: string;
}

/** Where the entry goes in the target, or why it cannot go there. */
export function placeOf(e: ManifestEntry, t: Target): Place | { problem: string } {
  const no = (what: string): { problem: string } => ({ problem: `${what} are not read from ${t.kind === 'repo' ? 'a repository' : t.kind === 'copilotHome' ? '~/.copilot' : 'the VS Code user folder'}.` });
  const gh = path.join(t.root, '.github');
  switch (e.kind) {
    case 'skill':
      return t.kind === 'repo' ? { path: path.join(gh, 'skills', e.name) } : t.kind === 'copilotHome' ? { path: path.join(t.root, 'skills', e.name) } : no('Skills');
    case 'agent':
      return t.kind === 'repo' ? { path: path.join(gh, 'agents', `${e.name}.agent.md`) } : t.kind === 'copilotHome' ? { path: path.join(t.root, 'agents', `${e.name}.agent.md`) } : { path: path.join(t.root, 'prompts', `${e.name}.agent.md`) };
    case 'prompt':
      return t.kind === 'repo' ? { path: path.join(gh, 'prompts', `${e.name}.prompt.md`) } : t.kind === 'userProfile' ? { path: path.join(t.root, 'prompts', `${e.name}.prompt.md`) } : no('Prompt files');
    case 'instruction':
      if (e.variant === 'general') {
        if (e.name === 'AGENTS.md') return t.kind === 'repo' ? { path: path.join(t.root, 'AGENTS.md') } : no('AGENTS.md files');
        return t.kind === 'repo' ? { path: path.join(gh, 'copilot-instructions.md') } : t.kind === 'copilotHome' ? { path: path.join(t.root, 'copilot-instructions.md') } : no('Repository-wide instructions');
      }
      return t.kind === 'repo' ? { path: path.join(gh, 'instructions', `${e.name}.instructions.md`) } : t.kind === 'copilotHome' ? { path: path.join(t.root, 'instructions', `${e.name}.instructions.md`) } : { path: path.join(t.root, 'prompts', `${e.name}.instructions.md`) };
    case 'hook': {
      if (t.kind === 'userProfile') return no('Hook files');
      const dir = t.kind === 'repo' ? path.join(gh, 'hooks') : path.join(t.root, 'hooks');
      return { path: e.variant === 'folder' ? path.join(dir, e.name) : path.join(dir, `${e.name}.json`), hooksDir: dir };
    }
    case 'mcp':
      return t.kind === 'repo' ? { path: path.join(t.root, '.vscode', 'mcp.json'), mcpKey: 'servers' } : t.kind === 'copilotHome' ? { path: path.join(t.root, 'mcp-config.json'), mcpKey: 'mcpServers' } : { path: path.join(t.root, 'mcp.json'), mcpKey: 'servers' };
  }
}

const exists = (p: string): Promise<boolean> => fs.stat(p).then(() => true, () => false);

/** The hook file with every `.github/hooks/` script path pointed at the target's hooks folder, for a target that is not a repository. */
export function repointHook(text: string, scripts: string[], t: Target, hooksDir: string): string {
  if (!scripts.length || t.kind === 'repo') return text;
  const base = forward(hooksDir);
  return scripts.reduce((s, rel) => s.split(`.github/hooks/${rel}`).join(`${base}/${rel}`).split(`.github\\hooks\\${rel.replace(/\//g, '\\')}`).join(`${base}/${rel}`), text);
}

export interface Plan {
  /** Absolute paths written. */
  files: string[];
  exists?: string;
  notes: string[];
  problem?: string;
}

const scriptsOf = (e: ImportEntry): ZipEntry[] => e.files.filter((f) => f.name.startsWith('scripts/')).map((f) => ({ name: f.name.slice('scripts/'.length), data: f.data }));

/** What importing the entry would write, and what stands in the way. Reads; writes nothing. */
export async function planEntry(e: ImportEntry, t: Target): Promise<Plan> {
  const plan: Plan = { files: [], notes: [] };
  if (e.problem) return { ...plan, problem: e.problem };
  const place = placeOf(e, t);
  if ('problem' in place) return { ...plan, problem: place.problem };
  switch (e.kind) {
    case 'skill':
      plan.files = e.files.map((f) => path.join(place.path, ...f.name.split('/')));
      if (await exists(place.path)) plan.exists = place.path;
      return plan;
    case 'hook': {
      if (e.variant === 'folder') {
        plan.files = e.files.map((f) => path.join(place.path, ...f.name.split('/')));
        if (await exists(place.path)) plan.exists = place.path;
        return plan;
      }
      const scripts = scriptsOf(e);
      plan.files = [place.path, ...scripts.map((s) => path.join(place.hooksDir!, ...s.name.split('/')))];
      const clash: string[] = [];
      for (const f of plan.files) if (await exists(f)) clash.push(f);
      if (clash.length) plan.exists = clash.join(', ');
      if (scripts.length && t.kind !== 'repo') plan.notes.push('The script paths in the hook are rewritten to the target folder.');
      return plan;
    }
    case 'mcp': {
      plan.files = [place.path];
      const conf = JSON.parse(e.files[0].data.toString('utf8')) as { key?: string };
      let have: Record<string, unknown> = {};
      try {
        const json = parseJsonc(await fs.readFile(place.path, 'utf8')) as Record<string, unknown> | undefined;
        if (isRecord(json?.[place.mcpKey!])) have = json![place.mcpKey!] as Record<string, unknown>;
      } catch {
        // no file yet
      }
      if (e.name in have) plan.exists = `${e.name} in ${place.path}`;
      plan.notes.push(`${plan.exists ? 'Replaces' : 'Adds'} the server ${e.name}; the other servers in the file stay.`);
      if (conf.key && conf.key !== place.mcpKey) plan.notes.push(`It stood under ${conf.key}; the target file uses ${place.mcpKey}. The entry is copied as it is: check its type.`);
      return plan;
    }
    default:
      plan.files = [place.path];
      if (await exists(place.path)) plan.exists = place.path;
      return plan;
  }
}

async function backup(file: string, root: string, backupDir: string, label: string): Promise<void> {
  const rel = path.relative(root, file);
  const dest = path.join(backupDir, label, rel.startsWith('..') ? path.basename(file) : rel);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.cp(file, dest, { recursive: true });
}

async function writeInside(dir: string, files: ZipEntry[]): Promise<void> {
  for (const f of files) {
    const file = path.join(dir, ...f.name.split('/'));
    if (path.relative(dir, file).startsWith('..')) throw new Error(`${f.name} leaves the folder.`);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, f.data);
  }
}

const eolOf = (text: string): string => (text.includes('\r\n') ? '\r\n' : '\n');

/**
 * Writes the entry. A clash is an error unless `replace` is set; `replace` copies what stands in the way to
 * `<backupDir>/<label>/` first. Returns what it did.
 */
export async function applyEntry(e: ImportEntry, t: Target, replace: boolean, backupDir: string): Promise<'written' | 'skipped'> {
  const plan = await planEntry(e, t);
  if (plan.problem) throw new Error(plan.problem);
  if (plan.exists && !replace) return 'skipped';
  const place = placeOf(e, t) as Place;
  const label = path.basename(t.root) || 'target';
  switch (e.kind) {
    case 'skill':
    case 'hook':
      if (e.kind === 'skill' || e.variant === 'folder') {
        if (await exists(place.path)) {
          await backup(place.path, t.root, backupDir, label);
          await fs.rm(place.path, { recursive: true, force: true });
        }
        await writeInside(place.path, e.files.filter((f) => !f.name.split('/').some((s) => SKIP.has(s))));
        return 'written';
      } else {
        const scripts = scriptsOf(e);
        for (const f of plan.files) if (await exists(f)) await backup(f, t.root, backupDir, label);
        const json = e.files.find((f) => f.name === 'hooks.json')!.data.toString('utf8');
        await fs.mkdir(path.dirname(place.path), { recursive: true });
        await fs.writeFile(place.path, repointHook(json, scripts.map((s) => s.name), t, place.hooksDir!), 'utf8');
        await writeInside(place.hooksDir!, scripts);
        return 'written';
      }
    case 'mcp': {
      const conf = JSON.parse(e.files[0].data.toString('utf8')) as { config: unknown };
      let text = '{}';
      if (await exists(place.path)) {
        await backup(place.path, t.root, backupDir, label);
        text = await fs.readFile(place.path, 'utf8');
      }
      text = applyEdits(text, modify(text, [place.mcpKey!, e.name], conf.config, { formattingOptions: { insertSpaces: true, tabSize: 2, eol: eolOf(text) } }));
      await fs.mkdir(path.dirname(place.path), { recursive: true });
      await fs.writeFile(place.path, text, 'utf8');
      return 'written';
    }
    default:
      if (await exists(place.path)) await backup(place.path, t.root, backupDir, label);
      await fs.mkdir(path.dirname(place.path), { recursive: true });
      await fs.writeFile(place.path, e.files[0].data);
      return 'written';
  }
}
