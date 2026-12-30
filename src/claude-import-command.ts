// F1 command "Copilot Harness: Import from Claude...": analyzes the Claude Code harness across open workspaces,
// Global (~/.claude, ~/.claude.json) and installed Marketplace plugins (~/.claude/plugins), lets the user pick items,
// imports them into GitHub Copilot's native layout without modifying any Claude files, and logs a full report.
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  analyzeClaudeHarness,
  formatAnalysisSummary,
  formatImportReport,
  importClaudeItems,
  summarizePluginContents,
  type ClaudeItem,
  type ClaudeItemKind,
} from './readers/claude-import';
import { currentEnv } from './readers/paths';

interface PickEntry extends vscode.QuickPickItem {
  item?: ClaudeItem;
}

const KIND_ICON: Record<ClaudeItemKind, string> = {
  instructions: '$(note)',
  rule: '$(law)',
  skill: '$(mortar-board)',
  command: '$(terminal)',
  agent: '$(hubot)',
  hook: '$(zap)',
  mcp: '$(server)',
  plugin: '$(extensions)',
};

let channel: vscode.OutputChannel | undefined;

function reportChannel(): vscode.OutputChannel {
  if (!channel) channel = vscode.window.createOutputChannel('Copilot Harness: Import from Claude');
  return channel;
}

function compactPath(fullPath: string): string {
  const userHome = os.homedir();
  if (fullPath.toLowerCase().startsWith(userHome.toLowerCase())) {
    const rest = fullPath.slice(userHome.length);
    if (!rest || rest.startsWith(path.sep) || rest.startsWith('/')) return `~${rest}`;
  }
  return fullPath;
}

function itemDescription(item: ClaudeItem): string {
  const parts: string[] = [];
  if (item.kind === 'plugin') {
    const head = item.version ? `plugin v${item.version}` : 'plugin';
    const contents = item.pluginContents ? summarizePluginContents(item.pluginContents) : '';
    parts.push(contents ? `${head} · ${contents}` : head);
  } else if (item.kind === 'command') {
    parts.push(item.targetPath.endsWith('.prompt.md') ? 'command -> prompt' : 'command -> skill');
  } else {
    parts.push(item.kind);
  }
  if (item.existsInCopilot) parts.push('exists');
  if (item.enabled === false) parts.push('disabled');
  return parts.join(' · ');
}

function itemDetail(item: ClaudeItem): string {
  const target = `-> ${compactPath(item.targetPath)}`;
  const note = item.notes[0];
  return note ? `${target} · ${note}` : target;
}

/** Runs F1 "Import from Claude...". */
export async function importFromClaude(): Promise<void> {
  const workspaces = (vscode.workspace.workspaceFolders ?? []).map((f) => ({ name: f.name, path: f.uri.fsPath }));
  const analysis = analyzeClaudeHarness({ env: currentEnv(), workspaces });

  const out = reportChannel();
  out.clear();
  out.appendLine(formatAnalysisSummary(analysis));

  if (!analysis.items.length) {
    if (analysis.skipped.length) {
      const action = await vscode.window.showInformationMessage(
        `No importable Claude items found (${analysis.skipped.length} skipped).`,
        'Show Report',
      );
      if (action === 'Show Report') out.show(true);
    } else {
      void vscode.window.showInformationMessage('No Claude Code harness items found for this workspace or user.');
    }
    return;
  }

  const groups = new Map<string, ClaudeItem[]>();
  for (const item of analysis.items) {
    const bucket = groups.get(item.scopeLabel) ?? [];
    bucket.push(item);
    groups.set(item.scopeLabel, bucket);
  }

  const picks: PickEntry[] = [];
  for (const [label, group] of groups) {
    picks.push({ label, kind: vscode.QuickPickItemKind.Separator });
    for (const item of group) {
      picks.push({
        label: `${KIND_ICON[item.kind]} ${item.name}`,
        description: itemDescription(item),
        detail: itemDetail(item),
        picked: item.scope === 'workspace' && !item.existsInCopilot,
        item,
      });
    }
  }

  const wsCount = analysis.items.filter((i) => i.scope === 'workspace').length;
  const globalCount = analysis.items.filter((i) => i.scope === 'global').length;
  const mpCount = analysis.items.filter((i) => i.scope === 'marketplace').length;

  const chosen = await vscode.window.showQuickPick(picks, {
    title: `Import from Claude (${wsCount} workspace, ${globalCount} global, ${mpCount} marketplace)`,
    placeHolder: 'Select Claude items to import into GitHub Copilot',
    canPickMany: true,
    matchOnDescription: true,
    matchOnDetail: true,
    ignoreFocusOut: true,
  });
  if (!chosen?.length) return;

  const selected = chosen.map((c) => c.item).filter((i): i is ClaudeItem => !!i);
  if (!selected.length) return;

  let overwrite = false;
  const existing = selected.filter((i) => i.existsInCopilot);
  if (existing.length) {
    const mode = await vscode.window.showQuickPick(
      [
        {
          label: 'Skip existing items',
          description: `Keep ${existing.length} existing Copilot item${existing.length === 1 ? '' : 's'} untouched`,
          overwrite: false,
        },
        {
          label: 'Overwrite existing items',
          description: `Replace ${existing.length} existing Copilot item${existing.length === 1 ? '' : 's'}`,
          overwrite: true,
        },
      ],
      {
        title: `${existing.length} selected item${existing.length === 1 ? '' : 's'} already exist in Copilot`,
        placeHolder: 'How should existing items be handled?',
        ignoreFocusOut: true,
      },
    );
    if (!mode) return;
    overwrite = mode.overwrite;
  }

  const report = importClaudeItems(selected, { overwrite });
  out.appendLine('');
  out.appendLine(formatImportReport(report));

  const summary = [
    report.imported.length ? `Imported ${report.imported.length} item${report.imported.length === 1 ? '' : 's'} from Claude.` : '',
    report.skipped.length ? `Skipped ${report.skipped.length}.` : '',
    report.failed.length ? `Failed ${report.failed.length}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const actions = ['Show Report', ...(report.imported.length ? ['Open Copilot Harness'] : [])];
  const notify = report.failed.length ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
  const pickedAction = await notify(summary || 'Nothing imported.', ...actions);
  if (pickedAction === 'Show Report') out.show(true);
  else if (pickedAction === 'Open Copilot Harness') void vscode.commands.executeCommand('copilotHarness.open');
}

export function registerClaudeImport(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('copilotHarness.importFromClaude', async () => {
      try {
        await importFromClaude();
      } catch (err) {
        void vscode.window.showErrorMessage(String((err as Error)?.message ?? err));
      }
    }),
  );
}
