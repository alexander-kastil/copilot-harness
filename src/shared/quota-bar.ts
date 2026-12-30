// Pure rendering and calculation helpers for the right-side Copilot remaining grant status bar indicator.
// No vscode import so unit tests run directly under node --test.
import { periodFor, type QuotaReading } from './reconcile';

export interface CopilotGrant {
  /** Percentage of included monthly premium grant remaining (0..100). */
  percentRemaining: number;
  /** Monthly included allowance (e.g. 300 for Pro, 1500 for Pro+). */
  entitlement: number;
  /** Total used in the period, including overage. */
  used: number;
  /** Usage beyond the included allowance. */
  overage: number;
  /** ISO date or timestamp when the billing period resets. */
  resetDate?: string;
}

export interface QuotaThresholds {
  /** Remaining % at or below which status turns amber/warning. */
  warn: number;
  /** Remaining % at or below which status turns red/critical. */
  crit: number;
}

export type QuotaLevel = 'ok' | 'low' | 'critical';

export interface QuotaPalette {
  track: string;
  trackLine: string;
  ok: string;
  low: string;
  critical: string;
  marker: string;
  markerLine: string;
}

export const DARK_PALETTE: QuotaPalette = {
  track: '#2b2d31',
  trackLine: '#5c6068',
  ok: '#4cc38a',
  low: '#e5b02e',
  critical: '#f26d6d',
  marker: '#f2f2f2',
  markerLine: '#1b1b1d',
};

export const LIGHT_PALETTE: QuotaPalette = {
  track: '#e9eaee',
  trackLine: '#9aa0aa',
  ok: '#1f8a57',
  low: '#a86e00',
  critical: '#c62f2f',
  marker: '#1f2328',
  markerLine: '#ffffff',
};

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Converts a GitHub QuotaReading into a CopilotGrant for the status bar indicator. */
export function grantFromQuota(reading: QuotaReading, resetDate?: string): CopilotGrant | undefined {
  if (reading.entitlement === undefined || reading.entitlement <= 0) return undefined;
  const percentRemaining =
    reading.percentRemaining !== undefined
      ? clamp(reading.percentRemaining, 0, 100)
      : clamp(((reading.entitlement - reading.used) / reading.entitlement) * 100, 0, 100);
  return {
    percentRemaining,
    entitlement: reading.entitlement,
    used: reading.used,
    overage: reading.overage ?? Math.max(0, reading.used - reading.entitlement),
    resetDate,
  };
}

