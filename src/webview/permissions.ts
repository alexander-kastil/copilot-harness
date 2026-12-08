// The Permissions page: the Copilot CLI's permission mode, trusted folders, URL rules and approved tools per folder, and VS Code's
// chat auto-approve settings (`chat.tools.*`). Ported from Claude Harness's Permissions page. Every change is confirmed in a card
// that says what is written where; the host checks and writes it, and the page shows what it read back.
import type { CliList, ModeOption, PermissionsChange, PermissionsState, ToolApproval, VscodeMap, VscodeRule } from '../shared/permissions';
import { post } from './bridge';
import { el, icon, plural } from './dom';
import { confirmAt } from './hunt-confirm';
import { registerToolPage } from './nav-tools';
import { onPage, showPage } from './pages';
import { btn, field, rowBtn, select, textInput } from './payg-ui';
import { iconBtn } from './session-ui';

registerToolPage({ id: 'permissions', label: 'Permissions', glyph: 'shield', tip: 'Permissions\nEdit the Copilot CLI permission mode, trusted folders, URL rules and approved tools, and the chat auto-approve settings of VS Code.' });

interface Draft {
  list: Record<CliList, string>;
  location: string;
  kind: 'write' | 'commands' | 'mcp';
  command: string;
  server: string;
  tool: string;
  rule: Record<VscodeMap, string>;
  ruleApprove: Record<VscodeMap, boolean>;
}

const MAP_TITLE: Record<VscodeMap, { title: string; key: string; hint: string; placeholder: string }> = {
  terminal: { title: 'Terminal commands', key: 'chat.tools.terminal.autoApprove', hint: 'A command (or a /regex/) and whether Copilot Chat runs it without asking.', placeholder: 'git status' },
  edits: { title: 'File edits', key: 'chat.tools.edits.autoApprove', hint: 'A glob. Off means edits to matching files need approval.', placeholder: '**/.env' },
  urls: { title: 'URLs', key: 'chat.tools.urls.autoApprove', hint: 'A URL pattern whose requests are approved without asking.', placeholder: 'https://learn.microsoft.com' },
};

const LIST_TITLE: Record<CliList, { title: string; file: 'settings' | 'config'; hint: string; placeholder: string }> = {
  trustedFolders: { title: 'Trusted folders', file: 'config', hint: 'Folders the CLI loads project settings and MCP servers from without asking.', placeholder: 'D:\\git-projects\\my-repo' },
  allowedUrls: { title: 'Allowed URLs', file: 'settings', hint: 'URLs and domains the CLI fetches without asking.', placeholder: 'https://learn.microsoft.com' },
  deniedUrls: { title: 'Denied URLs', file: 'settings', hint: 'URLs and domains the CLI never fetches.', placeholder: 'https://example.com' },
};

const approvalText = (a: ToolApproval): string =>
  a.kind === 'write' ? 'File writes' : a.kind === 'commands' ? `Commands: ${(a.commandIdentifiers ?? []).join(', ')}` : a.kind === 'mcp' ? `MCP ${a.serverName ?? ''}: ${a.toolName ?? 'every tool'}` : a.kind;

