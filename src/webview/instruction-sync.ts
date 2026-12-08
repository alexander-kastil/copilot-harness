// Sync instructions: one instruction file of a scope is the source; the other tools' files are the targets. Each row says
// whether the target exists and matches, and opens the compare. Scaffold Repo Harness sits below as a form for a repository.
// Ported from Claude Harness's sync-tools page; the source is any of the scope's files, not only CLAUDE.md.
import type { InstructionSyncToWebview, SyncData, SyncScope, SyncState, SyncTargetInfo } from '../shared/instruction-sync';
import type { ScaffoldToWebview } from '../shared/scaffold-repo';
import { post } from './bridge';
import { cmd, cmdBar, cmdBox } from './cmd-bar';
import { el, icon, plural } from './dom';
import { confirmAt } from './hunt-confirm';
import { registerToolPage } from './nav-tools';
import { onPage, showPage } from './pages';
import { createScaffoldSection } from './scaffold-repo';
import { gridTable } from './tables';

const STATE_TONE: Record<SyncState, string> = { same: 'ok', differs: 'warn', missing: 'none' };
const STATE_WORD: Record<SyncState, string> = { same: 'in sync', differs: 'differs', missing: 'missing' };
const STATE_TIP: Record<SyncState, string> = {
  same: 'In sync\nThis file holds the source text as the tool reads it.',
  differs: 'Differs\nThis file exists and its text is not the source text. Compare shows both side by side; Sync overwrites it after a backup.',
  missing: 'Missing\nThe tool has no instruction file here. Sync creates it.',
};

registerToolPage({ id: 'instruction-sync', label: 'Sync instructions', glyph: 'sync', tip: 'Sync instructions\nKeep copilot-instructions.md, AGENTS.md and CLAUDE.md aligned, and scaffold a repository harness.' });

export interface InstructionSyncPage {
  root: HTMLElement;
  onMessage(message: InstructionSyncToWebview | ScaffoldToWebview): void;
}

