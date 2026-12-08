// Sync instructions across tools: one instruction file of a scope is the source, the others are the targets. This file plans
// and writes; the host asks first. No vscode import. Formats, from each tool's docs:
//   .github/copilot-instructions.md  (GitHub Copilot repository-wide instructions, plain markdown)
//   AGENTS.md                        (Copilot coding agent and chat, Codex, Cursor; plain markdown)
//   CLAUDE.md                        (Claude Code; VS Code Copilot Chat reads it too)
//   ~/.copilot/copilot-instructions.md (Copilot CLI user-level), ~/.codex/AGENTS.md (Codex), ~/.agents/AGENTS.md (Cline),
//   ~/.gemini/GEMINI.md (Gemini CLI), ~/.claude/CLAUDE.md (Claude Code)
// Path-scoped `*.instructions.md` files carry an `applyTo` frontmatter of their own, so they are counted and never written.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { SyncData, SyncSourceInfo, SyncState, SyncTargetInfo } from '../shared/instruction-sync';
import { importsOf } from './pointers';
import type { Env } from './paths';

interface Spot {
  id: string;
  tool: string;
  label: string;
  file: string;
}

export interface SyncTarget extends SyncTargetInfo {
  /** What the sync writes. */
  expected: string;
}

export interface SyncPlan {
  scope: string;
  global: boolean;
  source: SyncSourceInfo;
  spots: { id: string; label: string; exists: boolean }[];
  targets: SyncTarget[];
  scoped: number;
}

const norm = (text: string) => text.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').trimEnd();
const read = (file: string): string | undefined => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};
const plain = (source: string) => `${source.replace(/\r\n/g, '\n').trimEnd()}\n`;
const slash = (p: string) => p.split(path.sep).join('/');
const tilde = (file: string, home: string) => (file.startsWith(home) ? `~${slash(file.slice(home.length))}` : file);

/** The instruction files of a repository, in the order a missing source falls back: Copilot first. */
export function repoSpots(dir: string): Spot[] {
  const claude = fs.existsSync(path.join(dir, 'CLAUDE.md')) || !fs.existsSync(path.join(dir, '.claude', 'CLAUDE.md')) ? 'CLAUDE.md' : '.claude/CLAUDE.md';
  const rows: [string, string][] = [
    ['.github/copilot-instructions.md', 'GitHub Copilot'],
    ['AGENTS.md', 'Copilot, Codex, Cursor'],
    [claude, 'Claude Code'],
  ];
  return rows.map(([rel, tool]) => ({ id: rel, tool, label: rel, file: path.join(dir, ...rel.split('/')) }));
}

/** The user-level instruction files, Copilot CLI first. */
export function globalSpots(env: Env): Spot[] {
  const rows: [string, string, string[]][] = [
    ['Copilot CLI', '.copilot', ['copilot-instructions.md']],
    ['Codex', '.codex', ['AGENTS.md']],
    ['Cline', '.agents', ['AGENTS.md']],
    ['Gemini CLI', '.gemini', ['GEMINI.md']],
    ['Claude Code', '.claude', ['CLAUDE.md']],
  ];
  return rows.map(([tool, folder, rest]) => {
    const file = path.join(env.home, folder, ...rest);
    const label = tilde(file, env.home);
    return { id: label, tool, label, file };
  });
}

/** How many `*.instructions.md` files the scope holds (below .github/instructions, or ~/.copilot/instructions). */
export function scopedInstructions(root: string): number {
  let n = 0;
  const walk = (d: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory() && depth < 4) walk(path.join(d, e.name), depth + 1);
      else if (e.isFile() && e.name.endsWith('.instructions.md')) n++;
    }
  };
  walk(root, 0);
  return n;
}

/**
 * Where each target of a scope stands against its source. `dir` is the repository folder, undefined for Global. `sourceId`
 * names the source; without it the first existing file of the scope is the source.
 */
export function planInstructionSync(scope: string, dir: string | undefined, env: Env, sourceId?: string): SyncPlan {
  const global = !dir;
  const spots = global ? globalSpots(env) : repoSpots(dir);
  const texts = new Map(spots.map((s) => [s.id, read(s.file)]));
  const chosen = spots.find((s) => s.id === sourceId) ?? spots.find((s) => texts.get(s.id) !== undefined) ?? spots[0];
  const text = texts.get(chosen.id);
  const source: SyncSourceInfo = { id: chosen.id, label: chosen.label, file: chosen.file, exists: text !== undefined, chars: text?.length ?? 0, imports: text ? importsOf(text).length : 0 };
  const targets: SyncTarget[] = [];
  if (text !== undefined) {
    for (const s of spots) {
      if (s.id === chosen.id) continue;
      const have = texts.get(s.id);
      const expected = plain(text);
      const state: SyncState = have === undefined ? 'missing' : norm(have) === norm(expected) ? 'same' : 'differs';
      targets.push({ id: s.id, tool: s.tool, label: s.label, file: s.file, exists: have !== undefined, state, expected });
    }
  }
  const scoped = scopedInstructions(global ? path.join(env.home, '.copilot', 'instructions') : path.join(dir, '.github', 'instructions'));
  return { scope, global, source, spots: spots.map((s) => ({ id: s.id, label: s.label, exists: texts.get(s.id) !== undefined })), targets, scoped };
}

export const syncData = (plan: SyncPlan, wrote?: string[]): SyncData => ({
  scope: plan.scope,
  global: plan.global,
  source: plan.source,
  sources: plan.spots,
  targets: plan.targets.map(({ expected: _e, ...t }) => t),
  scoped: plan.scoped,
  wrote,
});

/** Writes the chosen targets, each existing file copied under `backupDir` first. Returns the ids written. */
export function writeInstructionSync(plan: SyncPlan, ids: string[], backupDir: string): string[] {
  const done: string[] = [];
  for (const t of plan.targets) {
    if (!ids.includes(t.id) || t.state === 'same') continue;
    if (t.exists) {
      const to = path.join(backupDir, t.id.replace(/^~[\\/]/, '').replace(/[\\/]/g, '__'));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(t.file, to);
    }
    fs.mkdirSync(path.dirname(t.file), { recursive: true });
    fs.writeFileSync(t.file, t.expected);
    done.push(t.id);
  }
  return done;
}
