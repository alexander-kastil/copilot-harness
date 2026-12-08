// Git worktrees of a repository: `git worktree list --porcelain` with each worktree's changes, upstream and the Copilot sessions
// that ran in it, plus remove and prune. Ported from Claude Harness's worktrees.ts. No vscode import; git is injected.
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { WorktreeInfo, WorktreeSession } from '../shared/worktrees';
import type { AllSessions } from './all-sessions';
import { folderOf, mergeSessions } from './overview';

/** `out` is stdout on success and the error text on failure; `err` is stderr always (`git worktree prune -v` reports there). */
export type Git = (args: string[], cwd: string) => Promise<{ code: number; out: string; err?: string }>;

export const gitRun: Git = (args, cwd) =>
  new Promise((resolve) => {
    execFile('git', args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
      resolve({ code, out: code === 0 ? String(stdout) : String(stderr || stdout || (err && err.message) || ''), err: String(stderr || '') });
    });
  });

interface Raw {
  path: string;
  head: string;
  branch?: string;
  detached: boolean;
  bare: boolean;
  locked?: string;
  prunable?: string;
}

/** Parses `git worktree list --porcelain`: blocks separated by a blank line, one `key value` per line. */
export function parseWorktrees(text: string): Raw[] {
  const list: Raw[] = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    let cur: Raw | undefined;
    for (const line of block.split(/\r?\n/)) {
      const space = line.indexOf(' ');
      const key = space < 0 ? line : line.slice(0, space);
      const value = space < 0 ? '' : line.slice(space + 1);
      if (key === 'worktree') {
        cur = { path: value, head: '', detached: false, bare: false };
        list.push(cur);
      } else if (!cur) continue;
      else if (key === 'HEAD') cur.head = value.slice(0, 7);
      else if (key === 'branch') cur.branch = value.replace(/^refs\/heads\//, '');
      else if (key === 'detached') cur.detached = true;
      else if (key === 'bare') cur.bare = true;
      else if (key === 'locked') cur.locked = value || 'locked';
      else if (key === 'prunable') cur.prunable = value || 'prunable';
    }
  }
  return list;
}

/** Branches whose upstream is gone, from `git for-each-ref` with the track text. */
export function goneBranches(text: string): Set<string> {
  const gone = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const [name, track] = line.split('\t');
    if (name && track && track.trim() === '[gone]') gone.add(name);
  }
  return gone;
}

export const same = (a: string, b: string): boolean => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** The Copilot sessions whose working folder is exactly the folder asked for, newest first. */
export function sessionsLookup(all: AllSessions | undefined): (dir: string) => Promise<WorktreeSession[]> {
  const merged = all ? mergeSessions(all) : [];
  return async (dir) =>
    merged
      .filter((s) => {
        const folder = folderOf(s.workspace);
        return folder !== undefined && same(folder, dir);
      })
      .map((s) => ({ id: s.id, title: s.title ?? `Session ${s.id.slice(0, 8)}`, end: Date.parse(s.end ?? s.start ?? '') || 0 }))
      .sort((a, b) => b.end - a.end);
}

export interface ListDeps {
  git?: Git;
  /** The sessions whose working folder is exactly this folder. */
  sessionsOf: (dir: string) => Promise<WorktreeSession[]>;
  now?: number;
}

const DAY = 24 * 60 * 60 * 1000;

/** Every worktree of the repo at `repo`, with its facts. Rejects with git's message when `repo` is not a repository. */
export async function listWorktrees(repo: string, days: number, deps: ListDeps): Promise<WorktreeInfo[]> {
  const git = deps.git ?? gitRun;
  const now = deps.now ?? Date.now();
  const listed = await git(['worktree', 'list', '--porcelain'], repo);
  if (listed.code !== 0) throw new Error(listed.out.trim().split(/\r?\n/).pop() || 'git worktree list failed');
  const raws = parseWorktrees(listed.out);
  const refs = await git(['for-each-ref', '--format=%(refname:short)\t%(upstream:track)', 'refs/heads'], repo);
  const gone = refs.code === 0 ? goneBranches(refs.out) : new Set<string>();
  return Promise.all(
    raws.map(async (r, i): Promise<WorktreeInfo> => {
      const exists = !r.prunable && fs.existsSync(r.path);
      let changes: number | undefined;
      let upstream: string | undefined;
      let ahead: number | undefined;
      let behind: number | undefined;
      if (exists && !r.bare) {
        const st = await git(['status', '--porcelain'], r.path);
        if (st.code === 0) changes = st.out.split(/\r?\n/).filter(Boolean).length;
        if (r.branch) {
          const up = await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], r.path);
          if (up.code === 0) {
            upstream = up.out.trim();
            const counts = await git(['rev-list', '--left-right', '--count', '@{u}...HEAD'], r.path);
            const m = /^(\d+)\s+(\d+)/.exec(counts.out.trim());
            if (counts.code === 0 && m) {
              behind = Number(m[1]);
              ahead = Number(m[2]);
            }
          }
        }
      }
      const sessions = r.bare ? [] : await deps.sessionsOf(r.path).catch(() => []);
      const main = i === 0;
      const branchGone = !!r.branch && gone.has(r.branch);
      const stale: string[] = [];
      if (!main) {
        if (r.prunable) stale.push(`Git reports it prunable: ${r.prunable}.`);
        if (branchGone) stale.push(`The upstream of ${r.branch} is gone.`);
        if (!sessions.some((s) => s.end >= now - days * DAY)) stale.push(`No Copilot session in the last ${days} days.`);
      }
      return { path: r.path, branch: r.branch, head: r.head, main, bare: r.bare, detached: r.detached, prunable: r.prunable, locked: r.locked, changes, upstream, ahead, behind, branchGone, sessions, stale };
    })
  );
}

const lastLine = (text: string): string => text.trim().split(/\r?\n/).filter(Boolean).pop() ?? '';

export interface OpResult {
  note: string;
  failed?: boolean;
}

/** `git worktree remove` without `--force`: git itself refuses a worktree with changes or one that is locked, and its refusal is the note. */
export async function removeWorktree(repo: string, target: WorktreeInfo, git: Git = gitRun): Promise<OpResult> {
  if (target.main) return { note: 'The repository folder itself is not removed.', failed: true };
  const r = await git(['worktree', 'remove', target.path], repo);
  return r.code === 0 ? { note: `Removed ${target.path}.` } : { note: `Could not remove it: ${lastLine(r.out)}`, failed: true };
}

/** What `git worktree prune` would delete: git's own lines, one per record whose folder is gone. */
export async function pruneCandidates(repo: string, git: Git = gitRun): Promise<string[]> {
  const dry = await git(['worktree', 'prune', '--dry-run', '-v'], repo);
  return dry.code === 0 ? `${dry.out}\n${dry.err ?? ''}`.split(/\r?\n/).filter(Boolean) : [];
}

export async function pruneWorktrees(repo: string, git: Git = gitRun): Promise<OpResult> {
  const gonePaths = await pruneCandidates(repo, git);
  if (!gonePaths.length) return { note: 'Nothing to prune.' };
  const r = await git(['worktree', 'prune'], repo);
  return r.code === 0 ? { note: `Pruned ${gonePaths.length} ${gonePaths.length === 1 ? 'record' : 'records'}.` } : { note: `Could not prune: ${lastLine(r.out)}`, failed: true };
}