export function createInstructionSyncPage(): InstructionSyncPage {
  const root = el('section', { className: 'main instruction-sync-page' });
  const scaffold = createScaffoldSection();
  let scopes: SyncScope[] = [];
  let scope: string | undefined;
  let source: string | undefined;
  let data: SyncData | undefined;
  let picks = new Set<string>();
  let showScaffold = false;

  const ask = () => {
    if (scope) post({ type: 'syncInstrRead', scope, source });
  };
  let picked = false;
  const pickScope = (id: string) => {
    picked = true;
    scope = id;
    source = undefined;
    data = undefined;
    picks = new Set();
    draw();
    ask();
  };
  const scopeLabel = () => scopes.find((s) => s.id === scope)?.label ?? 'Global';

  function draw(): void {
    root.replaceChildren();
    scaffold.setDir(scope && scope !== 'global' ? scope : undefined);
    const select = el(
      'select',
      { className: 'payg-input scope-select', 'aria-label': 'Scope', title: 'Scope\nGlobal syncs the user-level files; a repository syncs the files in its folder.', onchange: (e: Event) => pickScope((e.target as HTMLSelectElement).value) },
      scopes.map((s) => el('option', { value: s.id, selected: s.id === scope }, s.label))
    );
    const sourceSelect = data
      ? el(
          'select',
          {
            className: 'payg-input scope-select',
            'aria-label': 'Source',
            title: 'Source\nThe file whose text the other files receive.',
            onchange: (e: Event) => {
              source = (e.target as HTMLSelectElement).value;
              picks = new Set();
              ask();
            },
          },
          data.sources.map((s) => el('option', { value: s.id, selected: s.id === data!.source.id }, `${s.label}${s.exists ? '' : ' (missing)'}`))
        )
      : null;
    const todo = data ? data.targets.filter((t) => picks.has(t.id) && t.state !== 'same') : [];
    const sync = el(
      'button',
      {
        type: 'button',
        className: 'payg-btn',
        disabled: !todo.length,
        title: todo.length ? `Sync\nWrites the chosen files from ${data?.source.label}. A card names every file first, and the files it overwrites are backed up.` : 'Sync\nNo chosen file differs from the source.',
        onclick: (e: MouseEvent) => confirmSync(e.currentTarget as HTMLElement, todo),
      },
      icon('sync'),
      'Sync'
    );
    const scaffoldBtn = cmd('new-folder', 'Scaffold repo...', 'Scaffold Repo Harness\nCreates a starter .github/copilot-instructions.md, AGENTS.md, an instructions file and a hooks file in a repository. Only missing files are written.', () => {
      showScaffold = !showScaffold;
      draw();
    });
    scaffoldBtn.setAttribute('aria-pressed', String(showScaffold));
    const sub = !data ? 'Reading the instruction files...' : data.error ? data.error : data.source.exists ? `${data.source.label} to ${plural(data.targets.length, 'tool file')}` : `No instruction file in ${scopeLabel()}`;
    root.append(
      el(
        'header',
        { className: 'main-head detail-head' },
        el('div', { className: 'title' }, el('div', { className: 'dh-line' }, el('span', { className: 'dh-kind' }, icon('sync')), el('h1', {}, el('span', { className: 'dh-name' }, 'Sync instructions'))), el('div', { className: 'path' }, `${scopeLabel()} · ${sub}`)),
        cmdBar(cmdBox('Scope', select), cmdBox('Source', sourceSelect), cmdBox('Page', sync, scaffoldBtn))
      )
    );
    const body = el('div', { className: 'main-body' });
    root.append(body);
    if (data && !data.error) body.append(...tableOf(data));
    else body.append(el('div', { className: 'empty flush' }, data?.error ?? 'Reading the instruction files...'));
    if (showScaffold) body.append(scaffold.root);
  }

  function confirmSync(anchor: HTMLElement, todo: SyncTargetInfo[]): void {
    if (!data || !scope) return;
    const scopeId = scope;
    const sourceId = data.source.id;
    confirmAt(anchor, {
      title: `Sync ${data.global ? 'the global' : 'this repository\'s'} instructions to ${plural(todo.length, 'file')}?`,
      sub: `${data.source.label} is not changed. Files it overwrites are backed up first.`,
      facts: todo.map((t) => ({ glyph: t.exists ? 'edit' : 'new-file', text: `${t.exists ? 'Overwrites' : 'Creates'} ${t.file}` })),
      action: 'Sync',
      actionGlyph: 'sync',
      onConfirm: () => post({ type: 'syncInstrWrite', scope: scopeId, source: sourceId, targets: todo.map((t) => t.id) }),
    });
  }

  function tableOf(d: SyncData): Node[] {
    if (!d.source.exists) return [el('div', { className: 'empty flush' }, `There is no ${d.source.label}, so there is nothing to sync. Pick another source above.`)];
    const out: Node[] = [
      el(
        'div',
        { className: 'sync-source', title: `Source\n${d.source.file}` },
        icon('markdown'),
        el('span', { className: 'sync-name' }, d.source.label),
        el('span', { className: 'tag' }, `${d.source.chars.toLocaleString()} chars`),
        d.source.imports ? el('span', { className: 'tag warn', title: 'Imports\nOther tools do not follow @imports: the text of this file is copied as it stands, the imported files are not.' }, plural(d.source.imports, 'import')) : null
      ),
      gridTable<SyncTargetInfo>(
        [
          {
            head: '',
            track: '48px',
            cell: (t) =>
              el('input', {
                type: 'checkbox',
                role: 'switch',
                checked: picks.has(t.id),
                disabled: t.state === 'same',
                'aria-label': `Sync ${t.label}`,
                onchange: (e: Event) => {
                  (e.target as HTMLInputElement).checked ? picks.add(t.id) : picks.delete(t.id);
                  draw();
                },
              }),
            title: (t) => (t.state === 'same' ? 'Already in sync' : 'Include in Sync'),
          },
          { head: 'File', track: 'minmax(160px, 2fr)', cls: 'at-name', cell: (t) => [icon(t.exists ? 'file' : 'new-file'), el('span', { className: 'at-label' }, t.label)], title: (t) => t.file },
          { head: 'Tool', track: 'minmax(100px, 1.2fr)', muted: true, cell: (t) => t.tool },
          { head: 'State', track: '96px', cell: (t) => el('span', { className: `tag ${STATE_TONE[t.state]}` }, STATE_WORD[t.state]), title: (t) => STATE_TIP[t.state] },
          {
            head: 'Compare',
            track: '72px',
            cell: (t) =>
              el('button', { type: 'button', className: 'icon-btn', title: `Compare\nOpens ${t.exists ? t.label : 'an empty file'} and what the sync would write side by side.`, 'aria-label': `Compare ${t.label}`, onclick: () => post({ type: 'syncInstrDiff', scope: d.scope, source: d.source.id, target: t.id }) }, icon('diff')),
          },
        ],
        d.targets,
        'Instruction files'
      ),
    ];
    if (d.scoped) out.push(el('div', { className: 'sync-note' }, `${plural(d.scoped, 'path-scoped *.instructions.md file')} here stay as they are: each has its own applyTo.`));
    if (d.wrote?.length) out.push(el('div', { className: 'sync-note' }, `Wrote ${plural(d.wrote.length, 'file')}.`));
    return out;
  }

  draw();
  onPage((id) => {
    if (id === 'instruction-sync') ask();
  });
  return {
    root,
    onMessage(message) {
      if (message.type === 'scaffoldPlan') {
        scaffold.onMessage(message);
        return;
      }
      if (message.type === 'syncInstrScopes') {
        scopes = message.scopes;
        // A repository first: it is what a person opening the page most often means; Global while none is listed.
        // Until a scope is picked, the default follows the list, which fills in after the nav has read the repositories.
        const want = picked ? scope : (scopes[1]?.id ?? 'global');
        if (!scope || want !== scope || !scopes.some((s) => s.id === scope)) {
          scope = want && scopes.some((s) => s.id === want) ? want : 'global';
          source = undefined;
          data = undefined;
          ask();
        }
        draw();
      } else if (message.type === 'syncInstr') {
        if (message.data.scope !== scope) return;
        data = message.data;
        picks = new Set(data.targets.filter((t) => t.state !== 'same').map((t) => t.id));
        draw();
      } else if (message.type === 'syncInstrOpen') {
        if (!scopes.some((s) => s.id === message.scope)) scopes = [...scopes, { id: message.scope, label: message.scope.split(/[\\/]/).pop() ?? message.scope }];
        showScaffold = !!message.scaffold;
        showPage('instruction-sync');
        pickScope(message.scope);
      }
    },
  };
}
