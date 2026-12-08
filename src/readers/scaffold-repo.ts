// Scaffold Repo Harness: the Copilot harness base of a repository, in one run. Creates only what is missing:
//   .github/copilot-instructions.md        the router Copilot loads for every request
//   AGENTS.md                              the same summary and rules for the agents that read AGENTS.md
//   .github/instructions/<area>.instructions.md  one per area, with `applyTo` globs (a starter file when no area is given)
//   .github/hooks/hooks.json               an empty hooks file, so the folder Copilot reads exists
// Pure: no vscode import.
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ScaffoldFile, ScaffoldForm } from '../shared/scaffold-repo';

const slug = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const rulesList = (rules: string[]) => rules.map((r) => r.trim()).filter(Boolean).map((r) => `- ${r.replace(/^[-*]\s+/, '')}`);

export { parseAreas } from '../shared/scaffold-repo';

/** The files a scaffold would write for a form, with their text. */
export function scaffoldTexts(dir: string, form: ScaffoldForm): { rel: string; text: string }[] {
  const name = path.basename(dir);
  const summary = form.summary.trim() || `Describe what ${name} is and its stack in one to three sentences.`;
  const rules = rulesList(form.rules);
  const rulesBlock = rules.length ? ['## Rules', '', ...rules, ''] : [];
  const areas = form.areas.filter((a) => slug(a.name) && a.globs.trim());
  const files: { rel: string; text: string }[] = [];
  files.push({
    rel: '.github/copilot-instructions.md',
    text: [
      `# ${name}`,
      '',
      summary,
      '',
      ...rulesBlock,
      '## Where the detail lives',
      '',
      '- `AGENTS.md`: the same summary for the agents that read it (Copilot coding agent, Codex, Cursor).',
      '- `.github/instructions/*.instructions.md`: one file per area, loaded when a file matching its `applyTo` is in context.',
      '',
    ].join('\n'),
  });
  files.push({ rel: 'AGENTS.md', text: [`# ${name}`, '', summary, '', ...rulesBlock, 'Repository-wide Copilot instructions live in `.github/copilot-instructions.md`.', ''].join('\n') });
  for (const a of areas.length ? areas : [{ name: 'starter', globs: '**' }]) {
    files.push({
      rel: `.github/instructions/${slug(a.name)}.instructions.md`,
      text: ['---', `applyTo: "${a.globs.trim().replace(/"/g, '\\"')}"`, '---', `# ${a.name.trim()} rules`, '', 'Add the rules only this area has: build, test and run commands, paths that are generated, ports.', ''].join('\n'),
    });
  }
  files.push({ rel: '.github/hooks/hooks.json', text: `${JSON.stringify({ version: 1, hooks: {} }, null, 2)}\n` });
  return files;
}

/** Per file: `create` when it is missing, `skip` when it already exists. Writes nothing. */
export function planScaffold(dir: string, form: ScaffoldForm): ScaffoldFile[] {
  return scaffoldTexts(dir, form).map((f) => ({ rel: f.rel, action: fs.existsSync(path.join(dir, ...f.rel.split('/'))) ? 'skip' : 'create' }));
}

/** Writes the missing files; an existing file is never touched. Returns the paths created. */
export function applyScaffold(dir: string, form: ScaffoldForm): string[] {
  const done: string[] = [];
  for (const f of scaffoldTexts(dir, form)) {
    const file = path.join(dir, ...f.rel.split('/'));
    if (fs.existsSync(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, f.text);
    done.push(f.rel);
  }
  return done;
}
