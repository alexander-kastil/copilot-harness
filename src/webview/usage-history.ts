// The Usage history page: AI credits per day, per month and per project, and which Copilot plan the work would have fitted.
// The Copilot counterpart of Claude Harness's usage history; the unit is the AI credit, 1 credit = $0.01.
import { fmtUsd, USD_PER_CREDIT } from '../shared/billing';
import {
  advise,
  byDay,
  byFolder,
  byMonth,
  monthOptions,
  monthsFromFirstUse,
  periodRows,
  PERIODS,
  PLAN_PRICES,
  PLAN_PRICES_READ_ON,
  PLAN_PRICES_SOURCE,
  type Bucket,
  type FolderTotal,
  type Period,
  type UsageHistoryState,
} from '../shared/usage-history';
import { currentPlan } from './billing';
import { post } from './bridge';
import { el, fmtNum, icon, plural } from './dom';
import { registerToolPage } from './nav-tools';
import { onPage, showPage } from './pages';
import { gridTable } from './tables';

registerToolPage({ id: 'usage-history', label: 'Usage history', glyph: 'graph', tip: 'Usage history\nAI credits per day, month and project, and the Copilot plan that fits.' });

export interface UsageHistoryPage {
  root: HTMLElement;
  update(state: UsageHistoryState): void;
}

const NS = 'http://www.w3.org/2000/svg';
type Attrs = Record<string, string | number>;

function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (SVGElement | string)[]): SVGElementTagNameMap[K] {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  for (const kid of kids) node.append(kid);
  return node;
}

const credits = (n: number): string => (n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(2));
const monthName = (key: string): string => {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString([], { month: 'short', year: 'numeric' });
};

const W = 900;
const H = 200;
const PAD = { l: 52, r: 12, t: 12, b: 24 };

/** Bars of one bucket each; `line` is a horizontal reference (the plan's monthly allowance) drawn when it fits the scale. */
function barChart(buckets: Bucket[], label: (b: Bucket) => string, tick: (b: Bucket, i: number) => string | undefined, line?: { value: number; text: string }): SVGSVGElement {
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'dg-svg', role: 'img', width: '100%', 'aria-label': 'Credits per bucket' });
  const top = Math.max(1, ...buckets.map((b) => b.credits), line?.value ?? 0) * 1.08;
  const y = (v: number) => H - PAD.b - (v / top) * (H - PAD.b - PAD.t);
  const step = (W - PAD.l - PAD.r) / Math.max(1, buckets.length);
  for (let i = 0; i <= 4; i++) {
    const v = (top * i) / 4;
    svg.append(s('line', { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v), class: 'dg-grid' }), s('text', { x: PAD.l - 6, y: y(v) + 4, class: 'dg-tick', 'text-anchor': 'end' }, fmtNum(Math.round(v))));
  }
  buckets.forEach((b, i) => {
    const h = Math.max(b.credits > 0 ? 1 : 0, ((b.credits / top) * (H - PAD.b - PAD.t)));
    const bar = s('rect', { x: PAD.l + i * step + step * 0.12, y: H - PAD.b - h, width: Math.max(1, step * 0.76), height: h, class: 'dg-bar', fill: 'var(--vscode-charts-blue)' });
    bar.append(s('title', {}, label(b)));
    svg.append(bar);
    const t = tick(b, i);
    if (t) svg.append(s('text', { x: PAD.l + i * step + step / 2, y: H - 8, class: 'dg-tick', 'text-anchor': 'middle' }, t));
  });
  if (line && line.value > 0) {
    svg.append(
      s('line', { x1: PAD.l, x2: W - PAD.r, y1: y(line.value), y2: y(line.value), stroke: 'var(--vscode-charts-orange)', 'stroke-width': 1.5, 'stroke-dasharray': '5 4' }),
      s('text', { x: W - PAD.r, y: y(line.value) - 4, class: 'dg-tick', 'text-anchor': 'end' }, line.text)
    );
  }
  return svg;
}

