// Command "Copilot Harness: Import Skill from Public Marketplace...":
// 1. User pastes a skills.sh or GitHub URL -> staged in a temp folder.
// 2. Automated security review scans every file and presents findings before any install.
// 3. User chooses destination: Repo (.github/skills), User Global (~/.copilot/skills), or a specific Private Marketplace.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { navListing } from './nav-host';
import { copilotHome, currentEnv } from './readers/paths';
import {
  PrivateMarketplace,
  SkillSecurityReview,
  StagedPublicSkill,
  addPublicSkillArgs,
  discoverPrivateMarketplaces,
  ensurePrivateMarketplacePlugin,
  findStagedPublicSkills,
  formatSecurityReview,
  inspectPrivateMarketplace,
  lastCliLine,
  reviewSkillSecurity,
  runSkillsCli,
  validateSkillName,
} from './readers/skill-security';

let reviewChannel: vscode.OutputChannel | undefined;

function getReviewChannel(): vscode.OutputChannel {
  if (!reviewChannel) reviewChannel = vscode.window.createOutputChannel('Copilot Harness: Skill Security Review');
  return reviewChannel;
}

async function pickDestination(staged: StagedPublicSkill[]): Promise<{ label: string; skillsDir: string } | undefined> {
  const wsFolders = (vscode.workspace.workspaceFolders ?? []).map((f) => ({ label: f.name, path: f.uri.fsPath }));
  const navRepos = (navListing()?.repos ?? []).map((r) => ({ label: r.name, path: r.path }));
  const allRepos = [...wsFolders, ...navRepos.filter((r) => !wsFolders.some((w) => w.path.toLowerCase() === r.path.toLowerCase()))];
  const globalSkills = path.join(copilotHome(currentEnv()), 'skills');

  const destPick = await vscode.window.showQuickPick(
    [
      ...(allRepos.length
        ? [{ label: '$(repo) Repository', description: allRepos.length === 1 ? path.join(allRepos[0].path, '.github', 'skills') : `${allRepos.length} repositories`, kindId: 'repo' as const }]
        : []),
      { label: '$(globe) User Global', description: globalSkills, kindId: 'global' as const },
      { label: '$(package) Specific Private Marketplace', description: 'Install into a local private marketplace plugin', kindId: 'marketplace' as const },
    ],
    { title: 'Where should the reviewed skill be installed?', placeHolder: 'Choose Repo, User Global, or a specific Private Marketplace' },
  );
  if (!destPick) return undefined;

  if (destPick.kindId === 'global') {
    return { label: `User Global (${globalSkills})`, skillsDir: globalSkills };
  }

  if (destPick.kindId === 'repo') {
    let repo = allRepos[0];
    if (allRepos.length > 1) {
      const picked = await vscode.window.showQuickPick(
        allRepos.map((r) => ({ label: r.label, description: r.path, repo: r })),
        { title: 'Select Repository', placeHolder: 'Choose which repository' },
      );
      if (!picked) return undefined;
      repo = picked.repo;
    }
    const skillsDir = path.join(repo.path, '.github', 'skills');
    return { label: `Repo ${repo.label} (${skillsDir})`, skillsDir };
  }

  // Specific Private Marketplace
  const discovered = discoverPrivateMarketplaces();
  const marketPick = await vscode.window.showQuickPick(
    [
      ...discovered.map((m) => ({ label: `$(package) ${m.name}`, description: `${m.plugins.length} plugin${m.plugins.length === 1 ? '' : 's'} · ${m.dir}`, market: m as PrivateMarketplace | undefined })),
      { label: '$(folder-opened) Browse for a private marketplace folder...', description: 'Select any local marketplace directory', market: undefined as PrivateMarketplace | undefined },
    ],
    { title: 'Select Private Marketplace', placeHolder: 'Pick a local private marketplace' },
  );
  if (!marketPick) return undefined;

  let market = marketPick.market;
  if (!market) {
    const uris = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Select Private Marketplace' });
    if (!uris?.length) return undefined;
    const dir = uris[0].fsPath;
    market = inspectPrivateMarketplace(path.basename(dir), dir, 'custom');
  }

  const defaultNewPlugin = staged[0]?.name ?? 'imported-skills';
  const pluginChoices: { label: string; description: string; skillsDir?: string; createPlugin?: boolean }[] = [
    ...market.plugins.map((p) => ({ label: `$(extensions) ${p.name}`, description: path.join(p.dir, 'skills'), skillsDir: path.join(p.dir, 'skills') })),
    ...(market.hasTopLevelSkills ? [{ label: '$(folder) Marketplace root skills/', description: path.join(market.dir, 'skills'), skillsDir: path.join(market.dir, 'skills') }] : []),
    { label: `$(add) Create new plugin in ${market.name}...`, description: path.join(market.dir, 'plugins', '<plugin-name>', 'skills'), createPlugin: true },
  ];

  const pluginPick = await vscode.window.showQuickPick(pluginChoices, {
    title: `Target plugin in ${market.name}`,
    placeHolder: 'Choose an existing plugin or create a new one',
  });
  if (!pluginPick) return undefined;

  if (pluginPick.createPlugin) {
    const name = (
      await vscode.window.showInputBox({
        title: `New plugin in ${market.name}`,
        prompt: 'Plugin folder name',
        value: defaultNewPlugin,
        validateInput: (v) => validateSkillName(v.trim()),
      })
    )?.trim();
    if (!name) return undefined;
    const pluginDir = ensurePrivateMarketplacePlugin(market.dir, name);
    return { label: `${market.name}/${name}`, skillsDir: path.join(pluginDir, 'skills') };
  }

  return { label: `${market.name} (${pluginPick.skillsDir!})`, skillsDir: pluginPick.skillsDir! };
}

