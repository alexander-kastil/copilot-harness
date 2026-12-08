// The Worktrees page: the git worktrees of one repository with their state and the Copilot sessions that ran in each, plus
// Remove and Prune. Remove and Prune ask on a card naming what git will do first.
import { DEFAULT_STALE_DAYS, STALE_DAY_CHOICES, type WorktreeInfo, type WorktreesState } from '../shared/worktrees';
import { post } from './bridge';
import { el, fmtAgo, icon, plural } from './dom';
import { confirmAt } from './hunt-confirm';
import { registerToolPage } from './nav-tools';
import { showPage } from './pages';

registerToolPage({ id: 'worktrees', label: 'Worktrees', glyph: 'git-branch', tip: 'Worktrees\nThe git worktrees of a repository with the Copilot sessions that ran in each.' });

export interface WorktreesPage {
  root: HTMLElement;
  update(state: WorktreesState): void;
}

const iconBtn = (name: string, title: string, onclick: (e: MouseEvent) => void, disabled = false): HTMLButtonElement =>
  el('button', { className: 'icon-btn', title, 'aria-label': title, onclick, disabled }, icon(name));

export function createWorktreesPage(): WorktreesPage {
  let state: WorktreesState = { repos: [], days: DEFAULT_STALE_DAYS, list: [], sessionsReady: false };

  const subtitle = el('div', { className: 'path meta' }, 'Reading...');
  const back = iconBtn('arrow-left', 'Back to the overview', () => showPage('overview'));
  const reload = iconBtn('refresh', 'Read the worktrees again', () => post({ type: 'worktreesRead', repo: state.repo, days: state.days }));
  const head = el('header', { className: 'main-head' }, icon('git-branch'), el('div', { className: 'title' }, el('h1', {}, 'Worktrees'), subtitle), back, reload);
  const controls = el('div', { className: 'wt-controls' });
  const note = el('div', { className: 'wt-note', role: 'status' });
  const results = el('div', { className: 'wt-list' });
  const root = el('section', { className: 'main worktrees-page' }, head, el('div', { className: 'main-body' }, controls, note, results));

  const readWith = (repo: string | undefined, days: number): void => post({ type: 'worktreesRead', repo, days });

  const remove = (w: WorktreeInfo, anchor: HTMLElement): void => {
    confirmAt(anchor, {
      title: 'Remove worktree',
      sub: w.path,
      facts: [
        { glyph: 'terminal', text: `Runs git worktree remove ${w.path}, without --force.` },
        w.changes ? { glyph: 'warning', text: `It has ${plural(w.changes, 'changed file')}, so git refuses until they are committed or discarded.` } : { glyph: 'trash', text: 'Its folder is deleted. The branch stays.' },
        ...(w.locked ? [{ glyph: 'lock', text: 'It is locked, so git refuses.' }] : []),
      ],
      action: 'Remove',
      actionGlyph: 'trash',
      onConfirm: () => post({ type: 'worktreesRemove', repo: state.repo!, path: w.path, days: state.days }),
    });
  };

  const prune = (anchor: HTMLElement): void => {
    const gone = state.list.filter((w) => w.prunable);
    confirmAt(anchor, {
      title: 'Prune worktrees',
      sub: state.repo,
      facts: [...gone.map((w) => ({ glyph: 'folder', text: w.path })), { glyph: 'terminal', text: 'Runs git worktree prune. Only records of worktrees whose folder is gone are deleted.' }],
      action: 'Prune',
      actionGlyph: 'trash',
      onConfirm: () => post({ type: 'worktreesPrune', repo: state.repo!, days: state.days }),
    });
  };

  const card = (w: WorktreeInfo): HTMLElement => {
    const last = w.sessions[0];
    const tags: (HTMLElement | null)[] = [
      w.main ? el('span', { className: 'tag', title: 'The repository folder itself' }, 'Main') : null,
      w.bare ? el('span', { className: 'tag' }, 'Bare') : null,
      w.detached ? el('span', { className: 'tag', title: 'HEAD is detached' }, 'Detached') : null,
      w.locked ? el('span', { className: 'tag', title: w.locked }, 'Locked') : null,
      w.prunable ? el('span', { className: 'tag warn', title: w.prunable }, 'Prunable') : null,
      w.stale.length ? el('span', { className: 'tag warn', title: w.stale.join('\n') }, 'Stale') : null,
    ];
    const facts = [
      w.changes === undefined ? null : w.changes ? `${plural(w.changes, 'changed file')}` : 'Clean',
      w.upstream ? `${w.upstream}${w.ahead ? `, ${w.ahead} ahead` : ''}${w.behind ? `, ${w.behind} behind` : ''}` : w.branch && !w.branchGone ? 'No upstream' : null,
      w.branchGone ? 'Upstream gone' : null,
    ].filter(Boolean);
    const actions = el(
      'span',
      { className: 'wt-actions' },
      w.main ? null : iconBtn('trash', 'Remove this worktree', (e) => remove(w, e.currentTarget as HTMLElement))
    );
    return el(
      'article',
      { className: `wt-card${w.stale.length ? ' stale' : ''}` },
      el('div', { className: 'wt-head' }, icon(w.main ? 'repo' : 'git-branch'), el('span', { className: 'wt-branch' }, w.branch ?? (w.detached ? `detached at ${w.head}` : w.head || '(bare)')), tags, actions),
      el('div', { className: 'wt-path', title: w.path }, w.path),
      el('div', { className: 'wt-facts' }, facts.join(' · ') || ' '),
      w.sessions.length
        ? el(
            'div',
            { className: 'wt-sessions' },
            icon('history'),
            el('span', {}, `${plural(w.sessions.length, 'Copilot session')}, last ${fmtAgo(last.end)}: ${last.title}`)
          )
        : el('div', { className: 'wt-sessions none' }, icon('history'), el('span', {}, state.sessionsReady ? 'No Copilot session ran here.' : 'Reading the sessions...')),
      w.stale.length ? el('ul', { className: 'wt-why' }, w.stale.map((x) => el('li', {}, x))) : null
    );
  };

  const draw = (): void => {
    const repo = state.repos.find((r) => r.path === state.repo);
    subtitle.textContent = !state.repos.length ? 'No repository in the nav yet' : repo ? `${plural(state.list.length, 'worktree')} of ${repo.name}` : 'Reading...';
    const gone = state.list.filter((w) => w.prunable).length;
    controls.replaceChildren(
      el(
        'select',
        { className: 'payg-input', 'aria-label': 'Repository', disabled: !state.repos.length, onchange: (e: Event) => readWith((e.target as HTMLSelectElement).value, state.days) },
        state.repos.map((r) => el('option', { value: r.path, selected: r.path === state.repo, title: r.path }, r.name))
      ),
      el(
        'label',
        { className: 'wt-days', title: 'A worktree with no Copilot session for this many days is tagged Stale' },
        'Stale after',
        el(
          'select',
          { className: 'payg-input', 'aria-label': 'Days without a Copilot session before a worktree is stale', onchange: (e: Event) => readWith(state.repo, Number((e.target as HTMLSelectElement).value)) },
          [...new Set([...STALE_DAY_CHOICES, state.days])].sort((a, b) => a - b).map((d) => el('option', { value: String(d), selected: d === state.days }, `${d} days`))
        )
      ),
      el('button', { className: 'payg-btn secondary', disabled: !gone, onclick: (e: MouseEvent) => prune(e.currentTarget as HTMLElement), title: gone ? 'git worktree prune' : 'Git reports no prunable worktree' }, icon('trash'), 'Prune')
    );
    note.textContent = state.note ?? '';
    note.className = `wt-note${state.failed ? ' failed' : ''}`;
    note.hidden = !state.note;
    results.replaceChildren(
      ...(!state.repos.length
        ? [el('div', { className: 'empty flush' }, 'Add a repository to the nav to see its worktrees.')]
        : state.list.length
          ? state.list.map(card)
          : [el('div', { className: 'empty flush' }, state.repo ? 'No worktree listed.' : 'Reading the worktrees...')])
    );
  };

  draw();
  return {
    root,
    update(next) {
      state = next;
      draw();
    },
  };
}
