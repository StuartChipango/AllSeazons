import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toyPage, sitemap, safeCode, storageUrl } from '../tools/toy_pages.mjs';

const DB = 'https://example.supabase.co';
const toy = {
  code: 'AS-0042', name: 'Princess "Anna" <doll>', brand: 'Disney', condition: 'used', age_range: '6-8',
  price: 200, sale_price: 100, status: 'available', image_path: 'framed/as 0042.png', photo_path: 'plain/as-0042.jpg',
  approved_at: '2026-12-01T10:00:00Z',
};

test('toy page carries the picture, name and sale price for link previews', () => {
  const html = toyPage(toy, DB);
  assert.match(html, /<meta property="og:title" content="Princess &quot;Anna&quot; &lt;doll&gt; · K100">/);
  assert.match(html, /og:image" content="https:\/\/example\.supabase\.co\/storage\/v1\/object\/public\/toys\/framed\/as%200042\.png"/);
  assert.match(html, /og:url" content="https:\/\/allseazons\.shop\/t\/AS-0042\/"/);
  assert.match(html, /\(was K200\)/);
  assert.match(html, /location\.replace\("\/#AS-0042"\)/);
  assert.ok(!html.includes('<doll>'), 'names are escaped');
});

test('falls back to the plain photo, then the shop picture', () => {
  assert.match(toyPage({ ...toy, image_path: null }, DB), /toys\/plain\/as-0042\.jpg/);
  assert.equal(storageUrl(DB, null), 'https://allseazons.shop/assets/img/og.png');
});

test('codes that could leave /t/ are refused', () => {
  assert.equal(safeCode('AS-0001'), 'AS-0001');
  assert.equal(safeCode('../x'), null);
  assert.equal(safeCode('a/b'), null);
  assert.equal(toyPage({ ...toy, code: '../../index' }, DB), null);
});

test('sitemap lists the shop and each toy page', () => {
  const xml = sitemap([toy, { ...toy, code: 'bad/code' }]);
  assert.match(xml, /<loc>https:\/\/allseazons\.shop\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/allseazons\.shop\/t\/AS-0042\/<\/loc><lastmod>2026-12-01<\/lastmod>/);
  assert.ok(!xml.includes('bad/code'));
});

test('a toy on a promo says so in its link preview', () => {
  const html = toyPage({ ...toy, promo_label: 'Christmas Promo' }, DB);
  assert.match(html, /og:description" content="Christmas Promo: Used, age 6 to 8, Disney \(was K200\)\./);
});

test('first screen file: the shop order, real lowest price, counts for the chips', async () => {
  const { firstScreen, withFromPrice, SHOP_COLUMNS, FIRST_COUNT } = await import('../tools/toy_pages.mjs');
  const mk = (i, f = {}) => ({ id: `id${i}`, code: `AS-${i}`, category: i % 2 ? 'Cars' : 'Dolls', price: 50 + i, sale_price: null,
    status: 'available', is_featured: false, approved_at: `2026-12-${String(10 + (i % 18)).padStart(2, '0')}T08:00:00Z`, promo_label: 'x', ...f });
  const toys = Array.from({ length: 30 }, (_, i) => mk(i));
  toys[5] = mk(5, { is_featured: true, approved_at: '2026-01-01T00:00:00Z' });
  toys[6] = mk(6, { status: 'reserved', approved_at: '2026-12-31T00:00:00Z', price: 5 });
  toys[7] = mk(7, { price: 200, sale_price: 30 });
  const f = firstScreen({ toys, sold: 9, categories: ['Dolls', 'Cars'], settings: { whatsapp_number: '260762750240' } });
  assert.equal(f.toys.length, FIRST_COUNT);
  assert.equal(f.toys[0].code, 'AS-5', 'pinned toy first');
  assert.ok(!f.toys.some((t) => t.code === 'AS-6'), 'toys on hold come after the ones you can buy');
  assert.equal(f.lowest, 30, 'sale prices count; toys on hold do not');
  assert.deepEqual(f.cats, { Dolls: 15, Cars: 15 });
  assert.equal(f.count, 30);
  assert.equal(f.sold, 9);
  assert.ok(!('promo_label' in f.toys[0]));
  assert.equal(withFromPrice('toys from K30. <b>from K25</b>', 20), 'toys from K20. <b>from K20</b>');
  // Same columns as the shop's own list, so the cards match when the live list arrives.
  const shop = readFileSync(new URL('../assets/js/shop.js', import.meta.url), 'utf8');
  assert.equal(shop.match(/const TOY_COLUMNS = '([^']+)'/)[1], SHOP_COLUMNS);
});
