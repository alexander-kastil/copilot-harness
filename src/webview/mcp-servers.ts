// The MCP servers page: every server of `.vscode/mcp.json`, the user `mcp.json` of VS Code and the Copilot CLI's
// `~/.copilot/mcp-config.json`, a switch for each Copilot CLI server, a copy between the files, and a form that adds one.
// Ported from Claude Harness's MCP switches; a write is confirmed in a card first, the switch applies at once.
import type { McpAddSpec, McpFileRef, McpServerRow, McpState, McpTarget } from '../shared/mcp-servers';
import { post } from './bridge';
import { el, icon, plural } from './dom';
import { confirmAt } from './hunt-confirm';
import { registerToolPage } from './nav-tools';
import { onPage, showPage } from './pages';
import { btn, field, select, textInput } from './payg-ui';
import { iconBtn } from './session-ui';

const FILE_LABEL: Record<McpTarget, string> = {
  'vscode-workspace': '.vscode/mcp.json',
  'vscode-user': 'VS Code user mcp.json',
  'cli-user': 'Copilot CLI mcp-config.json',
};
const FILE_ICON: Record<McpTarget, string> = { 'vscode-workspace': 'repo', 'vscode-user': 'account', 'cli-user': 'terminal' };

registerToolPage({ id: 'mcp-servers', label: 'MCP servers', glyph: 'server', tip: 'MCP servers\nTurn Copilot CLI servers on and off, add one, and copy servers between .vscode/mcp.json, the VS Code user mcp.json and the Copilot CLI config.' });

interface Draft {
  to: string;
  name: string;
  transport: 'stdio' | 'http';
  command: string;
  args: string;
  url: string;
}

const refId = (r: McpFileRef): string => (r.target === 'vscode-workspace' ? `repo:${r.repo ?? ''}` : r.target);
const idRef = (id: string): McpFileRef => (id.startsWith('repo:') ? { target: 'vscode-workspace', repo: id.slice(5) } : { target: id as McpTarget });

