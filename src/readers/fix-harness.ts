// Plans and applies the repairs of Fix Harness: old `.chatmode.md` files, files in the folder of another kind, a hook file
// Copilot does not read, frontmatter that does not parse, a skill without a name. Ported from Claude Harness's fixSettings
// (plan first, change nothing until the user confirms), but the repairs are the panel's own: Copilot has no repair script.
// Locations follow the VS Code docs: agents in .github/agents (*.agent.md), prompts in .github/prompts (*.prompt.md),
// instructions in .github/instructions (*.instructions.md), hook files in .github/hooks/*.json. No vscode import.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { KINDS, type CustomizationItem } from '../shared/customizations';
import type { FixItem, FixRule } from '../shared/fix-harness';
import { readWorkspace } from './customizations';
import { isFile, listFiles, readJson } from './customization-scan';
import { parseFrontmatter } from './frontmatter';

/** A fix with the absolute paths and the new text the apply step needs. */
export interface PlannedFix extends FixItem {
  abs: string;
  toAbs?: string;
  /** The repaired file text, when the content changes. */
  text?: string;
}

type Folder = 'agents' | 'prompts' | 'instructions';
const SUFFIX: [string, Folder][] = [
  ['.agent.md', 'agents'],
  ['.prompt.md', 'prompts'],
  ['.instructions.md', 'instructions'],
];
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const rel = (repo: string, file: string): string => path.relative(repo, file).replace(/\\/g, '/');
const same = (a: string, b: string): boolean => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

// ---------------------------------------------------------------------------------------------------------------------
// Frontmatter repair

export type Repair = { text: string; changes: string[] } | { problem: string } | undefined;

const KEY_LINE = /^([A-Za-z_][\w.-]*):(?:\s+(.*?))?\s*$/;

