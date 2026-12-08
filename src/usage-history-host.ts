// Host side of the Usage history page: posts the rows of the last 12 months, built from the sessions the SessionService read.
import type * as vscode from 'vscode';
import { HarnessPanel } from './panel';
import { historyRows } from './readers/usage-history';
import type { SessionService } from './session-service';
import type { UsageHistoryState } from './shared/usage-history';

export function registerUsageHistory(context: vscode.ExtensionContext, sessions: SessionService): void {
  let last = '';
  const post = (force = false): void => {
    const latest = sessions.latest;
    const now = Date.now();
    const state: UsageHistoryState = latest ? { ready: true, until: now, ...historyRows(latest, now) } : { ready: false, until: now, rows: [], withoutFigure: 0 };
    const json = JSON.stringify({ ...state, until: 0 });
    if (!force && json === last) return;
    last = json;
    HarnessPanel.post({ type: 'usageHistory', state });
  };

  context.subscriptions.push(
    sessions.onDidRead(() => post()),
    HarnessPanel.onMessage((m) => {
      if (m.type === 'ready') {
        if (!sessions.latest) void sessions.refresh();
        post(true);
      } else if (m.type === 'usageHistoryRefresh') void sessions.refresh().then(() => post(true));
    })
  );
}