export function createUsageHistoryPage(): UsageHistoryPage {
  let state: UsageHistoryState = { ready: false, until: Date.now(), rows: [], withoutFigure: 0 };
  let period: Period = '30d';
  let folder = '';

  const subtitle = el('div', { className: 'path meta' }, 'Reading...');
  const back = el('button', { className: 'icon-btn', title: 'Back to the overview', 'aria-label': 'Back to the overview', onclick: () => showPage('overview') }, icon('arrow-left'));
  const reload = el('button', { className: 'icon-btn', title: 'Read the sessions again', 'aria-label': 'Read the sessions again', onclick: () => post({ type: 'usageHistoryRefresh' }) }, icon('refresh'));
  const head = el('header', { className: 'main-head' }, icon('graph'), el('div', { className: 'title' }, el('h1', {}, 'Usage history'), subtitle), back, reload);
  const controls = el('div', { className: 'usage-controls' });
  const body = el('div', { className: 'main-body' }, controls);
  const content = el('div', { className: 'usage-content' });
  body.append(content);
  const root = el('section', { className: 'main usage-page' }, head, body);

  const draw = (): void => {
    const now = state.until;
    const folders = byFolder(periodRows(state.rows, '12m', now)).map((f) => f.folder);
    if (folder && !folders.includes(folder)) folder = '';
    subtitle.textContent = state.ready ? `${state.rows.length} ${state.rows.length === 1 ? 'row' : 'rows'} of day and project in the last 12 months, at 1 credit = ${fmtUsd(USD_PER_CREDIT)}` : 'Reading...';

    controls.replaceChildren(
      el(
        'span',
        { className: 'dg-modes', role: 'group', 'aria-label': 'Period' },
        PERIODS.map((p) =>
          el('button', { className: `view-tab dg-mode${p.id === period ? ' active' : ''}`, 'aria-pressed': p.id === period ? 'true' : 'false', onclick: () => { period = p.id; draw(); } }, p.label)
        )
      ),
      el(
        'select',
        { className: 'payg-input', 'aria-label': 'Project', onchange: (e: Event) => { folder = (e.target as HTMLSelectElement).value; draw(); } },
        el('option', { value: '', selected: folder === '' }, 'All projects'),
        folders.map((f) => el('option', { value: f, selected: f === folder }, f))
      )
    );

    if (!state.ready) {
      content.replaceChildren(el('div', { className: 'empty flush' }, 'Reading the sessions...'));
      return;
    }
    const rows = periodRows(state.rows, period, now, folder || undefined);
    const days = byDay(rows, period, now);
    const total = days.reduce((n, d) => n + d.credits, 0);
    if (!total) {
      content.replaceChildren(el('div', { className: 'empty flush' }, `No session with a credit figure ended in the last ${PERIODS.find((p) => p.id === period)!.label}.${state.withoutFigure ? ` ${plural(state.withoutFigure, 'session')} in the last 12 months carry no credit figure.` : ''}`));
      return;
    }
    const months = byMonth(rows, period, now);
    const plan = currentPlan();
    const allowance = plan.allowance > 0 ? plan.allowance : undefined;
    const projects = byFolder(rows);
    const kpi = (n: string, l: string, g: string) => el('div', { className: 'tile static' }, el('span', { className: 'n' }, n), el('span', { className: 'l' }, icon(g), l));
    const advice = advise(monthsFromFirstUse(byMonth(periodRows(state.rows, period, now), period, now)));
    const fits = advice.best === 'payg' ? 'Pay as you go costs less than any plan for this work' : `${advice.label} fits this work best`;

    const monthTable = gridTable(
      [
        { head: 'Month', track: '110px', cell: (b: Bucket) => monthName(b.key) },
        { head: 'Credits', track: '90px', num: true, cell: (b: Bucket) => credits(b.credits) },
        { head: 'Pay as you go', track: '110px', num: true, cell: (b: Bucket) => fmtUsd(b.credits * USD_PER_CREDIT) },
        { head: 'Cheapest', track: 'minmax(120px, 1fr)', cell: (b: Bucket) => (b.credits > 0 ? `${monthOptions(b.credits)[0].label} (${fmtUsd(monthOptions(b.credits)[0].cost)})` : ''), wide: true },
        { head: allowance ? `Of ${plan.short ?? plan.label}` : '', track: '90px', num: true, cell: (b: Bucket) => (allowance ? `${Math.round((b.credits / allowance) * 100)}%` : ''), low: true, title: () => `Share of the ${plan.label} allowance of ${credits(allowance ?? 0)} credits` },
      ],
      months,
      'Credits per month'
    );
    const projectTable = gridTable(
      [
        { head: 'Project', track: 'minmax(140px, 1fr)', cell: (f: FolderTotal) => f.folder },
        { head: 'Credits', track: '90px', num: true, cell: (f: FolderTotal) => credits(f.credits) },
        { head: 'Pay as you go', track: '110px', num: true, cell: (f: FolderTotal) => fmtUsd(f.credits * USD_PER_CREDIT), wide: true },
        { head: 'Tokens', track: '80px', num: true, cell: (f: FolderTotal) => (f.tokens ? fmtNum(f.tokens) : ''), wide: true },
        { head: 'Days', track: '60px', num: true, cell: (f: FolderTotal) => String(f.days) },
      ],
      projects,
      'Credits per project'
    );
    const adviceTable = gridTable(
      [
        { head: 'Option', track: 'minmax(140px, 1fr)', cell: (o: (typeof advice.options)[number]) => o.label },
        { head: 'Total', track: '100px', num: true, cell: (o: (typeof advice.options)[number]) => fmtUsd(o.cost) },
      ],
      advice.options,
      'Cost of the months by option'
    );

    content.replaceChildren(
      el('div', { className: 'kpis' }, kpi(credits(total), 'credits', 'zap'), kpi(fmtUsd(total * USD_PER_CREDIT), 'at pay as you go', 'credit-card'), kpi(String(days.filter((d) => d.credits > 0).length), 'days with work', 'calendar'), kpi(String(projects.length), plural(projects.length, 'project').replace(/^\d+ /, ''), 'repo')),
      el(
        'div',
        { className: 'usage-block' },
        el('div', { className: 'group-label' }, 'Plan advice'),
        el('div', { className: 'usage-advice' }, icon(advice.best === 'payg' ? 'credit-card' : 'account'), el('span', {}, `${fits}${advice.saves > 0 ? `: ${fmtUsd(advice.saves)} less than pay as you go over these months` : ''}.`)),
        adviceTable,
        el('div', { className: 'usage-note' }, `Plan prices and allowances as read on ${PLAN_PRICES_READ_ON} at `, el('a', { href: PLAN_PRICES_SOURCE }, PLAN_PRICES_SOURCE), `: ${PLAN_PRICES.map((p) => `${p.label} ${fmtUsd(p.price)} for ${p.allowance.toLocaleString()} credits`).join(', ')}. Credits beyond a plan's allowance count at ${fmtUsd(USD_PER_CREDIT)} each. Months before your first use are left out.`)
      ),
      el(
        'div',
        { className: 'usage-block' },
        el('div', { className: 'group-label' }, 'Credits per day'),
        barChart(days, (b) => `${b.key}: ${credits(b.credits)} credits`, (b, i) => (i % Math.max(1, Math.ceil(days.length / 8)) === 0 ? b.key.slice(5) : undefined))
      ),
      el(
        'div',
        { className: 'usage-block' },
        el('div', { className: 'group-label' }, 'Credits per month'),
        barChart(months, (b) => `${monthName(b.key)}: ${credits(b.credits)} credits`, (b) => b.key.slice(2), allowance ? { value: allowance, text: `${plan.short ?? plan.label} allowance ${allowance.toLocaleString()}` } : undefined),
        monthTable
      ),
      el('div', { className: 'usage-block' }, el('div', { className: 'group-label' }, 'Credits per project'), projectTable),
      el('div', { className: 'usage-note', hidden: !state.withoutFigure }, `${plural(state.withoutFigure, 'session')} in the last 12 months carry no credit figure (debug logging was off, or a cloud agent ran them), so they are not counted.`)
    );
  };

  draw();
  // The plan mark follows the credits card's reading, which can arrive while this page is hidden.
  onPage((id) => {
    if (id === 'usage-history') draw();
  });
  return {
    root,
    update(next) {
      state = next;
      draw();
    },
  };
}
