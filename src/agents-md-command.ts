// F1 command "Copilot Harness: Convert Harness to AGENTS.md": scans the open workspace's .github/ Copilot harness
// and exports instructions, scoped rules, agents, skills, and prompts non-destructively into the open AGENTS.md
// convention (root AGENTS.md, nested <dir>/AGENTS.md where clean, and .agents/skills/<slug>/SKILL.md).
// Never deletes or modifies any file under .github/.
import * as vscode from 'vscode';
import {
  applyAgentsMdExport,
  formatAgentsMdExportReport,
  planAgentsMdExport,
  type ExistingAgentsMdMode,
} from './readers/agents-md-export';

let channel: vscode.OutputChannel | undefined;

function reportChannel(): vscode.OutputChannel {
  if (!channel) channel = vscode.window.createOutputChannel('Copilot Harness: Convert to AGENTS.md');
  return channel;
}

async function pickWorkspace(): Promise<{ name: string; path: string } | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (!folders.length) {
    void vscode.window.showWarningMessage('Open a workspace folder first to convert its Copilot harness to AGENTS.md.');
    return undefined;
  }
  if (folders.length === 1) return { name: folders[0].name, path: folders[0].uri.fsPath };

  const picked = await vscode.window.showQuickPick(
    folders.map((f) => ({ label: `$(folder) ${f.name}`, description: f.uri.fsPath, folder: f })),
    { title: 'Convert Harness to AGENTS.md', placeHolder: 'Select the workspace folder to export', ignoreFocusOut: true },
  );
  return picked ? { name: picked.folder.name, path: picked.folder.uri.fsPath } : undefined;
}

/** Runs F1 "Convert Harness to AGENTS.md". */
export async function convertHarnessToAgentsMd(): Promise<void> {
  const ws = await pickWorkspace();
  if (!ws) return;

  const plan = planAgentsMdExport(ws.path, { nestedScopedRules: true });
  if (!plan.hasContent) {
    void vscode.window.showInformationMessage(
      `No Copilot harness files (.github/copilot-instructions.md, instructions, skills, prompts, or agents) found in ${ws.name}.`,
    );
    return;
  }

  let existingMode: ExistingAgentsMdMode = 'skip';
  const existingAgentsMdCount = (plan.rootAgentsMdExists ? 1 : 0) + plan.nestedTargets.filter((t) => t.exists).length;
  if (existingAgentsMdCount > 0) {
    const picked = await vscode.window.showQuickPick(
      [
        {
          label: '$(debug-step-over) Skip existing AGENTS.md',
          description: 'Leave existing AGENTS.md files untouched and export only missing files',
          mode: 'skip' as ExistingAgentsMdMode,
        },
        {
          label: '$(replace-all) Overwrite existing AGENTS.md',
          description: 'Replace existing AGENTS.md files with freshly converted content (.github/ stays untouched)',
          mode: 'overwrite' as ExistingAgentsMdMode,
        },
        {
          label: '$(diff-added) Append to existing AGENTS.md',
          description: 'Keep existing AGENTS.md content and append a clearly separated Copilot harness section',
          mode: 'append' as ExistingAgentsMdMode,
        },
      ],
      {
        title: `${existingAgentsMdCount} AGENTS.md file${existingAgentsMdCount === 1 ? '' : 's'} already exist in ${ws.name}`,
        placeHolder: 'Choose how existing AGENTS.md files should be handled',
        ignoreFocusOut: true,
      },
    );
    if (!picked) return;
    existingMode = picked.mode;
  }

  let overwriteSkills = false;
  const existingSkills = [...plan.skills, ...plan.promptsAsSkills].filter((s) => s.existsAtTarget);
  if (existingSkills.length > 0) {
    const picked = await vscode.window.showQuickPick(
      [
        {
          label: 'Skip existing .agents/skills/',
          description: `Keep ${existingSkills.length} existing skill${existingSkills.length === 1 ? '' : 's'} untouched`,
          overwrite: false,
        },
        {
          label: 'Overwrite existing .agents/skills/',
          description: `Replace ${existingSkills.length} existing skill${existingSkills.length === 1 ? '' : 's'}`,
          overwrite: true,
        },
      ],
      {
        title: `${existingSkills.length} skill${existingSkills.length === 1 ? '' : 's'} already exist in .agents/skills/`,
        placeHolder: 'How should existing exported skills be handled?',
        ignoreFocusOut: true,
      },
    );
    if (!picked) return;
    overwriteSkills = picked.overwrite;
  }

  const report = applyAgentsMdExport(plan, { existingMode, overwriteSkills });
  const out = reportChannel();
  out.clear();
  out.appendLine(formatAgentsMdExportReport(plan, report));

  const created = report.entries.filter((e) => e.status === 'created').length;
  const updated = report.entries.filter((e) => e.status === 'overwritten' || e.status === 'appended').length;
  const skipped = report.entries.filter((e) => e.status === 'skipped').length;
  const summary = [
    `AGENTS.md export finished for ${ws.name}:`,
    created ? `${created} created` : '',
    updated ? `${updated} updated` : '',
    skipped ? `${skipped} skipped` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const actions = ['Show Report', 'Open AGENTS.md'];
  const pickedAction = await vscode.window.showInformationMessage(summary, ...actions);
  if (pickedAction === 'Show Report') out.show(true);
  else if (pickedAction === 'Open AGENTS.md') {
    const doc = await vscode.workspace.openTextDocument(plan.rootAgentsMdPath);
    await vscode.window.showTextDocument(doc);
  }
}

export function registerAgentsMdExport(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('copilotHarness.convertToAgentsMd', async () => {
      try {
        await convertHarnessToAgentsMd();
      } catch (err) {
        void vscode.window.showErrorMessage(String((err as Error)?.message ?? err));
      }
    }),
  );
}