export function createMcpServersPage(): { root: HTMLElement; update(state: McpState): void } {
  const root = el('div', { className: 'page mcp-page' });
  let state: McpState | undefined;
  const draft: Draft = { to: 'cli-user', name: '', transport: 'stdio', command: '', args: '', url: '' };

  const targetName = (id: string): string => {
    const ref = idRef(id);
    if (ref.target !== 'vscode-workspace') return FILE_LABEL[ref.target];
    return `${state?.repos.find((r) => r.path === ref.repo)?.name ?? 'repository'}: .vscode/mcp.json`;
  };
  const targets = (): string[] => ['cli-user', 'vscode-user', ...(state?.repos ?? []).map((r) => `repo:${r.path}`)];
  const fileOf = (id: string): string => {
    const ref = idRef(id);
    return state?.files.find((f) => refId(f) === id)?.file ?? (ref.target === 'cli-user' ? '~/.copilot/mcp-config.json' : targetName(id));
  };

  const switchBtn = (s: McpServerRow): HTMLElement =>
    el(
      'button',
      {
        className: `icon-btn toggle${s.disabled ? '' : ' active'}`,
        type: 'button',
        role: 'switch',
        'aria-checked': s.disabled ? 'false' : 'true',
        title: `${s.disabled ? 'Off' : 'On'} in the Copilot CLI. ${s.disabled ? 'Turn on' : 'Turn off'}: ${s.name} is ${s.disabled ? 'listed in' : 'not in'} disabledMcpServers of ~/.copilot/settings.json.`,
        'aria-label': `${s.name} in the Copilot CLI`,
        onclick: () => post({ type: 'mcpToggle', name: s.name, on: s.disabled }),
      },
      icon(s.disabled ? 'circle-slash' : 'check')
    );

  const copyPick = (s: McpServerRow): HTMLElement => {
    const from = refId({ target: s.target, repo: s.repo });
    const opts = targets().filter((t) => t !== from);
    const pick = select(opts.map(targetName), '', () => undefined, 'Copy to...');
    pick.setAttribute('aria-label', `Copy ${s.name} to another file`);
    pick.title = `Copy ${s.name} to another MCP file`;
    pick.style.cssText = 'width:auto;min-width:130px;max-width:200px;flex:none';
    pick.onchange = () => {
      const to = opts[pick.selectedIndex - 1];
      pick.value = '';
      if (!to) return;
      confirmAt(pick, {
        title: `Copy ${s.name}`,
        sub: `to ${targetName(to)}`,
        facts: [
          { glyph: 'file', text: el('span', {}, 'Adds ', el('code', {}, s.name), ' to ', el('code', {}, fileOf(to)), ' in that file\'s own shape.') },
          { glyph: 'key', text: 'Copies the whole entry, so an env value or a header in it is copied too.' },
          { glyph: 'shield', text: 'Every other key and comment of the file stay as they are; the original stays where it is.' },
        ],
        action: 'Copy',
        actionGlyph: 'copy',
        onConfirm: () => post({ type: 'mcpSync', name: s.name, from: { target: s.target, ...(s.repo ? { repo: s.repo } : {}) }, to: idRef(to) }),
      });
    };
    return pick;
  };

  const serverRow = (s: McpServerRow): HTMLElement =>
    el(
      'div',
      { className: `row${s.disabled ? ' disabled' : ''}`, style: 'padding-left:12px;cursor:default' },
      icon(s.transport === 'stdio' ? 'terminal' : 'globe'),
      el('span', { className: 'name', title: s.summary || s.name }, s.name),
      el('span', { className: 'tag' }, s.transport),
      el('span', { className: 'desc', title: s.summary }, s.summary),
      s.canToggle ? switchBtn(s) : null,
      s.invalid ? el('span', { className: 'tag', title: 'The entry is not an object, so it cannot be copied.' }, 'invalid') : copyPick(s)
    );

  const fileSection = (id: string): HTMLElement => {
    const ref = idRef(id);
    const info = state?.files.find((f) => refId(f) === id);
    const mine = (state?.servers ?? []).filter((s) => refId({ target: s.target, repo: s.repo }) === id);
    return el(
      'section',
      { className: 'payg-section' },
      el('h2', {}, icon(FILE_ICON[ref.target]), ` ${targetName(id)}`, el('span', { className: 'tab-count' }, ` ${mine.length}`)),
      el('div', { className: 'payg-hint', title: info?.file }, info?.file ?? fileOf(id)),
      info?.error ? el('div', { className: 'payg-notice error', role: 'alert' }, icon('warning'), el('span', {}, `${info.error}. The page leaves this file as it is.`)) : null,
      mine.length ? el('div', { className: 'mcp-list' }, mine.map(serverRow)) : el('div', { className: 'empty flush' }, info?.exists === false ? 'No file yet. Add a server to create it.' : 'No servers.')
    );
  };

  const addForm = (): HTMLElement => {
    const stdio = draft.transport === 'stdio';
    const spec = (): McpAddSpec => ({
      name: draft.name.trim(),
      transport: draft.transport,
      ...(stdio ? { command: draft.command.trim(), args: draft.args.split(/\s+/).filter(Boolean) } : { url: draft.url.trim() }),
    });
    const add = btn('Add server', () => {
      const s = spec();
      if (!s.name || (stdio ? !s.command : !s.url)) return;
      confirmAt(add, {
        title: `Add ${s.name}`,
        sub: `to ${targetName(draft.to)}`,
        facts: [
          { glyph: 'file', text: el('span', {}, 'Writes the server into ', el('code', {}, fileOf(draft.to)), stdio ? ` to run ${s.command}.` : ` as a remote server at ${s.url}.`) },
          { glyph: 'shield', text: 'Every other key and comment of the file stay as they are.' },
        ],
        action: 'Add',
        actionGlyph: 'add',
        onConfirm: () => {
          post({ type: 'mcpAdd', to: idRef(draft.to), spec: s });
          draft.name = draft.command = draft.args = draft.url = '';
        },
      });
    }, { glyph: 'add' });
    const to = select(targets().map(targetName), targetName(draft.to), () => undefined);
    to.onchange = () => (draft.to = targets()[to.selectedIndex]);
    const kind = select(['stdio (runs a command)', 'http (remote URL)'], stdio ? 'stdio (runs a command)' : 'http (remote URL)', () => undefined);
    kind.onchange = () => {
      draft.transport = kind.selectedIndex === 0 ? 'stdio' : 'http';
      paint();
    };
    return el(
      'section',
      { className: 'payg-section' },
      el('h2', {}, 'Add a server'),
      el(
        'div',
        { className: 'payg-form' },
        el('div', { className: 'payg-row' }, field('Add to', to), field('Type', kind)),
        field('Name', textInput(draft.name, (v) => (draft.name = v), 'github')),
        stdio
          ? el('div', { className: 'payg-row' }, field('Command', textInput(draft.command, (v) => (draft.command = v), 'npx')), field('Arguments', textInput(draft.args, (v) => (draft.args = v), '-y chrome-devtools-mcp@latest'), 'Separated by spaces.'))
          : field('URL', textInput(draft.url, (v) => (draft.url = v), 'https://learn.microsoft.com/api/mcp')),
        el('div', { className: 'payg-actions' }, add)
      )
    );
  };

  function paint(): void {
    const count = state?.servers.length ?? 0;
    const off = state?.servers.filter((s) => s.disabled).length ?? 0;
    const head = el(
      'header',
      { className: 'main-head' },
      el('span', { className: 'big' }, icon('server')),
      el('div', { className: 'title' }, el('h1', {}, 'MCP servers'), el('div', { className: 'path meta' }, state ? `${plural(count, 'server')}${off ? `, ${off} off in the Copilot CLI` : ''}` : 'Reading...')),
      el('div', { className: 'toolbar' }, iconBtn('arrow-left', 'Back to Overview', () => showPage('overview')), iconBtn('refresh', 'Read the MCP files again', () => post({ type: 'mcpServersRead' })))
    );
    const files = state ? ['cli-user', 'vscode-user', ...state.files.filter((f) => f.target === 'vscode-workspace').map(refId)] : [];
    const body = el(
      'div',
      { className: 'main-body' },
      state?.note ? el('div', { className: 'payg-notice error', role: 'alert' }, icon('warning'), el('span', {}, state.note)) : null,
      el('div', { className: 'payg-hint' }, 'The switch is the Copilot CLI\'s: it lists a server in disabledMcpServers of ~/.copilot/settings.json and applies to the next CLI session. VS Code keeps its on/off state outside these files, so its servers have no switch here.'),
      state ? files.map(fileSection) : el('div', { className: 'empty flush' }, 'Reading the MCP files...'),
      state ? addForm() : null
    );
    // A redraw keeps what the person is typing: the form's inputs are rebuilt from the draft.
    root.replaceChildren(head, body);
  }

  onPage((id) => {
    if (id === 'mcp-servers') post({ type: 'mcpServersRead' });
  });
  paint();
  return {
    root,
    update(next) {
      state = next;
      paint();
    },
  };
}
