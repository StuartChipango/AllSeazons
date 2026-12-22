import test from 'node:test';
import assert from 'node:assert/strict';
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
