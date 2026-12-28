import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysOnSite, slowReport, bandFor, slowPageHtml, choiceCounts } from '../assets/js/slow-lib.js';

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
  assert.equal(r.old, 5);
  assert.equal(r.count, 4);
  assert.equal(r.discounted, 1);
  assert.equal(r.newThisWeek, 2, 'crossed 30 days this week');
  assert.deepEqual(r.bands.map((b) => [b.pct, b.rows.map((x) => x.toy.id)]), [[40, ['d']], [30, ['c']], [20, ['b', 'a']]]);
  assert.equal(r.bands[2].rows.find((x) => x.toy.id === 'a').newPrice, 65, '20% off K80, to the nearest K5');
  assert.deepEqual(r.types[0], ['Cars', 3]);
});

test('kept at full price: off the list for 30 days, then back', () => {
  const kept = toy('k', 45, { slow_checked_at: ago(10) });
  const r = slowReport([kept, toy('b', 35)], now);
  assert.equal(r.count, 1);
  assert.equal(r.kept, 1);
  assert.equal(slowReport([{ ...kept, slow_checked_at: ago(31) }], now).count, 1);
});

test('the page shows both choices per toy and the bar counts them', () => {
  const r = slowReport([toy('a', 31), toy('b', 50)], now);
  const html = slowPageHtml(r, () => 'x.jpg', { a: 'keep', b: 'promo' });
  assert.match(html, /data-choose="keep" data-id="a" aria-pressed="true"/);
  assert.match(html, /data-choose="promo" data-id="b" aria-pressed="true"/);
  assert.match(html, /1 to discount · 1 keep the price/);
  assert.match(html, /Nothing changes on the website until you confirm/);
  assert.deepEqual(choiceCounts({ a: 'keep', b: 'promo', c: 'promo' }), { keep: 1, promo: 2 });
});
