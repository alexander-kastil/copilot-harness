import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, test } from 'node:test';
import {
  applyAgentsMdExport,
  formatAgentsMdExportReport,
  planAgentsMdExport,
  resolveSingleNestedDir,
} from '../../src/readers/agents-md-export';
import { parseMarkdown } from '../../src/readers/claude-import';

const temps: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-agents-md-'));
  temps.push(dir);
  return dir;
}

function writeFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

afterEach(() => {
  while (temps.length) {
    fs.rmSync(temps.pop()!, { recursive: true, force: true });
  }
});

test('resolveSingleNestedDir detects clean single-directory applyTo globs and ignores root or multi-globs', () => {
  const ws = makeTempDir();
  fs.mkdirSync(path.join(ws, 'src', 'api'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'docs'), { recursive: true });

  assert.equal(resolveSingleNestedDir(ws, 'src/api/**'), 'src/api');
  assert.equal(resolveSingleNestedDir(ws, './docs/*.md'), 'docs');
  assert.equal(resolveSingleNestedDir(ws, '**'), undefined);
  assert.equal(resolveSingleNestedDir(ws, '**/*.ts, **/*.tsx'), undefined);
  assert.equal(resolveSingleNestedDir(ws, 'nonexistent/**'), undefined);
});

test('planAgentsMdExport and applyAgentsMdExport convert .github harness to AGENTS.md, nested AGENTS.md, and .agents/skills without touching .github', () => {
  const ws = makeTempDir();
  fs.mkdirSync(path.join(ws, 'src', 'api'), { recursive: true });

  writeFile(path.join(ws, '.github', 'copilot-instructions.md'), '# Demo Repo\n\nUse strict TypeScript and run npm test.\n');
  writeFile(
    path.join(ws, '.github', 'instructions', 'api.instructions.md'),
    '---\napplyTo: "src/api/**"\ndescription: API conventions\n---\nAlways validate payloads with Zod.\n',
  );
  writeFile(
    path.join(ws, '.github', 'instructions', 'tests.instructions.md'),
    '---\napplyTo: "**/*.test.ts, **/*.spec.ts"\ndescription: Test guidelines\n---\nAvoid flaky timers in unit tests.\n',
  );
  writeFile(
    path.join(ws, '.github', 'skills', 'release-check', 'SKILL.md'),
    '---\nname: release-check\ndescription: Validates release readiness\n---\nRun lint, tests, and packaging.\n',
  );
  writeFile(path.join(ws, '.github', 'skills', 'release-check', 'scripts', 'check.sh'), '#!/bin/sh\necho ok\n');
  writeFile(
    path.join(ws, '.github', 'prompts', 'create-pr.prompt.md'),
    '---\ndescription: Drafts a concise PR description\n---\nSummarize changes for ${input:branch:Branch}.\n',
  );
  // Prompt with same slug as existing skill -> skill wins
  writeFile(
    path.join(ws, '.github', 'prompts', 'release-check.prompt.md'),
    '---\ndescription: Should not clobber release-check skill\n---\nPrompt version.\n',
  );
  writeFile(
    path.join(ws, '.github', 'agents', 'reviewer.agent.md'),
    '---\nname: Reviewer\ndescription: Reviews code for correctness\ntools: [read, search]\n---\nFocus on edge cases and regressions.\n',
  );

  const originalCopilotMd = fs.readFileSync(path.join(ws, '.github', 'copilot-instructions.md'), 'utf8');

  const plan = planAgentsMdExport(ws, { nestedScopedRules: true });
  assert.equal(plan.hasContent, true);
  assert.equal(plan.rootAgentsMdExists, false);
  assert.equal(plan.nestedTargets.length, 1);
  assert.equal(plan.nestedTargets[0].dir, 'src/api');
  assert.equal(plan.skills.length, 1);
  assert.equal(plan.promptsAsSkills.length, 1);
  assert.equal(plan.promptsAsSkills[0].slug, 'create-pr');
  assert.equal(plan.agents.length, 1);

  const report = applyAgentsMdExport(plan, { existingMode: 'skip' });
  assert.equal(report.entries.filter((e) => e.status === 'created').length, 4);

  // .github/ stays 100% intact
  assert.equal(fs.readFileSync(path.join(ws, '.github', 'copilot-instructions.md'), 'utf8'), originalCopilotMd);

  // Root AGENTS.md includes general instructions, inline multi-glob rule, nested pointer, custom agent, and skills index
  const rootAgents = fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8');
  assert.match(rootAgents, /Use strict TypeScript/);
  assert.match(rootAgents, /## Scoped Rules/);
  assert.match(rootAgents, /Avoid flaky timers/);
  assert.match(rootAgents, /`src\/api\/AGENTS\.md`/);
  assert.match(rootAgents, /## Custom Agents/);
  assert.match(rootAgents, /Reviewer/);
  assert.match(rootAgents, /## Skills/);
  assert.match(rootAgents, /`release-check`/);
  assert.match(rootAgents, /`create-pr`/);

  // Nested src/api/AGENTS.md exists with API rules
  const nestedAgents = fs.readFileSync(path.join(ws, 'src', 'api', 'AGENTS.md'), 'utf8');
  assert.match(nestedAgents, /Always validate payloads with Zod/);

  // Exported skills in .agents/skills/ include scripts and converted prompt
  assert.equal(fs.existsSync(path.join(ws, '.agents', 'skills', 'release-check', 'scripts', 'check.sh')), true);
  const promptSkill = parseMarkdown(fs.readFileSync(path.join(ws, '.agents', 'skills', 'create-pr', 'SKILL.md'), 'utf8'));
  assert.equal(promptSkill.data.name, 'create-pr');
  assert.match(promptSkill.body, /the argument the user gave/);

  const summary = formatAgentsMdExportReport(plan, report);
  assert.match(summary, /4 created/);
});

test('applyAgentsMdExport honors skip, overwrite, and append when AGENTS.md already exists', () => {
  const ws = makeTempDir();
  writeFile(path.join(ws, '.github', 'copilot-instructions.md'), '# Repo Rules\n\nNew Copilot rule.\n');
  writeFile(path.join(ws, 'AGENTS.md'), '# Hand-Written AGENTS.md\n\nExisting custom note.\n');

  // 1. Skip
  const planSkip = planAgentsMdExport(ws);
  assert.equal(planSkip.rootAgentsMdExists, true);
  const resSkip = applyAgentsMdExport(planSkip, { existingMode: 'skip' });
  assert.equal(resSkip.entries[0].status, 'skipped');
  assert.match(fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8'), /Existing custom note/);
  assert.doesNotMatch(fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8'), /New Copilot rule/);

  // 2. Append
  const resAppend = applyAgentsMdExport(planSkip, { existingMode: 'append' });
  assert.equal(resAppend.entries[0].status, 'appended');
  const appended = fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8');
  assert.match(appended, /Existing custom note/);
  assert.match(appended, /Exported from \.github Copilot harness/);
  assert.match(appended, /New Copilot rule/);

  // 3. Overwrite
  const resOverwrite = applyAgentsMdExport(planSkip, { existingMode: 'overwrite' });
  assert.equal(resOverwrite.entries[0].status, 'overwritten');
  const overwritten = fs.readFileSync(path.join(ws, 'AGENTS.md'), 'utf8');
  assert.doesNotMatch(overwritten, /Existing custom note/);
  assert.match(overwritten, /New Copilot rule/);
});

test('planAgentsMdExport reports empty plan cleanly when no .github harness files exist', () => {
  const ws = makeTempDir();
  const plan = planAgentsMdExport(ws);
  assert.equal(plan.hasContent, false);
  const report = applyAgentsMdExport(plan);
  assert.equal(report.entries.length, 0);
});