/** Time until a monthly quota reset formatted as dd:hh:mm, zero-padded. */
export function countdown(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(Math.floor(m / 1440))}:${two(Math.floor(m / 60) % 24)}:${two(m % 60)}`;
}

/** Severity level for a remaining-grant percentage: lower remaining is more urgent. */
export function quotaLevel(remaining: number, t: QuotaThresholds): QuotaLevel {
  const crit = Math.min(t.warn, t.crit);
  if (remaining <= crit) return 'critical';
  if (remaining <= t.warn) return 'low';
  return 'ok';
}

/** Share of the current billing month still remaining before reset (0..100), and milliseconds left. */
export function monthTimeRemaining(now: number, resetDate?: string): { percent: number; msLeft: number } | undefined {
  const period = periodFor(new Date(now), resetDate);
  const start = Date.parse(period.start);
  const end = Date.parse(period.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return undefined;
  const msLeft = Math.max(0, end - now);
  return { percent: clamp((msLeft / (end - start)) * 100, 0, 100), msLeft };
}

/** Compact status bar text showing remaining monthly Copilot grant percentage. */
export function statusSummary(grant: CopilotGrant): { text: string; remaining: number } {
  const pct = Math.round(grant.percentRemaining);
  const over = pct <= 0 && grant.overage > 0 ? ` (+${Math.round(grant.overage)})` : '';
  return { text: `$(copilot) mo ${pct}%${over}`, remaining: grant.percentRemaining };
}

/**
 * Bullet bar SVG visualizing remaining monthly Copilot grant (0..100%).
 * - Colored fill = remaining grant (drains left as premium requests are consumed).
 * - Hairlines = critical & warning remaining thresholds.
 * - Vertical marker tick = share of billing month remaining until reset (bar right of tick = ahead of budget).
 * - Right-aligned monospace text = time until reset (`dd:hh:mm`).
 */
export function barSvg(
  grant: CopilotGrant,
  timeLeftPct: number | undefined,
  p: QuotaPalette,
  t: QuotaThresholds,
  left = ''
): string {
  const BAR = 300;
  const W = BAR + 72;
  const H = 18;
  const x0 = 2;
  const span = BAR - 4;
  const fillW = Math.max(grant.percentRemaining > 0 ? 4 : 0, (clamp(grant.percentRemaining, 0, 100) / 100) * span);
  const color = p[quotaLevel(grant.percentRemaining, t)];
  const at = (pc: number) => x0 + (clamp(pc, 0, 100) / 100) * span;
  const tick =
    timeLeftPct === undefined
      ? ''
      : `<rect x="${(at(timeLeftPct) - 2).toFixed(1)}" y="1" width="4" height="${H - 2}" rx="1.5" fill="${p.markerLine}"/><rect x="${(at(timeLeftPct) - 1).toFixed(1)}" y="2" width="2" height="${H - 4}" rx="1" fill="${p.marker}"/>`;
  const crit = Math.min(t.warn, t.crit);
  const marks = [crit, t.warn].map((m) => `<rect x="${at(m).toFixed(1)}" y="5" width="1" height="8" fill="${p.trackLine}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect x="${x0}" y="4" width="${span}" height="10" rx="5" fill="${p.track}" stroke="${p.trackLine}" stroke-width="1"/><rect x="${x0}" y="4" width="${fillW.toFixed(1)}" height="10" rx="5" fill="${color}"/>${marks}${tick}${left ? `<text x="${W - 2}" y="9" text-anchor="end" dominant-baseline="central" font-family="Consolas,'Courier New',monospace" font-size="12" fill="${p.marker}">${left}</text>` : ''}</svg>`;
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ''));

/** Rich Markdown tooltip string showing Copilot's remaining monthly subscription grant bar. */
export function hoverMarkdownText(
  grant: CopilotGrant,
  now: number,
  isLight: boolean,
  t: QuotaThresholds,
  fetchedAt: number | undefined,
  stale: boolean
): string {
  const p = isLight ? LIGHT_PALETTE : DARK_PALETTE;
  const nb = '&nbsp;';
  const sp = (n: number) => nb.repeat(n);
  const lv = quotaLevel(grant.percentRemaining, t);
  const mark = lv === 'critical' ? '$(error)' : lv === 'low' ? '$(warning)' : '$(pass)';
  const timeLeft = monthTimeRemaining(now, grant.resetDate);
  const leftText = timeLeft ? countdown(timeLeft.msLeft) : '';
  const svg = `data:image/svg+xml;base64,${Buffer.from(barSvg(grant, timeLeft?.percent, p, t, leftText)).toString('base64')}`;
  const remainingCount = Math.max(0, (grant.entitlement * grant.percentRemaining) / 100);
  const pct = `${Math.round(grant.percentRemaining)}%`.padStart(4, '\u00a0');
  const detail =
    grant.overage > 0
      ? `${fmtNum(remainingCount)} / ${fmtNum(grant.entitlement)} left · +${fmtNum(grant.overage)} overage`
      : `${fmtNum(remainingCount)} / ${fmtNum(grant.entitlement)} left`;
  const alt = `Monthly premium grant: ${Math.round(grant.percentRemaining)} percent remaining (${detail})`;

  const lines: string[] = [
    `**$(copilot)${sp(2)}Copilot remaining grant**`,
    '',
    '---',
    '',
    [
      `**Monthly premium grant**${sp(3)}${mark}${sp(1)}**\`${pct}\`**${sp(2)}<span style="color:var(--vscode-descriptionForeground);">${detail}</span>`,
      `![${alt}](${svg})`,
    ].join('<br>'),
    '',
    '---',
    '',
  ];

  const foot = stale
    ? `$(warning)${sp(1)}Showing the last known values, retrying`
    : fetchedAt
      ? `Updated ${clock(fetchedAt)}`
      : '';
  lines.push(`<span style="color:var(--vscode-descriptionForeground);">${foot}${foot ? `${sp(2)}·${sp(2)}` : ''}Click to open Copilot Harness</span>`);
  return lines.join('\n');
}
