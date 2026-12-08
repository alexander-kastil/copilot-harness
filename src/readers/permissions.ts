// The Permissions page's host side: what the Copilot CLI reads (`defaultPermissionMode`, `defaultMode`, `allowedUrls` and
// `deniedUrls` in ~/.copilot/settings.json, `trustedFolders` in ~/.copilot/config.json, and the per-folder `tool_approvals` of
// ~/.copilot/permissions-config.json) and VS Code's `chat.tools.*` auto-approve settings. Edits keep the rest of each file as it
// was. The CLI has no deny list for tools in any file (only `--deny-tool` on the command line), so the page has none either.
// The VS Code settings are read and written by the host through the settings API; the functions here only shape them. No vscode import.
import * as path from 'node:path';
import type { CliList, ModeOption, PermissionsChange, PermissionsState, ToolApproval, VscodeMap, VscodeRule } from '../shared/permissions';
import { editJsonFile, isRecord, readJsonFile, stringList, type JsonEdit } from './json-edit';
import { copilotHome, type Env } from './paths';

export const PERMISSION_MODES: ModeOption[] = [
  { id: 'manual', label: 'Manual', about: 'Asks before each tool call that is not approved (the default).' },
  { id: 'assisted', label: 'Assisted', about: 'Approves what the CLI judges safe and asks for the rest.' },
  { id: 'allow-all', label: 'Allow all', about: 'Never asks for a tool call. Pairs with Autopilot. Ignored by -p, --server and --acp runs.' },
];

export const AGENT_MODES: ModeOption[] = [
  { id: 'interactive', label: 'Interactive', about: 'Stops after each turn (the default).' },
  { id: 'plan', label: 'Plan', about: 'Plans first and changes nothing until the plan is accepted.' },
  { id: 'autopilot', label: 'Autopilot', about: 'Keeps working until the task is done.' },
];

/** The VS Code setting of each rule map and flag. */
export const VSCODE_KEYS = {
  global: 'chat.tools.global.autoApprove',
  terminalEnabled: 'chat.tools.terminal.enableAutoApprove',
  terminal: 'chat.tools.terminal.autoApprove',
  edits: 'chat.tools.edits.autoApprove',
  urls: 'chat.tools.urls.autoApprove',
} as const;

export const files = (env: Env): { settings: string; config: string; approvals: string } => ({
  settings: path.join(copilotHome(env), 'settings.json'),
  config: path.join(copilotHome(env), 'config.json'),
  approvals: path.join(copilotHome(env), 'permissions-config.json'),
});

/** The CLI wrote these keys in snake_case before it moved to camelCase; a file keeps the spelling it has. */
const SNAKE: Record<CliList, string> = { allowedUrls: 'allowed_urls', deniedUrls: 'denied_urls', trustedFolders: 'trusted_folders' };

function listKey(data: Record<string, unknown> | undefined, list: CliList): string {
  if (data && !(list in data) && SNAKE[list] in data) return SNAKE[list];
  return list;
}

const listOf = (data: Record<string, unknown> | undefined, list: CliList): string[] => (data ? stringList(data[listKey(data, list)]) : []);

const toApproval = (v: unknown): ToolApproval | undefined => {
  if (!isRecord(v) || typeof v.kind !== 'string') return undefined;
  const out: ToolApproval = { kind: v.kind };
  if (Array.isArray(v.commandIdentifiers)) out.commandIdentifiers = stringList(v.commandIdentifiers);
  if (typeof v.serverName === 'string') out.serverName = v.serverName;
  if (typeof v.toolName === 'string' || v.toolName === null) out.toolName = v.toolName;
  return out;
};

const approvalKey = (a: ToolApproval): string => JSON.stringify([a.kind, a.commandIdentifiers ?? null, a.serverName ?? null, a.toolName ?? null]);

/** The rules of one `chat.tools.*` map: a boolean rule can be flipped, an object rule is shown with what it sets. */
export function vscodeRules(value: unknown): VscodeRule[] {
  if (!isRecord(value)) return [];
  return Object.entries(value).map(([rule, v]) => {
    if (typeof v === 'boolean') return { rule, approve: v };
    if (isRecord(v)) {
      const detail = Object.entries(v)
        .map(([k, x]) => `${k}: ${String(x)}`)
        .join(', ');
      return { rule, approve: typeof v.approve === 'boolean' ? v.approve : null, detail };
    }
    return { rule, approve: null, detail: String(v) };
  });
}

