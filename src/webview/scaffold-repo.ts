// Scaffold Repo Harness: the form on the Sync instructions page that writes starter Copilot instruction files into a
// repository. Preview lists what would be created or skipped; Create writes the missing files after a confirm card.
import { parseAreas, type ScaffoldFile, type ScaffoldForm, type ScaffoldToWebview } from '../shared/scaffold-repo';
import { post } from './bridge';
import { el, icon, plural } from './dom';
import { confirmAt } from './hunt-confirm';

export interface ScaffoldSection {
  root: HTMLElement;
  /** Shows the form for a repository folder; undefined (Global) shows a note instead. */
  setDir(dir: string | undefined): void;
  onMessage(message: ScaffoldToWebview): void;
}

type Plan = { files: ScaffoldFile[]; applied: boolean; error?: string };

export function createScaffoldSection(): ScaffoldSection {
  const root = el('section', { className: 'scaffold-section' });
  const forms = new Map<string, { summary: string; areas: string; rules: string }>();
  let dir: string | undefined;
  let plan: Plan | undefined;
  let planBox: HTMLElement | undefined;
  let create: HTMLButtonElement | undefined;

  const formOf = (): ScaffoldForm => {
    const f = forms.get(dir ?? '') ?? { summary: '', areas: '', rules: '' };
    return { summary: f.summary, areas: parseAreas(f.areas), rules: f.rules.split(/\r?\n/) };
  };
  const todo = () => plan?.files.filter((x) => x.action === 'create') ?? [];

  // The plan list and the Create button follow the last Preview; typing in the form clears them without a redraw.
  function drawPlan(): void {
    if (!planBox || !create) return;
    const p = plan;
    create.disabled = !p || !todo().length || p.applied;
    create.title = !p ? 'Create\nPreview first: the preview lists the files this creates.' : todo().length ? 'Create\nWrites the missing files. Existing files are never touched.' : 'Create\nEvery file exists already.';
    planBox.replaceChildren();
    if (!p) return;
    if (p.error) {
      planBox.append(el('div', { className: 'dv-notice warn' }, icon('warning'), el('span', {}, p.error)));
      return;
    }
    planBox.append(
      el(
        'div',
        { className: 'scaffold-plan', role: 'list', 'aria-label': 'Files' },
        p.files.map((x) => {
          const made = x.action === 'create' && p.applied;
          return el('div', { className: 'scaffold-file', role: 'listitem' }, icon(made ? 'check' : x.action === 'create' ? 'new-file' : 'circle-slash'), el('span', { className: 'scaffold-rel' }, x.rel), el('span', { className: `tag ${x.action === 'create' ? 'ok' : 'none'}` }, made ? 'created' : x.action === 'create' ? 'create' : 'exists'));
        })
      )
    );
  }

  function draw(): void {
    root.replaceChildren(el('h2', { className: 'scaffold-title' }, icon('new-folder'), 'Scaffold Repo Harness'));
    planBox = create = undefined;
    if (!dir) {
      root.append(el('div', { className: 'empty flush' }, 'Pick a repository above: a scaffold writes into one repository.'));
      return;
    }
    const where = dir;
    const f = forms.get(where) ?? { summary: '', areas: '', rules: '' };
    forms.set(where, f);
    const field = (label: string, hint: string, key: 'summary' | 'areas' | 'rules', placeholder: string) => {
      const area = el('textarea', { className: 'scaffold-input', rows: 3, placeholder, 'aria-label': label }) as HTMLTextAreaElement;
      area.value = f[key];
      area.addEventListener('input', () => {
        f[key] = area.value;
        if (plan) {
          plan = undefined;
          drawPlan();
        }
      });
      return el('label', { className: 'scaffold-field' }, el('span', { className: 'scaffold-label' }, label), el('span', { className: 'scaffold-hint' }, hint), area);
    };
    const preview = el('button', { type: 'button', className: 'payg-btn secondary', title: 'Preview\nLists the files a scaffold would create or skip. Writes nothing.', onclick: () => post({ type: 'scaffoldPreview', dir: where, form: formOf() }) }, icon('eye'), 'Preview');
    create = el(
      'button',
      {
        type: 'button',
        className: 'payg-btn',
        onclick: (e: MouseEvent) => {
          const files = todo();
          const kept = (plan?.files.length ?? 0) - files.length;
          confirmAt(e.currentTarget as HTMLElement, {
            title: `Create ${plural(files.length, 'file')} in ${where.split(/[\\/]/).pop()}?`,
            sub: 'Only missing files are written',
            facts: [...files.map((x) => ({ glyph: 'new-file', text: x.rel })), ...(kept ? [{ glyph: 'circle-slash', text: `${plural(kept, 'existing file')} stay as they are` }] : [])],
            action: 'Create',
            actionGlyph: 'new-folder',
            onConfirm: () => post({ type: 'scaffoldApply', dir: where, form: formOf() }),
          });
        },
      },
      icon('new-folder'),
      'Create'
    );
    planBox = el('div', { className: 'scaffold-result' });
    root.append(
      el('div', { className: 'scaffold-fields' }, field('Summary', 'What the repository is and its stack, in one to three sentences.', 'summary', 'A booking site: Hugo front end, .NET API.'), field('Areas', 'One per line: name=globs. Each gets an instructions file with that applyTo.', 'areas', 'api=src/api/**\nui=src/ui/**'), field('Rules', 'One per line, written into both router files.', 'rules', 'Never commit secrets.')),
      el('div', { className: 'scaffold-actions' }, preview, create),
      planBox
    );
    drawPlan();
  }

  draw();
  return {
    root,
    setDir(next) {
      if (next === dir) return;
      dir = next;
      plan = undefined;
      draw();
    },
    onMessage(message) {
      if (message.dir !== dir) return;
      // After Create the files exist, so the reply lists them as existing: the created ones stay marked from the last plan.
      plan = message.applied && plan ? { files: plan.files, applied: true, error: message.error } : { files: message.files, applied: false, error: message.error };
      drawPlan();
    },
  };
}
