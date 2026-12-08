// Usage history: what the work cost in AI credits per day, per month and per project, and which Copilot plan it would have
// fitted. Ported from Claude Harness's usage-history.ts; the unit is the AI credit (1 credit = $0.01), not API list dollars.
// No vscode and no node imports: the reader (readers/usage-history.ts) and the webview both use these functions.
import { USD_PER_CREDIT } from './billing';

/** One day of one project folder: the credits of the sessions that ended that day, and their tokens. */
export interface HistoryRow {
  /** Local calendar day, `YYYY-MM-DD`. */
  day: string;
  /** Last segment of the session's workspace folder; `(no folder)` when the session has none. */
  folder: string;
  credits: number;
  tokens: number;
}

/** Host to webview, posted as { type: 'usageHistory', state }. */
export interface UsageHistoryState {
  /** False until the first session read finished. */
  ready: boolean;
  /** When the host read the sessions, ms. */
  until: number;
  rows: HistoryRow[];
  /** Sessions in the window that carry no credit figure, so they are not in `rows`. */
  withoutFigure: number;
}

export type UsageHistoryToWebview = { type: 'usageHistory'; state: UsageHistoryState };
export type UsageHistoryToHost = { type: 'usageHistoryRefresh' };

export type Period = '30d' | '90d' | '12m';

export const PERIODS: { id: Period; label: string; days: number }[] = [
  { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 },
  { id: '12m', label: '12 months', days: 365 },
];

/** Months of history the host reads. */
export const HISTORY_MONTHS = 12;

export interface PlanPrice {
  id: 'pro' | 'pro-plus' | 'max';
  label: string;
  /** USD per user and month. */
  price: number;
  /** Monthly allowance in AI credits. */
  allowance: number;
}

/** Individual plans as read on https://docs.github.com/en/copilot/get-started/plans on 2026-12-08. Business and Enterprise are seats an organization grants, so they are not offered as advice. */
export const PLAN_PRICES_READ_ON = '2026-12-08';
export const PLAN_PRICES_SOURCE = 'https://docs.github.com/en/copilot/get-started/plans';
export const PLAN_PRICES: PlanPrice[] = [
  { id: 'pro', label: 'Copilot Pro', price: 10, allowance: 1500 },
  { id: 'pro-plus', label: 'Copilot Pro+', price: 39, allowance: 7000 },
  { id: 'max', label: 'Copilot Max', price: 100, allowance: 20000 },
];

export type OptionId = 'payg' | PlanPrice['id'];

export interface CostOption {
  id: OptionId;
  label: string;
  /** What the credits of the month cost on this option, in USD: credits beyond a plan's allowance are billed at $0.01. */
  cost: number;
}

/** What `credits` in one month cost on pay as you go and on each plan, cheapest first (pay as you go first on a tie). */
export function monthOptions(credits: number): CostOption[] {
  const options: CostOption[] = [
    { id: 'payg', label: 'Pay as you go', cost: credits * USD_PER_CREDIT },
    ...PLAN_PRICES.map((p): CostOption => ({ id: p.id, label: p.label, cost: p.price + Math.max(0, credits - p.allowance) * USD_PER_CREDIT })),
  ];
  return options.map((o, i) => ({ o, i })).sort((a, b) => a.o.cost - b.o.cost || a.i - b.i).map((x) => x.o);
}

export interface Advice {
  best: OptionId;
  label: string;
  /** What the best option costs over the months. */
  cost: number;
  /** Pay as you go minus the best option: what it saves, 0 when pay as you go is the best. */
  saves: number;
  /** Every option over the same months, cheapest first. */
  options: CostOption[];
}

/** The option with the lowest total over `months` (credits per month), a plan being paid in every month listed. */
export function advise(months: number[]): Advice {
  const total = (id: OptionId) => months.reduce((n, c) => n + (monthOptions(c).find((o) => o.id === id)?.cost ?? 0), 0);
  const ids: OptionId[] = ['payg', ...PLAN_PRICES.map((p) => p.id)];
  const labels = new Map(monthOptions(0).map((o) => [o.id, o.label]));
  const options = ids
    .map((id, i) => ({ o: { id, label: labels.get(id) ?? id, cost: total(id) }, i }))
    .sort((a, b) => a.o.cost - b.o.cost || a.i - b.i)
    .map((x) => x.o);
  const payg = options.find((o) => o.id === 'payg')!.cost;
  return { best: options[0].id, label: options[0].label, cost: options[0].cost, saves: Math.max(0, payg - options[0].cost), options };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar day of a time, `YYYY-MM-DD`. */
export const dayKey = (at: number): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** The first instant, in ms, the history covers: the first of the month `HISTORY_MONTHS - 1` months back. */
export const historySince = (now: number): number => {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth() - (HISTORY_MONTHS - 1), 1).getTime();
};

