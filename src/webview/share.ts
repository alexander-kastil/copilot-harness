// The Share page: export skills, agents, prompts, instructions, hooks and MCP servers as one zip bundle, and import a bundle into
// another repository, ~/.copilot or the VS Code user folder. Ported from Claude Harness's Share and Import. Nothing is written
// until a button names it: the host plans first and the page shows every file, clashes and secrets.
import { SHARE_KINDS, SHARE_LABEL, type ShareEntryView, type SharePlanRow, type ShareSource, type ShareTarget, type ShareToWebview } from '../shared/share';
import type { ToWebview } from '../shared/messages';
import { post } from './bridge';
import { cmd, cmdBar, cmdBox } from './cmd-bar';
import { el, icon, plural } from './dom';
import { registerToolPage } from './nav-tools';
import { showPage } from './pages';
import { gridTable } from './tables';

const GLYPH = { skill: 'mortar-board', agent: 'robot', prompt: 'comment', instruction: 'book', hook: 'zap', mcp: 'server' } as const;
const kb = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);

registerToolPage({ id: 'share', label: 'Share', glyph: 'package', tip: 'Share\nExport skills, agents, prompts, instructions, hooks and MCP servers as one bundle, and import a bundle into a repository, ~/.copilot or the VS Code user folder.' });