/** A plain scalar YAML cannot read: a colon followed by a space, a trailing colon, or a leading indicator. */
function needsQuotes(value: string): boolean {
  if (!value || /^["'\[{|>#]/.test(value)) return false;
  return /:\s/.test(value) || value.endsWith(':') || /^[@`%*&!]/.test(value);
}

const quote = (v: string): string => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/**
 * Repairs the frontmatter block of a markdown file: closes a block that has no closing line, and quotes plain values that hold
 * a colon. undefined when the file needs no repair; a problem when it cannot be repaired safely.
 */
export function repairFrontmatter(src: string): Repair {
  const fm = parseFrontmatter(src);
  if (!fm.present || fm.ok) return undefined;
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const bom = src.startsWith('﻿') ? '﻿' : '';
  let lines = src.replace(/^﻿/, '').split(/\r?\n/);
  const changes: string[] = [];

  let end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---');
  if (end < 0) {
    // No closing line: the block runs over the key lines, their continuations and comments, up to the first line that is none.
    let last = 0;
    for (let i = 1; i < lines.length; i++) {
      const l = lines[i];
      if (KEY_LINE.test(l) || /^\s+\S/.test(l) || /^\s*-\s/.test(l) || /^\s*#/.test(l)) last = i;
      else break;
    }
    if (last === 0) return { problem: 'The frontmatter is not closed and holds no key lines to close it after.' };
    lines = [...lines.slice(0, last + 1), '---', ...lines.slice(last + 1)];
    end = last + 1;
    changes.push(`Closes the frontmatter with --- after line ${last + 1}.`);
    if (parseFrontmatter(lines.join('\n')).ok) return { text: bom + lines.join(eol), changes };
  }

  const quoted: string[] = [];
  for (let i = 1; i < end; i++) {
    const m = KEY_LINE.exec(lines[i]);
    if (m && m[2] && needsQuotes(m[2])) {
      lines[i] = `${m[1]}: ${quote(m[2])}`;
      quoted.push(m[1]);
    }
  }
  if (quoted.length) changes.push(`Quotes the value of ${quoted.join(', ')}: YAML reads a colon followed by a space as a new key.`);
  const repaired = parseFrontmatter(lines.join('\n'));
  if (!repaired.ok || !repaired.keys.length) return { problem: 'The frontmatter does not parse and no safe repair was found; open the file and fix it by hand.' };
  return { text: bom + lines.join(eol), changes };
}

/** Adds `name: <folder>` after the opening line of a SKILL.md frontmatter that has no name. */
export function addSkillName(src: string, folder: string): { text: string; changes: string[] } | { problem: string } | undefined {
  const fm = parseFrontmatter(src);
  if (!fm.present || !fm.ok || fm.name || fm.keys.includes('name')) return undefined;
  if (!NAME_RE.test(folder) || folder.length > 64) return { problem: `The folder name "${folder}" is not a valid skill name (lowercase a-z, 0-9 and single hyphens), so it cannot be used as the name.` };
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const t = src.replace(/^﻿/, '');
  const bom = src.startsWith('﻿') ? '﻿' : '';
  const first = t.indexOf('\n');
  if (first < 0) return undefined;
  return { text: `${bom}${t.slice(0, first + 1)}name: ${folder}${eol}${t.slice(first + 1)}`, changes: [`Adds name: ${folder} (the folder name) to the frontmatter.`] };
}

// ---------------------------------------------------------------------------------------------------------------------
// Plan

async function readText(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

const isHookJson = async (file: string): Promise<boolean> => {
  const json = await readJson(file);
  const data = json?.data as { hooks?: unknown } | undefined;
  return !!json?.ok && !!data && typeof data === 'object' && !!data.hooks && typeof data.hooks === 'object' && !Array.isArray(data.hooks);
};

/** The fixes of one repository, one per file. Reads files; changes nothing. */
export async function planRepo(repo: string): Promise<PlannedFix[]> {
  const gh = path.join(repo, '.github');
  const byFile = new Map<string, PlannedFix>();
  const claimed = new Set<string>();
  const add = (rule: FixRule, abs: string, label: string, changes: string[], extra: Partial<PlannedFix> = {}): PlannedFix => {
    const fix: PlannedFix = { id: `${repo}::${rel(repo, abs)}`, rule, repo, file: rel(repo, abs), label, changes, abs, ...extra };
    if (fix.toAbs) fix.to = rel(repo, fix.toAbs);
    byFile.set(abs.toLowerCase(), fix);
    return fix;
  };
  const taken = new Set<string>();
  const targetFree = async (toAbs: string): Promise<string | undefined> => {
    if (taken.has(toAbs.toLowerCase()) || (await fs.stat(toAbs).then(() => true, () => false))) return `${rel(repo, toAbs)} already exists.`;
    taken.add(toAbs.toLowerCase());
    return undefined;
  };

  // The old chat modes: .github/chatmodes/**/*.chatmode.md, and a .chatmode.md that already sits in .github/agents.
  const modeFiles = [
    ...(await listFiles(path.join(gh, 'chatmodes'), (n) => n.toLowerCase().endsWith('.chatmode.md'))),
    ...(await listFiles(path.join(gh, 'agents'), (n) => n.toLowerCase().endsWith('.chatmode.md'))),
  ];
  for (const file of modeFiles) {
    claimed.add(file.toLowerCase());
    const toAbs = path.join(gh, 'agents', `${path.basename(file).slice(0, -'.chatmode.md'.length)}.agent.md`);
    const blocked = same(toAbs, file) ? undefined : await targetFree(toAbs);
    add('chatmode', file, 'An old chat mode: Copilot custom agents are .agent.md files in .github/agents', [`Moves it to ${rel(repo, toAbs)}; the content stays.`], { toAbs, ...(blocked ? { blocked } : {}) });
  }

  // A file in the folder of another kind.
  for (const folder of ['agents', 'prompts', 'instructions'] as const) {
    for (const file of await listFiles(path.join(gh, folder), (n) => SUFFIX.some(([s]) => n.toLowerCase().endsWith(s)))) {
      if (claimed.has(file.toLowerCase())) continue;
      const hit = SUFFIX.find(([s]) => file.toLowerCase().endsWith(s));
      if (!hit || hit[1] === folder) continue;
      claimed.add(file.toLowerCase());
      const toAbs = path.join(gh, hit[1], path.basename(file));
      const blocked = await targetFree(toAbs);
      add('wrong-folder', file, `A ${hit[0]} file in .github/${folder}: Copilot reads it from .github/${hit[1]}`, [`Moves it to ${rel(repo, toAbs)}.`], { toAbs, ...(blocked ? { blocked } : {}) });
    }
  }

  // A hook file at .github/hooks.json: Copilot reads .github/hooks/*.json.
  const loose = path.join(gh, 'hooks.json');
  if ((await isFile(loose)) && (await isHookJson(loose))) {
    const toAbs = path.join(gh, 'hooks', 'hooks.json');
    const blocked = await targetFree(toAbs);
    add('hooks-location', loose, 'A hook file at .github/hooks.json: Copilot reads hook files from .github/hooks/*.json', [`Moves it to ${rel(repo, toAbs)}.`], { toAbs, ...(blocked ? { blocked } : {}) });
  }

  // Frontmatter that does not parse, and skills without a name: the files the inventory reports as invalid or incomplete,
  // and the chat mode files, which the inventory does not list.
  const items = (await readWorkspace({ workspaceFolders: [repo], parentLookup: false })).filter(
    (i: CustomizationItem) => !i.readOnly && !i.inParent && KINDS[i.kind].markdown && (i.status === 'invalid' || i.status === 'incomplete') && path.resolve(i.file).toLowerCase().startsWith(path.resolve(repo).toLowerCase() + path.sep)
  );
  const files = new Map<string, { skill: boolean }>();
  for (const i of items) files.set(path.resolve(i.file), { skill: i.kind === 'skill' || i.kind === 'deterministic' });
  for (const f of modeFiles) files.set(path.resolve(f), { skill: false });
  for (const [file, { skill }] of files) {
    const src = await readText(file);
    if (src === undefined) continue;
    const existing = byFile.get(file.toLowerCase());
    let repair: Repair | ReturnType<typeof addSkillName> = repairFrontmatter(src);
    let rule: FixRule = 'frontmatter';
    let label = 'The frontmatter does not parse';
    if (!repair && skill) {
      repair = addSkillName(src, path.basename(path.dirname(file)));
      rule = 'skill-name';
      label = 'The SKILL.md frontmatter has no name';
    }
    if (!repair) continue;
    if ('problem' in repair) {
      if (existing) existing.changes.push(repair.problem);
      else add(rule, file, label, [], { blocked: repair.problem });
      continue;
    }
    if (existing) {
      existing.text = repair.text;
      existing.changes.push(...repair.changes);
    } else add(rule, file, label, repair.changes, { text: repair.text });
  }
  return [...byFile.values()].sort((a, b) => a.file.localeCompare(b.file));
}

// ---------------------------------------------------------------------------------------------------------------------
// Apply

const inside = (repo: string, p: string): boolean => path.resolve(p).toLowerCase().startsWith(path.resolve(repo).toLowerCase() + path.sep);

/** Copies the original to `<backupDir>/<repo name>/<relative path>`, then applies the fix. Throws with a sentence on failure. */
export async function applyFix(fix: PlannedFix, backupDir: string): Promise<void> {
  if (fix.blocked) throw new Error(fix.blocked);
  if (!inside(fix.repo, fix.abs) || (fix.toAbs && !inside(fix.repo, fix.toAbs))) throw new Error('The path leaves the repository.');
  if (!(await isFile(fix.abs))) throw new Error(`${fix.file} is gone.`);
  if (fix.toAbs && !same(fix.toAbs, fix.abs) && (await fs.stat(fix.toAbs).then(() => true, () => false))) throw new Error(`${fix.to} already exists.`);
  const dest = path.join(backupDir, path.basename(fix.repo), ...fix.file.split('/'));
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.copyFile(fix.abs, dest);
  if (fix.toAbs) {
    await fs.mkdir(path.dirname(fix.toAbs), { recursive: true });
    if (fix.text !== undefined) {
      await fs.writeFile(fix.toAbs, fix.text, 'utf8');
      if (!same(fix.toAbs, fix.abs)) await fs.rm(fix.abs);
    } else await fs.rename(fix.abs, fix.toAbs);
    // The folder a file left stays only when something else is in it.
    for (let dir = path.dirname(fix.abs); inside(fix.repo, dir) && dir !== path.join(fix.repo, '.github'); dir = path.dirname(dir)) {
      if ((await fs.readdir(dir).catch(() => ['x'])).length) break;
      await fs.rmdir(dir).catch(() => undefined);
    }
  } else if (fix.text !== undefined) await fs.writeFile(fix.abs, fix.text, 'utf8');
}
