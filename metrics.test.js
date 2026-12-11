import { test } from 'node:test';
import assert from 'node:assert/strict';
import { delta, matchedPoolDelta, marketCap7d, verdict, capCurve, HOUR } from './metrics.js';

const now = 100 * HOUR;
const snaps = [
  { t: now - 30 * HOUR, v: 100, pools: { a: { r: 100 }, gone: { r: 50 } } },
  { t: now - 24 * HOUR, v: 200, pools: { a: { r: 100 }, b: { r: 10 } } },
  { t: now, v: 300, pools: { a: { r: 150 }, b: { r: 5 }, fresh: { r: 999 } } },
];

test('delta picks snapshot closest to window', () => {
  const d = delta(snaps, (s) => s.v, 24, now);
  assert.equal(Math.round(d.pct), 50);
  assert.equal(d.partial, false);
});

test('delta falls back to oldest and flags partial', () => {
  const d = delta(snaps, (s) => s.v, 168, now);
  assert.equal(Math.round(d.pct), 200);
  assert.equal(d.partial, true);
});

test('matched pool delta ignores pools that entered or left', () => {
  const d = matchedPoolDelta(snaps, () => true, 24, now);
  assert.equal(d.abs, 45); // a +50, b -5; "fresh" and "gone" excluded
  assert.equal(d.pools, 2);
});

test('market cap 7d derived from price change', () => {
  assert.equal(Math.round(marketCap7d([{ market_cap: 110, price_change_percentage_7d_in_currency: 10 }])), 10);
});

test('verdict flags hype outrunning money', () => {
  assert.equal(verdict({ vol: 67, liq: -12 }).key, 'hype');
  assert.equal(verdict({ vol: 67, liq: 12 }).key, 'confirmed');
  assert.equal(verdict({ vol: null, liq: 1 }).key, 'unknown');
});

test('capCurve scales cap by price path', () => {
  const price = Array.from({ length: 168 }, (_, i) => (i < 84 ? 1 : 2));
  const c = capCurve([{ market_cap: 200, current_price: 2, sparkline_in_7d: { price } }], 3);
  assert.deepEqual(c, [100, 200, 200]);
});
