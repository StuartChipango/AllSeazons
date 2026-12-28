import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysOnSite, slowReport, bandFor } from '../assets/js/slow-lib.js';

const now = Date.parse('2026-12-28T10:00:00Z');
const ago = (d) => new Date(now - d * 86400e3).toISOString();
const toy = (id, days, more = {}) => ({ id, name: id, price: 100, quantity: 1, status: 'available', category: 'Cars', approved_at: ago(days), ...more });

test('days on the site count from the last restock', () => {
  assert.equal(daysOnSite(toy('a', 40), now), 40);
  assert.equal(daysOnSite(toy('a', 40, { restocked_at: ago(3) }), now), 3);
  assert.equal(daysOnSite({ created_at: ago(9) }, now), 9);
  assert.equal(bandFor(29), null);
  assert.equal(bandFor(30).pct, 20);
  assert.equal(bandFor(50).pct, 30);
  assert.equal(bandFor(90).pct, 40);
});

test('the slow list: bands, suggested prices, toys already discounted counted apart', () => {
  const r = slowReport([
    toy('fresh', 10),
    toy('a', 31, { price: 80 }),
    toy('b', 35),
    toy('c', 50, { category: 'Dolls' }),
    toy('d', 70),
    toy('promo', 40, { promo_id: 'x', sale_price: 70 }),
    toy('sold', 80, { status: 'sold' }),
    toy('none left', 80, { quantity: 0 }),
  ], now);
  assert.equal(r.live, 6);
  assert.equal(r.count, 5);
  assert.equal(r.discounted, 1);
  assert.equal(r.newThisWeek, 2, 'crossed 30 days this week');
  assert.deepEqual(r.bands.map((b) => [b.pct, b.rows.map((x) => x.toy.id)]), [[20, ['b', 'a']], [30, ['c']], [40, ['d']]]);
  assert.equal(r.bands[0].rows.find((x) => x.toy.id === 'a').newPrice, 65, '20% off K80, to the nearest K5');
  assert.deepEqual(r.types[0], ['Cars', 4]);
});
