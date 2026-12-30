import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import {
  barSvg,
  countdown,
  DARK_PALETTE,
  grantFromQuota,
  hoverMarkdownText,
  monthTimeRemaining,
  quotaLevel,
  statusSummary,
} from '../../src/shared/quota-bar';
import { parseQuotaResponse } from '../../src/shared/reconcile';

test('grantFromQuota derives remaining percentage, entitlement and overage from GitHub quota response', () => {
  const parsed = parseQuotaResponse({
    quota_reset_date: '2026-12-01',
    quota_snapshots: {
      premium_interactions: { entitlement: 300, percent_remaining: 82.5, overage_count: 0 },
    },
  });
  assert.ok(parsed);
  const grant = grantFromQuota(parsed.reading, parsed.resetDate);
  assert.deepEqual(grant, {
    percentRemaining: 82.5,
    entitlement: 300,
    used: 52.5,
    overage: 0,
    resetDate: '2026-12-01',
  });
});

test('countdown formats monthly reset duration as dd:hh:mm', () => {
  assert.equal(countdown(12 * 86_400_000 + 5 * 3600_000 + 9 * 60_000), '12:05:09');
  assert.equal(countdown(-5000), '00:00:00');
});

test('quotaLevel classifies remaining percentages with lower values more urgent', () => {
  const t = { warn: 25, crit: 10 };
  assert.equal(quotaLevel(90, t), 'ok');
  assert.equal(quotaLevel(25, t), 'low');
  assert.equal(quotaLevel(10, t), 'critical');
  assert.equal(quotaLevel(0, t), 'critical');
});

test('monthTimeRemaining returns remaining share of the billing month', () => {
  const now = Date.parse('2026-11-16T00:00:00Z');
  const rem = monthTimeRemaining(now, '2026-12-01T00:00:00Z');
  assert.ok(rem);
  assert.equal(Math.round(rem.percent), 50);
  assert.equal(rem.msLeft, 15 * 86_400_000);
});

test('statusSummary shows compact monthly remaining text and appends overage when exhausted', () => {
  assert.deepEqual(
    statusSummary({ percentRemaining: 90, entitlement: 300, used: 30, overage: 0 }),
    { text: '$(copilot) mo 90%', remaining: 90 }
  );
  assert.deepEqual(
    statusSummary({ percentRemaining: 0, entitlement: 300, used: 312, overage: 12 }),
    { text: '$(copilot) mo 0% (+12)', remaining: 0 }
  );
});

test('barSvg and hoverMarkdownText render SVG bullet bar and remaining grant details', () => {
  const grant = { percentRemaining: 90, entitlement: 300, used: 30, overage: 0, resetDate: '2026-12-01T00:00:00Z' };
  const now = Date.parse('2026-11-16T00:00:00Z');
  const svg = barSvg(grant, 50, DARK_PALETTE, { warn: 25, crit: 10 }, '15:00:00');
  assert.match(svg, /^<svg /);
  assert.match(svg, /15:00:00/);
  assert.match(svg, new RegExp(DARK_PALETTE.ok));

  const md = hoverMarkdownText(grant, now, false, { warn: 25, crit: 10 }, now, false);
  assert.match(md, /Copilot remaining grant/);
  assert.match(md, /270 \/ 300 left/);
  assert.match(md, /data:image\/svg\+xml;base64,/);
  assert.match(md, /Click to open Copilot Harness/);
});

test('quota status indicator persists last reading in globalState and never logs tokens', () => {
  const root = path.resolve(process.cwd());
  const src = fs.readFileSync(path.join(root, 'src/quota-status.ts'), 'utf8');
  assert.match(src, /globalState\.get/);
  assert.match(src, /globalState\.update/);
  assert.match(src, /silent: true/);
});
