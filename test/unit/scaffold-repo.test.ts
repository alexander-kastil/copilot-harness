import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { applyScaffold, parseAreas, planScaffold, scaffoldTexts } from '../../src/readers/scaffold-repo';

const empty = () => fs.mkdtempSync(path.join(process.env.TEST_TMP ?? os.tmpdir(), 'scaffold-'));

test('parseAreas reads name=globs lines and ignores the rest', () => {
  assert.deepEqual(parseAreas('api=src/api/**\nno equals\n=x\nui = src/ui/**, docs/**\nempty='), [
    { name: 'api', globs: 'src/api/**' },
    { name: 'ui', globs: 'src/ui/**, docs/**' },
  ]);
});

test('a scaffold without areas writes the router files, a starter instructions file and an empty hooks file', () => {
  const dir = empty();
  try {
    const form = { summary: 'A booking site.', areas: [], rules: ['Never commit secrets.', '', '- Keep it small.'] };
    assert.deepEqual(planScaffold(dir, form).map((f) => [f.rel, f.action]), [
      ['.github/copilot-instructions.md', 'create'],
      ['AGENTS.md', 'create'],
      ['.github/instructions/starter.instructions.md', 'create'],
      ['.github/hooks/hooks.json', 'create'],
    ]);
    assert.equal(fs.existsSync(path.join(dir, 'AGENTS.md')), false);
    applyScaffold(dir, form);
    const router = fs.readFileSync(path.join(dir, '.github/copilot-instructions.md'), 'utf8');
    assert.match(router, /A booking site\./);
    assert.match(router, /- Never commit secrets\.\n- Keep it small\./);
    assert.match(fs.readFileSync(path.join(dir, '.github/instructions/starter.instructions.md'), 'utf8'), /^---\napplyTo: "\*\*"\n---/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '.github/hooks/hooks.json'), 'utf8')), { version: 1, hooks: {} });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('each area gets its own instructions file with its globs, and an existing file is never overwritten', () => {
  const dir = empty();
  try {
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'mine\n');
    const form = { summary: '', areas: [{ name: 'API Layer', globs: 'src/api/**' }, { name: 'ui', globs: 'src/ui/**,docs/**' }], rules: [] };
    const made = applyScaffold(dir, form);
    assert.equal(made.includes('AGENTS.md'), false);
    assert.equal(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'), 'mine\n');
    assert.match(fs.readFileSync(path.join(dir, '.github/instructions/api-layer.instructions.md'), 'utf8'), /applyTo: "src\/api\/\*\*"/);
    assert.match(fs.readFileSync(path.join(dir, '.github/instructions/ui.instructions.md'), 'utf8'), /applyTo: "src\/ui\/\*\*,docs\/\*\*"/);
    assert.equal(planScaffold(dir, form).every((f) => f.action === 'skip'), true);
    assert.equal(scaffoldTexts(dir, form).some((f) => f.rel.endsWith('starter.instructions.md')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