export function createSharePage(): { root: HTMLElement; onMessage(m: ToWebview): void } {
  const root = el('section', { className: 'main share-page' });
  let sources: ShareSource[] = [];
  let targets: ShareTarget[] = [];
  let tab: 'export' | 'import' = 'export';
  let filter = '';
  const picked = new Set<string>();
  let preview: Extract<ShareToWebview, { type: 'sharePreview' }> | undefined;
  let notice: { ok: boolean; message: string } | undefined;
  let bundle: { token: string; file: string; entries: ShareEntryView[]; error?: string } | undefined;
  const keys = new Set<string>();
  let target = '';
  let plan: SharePlanRow[] | undefined;

  const header = (): HTMLElement =>
    el(
      'header',
      { className: 'main-head detail-head' },
      el('div', { className: 'title' }, el('div', { className: 'dh-line' }, el('span', { className: 'dh-kind' }, icon('package')), el('h1', { title: 'Share' }, el('span', { className: 'dh-name' }, 'Share'))), el('div', { className: 'path' }, 'Export harness files as one bundle, or import a bundle someone shared')),
      cmdBar(cmdBox('Page', cmd('arrow-left', 'Back', 'Back to the overview', () => showPage('overview'))))
    );

  const tabs = (): HTMLElement =>
    el(
      'div',
      { className: 'view-tabs', role: 'tablist', 'aria-label': 'Share' },
      ([['export', 'Export', 'cloud-upload'], ['import', 'Import', 'cloud-download']] as const).map(([id, text, glyph]) =>
        el('button', { className: `view-tab${id === tab ? ' active' : ''}`, role: 'tab', 'aria-selected': String(id === tab), onclick: () => { tab = id; draw(); } }, icon(glyph), el('span', {}, text))
      )
    );

  const check = (on: boolean, label: string, change: (on: boolean) => void, disabled = false): HTMLElement =>
    el('input', { type: 'checkbox', 'aria-label': label, checked: on ? '' : undefined, disabled, onchange: (e: Event) => change((e.target as HTMLInputElement).checked) });

  const noteBar = (): HTMLElement | null =>
    notice ? el('div', { className: `dv-notice market-notice${notice.ok ? '' : ' warn'}`, role: 'status' }, icon(notice.ok ? 'pass' : 'warning'), el('span', {}, notice.message), el('button', { type: 'button', className: 'icon-btn', title: 'Dismiss', 'aria-label': 'Dismiss', onclick: () => { notice = undefined; draw(); } }, icon('close'))) : null;

  const btn = (glyph: string, label: string, onclick: () => void, o: { secondary?: boolean; danger?: boolean; disabled?: boolean } = {}): HTMLElement =>
    el('button', { type: 'button', className: `payg-btn${o.secondary ? ' secondary' : ''}${o.danger ? ' danger' : ''}`, disabled: o.disabled, onclick }, icon(glyph), label);

  // ---- Export ----
  const shown = (): ShareSource[] => {
    const q = filter.trim().toLowerCase();
    return sources.filter((s) => !q || `${s.name} ${s.scope} ${SHARE_LABEL[s.kind]}`.toLowerCase().includes(q));
  };

  const exportTab = (): Node[] => {
    const list = shown();
    const out: Node[] = [
      el(
        'div',
        { className: 'sx-toolbar' },
        el('input', { type: 'search', className: 'payg-input sx-grow', placeholder: 'Filter by name, scope or kind', 'aria-label': 'Filter', value: filter, spellcheck: 'false', oninput: (e: Event) => { filter = (e.target as HTMLInputElement).value; draw(); queueMicrotask(() => root.querySelector<HTMLInputElement>('input[type=search]')?.focus()); } }),
        btn('checklist', `Preview ${plural(picked.size, 'item')}`, () => { preview = undefined; post({ type: 'sharePreview', ids: [...picked] }); }, { disabled: !picked.size }),
        btn('close-all', 'Clear', () => { picked.clear(); preview = undefined; draw(); }, { secondary: true, disabled: !picked.size })
      ),
    ];
    if (preview) {
      const p = preview;
      out.push(
        el(
          'div',
          { className: `dv-notice${p.ok && !p.secrets.length ? '' : ' warn'}`, role: 'status' },
          icon(p.ok ? (p.secrets.length ? 'key' : 'package') : 'warning'),
          el(
            'div',
            {},
            p.ok ? el('div', {}, `${plural(p.count, 'item')}, ${kb(p.bytes)}. The bundle holds:`) : el('div', {}, p.error ?? 'The bundle could not be built.'),
            ...(p.ok ? [el('ul', {}, p.files.map((f) => el('li', {}, f))), p.secrets.length ? el('div', {}, `These look like secrets and go into the bundle as they are: ${p.secrets.join(', ')}. Anyone who gets the file can read them.`) : null] : []),
            p.ok ? el('div', { className: 'hunt-notice-actions' }, btn(p.secrets.length ? 'key' : 'save', p.secrets.length ? 'Save with the values...' : 'Save bundle...', () => post({ type: 'shareSave', ids: [...picked] }), { danger: p.secrets.length > 0 })) : null
          )
        )
      );
    }
    if (!list.length) out.push(el('div', { className: 'empty flush' }, sources.length ? 'Nothing matches the filter.' : 'Nothing to share yet: no skill, agent, prompt, instruction, hook or MCP server of yours was found.'));
    for (const kind of SHARE_KINDS) {
      const rows = list.filter((s) => s.kind === kind);
      if (!rows.length) continue;
      const all = rows.every((r) => picked.has(r.id));
      out.push(
        el('div', { className: 'recent market-card' }, el('div', { className: 'group-label' }, icon(GLYPH[kind]), ` ${SHARE_LABEL[kind]}`, el('span', { className: 'count' }, String(rows.length)), el('button', { type: 'button', className: 'icon-btn', title: all ? 'Clear these' : 'Pick all of these', 'aria-label': all ? `Clear every ${SHARE_LABEL[kind]}` : `Pick every ${SHARE_LABEL[kind]}`, onclick: () => { rows.forEach((r) => (all ? picked.delete(r.id) : picked.add(r.id))); preview = undefined; draw(); } }, icon(all ? 'close-all' : 'check-all'))),
        gridTable<ShareSource>(
          [
            { head: '', track: '28px', cell: (s) => check(picked.has(s.id), `Pick ${s.name}`, (on) => { on ? picked.add(s.id) : picked.delete(s.id); preview = undefined; draw(); }) },
            { head: SHARE_LABEL[kind], track: 'minmax(140px, 2fr)', cls: 'at-name', cell: (s) => [icon(GLYPH[kind]), el('span', { className: 'at-label' }, s.name)], title: (s) => s.file },
            { head: 'Scope', track: 'minmax(100px, 1fr)', muted: true, cell: (s) => el('span', { className: 'tag' }, s.scope), title: (s) => s.file },
          ],
          rows,
          `${SHARE_LABEL[kind]} items`
        ))
      );
    }
    return out;
  };

  // ---- Import ----
  const importTab = (): Node[] => {
    const out: Node[] = [el('div', { className: 'sx-toolbar' }, btn('folder-opened', 'Open bundle...', () => post({ type: 'shareOpenBundle' })), bundle && !bundle.error ? el('span', { className: 'at-muted' }, bundle.file) : null)];
    if (!bundle) {
      out.push(el('div', { className: 'empty flush' }, 'Open a .zip bundle made with Share. The next step lists every file it writes before anything is written.'));
      return out;
    }
    if (bundle.error) {
      out.push(el('div', { className: 'dv-notice warn', role: 'status' }, icon('warning'), el('span', {}, `${bundle.file}: ${bundle.error}`)));
      return out;
    }
    const b = bundle;
    out.push(
      el('div', { className: 'recent market-card' }, gridTable<ShareEntryView>(
        [
          { head: '', track: '28px', cell: (e) => check(keys.has(e.key), `Import ${e.name}`, (on) => { on ? keys.add(e.key) : keys.delete(e.key); plan = undefined; draw(); }, !!e.problem) },
          { head: 'Entry', track: 'minmax(140px, 2fr)', cls: 'at-name', cell: (e) => [icon(GLYPH[e.kind]), el('span', { className: 'at-label' }, e.name), el('span', { className: 'tag' }, SHARE_LABEL[e.kind])], title: (e) => `${e.files.join('\n')}${e.fileCount > e.files.length ? '\n...' : ''}` },
          { head: 'About', track: 'minmax(140px, 3fr)', muted: true, wide: true, cell: (e) => (e.problem ? el('span', { className: 'tag warn' }, e.problem) : e.description), title: (e) => e.problem ?? e.description },
        ],
        b.entries,
        'Bundle entries'
      )),
      el(
        'div',
        { className: 'sx-toolbar' },
        el('label', { className: 'confirm-field' }, el('span', {}, 'Import into '), el('select', { className: 'payg-input', 'aria-label': 'Import into', onchange: (e: Event) => { target = (e.target as HTMLSelectElement).value; plan = undefined; draw(); } }, targets.map((t) => el('option', { value: t.id, title: t.path, selected: t.id === target ? '' : undefined }, `${t.label} (${t.path})`)))),
        btn('list-flat', `Review ${plural(keys.size, 'entry')}...`, () => post({ type: 'sharePlan', token: b.token, target, keys: [...keys] }), { disabled: !keys.size || !target })
      )
    );
    if (plan) {
      const rows = plan;
      const clash = rows.filter((r) => r.exists && !r.problem);
      const ok = rows.filter((r) => !r.problem);
      out.push(
        el(
          'div',
          { className: `dv-notice${clash.length ? ' warn' : ''}`, role: 'status' },
          icon(clash.length ? 'warning' : 'info'),
          el(
            'div',
            {},
            ...rows.map((r) =>
              el(
                'div',
                {},
                el('b', {}, r.key.split('|')[1]),
                r.problem ? ` cannot be imported: ${r.problem}` : r.exists ? ` replaces ${r.exists}` : ` writes ${plural(r.fileCount, 'file')}`,
                el('ul', {}, [...r.files.map((f) => el('li', {}, f)), ...(r.fileCount > r.files.length ? [el('li', {}, '...')] : []), ...r.notes.map((n) => el('li', {}, n))])
              )
            ),
            el(
              'div',
              { className: 'hunt-notice-actions' },
              btn('cloud-download', clash.length ? `Import ${plural(ok.length - clash.length, 'new entry')}` : `Import ${plural(ok.length, 'entry')}`, () => post({ type: 'shareApply', token: b.token, target, keys: ok.map((r) => r.key), replace: false }), { disabled: ok.length === clash.length }),
              clash.length ? btn('replace-all', `Replace ${plural(clash.length, 'existing entry')}`, () => post({ type: 'shareApply', token: b.token, target, keys: ok.map((r) => r.key), replace: true }), { danger: true }) : null
            ),
            clash.length ? el('div', { className: 'at-muted' }, 'Replace copies what is there to the extension storage first.') : null
          )
        )
      );
    }
    return out;
  };

  function draw(): void {
    const body = el('div', { className: 'main-body' }, noteBar(), tabs(), ...(tab === 'export' ? exportTab() : importTab()));
    root.replaceChildren(header(), body);
  }

  draw();

  return {
    root,
    onMessage(m) {
      const message = m as ShareToWebview;
      switch (message.type) {
        case 'shareState':
          sources = message.sources;
          targets = message.targets;
          for (const id of [...picked]) if (!sources.some((s) => s.id === id)) picked.delete(id);
          if (!target || !targets.some((t) => t.id === target)) target = targets[0]?.id ?? '';
          break;
        case 'sharePreview':
          preview = message;
          break;
        case 'shareSaved':
          notice = { ok: message.ok, message: message.message };
          if (message.ok) preview = undefined;
          break;
        case 'shareBundle':
          bundle = message;
          keys.clear();
          for (const e of message.entries) if (!e.problem) keys.add(e.key);
          plan = undefined;
          tab = 'import';
          break;
        case 'sharePlan':
          if (bundle?.token === message.token) plan = message.rows;
          break;
        case 'shareApplied':
          notice = { ok: message.ok, message: message.message };
          plan = undefined;
          post({ type: 'navRefresh' });
          break;
        default:
          return;
      }
      draw();
    },
  };
}
