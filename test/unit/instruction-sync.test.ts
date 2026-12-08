import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { planInstructionSync, scopedInstructions, syncData, writeInstructionSync } from '../../src/readers/instruction-sync';
import type { Env } from '../../src/readers/paths';

function tree(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(process.env.TEST_TMP ?? os.tmpdir(), 'instrsync-'));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
const envOf = (home: string): Env => ({ home, platform: 'win32' });

test('a repo plan takes copilot-instructions.md as the source and marks the others missing, same or differs', () => {
  const dir = tree({ '.github/copilot-instructions.md': '# Rules\r\nUse tabs.  \r\n', 'AGENTS.md': '# Rules\nUse tabs.\n', 'CLAUDE.md': 'Other text\n' });
  try {
    const plan = planInstructionSync(dir, dir, envOf(dir));
    assert.equal(plan.source.id, '.github/copilot-instructions.md');
    assert.deepEqual(plan.targets.map((t) => [t.id, t.state]), [['AGENTS.md', 'same'], ['CLAUDE.md', 'differs']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the source can be chosen, and a missing target is created from it', () => {
  const dir = tree({ 'AGENTS.md': '# From agents\n@docs/extra.md\n```\n@fenced.md\n```\n' });
  try {
    const plan = planInstructionSync(dir, dir, envOf(dir));
    assert.equal(plan.source.id, 'AGENTS.md');
    assert.equal(plan.source.imports, 1);
    assert.deepEqual(plan.targets.map((t) => [t.id, t.state]), [['.github/copilot-instructions.md', 'missing'], ['CLAUDE.md', 'missing']]);
    const chosen = planInstructionSync(dir, dir, envOf(dir), 'CLAUDE.md');
    assert.equal(chosen.source.exists, false);
    assert.deepEqual(chosen.targets, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('writeInstructionSync writes the chosen targets, backs up an overwritten file and leaves the source alone', () => {
  const dir = tree({ '.github/copilot-instructions.md': 'Source text\n', 'AGENTS.md': 'Old text\n', 'CLAUDE.md': 'Keep me\n' });
  const backup = path.join(dir, '_backup');
  try {
    const plan = planInstructionSync(dir, dir, envOf(dir));
    const done = writeInstructionSync(plan, ['AGENTS.md'], backup);
    assert.deepEqual(done, ['AGENTS.md']);
    assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), 'Source text\n');
    assert.equal(fs.readFileSync(path.join(backup, 'AGENTS.md'), 'utf8'), 'Old text\n');
    assert.equal(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8'), 'Keep me\n');
    assert.equal(fs.readFileSync(path.join(dir, '.github/copilot-instructions.md'), 'utf8'), 'Source text\n');
    assert.deepEqual(writeInstructionSync(planInstructionSync(dir, dir, envOf(dir)), ['AGENTS.md'], backup), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the global plan starts from ~/.copilot/copilot-instructions.md and targets the other tools', () => {
  const home = tree({ '.copilot/copilot-instructions.md': 'Global rules\n', '.codex/AGENTS.md': 'Global rules\n', '.copilot/instructions/a.instructions.md': '---\napplyTo: "**"\n---\n' });
  try {
    const plan = planInstructionSync('global', undefined, envOf(home));
    assert.equal(plan.global, true);
    assert.equal(plan.source.label, '~/.copilot/copilot-instructions.md');
    assert.deepEqual(plan.targets.map((t) => [t.label, t.state]), [['~/.codex/AGENTS.md', 'same'], ['~/.agents/AGENTS.md', 'missing'], ['~/.gemini/GEMINI.md', 'missing'], ['~/.claude/CLAUDE.md', 'missing']]);
    assert.equal(plan.scoped, 1);
    assert.equal('expected' in syncData(plan).targets[0], false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('scopedInstructions counts *.instructions.md files below a folder and is zero for a missing one', () => {
  const dir = tree({ '.github/instructions/a.instructions.md': 'x', '.github/instructions/sub/b.instructions.md': 'x', '.github/instructions/readme.md': 'x' });
  try {
    assert.equal(scopedInstructions(path.join(dir, '.github', 'instructions')), 2);
    assert.equal(scopedInstructions(path.join(dir, 'nope')), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
