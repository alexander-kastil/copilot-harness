import { before, test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { addSkillName, applyFix, planRepo, repairFrontmatter } from '../../src/readers/fix-harness';
import { parseFrontmatter } from '../../src/readers/frontmatter';

// Fixtures are written under out/test-tmp (inside the repo, never in a user folder).
const root = path.resolve(__dirname, '..', '..', '..');
const work = path.join(root, 'out', 'test-tmp', 'fix-harness');
const repo = path.join(work, 'proj');
const backup = path.join(work, 'backup');

const write = (file: string, text: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const at = (...p: string[]): string => path.join(repo, ...p);

before(() => {
  fs.rmSync(work, { recursive: true, force: true });
  // An old chat mode, and one whose agent file exists already.
  write(at('.github', 'chatmodes', 'planner.chatmode.md'), '---\ndescription: Plans work\ntools: [read]\n---\nPlan.\n');
  write(at('.github', 'chatmodes', 'taken.chatmode.md'), '---\ndescription: x\n---\n');
  write(at('.github', 'agents', 'taken.agent.md'), '---\nname: taken\ndescription: x\n---\n');
  // Files in the folder of another kind.
  write(at('.github', 'agents', 'review.prompt.md'), '---\ndescription: Review\n---\nReview.\n');
  write(at('.github', 'prompts', 'style.instructions.md'), '---\napplyTo: "**/*.ts"\n---\nStyle.\n');
  write(at('.github', 'prompts', 'fine.prompt.md'), '---\ndescription: ok\n---\n');
  // A hook file Copilot does not read, and one it does.
  write(at('.github', 'hooks.json'), '{"version":1,"hooks":{"preToolUse":[{"type":"command","command":"echo hi"}]}}');
  write(at('.github', 'hooks', 'audit.json'), '{"version":1,"hooks":{"sessionStart":[]}}');
  // Frontmatter that does not parse: not closed, and a colon in a plain value.
  write(at('.github', 'agents', 'open.agent.md'), '---\nname: open\ndescription: Not closed\n\n# Open\nBody\n');
  write(at('.github', 'agents', 'colon.agent.md'), '---\nname: colon\ndescription: Use when: the user asks\n---\nBody\n');
  write(at('.github', 'agents', 'hopeless.agent.md'), '---\njust some text\n---\nBody\n');
  write(at('.github', 'agents', 'good.agent.md'), '---\nname: good\ndescription: fine\n---\n');
  // A skill without a name, and a skill folder whose name is not a valid skill name.
  write(at('.github', 'skills', 'nameless', 'SKILL.md'), '---\ndescription: Does a thing\n---\nBody\n');
  write(at('.github', 'skills', 'Bad_Folder', 'SKILL.md'), '---\ndescription: Does a thing\n---\nBody\n');
});

test('repairFrontmatter closes an open block and quotes a colon', () => {
  const open = repairFrontmatter('---\nname: x\ndescription: y\n\n# T\n');
  assert.ok(open && 'text' in open);
  assert.equal(open.text, '---\nname: x\ndescription: y\n---\n\n# T\n');
  assert.ok(parseFrontmatter(open.text).ok);
  const colon = repairFrontmatter('---\r\nname: x\r\ndescription: Use when: asked\r\n---\r\nBody\r\n');
  assert.ok(colon && 'text' in colon);
  assert.equal(colon.text, '---\r\nname: x\r\ndescription: "Use when: asked"\r\n---\r\nBody\r\n');
  assert.equal(parseFrontmatter(colon.text).data?.description, 'Use when: asked');
});

test('repairFrontmatter leaves good files alone and reports what it cannot fix', () => {
  assert.equal(repairFrontmatter('---\nname: x\n---\nbody'), undefined);
  assert.equal(repairFrontmatter('no frontmatter at all'), undefined);
  const bad = repairFrontmatter('---\njust some text\n---\nBody');
  assert.ok(bad && 'problem' in bad);
  const none = repairFrontmatter('---\n\n# T\n');
  assert.ok(none && 'problem' in none);
});

test('addSkillName adds the folder name after the opening line', () => {
  const r = addSkillName('---\ndescription: d\n---\nB\n', 'my-skill');
  assert.ok(r && 'text' in r);
  assert.equal(r.text, '---\nname: my-skill\ndescription: d\n---\nB\n');
  assert.equal(addSkillName('---\nname: a\n---\n', 'a'), undefined);
  assert.ok('problem' in (addSkillName('---\ndescription: d\n---\n', 'Bad_Folder') ?? {}));
});

test('planRepo lists each problem once, with its fix', async () => {
  const plan = await planRepo(repo);
  const by = Object.fromEntries(plan.map((f) => [f.file, f]));
  assert.equal(by['.github/chatmodes/planner.chatmode.md'].rule, 'chatmode');
  assert.equal(by['.github/chatmodes/planner.chatmode.md'].to, '.github/agents/planner.agent.md');
  assert.equal(by['.github/chatmodes/planner.chatmode.md'].blocked, undefined);
  assert.match(by['.github/chatmodes/taken.chatmode.md'].blocked ?? '', /already exists/);
  assert.equal(by['.github/agents/review.prompt.md'].to, '.github/prompts/review.prompt.md');
  assert.equal(by['.github/prompts/style.instructions.md'].to, '.github/instructions/style.instructions.md');
  assert.equal(by['.github/hooks.json'].rule, 'hooks-location');
  assert.equal(by['.github/hooks.json'].to, '.github/hooks/hooks.json');
  assert.equal(by['.github/agents/open.agent.md'].rule, 'frontmatter');
  assert.ok(by['.github/agents/open.agent.md'].text?.includes('\n---\n'));
  assert.equal(by['.github/agents/colon.agent.md'].rule, 'frontmatter');
  assert.ok(by['.github/agents/hopeless.agent.md'].blocked);
  assert.equal(by['.github/skills/nameless/SKILL.md'].rule, 'skill-name');
  assert.ok(by['.github/skills/Bad_Folder/SKILL.md'].blocked);
  for (const ok of ['.github/agents/good.agent.md', '.github/prompts/fine.prompt.md', '.github/hooks/audit.json']) assert.equal(by[ok], undefined, ok);
  assert.equal(new Set(plan.map((f) => f.id)).size, plan.length);
});

test('applyFix copies the original aside, then moves and repairs', async () => {
  const plan = await planRepo(repo);
  for (const f of plan.filter((p) => !p.blocked)) await applyFix(f, backup);
  assert.ok(fs.existsSync(at('.github', 'agents', 'planner.agent.md')));
  assert.ok(!fs.existsSync(at('.github', 'chatmodes', 'planner.chatmode.md')));
  assert.ok(fs.existsSync(at('.github', 'chatmodes', 'taken.chatmode.md')), 'a blocked file stays');
  assert.ok(fs.existsSync(at('.github', 'prompts', 'review.prompt.md')));
  assert.ok(fs.existsSync(at('.github', 'instructions', 'style.instructions.md')));
  assert.ok(fs.existsSync(at('.github', 'hooks', 'hooks.json')));
  assert.ok(!fs.existsSync(at('.github', 'hooks.json')));
  assert.ok(parseFrontmatter(fs.readFileSync(at('.github', 'agents', 'open.agent.md'), 'utf8')).ok);
  assert.equal(parseFrontmatter(fs.readFileSync(at('.github', 'agents', 'colon.agent.md'), 'utf8')).data?.description, 'Use when: the user asks');
  assert.equal(parseFrontmatter(fs.readFileSync(at('.github', 'skills', 'nameless', 'SKILL.md'), 'utf8')).name, 'nameless');
  // The original of a rewritten file is in the backup, byte for byte.
  assert.equal(fs.readFileSync(path.join(backup, 'proj', '.github', 'agents', 'open.agent.md'), 'utf8'), '---\nname: open\ndescription: Not closed\n\n# Open\nBody\n');
  // Nothing is left to fix except what needs a human.
  const again = await planRepo(repo);
  assert.deepEqual(again.filter((f) => !f.blocked), []);
});

test('applyFix refuses a blocked fix and a target that appeared since the plan', async () => {
  const plan = await planRepo(repo);
  const blocked = plan.find((f) => f.blocked)!;
  await assert.rejects(applyFix(blocked, backup));
  write(at('.github', 'chatmodes', 'late.chatmode.md'), '---\ndescription: x\n---\n');
  const late = (await planRepo(repo)).find((f) => f.file.endsWith('late.chatmode.md'))!;
  write(at('.github', 'agents', 'late.agent.md'), '---\nname: late\ndescription: x\n---\n');
  await assert.rejects(applyFix(late, backup), /already exists/);
});
