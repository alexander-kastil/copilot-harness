// Right-side status bar indicator showing GitHub Copilot's remaining monthly subscription grant.
// Reads GitHub's copilot_internal/user silently through VS Code's signed-in GitHub session; no token is stored or logged.
import * as vscode from 'vscode';
import type { SessionService } from './session-service';
import {
  grantFromQuota,
  hoverMarkdownText,
  quotaLevel,
  statusSummary,
  type CopilotGrant,
  type QuotaThresholds,
} from './shared/quota-bar';
import { fetchGithubQuota } from './shared/quota-fetch';

const SAVED = 'copilotHarness.quota.lastReading';
const SCOPES = ['user:email'];

function intSetting(key: string, fallback: number, min: number, max: number): number {
  const raw = vscode.workspace.getConfiguration('copilotHarness').get<number>(key, fallback);
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function thresholds(): QuotaThresholds {
  const warn = intSetting('quota.warnRemainingPercent', 25, 1, 100);
  const crit = Math.min(warn, intSetting('quota.criticalRemainingPercent', 10, 1, 100));
  return { warn, crit };
}

export function registerQuotaStatus(context: vscode.ExtensionContext, sessions: SessionService): void {
  const item = vscode.window.createStatusBarItem('copilotHarness.quota', vscode.StatusBarAlignment.Right, 98);
  item.name = 'Copilot remaining grant';
  item.command = 'copilotHarness.open';

  const saved = context.globalState.get<{ grant: CopilotGrant; fetchedAt: number }>(SAVED);
  let grant: CopilotGrant | undefined = saved?.grant;
  let fetchedAt: number | undefined = grant ? saved?.fetchedAt : undefined;
  let lastActivityAt = 0;
  let failures = 0;
  let stale = !!grant;
  let timer: NodeJS.Timeout | undefined;
  let disposed = false;
  let running = false;

  const enabled = () => vscode.workspace.getConfiguration('copilotHarness').get<boolean>('quota.enabled', true);

  const render = () => {
    if (!grant) {
      item.hide();
      return;
    }
    const t = thresholds();
    const summary = statusSummary(grant);
    const lv = quotaLevel(summary.remaining, t);
    item.text = summary.text;
    item.backgroundColor =
      lv === 'critical'
        ? new vscode.ThemeColor('statusBarItem.errorBackground')
        : lv === 'low'
          ? new vscode.ThemeColor('statusBarItem.warningBackground')
          : undefined;
    const isLight =
      vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Light ||
      vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.HighContrastLight;
    const md = new vscode.MarkdownString(hoverMarkdownText(grant, Date.now(), isLight, t, fetchedAt, stale), true);
    md.supportHtml = true;
    item.tooltip = md;
    item.show();
  };

  const poll = async () => {
    timer = undefined;
    if (disposed || !enabled()) return;
    running = true;
    const active = Date.now() - lastActivityAt < 10 * 60_000;
    let delay = active
      ? intSetting('quota.activeRefreshSeconds', 120, 30, 3600) * 1000
      : intSetting('quota.idleRefreshSeconds', 300, 30, 3600) * 1000;

    try {
      const session = await vscode.authentication.getSession('github', SCOPES, { silent: true });
      if (session) {
        const res = await fetchGithubQuota(session.accessToken);
        const next = res.reading ? grantFromQuota(res.reading, res.resetDate) : undefined;
        if (next) {
          grant = next;
          fetchedAt = Date.now();
          void context.globalState.update(SAVED, { grant, fetchedAt });
          failures = 0;
          stale = false;
        } else {
          failures++;
          stale = !!grant;
        }
      } else if (grant) {
        stale = true;
      }
    } catch {
      failures++;
      stale = !!grant;
    }

    if (failures) delay = Math.min(3600_000, (grant ? 60_000 : 30_000) * 2 ** (failures - 1));
    running = false;
    if (disposed || !enabled()) return;
    render();
    timer = setTimeout(poll, delay);
  };

  const apply = () => {
    if (enabled()) {
      render();
      if (!running && !timer) void poll();
    } else {
      if (timer) clearTimeout(timer);
      timer = undefined;
      item.hide();
    }
  };

  apply();
  const redraw = setInterval(() => enabled() && render(), 60_000);

  context.subscriptions.push(
    item,
    { dispose: () => clearInterval(redraw) },
    {
      dispose: () => {
        disposed = true;
        if (timer) clearTimeout(timer);
      },
    },
    sessions.onDidRead(() => {
      lastActivityAt = Date.now();
    }),
    vscode.authentication.onDidChangeSessions((e) => {
      if (e.provider.id !== 'github' || !enabled()) return;
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (!running) void poll();
    }),
    vscode.window.onDidChangeActiveColorTheme(() => enabled() && render()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('copilotHarness.quota')) return;
      apply();
      if (enabled()) render();
    })
  );
}