export function createPermissionsPage(): { root: HTMLElement; update(state: PermissionsState): void } {
  const root = el('div', { className: 'page permissions-page' });
  let state: PermissionsState | undefined;
  const draft: Draft = {
    list: { trustedFolders: '', allowedUrls: '', deniedUrls: '' },
    location: '',
    kind: 'commands',
    command: '',
    server: '',
    tool: '',
    rule: { terminal: '', edits: '', urls: '' },
    ruleApprove: { terminal: true, edits: false, urls: true },
  };

  /** The confirm card of one change: what is written, where, and that the rest of the file stays. */
  const ask = (anchor: HTMLElement, o: { title: string; sub: string; lead: string; file: string; action: string; glyph: string; warn?: string; change: PermissionsChange }): void =>
    confirmAt(anchor, {
      title: o.title,
      sub: o.sub,
      facts: [
        { glyph: o.glyph, text: o.lead },
        { glyph: 'file', text: el('span', {}, 'In ', el('code', {}, o.file), '. Every other key and comment stay as they are.') },
        ...(o.warn ? [{ glyph: 'warning', text: o.warn }] : []),
      ],
      action: o.action,
      onConfirm: () => post({ type: 'permissionsChange', change: o.change }),
    });

  const modeSelect = (label: string, key: 'defaultPermissionMode' | 'defaultMode', options: ModeOption[], current: string | undefined, warnOn?: string): HTMLElement => {
    const pick = select(options.map((o) => o.label), options.find((o) => o.id === current)?.label ?? '', () => undefined, current ? undefined : 'Not set (default)');
    pick.setAttribute('aria-label', label);
    pick.onchange = () => {
      const chosen = options[pick.selectedIndex - (current ? 0 : 1)];
      pick.value = options.find((o) => o.id === current)?.label ?? '';
      const value = chosen?.id ?? '';
      if (value === (current ?? '')) return;
      ask(pick, {
        title: `Set ${key}`,
        sub: chosen ? chosen.label : 'to its default',
        lead: chosen ? `Sets ${key} to ${chosen.id}. ${chosen.about}` : `Removes ${key}, so the CLI uses its default.`,
        file: state!.cli.files.settings,
        action: 'Set',
        glyph: 'shield',
        ...(chosen && chosen.id === warnOn ? { warn: 'The CLI then runs every tool call without asking, shell commands and file writes included.' } : {}),
        change: { area: 'cliMode', key, value },
      });
    };
    const about = options.find((o) => o.id === current)?.about;
    return field(label, pick, about ?? options.map((o) => `${o.label}: ${o.about}`).join(' '));
  };

  const listEditor = (list: CliList, items: string[]): HTMLElement => {
    const t = LIST_TITLE[list];
    const file = state!.cli.files[t.file];
    const add = btn('Add', () => {
      const value = draft.list[list].trim();
      if (!value) return;
      ask(add, { title: `Add to ${t.title.toLowerCase()}`, sub: value, lead: `Adds ${value} to ${list}.`, file, action: 'Add', glyph: 'add', change: { area: 'cliList', list, op: 'add', value } });
    }, { glyph: 'add' });
    return el(
      'div',
      { className: 'payg-form' },
      el('h3', {}, `${t.title} `, el('span', { className: 'tab-count' }, String(items.length))),
      el('div', { className: 'payg-hint' }, t.hint),
      items.length
        ? el('div', {}, items.map((value) => el('div', { className: 'row', style: 'padding-left:6px;cursor:default' }, icon(list === 'trustedFolders' ? 'folder' : 'globe'), el('span', { className: 'name', title: value }, value),
            rowBtn('trash', `Remove ${value}`, () => ask(document.activeElement as HTMLElement, { title: `Remove from ${t.title.toLowerCase()}`, sub: value, lead: `Removes ${value} from ${list}.`, file, action: 'Remove', glyph: 'trash', change: { area: 'cliList', list, op: 'remove', value } }), true))))
        : el('div', { className: 'empty flush' }, 'None.'),
      el('div', { className: 'payg-actions' }, textInput(draft.list[list], (v) => (draft.list[list] = v), t.placeholder), add)
    );
  };

  const approvalsEditor = (): HTMLElement => {
    const s = state!.cli;
    const file = s.files.approvals;
    const kindPick = select(['Commands', 'MCP server', 'File writes'], draft.kind === 'commands' ? 'Commands' : draft.kind === 'mcp' ? 'MCP server' : 'File writes', () => undefined);
    kindPick.onchange = () => {
      draft.kind = (['commands', 'mcp', 'write'] as const)[kindPick.selectedIndex];
      paint();
    };
    const add = btn('Add', () => {
      const approval: ToolApproval =
        draft.kind === 'write' ? { kind: 'write' } : draft.kind === 'commands' ? { kind: 'commands', commandIdentifiers: [draft.command.trim()] } : { kind: 'mcp', serverName: draft.server.trim(), toolName: draft.tool.trim() || null };
      if (!draft.location.trim() || (draft.kind === 'commands' && !draft.command.trim()) || (draft.kind === 'mcp' && !draft.server.trim())) return;
      ask(add, { title: 'Approve a tool', sub: draft.location.trim(), lead: `Approves ${approvalText(approval).toLowerCase()} in this folder without asking.`, file, action: 'Approve', glyph: 'shield', change: { area: 'cliApproval', location: draft.location.trim(), op: 'add', approval } });
    }, { glyph: 'add' });
    return el(
      'div',
      { className: 'payg-form' },
      el('h3', {}, 'Approved tools by folder'),
      el('div', { className: 'payg-hint' }, 'What the CLI runs in a folder without asking: file writes, commands (git:* covers git and every git verb) and MCP tools. The CLI has no deny list for tools in any file; --deny-tool on the command line is the only way.'),
      s.locations.length
        ? s.locations.map((loc) =>
            el('div', { className: 'payg-field' }, el('span', { className: 'payg-label', title: loc.path }, icon('folder'), ` ${loc.path}`),
              loc.approvals.length
                ? loc.approvals.map((a) => el('div', { className: 'row', style: 'padding-left:6px;cursor:default' }, icon('shield'), el('span', { className: 'name' }, approvalText(a)),
                    rowBtn('trash', `Remove ${approvalText(a)}`, () => ask(document.activeElement as HTMLElement, { title: 'Remove approval', sub: loc.path, lead: `Removes: ${approvalText(a)}. The CLI asks again.`, file, action: 'Remove', glyph: 'trash', change: { area: 'cliApproval', location: loc.path, op: 'remove', approval: a } }), true)))
                : el('div', { className: 'empty flush' }, 'Nothing approved.')))
        : el('div', { className: 'empty flush' }, 'No folder has an approval yet.'),
      el('div', { className: 'payg-row' }, field('Folder', textInput(draft.location, (v) => (draft.location = v), 'D:\\git-projects\\my-repo')), field('Approve', kindPick)),
      draft.kind === 'commands' ? field('Command', textInput(draft.command, (v) => (draft.command = v), 'git:*'), 'name:* covers the command and every verb after it.') : null,
      draft.kind === 'mcp' ? el('div', { className: 'payg-row' }, field('Server', textInput(draft.server, (v) => (draft.server = v), 'chrome-devtools')), field('Tool', textInput(draft.tool, (v) => (draft.tool = v), 'every tool'), 'Leave empty for every tool of the server.')) : null,
      el('div', { className: 'payg-actions' }, add)
    );
  };

  const flag = (label: string, about: string, key: string, value: boolean, which: 'global' | 'terminalEnabled', warnWhenOn = false): HTMLElement => {
    const box = el('input', { type: 'checkbox', role: 'switch' });
    box.checked = value;
    box.onchange = () => {
      const next = box.checked;
      box.checked = value;
      ask(box, {
        title: `${next ? 'Turn on' : 'Turn off'} ${label.toLowerCase()}`,
        sub: key,
        lead: `Sets ${key} to ${next} in your VS Code user settings.`,
        file: 'VS Code user settings.json',
        action: next ? 'Turn on' : 'Turn off',
        glyph: 'shield',
        ...(warnWhenOn && next ? { warn: 'Copilot Chat then runs every tool and terminal command without asking. VS Code lists this as turning off critical security protections.' } : {}),
        change: { area: 'vscodeFlag', flag: which, value: next },
      });
    };
    return el('label', { className: 'payg-check', title: key }, box, el('span', {}, label), el('span', { className: 'payg-hint' }, about));
  };

  const ruleEditor = (map: VscodeMap, rules: VscodeRule[]): HTMLElement => {
    const t = MAP_TITLE[map];
    const add = btn('Add', () => {
      const rule = draft.rule[map].trim();
      if (!rule) return;
      const approve = draft.ruleApprove[map];
      ask(add, { title: `Add a ${t.title.toLowerCase()} rule`, sub: rule, lead: `Sets ${rule} to ${approve ? 'approved without asking' : 'ask first'} in ${t.key}.`, file: 'VS Code user settings.json', action: 'Add', glyph: 'add', change: { area: 'vscodeRule', map, op: 'set', rule, approve } });
    }, { glyph: 'add' });
    const how = select(['Approve', 'Ask first'], draft.ruleApprove[map] ? 'Approve' : 'Ask first', () => undefined);
    how.onchange = () => (draft.ruleApprove[map] = how.selectedIndex === 0);
    return el(
      'div',
      { className: 'payg-form' },
      el('h3', {}, `${t.title} `, el('span', { className: 'tab-count' }, String(rules.length))),
      el('div', { className: 'payg-hint', title: t.key }, `${t.hint} Your own rules of ${t.key}; VS Code's built-in rules apply besides.`),
      rules.length
        ? el('div', {}, rules.map((r) => el('div', { className: 'row', style: 'padding-left:6px;cursor:default' }, icon(r.approve === false ? 'circle-slash' : 'check'),
            el('span', { className: 'name', title: r.rule }, r.rule),
            r.detail ? el('span', { className: 'desc', title: r.detail }, r.detail) : null,
            r.approve === null ? el('span', { className: 'tag' }, 'custom') : el('button', { className: 'payg-btn secondary', type: 'button', title: r.approve ? 'Approved without asking. Press to ask first.' : 'Asks first. Press to approve without asking.',
              onclick: (e: Event) => ask(e.currentTarget as HTMLElement, { title: `Change ${r.rule}`, sub: r.approve ? 'to ask first' : 'to approve', lead: `Sets ${r.rule} to ${r.approve ? 'ask first' : 'approved without asking'} in ${t.key}.`, file: 'VS Code user settings.json', action: 'Change', glyph: 'shield', change: { area: 'vscodeRule', map, op: 'set', rule: r.rule, approve: !r.approve } }) }, r.approve ? 'Approve' : 'Ask first'),
            rowBtn('trash', `Remove ${r.rule}`, () => ask(document.activeElement as HTMLElement, { title: 'Remove rule', sub: r.rule, lead: `Removes ${r.rule} from ${t.key}. A built-in rule of the same name comes back.`, file: 'VS Code user settings.json', action: 'Remove', glyph: 'trash', change: { area: 'vscodeRule', map, op: 'remove', rule: r.rule } }), true))))
        : el('div', { className: 'empty flush' }, 'None.'),
      el('div', { className: 'payg-actions' }, textInput(draft.rule[map], (v) => (draft.rule[map] = v), t.placeholder), how, add)
    );
  };

  function paint(): void {
    const s = state;
    const head = el(
      'header',
      { className: 'main-head' },
      el('span', { className: 'big' }, icon('shield')),
      el('div', { className: 'title' }, el('h1', {}, 'Permissions'), el('div', { className: 'path meta' }, s ? `${plural(s.cli.trustedFolders.length, 'trusted folder')}, ${plural(s.cli.locations.reduce((n, l) => n + l.approvals.length, 0), 'approved tool')}` : 'Reading...')),
      el('div', { className: 'toolbar' }, iconBtn('arrow-left', 'Back to Overview', () => showPage('overview')), iconBtn('refresh', 'Read the permissions again', () => post({ type: 'permissionsRead' })))
    );
    const body = el('div', { className: 'main-body' });
    if (!s) body.append(el('div', { className: 'empty flush' }, 'Reading the permissions...'));
    else {
      if (s.note) body.append(el('div', { className: 'payg-notice error', role: 'alert' }, icon('warning'), el('span', {}, s.note)));
      for (const e of s.cli.errors) body.append(el('div', { className: 'payg-notice error', role: 'alert' }, icon('warning'), el('span', {}, `${e}. The page leaves it as it is.`)));
      body.append(
        el('section', { className: 'payg-section' }, el('h2', {}, icon('terminal'), ' Copilot CLI'),
          el('div', { className: 'payg-hint', title: s.cli.files.settings }, `${s.cli.files.settings}, ${s.cli.files.config} and ${s.cli.files.approvals}. The mode settings apply to interactive sessions; -p, --server and --acp runs need the --allow-all-tools and --autopilot flags.`),
          el('div', { className: 'payg-form' },
            el('h3', {}, 'Modes'),
            el('div', { className: 'payg-row' }, modeSelect('Permission mode', 'defaultPermissionMode', s.permissionModes, s.cli.permissionMode, 'allow-all'), modeSelect('Agent mode', 'defaultMode', s.agentModes, s.cli.agentMode))),
          listEditor('trustedFolders', s.cli.trustedFolders),
          approvalsEditor(),
          listEditor('allowedUrls', s.cli.allowedUrls),
          listEditor('deniedUrls', s.cli.deniedUrls)),
        el('section', { className: 'payg-section' }, el('h2', {}, icon('copilot'), ' VS Code chat'),
          el('div', { className: 'payg-hint' }, 'The chat.tools settings of your VS Code user settings.'),
          el('div', { className: 'payg-form' },
            el('h3', {}, 'Auto-approve'),
            flag('Approve every tool', 'Copilot Chat never asks for a tool or terminal command.', 'chat.tools.global.autoApprove', s.vscode.global, 'global', true),
            flag('Rule-based terminal approval', 'Runs the commands the terminal rules approve without asking.', 'chat.tools.terminal.enableAutoApprove', s.vscode.terminalEnabled, 'terminalEnabled')),
          ruleEditor('terminal', s.vscode.terminal),
          ruleEditor('edits', s.vscode.edits),
          ruleEditor('urls', s.vscode.urls))
      );
    }
    root.replaceChildren(head, body);
  }

  onPage((id) => {
    if (id === 'permissions') post({ type: 'permissionsRead' });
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