/** The state of the page. `vs` reads one VS Code setting by key (the host gives it the effective value). */
export function readPermissions(env: Env, vs: (key: string) => unknown): PermissionsState {
  const f = files(env);
  const settings = readJsonFile(f.settings);
  const config = readJsonFile(f.config);
  const approvals = readJsonFile(f.approvals);
  const errors: string[] = [];
  for (const [file, read] of [[f.settings, settings], [f.config, config], [f.approvals, approvals]] as const) if (read.error) errors.push(`${path.basename(file)}: ${read.error}`);
  const locs = isRecord(approvals.data?.locations) ? (approvals.data!.locations as Record<string, unknown>) : {};
  const locations = Object.entries(locs)
    .map(([p, v]) => ({
      path: p,
      approvals: (isRecord(v) && Array.isArray(v.tool_approvals) ? v.tool_approvals : []).map(toApproval).filter((a): a is ToolApproval => !!a),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
  return {
    cli: {
      files: f,
      ...(typeof settings.data?.defaultPermissionMode === 'string' ? { permissionMode: settings.data.defaultPermissionMode } : {}),
      ...(typeof settings.data?.defaultMode === 'string' ? { agentMode: settings.data.defaultMode } : {}),
      allowedUrls: listOf(settings.data, 'allowedUrls'),
      deniedUrls: listOf(settings.data, 'deniedUrls'),
      trustedFolders: listOf(config.data, 'trustedFolders'),
      locations,
      errors,
    },
    vscode: {
      global: vs(VSCODE_KEYS.global) === true,
      terminalEnabled: vs(VSCODE_KEYS.terminalEnabled) !== false,
      terminal: vscodeRules(vs(VSCODE_KEYS.terminal)),
      edits: vscodeRules(vs(VSCODE_KEYS.edits)),
      urls: vscodeRules(vs(VSCODE_KEYS.urls)),
    },
    permissionModes: PERMISSION_MODES,
    agentModes: AGENT_MODES,
  };
}

/** Why a change is refused, or undefined when it can be written. */
export function problemWith(change: PermissionsChange): string | undefined {
  switch (change.area) {
    case 'cliMode': {
      const options = change.key === 'defaultPermissionMode' ? PERMISSION_MODES : AGENT_MODES;
      return change.value === '' || options.some((o) => o.id === change.value) ? undefined : `${change.value} is not a value of ${change.key}.`;
    }
    case 'cliList':
      if (!change.value.trim()) return 'An empty entry is not added.';
      if (change.list === 'trustedFolders' && !path.isAbsolute(change.value.trim())) return 'A trusted folder is a full path.';
      return undefined;
    case 'cliApproval': {
      if (!change.location.trim() || !path.isAbsolute(change.location.trim())) return 'A location is a full folder path.';
      const a = change.approval;
      if (change.op === 'remove') return undefined;
      if (a.kind === 'write') return undefined;
      if (a.kind === 'commands') return a.commandIdentifiers?.some((c) => c.trim()) ? undefined : 'A command is needed.';
      if (a.kind === 'mcp') return a.serverName?.trim() ? undefined : 'A server name is needed.';
      return `${a.kind} approvals are not added here.`;
    }
    case 'vscodeFlag':
      return undefined;
    case 'vscodeRule':
      return change.op === 'set' && !change.rule.trim() ? 'An empty rule is not added.' : undefined;
  }
}

/** The value of one VS Code rule map after the change; an object rule keeps its other fields when only `approve` flips. */
export function nextVscodeMap(current: unknown, change: Extract<PermissionsChange, { area: 'vscodeRule' }>): Record<string, unknown> {
  const map: Record<string, unknown> = isRecord(current) ? { ...current } : {};
  if (change.op === 'remove') {
    delete map[change.rule];
    return map;
  }
  const old = map[change.rule];
  map[change.rule] = isRecord(old) && change.map === 'terminal' ? { ...old, approve: change.approve === true } : change.approve === true;
  return map;
}

/** Writes a change of the Copilot CLI's files. Returns why nothing was written, or undefined. */
export function applyCliChange(env: Env, change: PermissionsChange): string | undefined {
  const bad = problemWith(change);
  if (bad) return bad;
  const f = files(env);
  try {
    if (change.area === 'cliMode') {
      const read = readJsonFile(f.settings);
      if (read.error) return `settings.json is not valid JSON, so it was left as it is.`;
      editJsonFile(f.settings, [{ path: [change.key], value: change.value === '' ? undefined : change.value }]);
      return undefined;
    }
    if (change.area === 'cliList') {
      const file = change.list === 'trustedFolders' ? f.config : f.settings;
      const read = readJsonFile(file);
      if (read.error) return `${path.basename(file)} is not valid JSON, so it was left as it is.`;
      const key = listKey(read.data, change.list);
      const value = change.value.trim();
      const current = listOf(read.data, change.list);
      const same = (a: string, b: string): boolean => (change.list === 'trustedFolders' && process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
      const next = change.op === 'add' ? (current.some((c) => same(c, value)) ? current : [...current, value]) : current.filter((c) => !same(c, value));
      if (next.length === current.length && change.op === 'remove') return undefined;
      editJsonFile(file, [{ path: [key], value: next }]);
      return undefined;
    }
    if (change.area === 'cliApproval') {
      const read = readJsonFile(f.approvals);
      if (read.error) return `permissions-config.json is not valid JSON, so it was left as it is.`;
      const location = change.location.trim();
      const locs = isRecord(read.data?.locations) ? (read.data!.locations as Record<string, unknown>) : {};
      const entry = locs[location];
      const raw = isRecord(entry) && Array.isArray(entry.tool_approvals) ? (entry.tool_approvals as unknown[]) : [];
      const target = approvalKey(clean(change.approval));
      const next = change.op === 'add' ? (raw.some((x) => { const a = toApproval(x); return a && approvalKey(a) === target; }) ? raw : [...raw, clean(change.approval)]) : raw.filter((x) => { const a = toApproval(x); return !(a && approvalKey(a) === target); });
      const edits: JsonEdit[] = [{ path: ['locations', location, 'tool_approvals'], value: next }];
      editJsonFile(f.approvals, edits);
      return undefined;
    }
  } catch (e) {
    return e instanceof Error ? e.message : 'The file could not be written.';
  }
  return 'That change belongs to the VS Code settings.';
}

/** The approval as the CLI writes it: only the fields its kind has. */
function clean(a: ToolApproval): ToolApproval {
  if (a.kind === 'commands') return { kind: 'commands', commandIdentifiers: (a.commandIdentifiers ?? []).map((c) => c.trim()).filter(Boolean) };
  if (a.kind === 'mcp') return { kind: 'mcp', serverName: (a.serverName ?? '').trim(), toolName: a.toolName?.trim() ? a.toolName.trim() : null };
  if (a.kind === 'write') return { kind: 'write' };
  return a;
}

export const vscodeKeyOf = (map: VscodeMap): string => VSCODE_KEYS[map];
