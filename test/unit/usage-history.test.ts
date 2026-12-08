import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { historyRows, folderName } from '../../src/readers/usage-history';
import type { AllSessionsLike } from '../../src/shared/reconcile';
import type { SessionSource, SessionSummary } from '../../src/shared/session-model';
import { advise, byDay, byFolder, byMonth, monthOptions, monthsFromFirstUse, periodRows, periodStart } from '../../src/shared/usage-history';

const now = new Date(2026, 10, 20, 12).getTime();
const at = (m: number, d: number) => new Date(2026, m, d, 12).toISOString();

function s(source: SessionSource, id: string, extra: Partial<SessionSummary> = {}): SessionSummary {
  return { source, id, file: 'f', turns: 1, models: [], tokens: undefined, credits: undefined, detail: 'none', provenance: {}, skipped: 0, start: at(10, 15), end: at(10, 15), ...extra };
}
function all(p: Partial<Record<SessionSource, SessionSummary[]>>): AllSessionsLike {
  return { chatSessions: { sessions: p.chatSessions ?? [] }, debugLogs: { sessions: p.debugLogs ?? [] }, traceDb: { sessions: p.traceDb ?? [] }, cli: { sessions: p.cli ?? [] } };
}

test('a session counts once with its best credit figure, on its local day and project', () => {
  const r = historyRows(
    all({
      chatSessions: [s('chatSessions', 'A', { credits: 6, detail: 'perTurn', workspace: 'D:\\code\\alpha', tokens: { input: 10, output: 5, cached: undefined } })],
      traceDb: [s('traceDb', 'A', { nanoAiu: 13e9, detail: 'perCall', workspace: 'D:\\code\\alpha', tokens: { input: 100, output: 50, cached: undefined } })],
    }),
    now
  );
  assert.deepEqual(r.rows, [{ day: '2026-11-15', folder: 'alpha', credits: 13, tokens: 150 }]);
  assert.equal(r.withoutFigure, 0);
});

test('sessions without a credit figure are counted apart, and old ones are left out', () => {
  const r = historyRows(all({ cli: [s('cli', 'B'), s('cli', 'C', { credits: 2, start: new Date(2025, 5, 2, 12).toISOString(), end: new Date(2025, 5, 2, 12).toISOString() }), s('cli', 'D', { credits: 1, workspace: 'file:///d%3A/code/beta' })] }), now);
  assert.equal(r.withoutFigure, 1);
  assert.deepEqual(r.rows.map((x) => [x.day, x.folder, x.credits]), [['2026-11-15', 'beta', 1]]);
});

test('folderName takes the last segment of a path or file URI', () => {
  assert.equal(folderName('/home/me/proj/'), 'proj');
  assert.equal(folderName('file:///d%3A/code/beta'), 'beta');
  assert.equal(folderName(undefined), '(no folder)');
});

test('periods, days and months bucket the rows with empty days kept', () => {
  const rows = [
    { day: '2026-11-18', folder: 'a', credits: 10, tokens: 1 },
    { day: '2026-11-20', folder: 'b', credits: 5, tokens: 2 },
    { day: '2026-10-02', folder: 'a', credits: 100, tokens: 3 },
  ];
  assert.equal(periodStart('30d', now), '2026-10-22');
  const p = periodRows(rows, '30d', now);
  assert.equal(p.length, 2);
  assert.equal(periodRows(rows, '90d', now, 'A').length, 2);
  const days = byDay(p, '30d', now);
  assert.equal(days.length, 30);
  assert.equal(days[days.length - 1].credits, 5);
  const months = byMonth(rows, '12m', now);
  assert.equal(months.length, 12);
  assert.deepEqual(months.slice(-2).map((m) => m.credits), [100, 15]);
  assert.deepEqual(monthsFromFirstUse(months), [100, 15]);
  assert.deepEqual(byFolder(rows).map((f) => [f.folder, f.credits, f.days]), [['a', 110, 2], ['b', 5, 1]]);
});

test('plan advice: pay as you go for light use, a plan once it is cheaper, overage beyond the allowance', () => {
  assert.equal(advise([200]).best, 'payg');
  assert.equal(advise([1500]).best, 'pro');
  assert.equal(advise([1500]).saves, 5);
  assert.equal(advise([5000]).best, 'pro-plus');
  assert.equal(advise([30000]).best, 'max');
  assert.equal(monthOptions(2000).find((o) => o.id === 'pro')!.cost, 15);
  assert.equal(advise([]).best, 'payg');
  // A quiet month still pays a plan's price, so one busy month beside quiet ones can favour pay as you go.
  assert.equal(advise([1600, 0, 0, 0]).best, 'payg');
});