/** Adds one session to the rows of its day and folder. */
export function addRow(rows: Map<string, HistoryRow>, folder: string, at: number, credits: number, tokens: number): void {
  const day = dayKey(at);
  const k = `${day}|${folder}`;
  const row = rows.get(k) ?? { day, folder, credits: 0, tokens: 0 };
  row.credits += credits;
  row.tokens += tokens;
  rows.set(k, row);
}

/** The first day of a period, ending today: 30 and 90 days count back from today, 12 months start on the first of the month 11 months back. */
export function periodStart(period: Period, now: number): string {
  const d = new Date(now);
  if (period === '12m') return dayKey(new Date(d.getFullYear(), d.getMonth() - (HISTORY_MONTHS - 1), 1).getTime());
  const days = PERIODS.find((p) => p.id === period)!.days;
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (days - 1)).getTime());
}

/** The rows of a period, narrowed to one project folder when given (compared in lower case). */
export const periodRows = (rows: HistoryRow[], period: Period, now: number, folder?: string): HistoryRow[] => {
  const from = periodStart(period, now);
  const f = folder?.toLowerCase();
  return rows.filter((r) => r.day >= from && (!f || r.folder.toLowerCase() === f));
};

export interface Bucket {
  /** `YYYY-MM-DD` for a day, `YYYY-MM` for a month. */
  key: string;
  credits: number;
  tokens: number;
}

function sumBy(rows: HistoryRow[], keyOf: (r: HistoryRow) => string): Map<string, Bucket> {
  const sums = new Map<string, Bucket>();
  for (const r of rows) {
    const key = keyOf(r);
    const b = sums.get(key) ?? { key, credits: 0, tokens: 0 };
    b.credits += r.credits;
    b.tokens += r.tokens;
    sums.set(key, b);
  }
  return sums;
}

/** One bucket per calendar day from the period's first day to today, empty days included. */
export function byDay(rows: HistoryRow[], period: Period, now: number): Bucket[] {
  const sums = sumBy(rows, (r) => r.day);
  const out: Bucket[] = [];
  const today = new Date(now);
  const [y, m, d] = periodStart(period, now).split('-').map(Number);
  for (let t = new Date(y, m - 1, d); t <= today; t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)) {
    const key = dayKey(t.getTime());
    out.push(sums.get(key) ?? { key, credits: 0, tokens: 0 });
  }
  return out;
}

/** One bucket per calendar month from the period's first month to this one, oldest first; the months between are included. */
export function byMonth(rows: HistoryRow[], period: Period, now: number): Bucket[] {
  const sums = sumBy(rows, (r) => r.day.slice(0, 7));
  const out: Bucket[] = [];
  const end = new Date(now);
  const [y, m] = periodStart(period, now).split('-').map(Number);
  for (let t = new Date(y, m - 1, 1); t <= end; t = new Date(t.getFullYear(), t.getMonth() + 1, 1)) {
    const key = `${t.getFullYear()}-${pad(t.getMonth() + 1)}`;
    out.push(sums.get(key) ?? { key, credits: 0, tokens: 0 });
  }
  return out;
}

/** The months to advise on: the buckets from the first month with work on, so months before the first use do not count against a plan. */
export function monthsFromFirstUse(buckets: Bucket[]): number[] {
  const first = buckets.findIndex((b) => b.credits > 0);
  return first < 0 ? [] : buckets.slice(first).map((b) => b.credits);
}

export interface FolderTotal {
  folder: string;
  credits: number;
  tokens: number;
  /** Days with work. */
  days: number;
}

/** Credits per project folder, largest first. */
export function byFolder(rows: HistoryRow[]): FolderTotal[] {
  const sums = new Map<string, FolderTotal>();
  for (const r of rows) {
    const t = sums.get(r.folder) ?? { folder: r.folder, credits: 0, tokens: 0, days: 0 };
    t.credits += r.credits;
    t.tokens += r.tokens;
    t.days += 1;
    sums.set(r.folder, t);
  }
  return [...sums.values()].sort((a, b) => b.credits - a.credits || a.folder.localeCompare(b.folder));
}