export async function importSkillFromMarketplace(address?: string): Promise<void> {
  if (address === undefined) {
    address = await vscode.window.showInputBox({
      title: 'Import Skill from Public Marketplace',
      prompt: 'Paste a skills.sh or GitHub URL (or owner/repo/skill)',
      placeHolder: 'https://skills.sh/owner/repo/skill',
      ignoreFocusOut: true,
      validateInput: (v) => (v.trim() ? undefined : 'Enter a public marketplace URL or owner/repo.'),
    });
  }
  address = address?.trim();
  if (!address) return;

  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-public-skill-'));
  try {
    const run = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Fetching skill from ${address}...` },
      () => runSkillsCli(addPublicSkillArgs(address!), stage),
    );
    let staged = findStagedPublicSkills(stage);
    if (!staged.length) {
      void vscode.window.showErrorMessage(`No skill was found at ${address}: ${lastCliLine(run.out)}`);
      return;
    }

    if (staged.length > 1) {
      const chosen = await vscode.window.showQuickPick(
        staged.map((s) => ({ label: `$(mortar-board) ${s.name}`, description: s.skillPath ?? s.source ?? '', picked: true, skill: s })),
        { title: `Select skills from ${address}`, placeHolder: 'Choose which skills to review and import', canPickMany: true },
      );
      if (!chosen?.length) return;
      staged = chosen.map((c) => c.skill);
    }

    // Step 2: Security review
    const reviews: SkillSecurityReview[] = staged.map((s) => reviewSkillSecurity(s.name, s.dir));
    const totalHigh = reviews.reduce((n, r) => n + r.counts.high, 0);
    const totalMedium = reviews.reduce((n, r) => n + r.counts.medium, 0);
    const totalLow = reviews.reduce((n, r) => n + r.counts.low, 0);
    const verdict = totalHigh > 0 ? 'HIGH RISK' : totalMedium > 0 ? 'WARNINGS' : 'PASS';

    const out = getReviewChannel();
    out.clear();
    out.appendLine(formatSecurityReview(reviews, address));

    for (;;) {
      const topFindings = reviews
        .flatMap((r) => r.findings.map((f) => `[${f.severity.toUpperCase()}] ${r.skillName}/${f.file}:${f.line} — ${f.rule}`))
        .slice(0, 3);
      const summaryDetail = topFindings.length ? topFindings.join(' · ') : `Scanned ${reviews.reduce((n, r) => n + r.files.length, 0)} file(s); no security issues found.`;
      const decision = await vscode.window.showQuickPick(
        [
          {
            label: totalHigh > 0 ? '$(warning) Continue anyway and choose destination' : '$(shield) Continue to choose destination',
            description: `${verdict} (${totalHigh} high, ${totalMedium} medium, ${totalLow} info)`,
            detail: summaryDetail,
            action: 'continue' as const,
          },
          { label: '$(output) Inspect full security report', description: 'Open the Security Review output channel', action: 'report' as const },
          { label: '$(close) Cancel import', description: 'Discard staged files without installing', action: 'cancel' as const },
        ],
        { title: `Security Review: ${staged.map((s) => s.name).join(', ')} — ${verdict}`, placeHolder: 'Review the security scan before choosing where to install', ignoreFocusOut: true },
      );
      if (!decision || decision.action === 'cancel') return;
      if (decision.action === 'report') {
        out.show(true);
        continue;
      }
      break;
    }

    // Step 3: Destination (Repo | User Global | Specific Private Marketplace)
    const dest = await pickDestination(staged);
    if (!dest) return;

    const existing = staged.filter((s) => fs.existsSync(path.join(dest.skillsDir, s.name, 'SKILL.md')));
    let overwrite = false;
    if (existing.length) {
      const mode = await vscode.window.showQuickPick(
        [
          { label: 'Skip existing skills', description: `Leave ${existing.map((s) => s.name).join(', ')} untouched`, overwrite: false },
          { label: 'Overwrite existing skills', description: `Replace ${existing.map((s) => s.name).join(', ')}`, overwrite: true },
        ],
        { title: `${existing.length} skill${existing.length === 1 ? '' : 's'} already exist at destination` },
      );
      if (!mode) return;
      overwrite = mode.overwrite;
    }

    const added: string[] = [];
    const skipped: string[] = [];
    for (const s of staged) {
      const targetDir = path.join(dest.skillsDir, s.name);
      if (fs.existsSync(path.join(targetDir, 'SKILL.md')) && !overwrite) {
        skipped.push(s.name);
        continue;
      }
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.mkdirSync(dest.skillsDir, { recursive: true });
      fs.cpSync(s.dir, targetDir, { recursive: true, dereference: true });
      added.push(s.name);
    }

    const msg = [
      added.length ? `Imported ${added.join(', ')} into ${dest.label}.` : '',
      skipped.length ? `Skipped existing: ${skipped.join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    const act = await vscode.window.showInformationMessage(msg || 'Nothing imported.', 'Show Security Report');
    if (act === 'Show Security Report') out.show(true);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

export function registerMarketplaceSkillImport(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('copilotHarness.importSkillFromMarketplace', async (arg?: unknown) => {
      try {
        await importSkillFromMarketplace(typeof arg === 'string' ? arg : undefined);
      } catch (err) {
        void vscode.window.showErrorMessage(String((err as Error)?.message ?? err));
      }
    }),
  );
}
