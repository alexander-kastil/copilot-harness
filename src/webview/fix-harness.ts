// The Fix Harness page: what is wrong in the harness files of every repository the nav lists, and the repairs. Ported from Claude
// Harness's "Fix settings and hooks": the host plans first, the page shows each change, and nothing is written until the confirm
// card's button is pressed. The host copies every original aside before it changes it.
import type { FixHarnessToWebview, FixItem, FixRepo, FixRule, FixState } from '../shared/fix-harness';
import type { ToWebview } from '../shared/messages';
import { post } from './bridge';
import { cmd, cmdBar, cmdBox } from './cmd-bar';
import { el, icon, plural } from './dom';
import { ask } from './market-ui';
import { registerToolPage } from './nav-tools';
import { showPage } from './pages';
import { gridTable } from './tables';

const RULE: Record<FixRule, { glyph: string; word: string }> = {
  chatmode: { glyph: 'robot', word: 'Old chat mode' },
  'wrong-folder': { glyph: 'file-symlink-directory', word: 'Wrong folder' },
  'hooks-location': { glyph: 'zap', word: 'Hook location' },
  frontmatter: { glyph: 'symbol-key', word: 'Frontmatter' },
  'skill-name': { glyph: 'mortar-board', word: 'Skill name' },
};

registerToolPage({ id: 'fix-harness', label: 'Fix harness', glyph: 'wrench', tip: 'Fix harness\nRepairs old .chatmode.md files, files in the wrong folder, a hook file Copilot does not read and frontmatter that does not parse, in every repository of the nav.' });

const fixable = (r: FixRepo): FixItem[] => r.fixes.filter((f) => !f.blocked);

export function createFixHarnessPage(): { root: HTMLElement; onMessage(m: ToWebview): void } {
  const root = el('section', { className: 'main fix-harness' });
  let state: FixState | undefined;
  let result: { ok: boolean; message: string } | undefined;

  const header = (sub: string): HTMLElement => {
    const all = (state?.repos ?? []).flatMap(fixable);
    return el(
      'header',
      { className: 'main-head detail-head' },
      el('div', { className: 'title' }, el('div', { className: 'dh-line' }, el('span', { className: 'dh-kind' }, icon('wrench')), el('h1', { title: 'Fix Harness' }, el('span', { className: 'dh-name' }, 'Fix Harness'))), el('div', { className: 'path' }, sub)),
      cmdBar(
        cmdBox(
          'Page',
          cmd('arrow-left', 'Back', 'Back to the overview', () => showPage('overview')),
          cmd('refresh', 'Rescan', 'Rescan\nReads every repository of the nav again.', () => post({ type: 'fixScan' }), !!state?.scanning)
        ),
        cmdBox(
          'Fix',
          cmd('wrench', 'Fix all', `Fix all\nApplies every fix of every repository after you confirm.`, (e) => confirm(e.currentTarget as HTMLElement, 'every repository', all), !all.length)
        )
      )
    );
  };

  const confirm = (anchor: HTMLElement, where: string, fixes: FixItem[]): void => {
    ask(
      anchor,
      {
        title: `Fix ${plural(fixes.length, 'file')} in ${where}`,
        text: 'Each original is copied to the extension storage first. Files the fix cannot repair safely are left as they are.',
        items: fixes.flatMap((f) => [`${f.file}${f.to ? ` to ${f.to}` : ''}`, ...f.changes.map((c) => `- ${c}`)]),
        label: `Fix ${plural(fixes.length, 'file')}`,
        glyph: 'wrench',
      },
      () => post({ type: 'fixApply', ids: fixes.map((f) => f.id) })
    );
  };

  const repoCard = (r: FixRepo): HTMLElement => {
    const todo = fixable(r);
    return el(
      'div',
      { className: 'recent market-card' },
      el(
        'div',
        { className: 'market-head' },
        icon('repo'),
        el('span', { className: 'label', title: r.path }, r.name),
        el('span', { className: 'tag' }, plural(r.fixes.length, 'problem')),
        el('span', { className: 'spacer' }),
        el('button', { type: 'button', className: 'payg-btn', disabled: !todo.length, onclick: (e: MouseEvent) => confirm(e.currentTarget as HTMLElement, r.name, todo) }, icon('wrench'), `Fix ${todo.length}...`)
      ),
      gridTable<FixItem>(
        [
          {
            head: 'File',
            track: 'minmax(160px, 2fr)',
            cls: 'at-name',
            cell: (f) => [
              icon(RULE[f.rule].glyph),
              el('span', { className: 'at-label', role: 'button', tabindex: '0', title: `Open ${f.file}`, onclick: () => post({ type: 'fixOpen', repo: r.path, file: f.file }), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); post({ type: 'fixOpen', repo: r.path, file: f.file }); } } }, f.file),
            ],
            title: (f) => f.file,
          },
          { head: 'Problem', track: 'minmax(140px, 2fr)', muted: true, cell: (f) => [el('span', { className: 'tag' }, RULE[f.rule].word), ` ${f.label}`], title: (f) => f.label },
          { head: 'Fix', track: 'minmax(140px, 2fr)', muted: true, wide: true, cell: (f) => (f.blocked ? el('span', { className: 'tag warn' }, f.blocked) : f.changes.join(' ')), title: (f) => (f.blocked ?? f.changes.join('\n')) },
        ],
        r.fixes,
        `Problems in ${r.name}`
      )
    );
  };

  const draw = (): void => {
    const body = el('div', { className: 'main-body' });
    if (result) {
      body.append(
        el('div', { className: `dv-notice market-notice${result.ok ? '' : ' warn'}`, role: 'status' }, icon(result.ok ? 'pass' : 'warning'), el('span', {}, result.message), el('button', { type: 'button', className: 'icon-btn', title: 'Dismiss', 'aria-label': 'Dismiss', onclick: () => { result = undefined; draw(); } }, icon('close')))
      );
    }
    if (!state || state.scanning) body.append(el('div', { className: 'empty flush' }, 'Reading the repositories...'));
    else if (!state.repos.length) body.append(el('div', { className: 'empty flush' }, state.scanned ? `Nothing to fix in ${plural(state.scanned, 'repository')}.` : 'No repository listed yet. Add one in the nav.'));
    else body.append(...state.repos.map(repoCard));
    const count = state?.repos.reduce((n, r) => n + r.fixes.length, 0) ?? 0;
    const sub = !state || state.scanning ? 'Reading...' : `${plural(count, 'problem')} in ${plural(state.repos.length, 'repository')} of ${state.scanned}`;
    root.replaceChildren(header(sub), body);
  };

  draw();

  return {
    root,
    onMessage(m) {
      const message = m as FixHarnessToWebview;
      if (message.type === 'fixState') {
        state = message.state;
        draw();
      } else if (message.type === 'fixResult') {
        const failed = message.failed.length;
        result = {
          ok: failed === 0,
          message: `${plural(message.applied, 'file')} fixed${message.backup ? `; originals are in ${message.backup}` : ''}.${failed ? ` ${failed} not fixed: ${message.failed[0].error}` : ''}`,
        };
        draw();
        post({ type: 'navRefresh' });
      }
    },
  };
}
