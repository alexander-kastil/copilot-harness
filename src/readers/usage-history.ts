// Turns the sessions every reader found into the rows of the usage history. A session counts once, with the best credit figure
// of reconcile.ts, on the local day it ended (or started). Pure: no vscode import, no file access.
import { folderOf } from './overview';
import { reconcile, type AllSessionsLike } from '../shared/reconcile';
import { addRow, historySince, type HistoryRow } from '../shared/usage-history';

const DAY = 864e5;
const NO_FOLDER = '(no folder)';

/** The last segment of a workspace folder or cwd. */
export const folderName = (workspace: string | undefined): string => (folderOf(workspace) ?? workspace)?.split(/[\\/]/).filter(Boolean).pop() ?? NO_FOLDER;

export function historyRows(all: AllSessionsLike, now = Date.now()): { rows: HistoryRow[]; withoutFigure: number } {
  const rec = reconcile(all, { start: new Date(historySince(now)).toISOString(), end: new Date(now + DAY).toISOString() });
  const rows = new Map<string, HistoryRow>();
  let withoutFigure = 0;
  for (const s of rec.sessions) {
    const at = Date.parse(s.end ?? s.start ?? '');
    if (!s.credits) {
      withoutFigure++;
      continue;
    }
    if (Number.isNaN(at)) continue;
    addRow(rows, folderName(s.workspace), at, s.credits.value, (s.tokensInput?.value ?? 0) + (s.tokensOutput?.value ?? 0));
  }
  return { rows: [...rows.values()].sort((a, b) => a.day.localeCompare(b.day) || a.folder.localeCompare(b.folder)), withoutFigure };
}
