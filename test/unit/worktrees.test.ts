import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { goneBranches, listWorktrees, parseWorktrees, pruneCandidates, pruneWorktrees, removeWorktree } from '../../src/readers/worktrees';

// The fixture repository lives on the code drive, never in a real repository.
const ROOT = path.join('D:/claude-scratch/copilot-harness-features/specialist-3/fixtures', `wt-${process.pid}`);
const repo = path.join(ROOT, 'repo');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

function fixture(): void {
  fs.rmSync(ROOT, { recursive: true, force: true });
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'one');
}

test('parseWorktrees reads blocks, detached, locked and prunable entries', () => {
  const text = ['worktree /r', 'HEAD 1234567890abcdef', 'branch refs/heads/main', '', 'worktree /r-x', 'HEAD abcdef1234567', 'detached', 'locked busy', 'prunable gitdir file points to non-existent location', ''].join('\n');
  const list = parseWorktrees(text);
  assert.equal(list.length, 2);
  assert.deepEqual([list[0].branch, list[0].head, list[0].detached], ['main', '1234567', false]);
  assert.deepEqual([list[1].detached, list[1].locked, list[1].prunable?.startsWith('gitdir')], [true, 'busy', true]);
  assert.deepEqual([...goneBranches('a\t[gone]\nb\t\nc\t[ahead 1]')], ['a']);
});

test('list with sessions and stale tags, remove and prune on a fixture repository', async () => {
  fixture();
  try {
    const made = { path: path.join(ROOT, 'repo-one') };
    git(repo, 'worktree', 'add', '-q', '-b', 'feature/one', made.path);

    const now = Date.now();
    const sessionsOf = async (dir: string) => (path.resolve(dir).toLowerCase() === path.resolve(repo).toLowerCase() ? [{ id: 's1', title: 'Main work', end: now - 3600e3 }] : []);
    const list = await listWorktrees(repo, 14, { sessionsOf, now });
    assert.equal(list.length, 2);
    assert.equal(list[0].main, true);
    assert.deepEqual(list[0].stale, []);
    assert.equal(list[0].sessions[0].title, 'Main work');
    assert.equal(list[1].branch, 'feature/one');
    assert.equal(list[1].changes, 0);
    assert.deepEqual(list[1].stale, ['No Copilot session in the last 14 days.']);

    fs.writeFileSync(path.join(made.path!, 'dirty.txt'), 'x');
    const dirty = (await listWorktrees(repo, 14, { sessionsOf, now }))[1];
    assert.equal(dirty.changes, 1);
    const refused = await removeWorktree(repo, dirty);
    assert.equal(refused.failed, true);
    assert.ok(fs.existsSync(made.path!));
    assert.equal((await removeWorktree(repo, list[0])).failed, true);

    fs.rmSync(path.join(made.path!, 'dirty.txt'));
    const removed = await removeWorktree(repo, dirty);
    assert.equal(removed.failed, undefined, removed.note);
    assert.ok(!fs.existsSync(made.path!));
    assert.equal((await listWorktrees(repo, 14, { sessionsOf, now })).length, 1);

    const second = { path: path.join(ROOT, 'repo-two') };
    git(repo, 'worktree', 'add', '-q', '-b', 'feature/two', second.path);
    fs.rmSync(second.path, { recursive: true, force: true });
    const stale = (await listWorktrees(repo, 14, { sessionsOf, now }))[1];
    assert.ok(stale.prunable);
    assert.ok(stale.stale.some((x) => x.startsWith('Git reports it prunable')));
    assert.equal((await pruneCandidates(repo)).length, 1);
    assert.equal((await pruneWorktrees(repo)).note, 'Pruned 1 record.');
    assert.equal((await pruneWorktrees(repo)).note, 'Nothing to prune.');
  } finally {
    fs.rmSync(ROOT, { recursive: true, force: true });
  }
});

test('listWorktrees rejects with git\'s message outside a repository', async () => {
  fs.mkdirSync(ROOT, { recursive: true });
  try {
    await assert.rejects(listWorktrees(ROOT, 14, { sessionsOf: async () => [] }), /not a git repository|fatal/i);
  } finally {
    fs.rmSync(ROOT, { recursive: true, force: true });
  }
});
