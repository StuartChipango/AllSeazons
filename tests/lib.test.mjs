import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  kwacha, waNumber, waLink, waChatLink, parcelSize, courierFee, courierEstimate, orderMessage, priceBands, similarToys, yangoRange, hoursLabel, parseCsv, toCsv,
  legacyRowToToy, nameFromFile, effectivePrice, isSpecial, deliveryLine, packLabels, labelKey, parseFocus,
  storagePolicy, upsellPicks, promoPrice, toyPromo, promoFace,
} from '../assets/js/lib.js';

test('kwacha amounts', () => {
  assert.equal(kwacha(50), 'K50');
  assert.equal(kwacha(1250), 'K1,250');
  assert.equal(kwacha(null), '');
});

test('Zambian numbers become wa.me numbers', () => {
  assert.equal(waNumber('0977 123 456'), '260977123456');
  assert.equal(waNumber('+260 97 7123456'), '260977123456');
  assert.equal(waNumber('977123456'), '260977123456');
  assert.equal(waNumber('00260977123456'), '260977123456');
  assert.match(waLink('0977123456', 'Hi & bye'), /^https:\/\/wa\.me\/260977123456\?text=Hi%20%26%20bye$/);
});

test('parcel size follows the item count', () => {
  const s = { medium_from: 2, large_from: 5 };
  assert.equal(parcelSize(1, s), 'small');
  assert.equal(parcelSize(2, s), 'medium');
  assert.equal(parcelSize(4, s), 'medium');
  assert.equal(parcelSize(5, s), 'large');
  assert.equal(courierFee({ fee_small: 60, fee_medium: null }, 'small'), 60);
  assert.equal(courierFee({ fee_small: 60, fee_medium: null }, 'medium'), null);
});

test('specials use the sale price', () => {
  assert.equal(effectivePrice({ price: 100, sale_price: 80 }), 80);
  assert.equal(effectivePrice({ price: 100, sale_price: null }), 100);
  assert.equal(isSpecial({ price: 100, sale_price: 80 }), true);
  assert.equal(isSpecial({ price: 100, sale_price: null, is_special: false }), false);
});

const order = {
  code: 'ORD-1042', customer_name: 'Mwila Phiri', phone: '0966000111', location: 'out_of_town',
  town: 'Kitwe', courier: 'Mazhandu', delivery_method: 'courier', address: 'Mazhandu Kitwe branch',
  parcel_size: 'medium', item_count: 3, subtotal: 220, delivery_fee: 90, total: 310, note: 'Gift wrap please',
  hold_until: '2026-10-25T19:30:00Z',
  items: [
    { code: 'AS-0012', name: 'Barbie Camper Van', condition: 'used', price: 100, qty: 1 },
    { code: 'AS-0013', name: 'Duplo Train', condition: 'new', price: 60, qty: 2 },
  ],
};

test('the WhatsApp order message is clearly labelled', () => {
  const m = orderMessage(order, 'https://shop.example/order.html?o=ORD-1042&k=abc');
  assert.match(m, /^\*NEW ORDER ORD-1042\*/);
  assert.match(m, /1\. Barbie Camper Van \(AS-0012\) - Used - K100/);
  assert.match(m, /2\. Duplo Train x2 \(AS-0013\) - New - K120/);
  assert.match(m, /\*Toys total:\* K220/);
  assert.match(m, /\*Delivery:\* Courier to Kitwe via Mazhandu, medium parcel - K90/);
  assert.match(m, /\*TOTAL TO PAY:\* K310\n/);
  assert.match(m, /\*Name:\* Mwila Phiri/);
  assert.match(m, /\*Location:\* Out of town - Kitwe/);
  assert.match(m, /\*Delivery method:\* Courier \(Mazhandu\)/);
  assert.match(m, /\*Address:\* Mazhandu Kitwe branch/);
  assert.match(m, /\*Pictures of my toys:\* https:\/\/shop\.example\/order\.html\?o=ORD-1042&k=abc/);
  assert.match(m, /Held for me until Sun 21:30/);
});

test('the 72-hour storage rule is in pickup and Yango orders, not courier ones', () => {
  assert.doesNotMatch(orderMessage(order, ''), /storage fee/);
  const m = orderMessage({ ...order, delivery_method: 'pickup', location: 'lusaka' }, '');
  assert.match(m, /keep your toys for 72 hours[\s\S]*K10 per toy for every day/);
  assert.match(storagePolicy(true), /72 hours[\s\S]*K10 a day per toy/);
});

test('checkout suggests toys like the ones picked, cheapest first', () => {
  const toy = (id, category, age_range, price, extra = {}) => ({ id, category, age_range, price, audience: 'boys', status: 'available', ...extra });
  const toys = [
    toy('a', 'Cars', '3-5', 100), toy('b', 'Cars', '3-5', 70), toy('c', 'Cars', '3-5', 50),
    toy('d', 'Dolls', '9+', 30, { audience: 'girls' }), toy('e', 'Cars', '3-5', 50, { status: 'reserved' }),
  ];
  assert.deepEqual(upsellPicks(toys, ['a']).map((t) => t.id), ['c', 'b', 'd']);
  assert.deepEqual(upsellPicks(toys, ['a'], 1).map((t) => t.id), ['c']);
});

test('delivery wording for each method', () => {
  assert.equal(deliveryLine({ delivery_method: 'pickup' }), 'Pickup in Lusaka (free)');
  assert.match(deliveryLine({ delivery_method: 'yango' }), /paid to the driver/);
  assert.match(deliveryLine({ ...order, delivery_fee: null }), /fee to be confirmed when packed\)/);
  assert.match(deliveryLine({ ...order, delivery_fee: null, parcel_size: null, delivery_estimate: 140 }), /fee to be confirmed when packed, about K140/);
  assert.doesNotMatch(deliveryLine({ ...order, delivery_fee: null, parcel_size: null }), /null/);
  const m = orderMessage({ ...order, delivery_fee: null, total: 220 }, '');
  assert.match(m, /TOTAL TO PAY:\* K220 \+ Platinum fee/);
});

test('a WhatsApp order with no phone number leaves the Phone line out', () => {
  assert.doesNotMatch(orderMessage({ ...order, phone: null }, ''), /Phone:/);
  assert.match(orderMessage({ ...order, delivery_method: 'yango', location: 'lusaka' }, ''), /\*Collection rule:\* _After you pay/);
});

test('More like this: same type and age first, never the toy itself or toys not on sale', () => {
  const toy = (id, category, age_range, price, extra = {}) => ({ id, category, age_range, price, audience: 'boys', status: 'available', ...extra });
  const me = toy('me', 'Cars', '3-5', 100);
  const toys = [me, toy('a', 'Cars', '3-5', 90), toy('b', 'Cars', '9+', 100), toy('c', 'Dolls', '3-5', 100, { audience: 'girls' }),
    toy('d', 'Cars', '3-5', 80, { status: 'sold' }), toy('e', 'Puzzles', '0-2', 20, { audience: 'girls' })];
  assert.deepEqual(similarToys(toys, me).map((t) => t.id), ['a', 'b', 'c']);
  assert.deepEqual(similarToys(toys, me, 1).map((t) => t.id), ['a']);
  assert.deepEqual(similarToys(toys, null), []);
});

test('rough Yango fee and shop hours wording', () => {
  assert.equal(yangoRange({}), '');
  assert.equal(yangoRange({ yango_from: 60, yango_to: 150 }), 'K60 to K150');
  assert.equal(yangoRange({ yango_from: 80 }), 'K80');
  assert.equal(hoursLabel({}), 'Monday to Saturday, 09:00 to 17:00 · Closed on Sunday');
  assert.equal(hoursLabel({ open_days: [1, 2, 3, 4, 5, 6, 7], open_from: '09:00', open_to: '17:30' }), 'Monday to Sunday, 09:00 to 17:30');
});

test('price bands for the shop filter', () => {
  const b = priceBands([100, 50, 75]);
  assert.deepEqual(b.map((x) => x.label), ['Up to K50', 'K75', 'K100', 'Over K100']);
  assert.deepEqual([b[1].min, b[1].max], [51, 75]);
});

test('CSV round trip with quotes and commas', () => {
  const csv = toCsv([{ a: 'x, "y"', b: 2 }], ['a', 'b']);
  assert.deepEqual(parseCsv(csv), [{ a: 'x, "y"', b: '2' }]);
});

test('old Google Sheet rows import as toys', () => {
  const rows = parseCsv('ToyID,Name,Brand,Type,Category,Condition,Status,Price,BoxID,AgeRange,Description\nT-7,Barbie Doll,Mattel,Dolls & Accessories,Girls,Used,Available,K75,B01,3-5,Nice\nT-8,Truck,,Cars & Vehicles,Boys,New,Sold,100,,,\n');
  const [a, b] = rows.map(legacyRowToToy);
  assert.equal(a.legacy_id, 'T-7');
  assert.equal(a.audience, 'girls');
  assert.equal(a.status, 'review');
  assert.equal(a.price, 75);
  assert.equal(a.box_id, 'B01');
  assert.equal(b.status, 'sold');
  assert.equal(b.condition, 'new');
  assert.equal(b.audience, 'boys');
  assert.equal(b.box_id, null);
});

test('only chosen file names become toy names', () => {
  assert.equal(nameFromFile('barbie camper van.jpg'), 'Barbie Camper Van');
  assert.equal(nameFromFile('lego_duplo-train.JPG'), 'Lego Duplo Train');
  assert.equal(nameFromFile('IMG_2041.jpg'), '');
  assert.equal(nameFromFile('PXL_20261001_123.jpg'), '');
  assert.equal(nameFromFile('WhatsApp Image 2026-10-01.jpeg'), '');
  assert.equal(nameFromFile('toy1.jpg'), '');
  assert.equal(nameFromFile('20261001_120000.jpg'), '');
});

test('a Claude pack opens, stored or deflated, and its labels match the photos', async () => {
  const { readFile } = await import('node:fs/promises');
  const { readZip } = await import('../assets/js/unzip.js');
  for (const name of ['claude-pack.zip', 'claude-pack-deflated.zip']) {
    const buf = await readFile(new URL(`./fixtures/${name}`, import.meta.url));
    const files = await readZip(new Blob([buf]));
    assert.deepEqual(files.map((f) => f.name).filter((n) => !/-(cut|plate)\./.test(n)).sort(), ['001.jpg', '002.jpg', 'labels.csv']);
    const csv = await files.find((f) => f.name === 'labels.csv').blob.text();
    const labels = packLabels(parseCsv(csv));
    assert.equal(labels.get(labelKey('IMG/001.JPG')).name, 'Pink Pony Stable');
    assert.equal(labels.get('001').price, 100);
    assert.equal(labels.get('001').tagline, 'With Pony');
    assert.equal(labels.get('002').price, null);
    assert.equal(labels.get('002').condition, 'new');
    const jpg = new Uint8Array(await files.find((f) => f.name === '001.jpg').blob.arrayBuffer());
    assert.deepEqual([...jpg.slice(0, 2)], [0xff, 0xd8]);
  }
});

test('pack labels are cleaned up', () => {
  const labels = packLabels([{ File: 'a.png', Name: 'X', Audience: 'Unisex', Condition: 'NEW in box', 'Age range': '3 - 5', Price: 'K75' }, { name: 'no file' }]);
  assert.equal(labels.size, 1);
  assert.deepEqual({ ...labels.get('a'), source: undefined }, { name: 'X', tagline: '', focus: null, brand: '', audience: 'neutral', condition: 'new', category: '', age_range: '3-5', description: '', confidence: 'high', price: 75, source: undefined });
});

test('focus boxes from a pack', () => {
  assert.deepEqual(parseFocus('0.1, 0.2, 0.9, 0.8'), [0.1, 0.2, 0.9, 0.8]);
  assert.deepEqual(parseFocus('10 20 90 80'), [0.1, 0.2, 0.9, 0.8]);
  assert.equal(parseFocus('0.9,0.2,0.1,0.8'), null);
  assert.equal(parseFocus(''), null);
});

test('traffic sources: tracked links, referrers and in-app browsers', async () => {
  const { trafficSource, trackedLink, sourceFromTag } = await import('../assets/js/lib.js');
  const host = 'allseazons.shop';
  const s = (o) => trafficSource({ host, ...o });
  assert.deepEqual(s({ search: '?src=wa-status&c=Christmas Sale' }),
    { source: 'whatsapp', via: 'wa-status', campaign: 'christmas-sale', referrer: '' });
  assert.equal(s({ search: '?utm_source=facebook&utm_medium=post', referrer: 'https://l.facebook.com/' }).source, 'facebook');
  assert.equal(s({ search: '?src=ig-bio' }).source, 'instagram');
  assert.equal(s({ search: '?src=qr' }).source, 'poster');
  assert.equal(s({ search: '?src=market-day' }).source, 'other');
  assert.equal(s({ search: '?fbclid=abc' }).source, 'facebook');
  assert.equal(s({ referrer: 'https://m.facebook.com/' }).source, 'facebook');
  assert.equal(s({ referrer: 'https://lm.facebook.com/l.php' }).source, 'facebook');
  assert.equal(s({ referrer: 'https://www.google.co.zm/' }).source, 'search');
  assert.equal(s({ referrer: 'https://www.bing.com/search?q=toys' }).source, 'search');
  assert.equal(s({ referrer: 'android-app://com.google.android.googlequicksearchbox/' }).source, 'search');
  assert.equal(s({ referrer: 'android-app://com.whatsapp/' }).source, 'whatsapp');
  assert.equal(s({ referrer: 'https://l.instagram.com/' }).source, 'instagram');
  assert.deepEqual(s({ referrer: 'https://zambiatoys.blog/post' }), { source: 'other', via: 'zambiatoys.blog', campaign: '', referrer: 'zambiatoys.blog' });
  // Moving between pages of the shop itself is not a new source.
  assert.equal(s({ referrer: 'https://allseazons.shop/order.html' }).source, 'direct');
  assert.equal(s({ ua: 'Mozilla/5.0 (Linux; Android 13) [FB_IAB/FB4A;FBAV/440.0.0.0;]' }).source, 'facebook');
  assert.equal(s({ ua: 'Mozilla/5.0 (Linux; Android 13) Instagram 300.0.0' }).source, 'instagram');
  assert.equal(s({ ua: 'Mozilla/5.0 (Linux; Android 13) Chrome/120' }).source, 'direct');
  assert.equal(sourceFromTag('WA'), 'whatsapp');
  assert.equal(sourceFromTag('fb-christmas'), 'facebook');
  assert.equal(trackedLink('https://allseazons.shop/#ABC', 'wa-status'), 'https://allseazons.shop/?src=wa-status');
  assert.equal(trackedLink('https://allseazons.shop/', 'fb', 'Easter Toys!'), 'https://allseazons.shop/?src=fb&c=easter-toys');
});

test('the checkout courier suggestion is the lowest fee plus packaging, never the biggest', () => {
  assert.equal(courierEstimate({ fee_small: 150, fee_medium: 200, fee_large: 250 }, 40), 190);
  assert.equal(courierEstimate({ fee_small: null, fee_medium: 200, fee_large: 250 }, 40), 240);
  assert.equal(courierEstimate({ fee_small: null, fee_medium: null, fee_large: null }, 40), null);
  assert.equal(courierEstimate(null, 40), null);
});

test('shop links: a toy type and a catalog round-trip through the link', async () => {
  const { shopLink, readShopLink, CATALOG_MAX } = await import('../assets/js/lib.js');
  const base = 'https://allseazons.shop/?src=wa-status#AS-0001';
  const typeLink = shopLink(base, { filter: { category: 'Learning Toys', who: 'girl', age: '3-5', budget: 100, condition: 'new', q: 'ignored' } });
  assert.equal(typeLink, 'https://allseazons.shop/?cat=Learning+Toys&who=girl&age=3-5&upto=100&cond=new');
  assert.deepEqual(readShopLink(new URL(typeLink).search), {
    filter: { category: 'Learning Toys', who: 'girl', age: '3-5', budget: 100, condition: 'new' }, catalog: null, discount: '',
  });
  assert.equal(shopLink(base, { filter: {} }), 'https://allseazons.shop/');

  const cat = shopLink(base, { catalog: { codes: ['AS-0012', 'AS-0040', 'AS-0012', 'bad code', '<x>'], title: 'Back to school', note: '  Toys  that teach ' } });
  const read = readShopLink(new URL(cat).search);
  assert.deepEqual(read.catalog, { codes: ['AS-0012', 'AS-0040'], title: 'Back to school', note: 'Toys that teach' });
  assert.deepEqual(read.filter, {});
  assert.equal(new URL(cat).searchParams.get('c'), 'back-to-school');

  // Junk in a link is ignored, never shown.
  assert.deepEqual(readShopLink('?who=admin&age=99&upto=-5&cond=broken&toys=,,'), { filter: {}, catalog: null, discount: '' });
  assert.equal(readShopLink('?code=family10&c=community').discount, 'FAMILY10');
  assert.equal(readShopLink('?code=<script>').discount, '');
  const many = Array.from({ length: 80 }, (_, i) => `AS-${String(i).padStart(4, '0')}`);
  assert.equal(readShopLink(new URL(shopLink(base, { catalog: { codes: many, title: 'x' } })).search).catalog.codes.length, CATALOG_MAX);
  assert.equal(readShopLink('?toys=AS-0001').catalog.title, 'Our pick of toys');

  // Promo toys only (?deal=1) round-trips; anything else is ignored.
  const deals = shopLink(base, { filter: { category: 'Learning Toys', deal: true } });
  assert.equal(deals, 'https://allseazons.shop/?cat=Learning+Toys&deal=1');
  assert.deepEqual(readShopLink(new URL(deals).search).filter, { category: 'Learning Toys', deal: true });
  assert.deepEqual(readShopLink('?deal=yes').filter, {});
});

test('isDeal: a toy costs less than its usual price now', async () => {
  const { isDeal } = await import('../assets/js/lib.js');
  assert.equal(isDeal({ price: 100, sale_price: 80, status: 'available' }), true);
  assert.equal(isDeal({ price: 100, sale_price: null, status: 'available' }), false);
  assert.equal(isDeal({ price: 100, sale_price: 100, status: 'available' }), false);
  assert.equal(isDeal({ price: 100, sale_price: 80, status: 'sold' }), false);
});

test('waChatLink opens the customer chat directly, WhatsApp Business first on Android', () => {
  const web = waChatLink('0977 123 456', 'Hi & bye');
  assert.equal(web, 'https://wa.me/260977123456?text=Hi%20%26%20bye');
  const a = waChatLink('0977 123 456', 'Hi & bye', { android: true });
  assert.ok(a.startsWith('intent://send/?phone=260977123456&text=Hi%20%26%20bye#Intent;scheme=whatsapp;package=com.whatsapp.w4b;'));
  assert.ok(a.endsWith(`S.browser_fallback_url=${encodeURIComponent(web)};end`));
});

test('promo prices: percent rounds to K5, K off, a set price, and too-small discounts', () => {
  assert.equal(promoPrice(200, 'percent', 25), 150);
  assert.equal(promoPrice(130, 'percent', 25), 100); // 97.50 -> K100
  assert.equal(promoPrice(100, 'amount', 30), 70);
  assert.equal(promoPrice(100, 'price', 80), 80);
  assert.equal(promoPrice(20, 'percent', 10), null); // K18 rounds back up to K20
  assert.equal(promoPrice(100, 'price', 100), null);
  assert.equal(promoPrice(100, 'percent', 100), null);
  assert.equal(promoPrice(100, 'percent', ''), null);
  assert.equal(promoPrice(50, 'amount', 80), 0);
});

test('promo tag: only on a running promo with a lower price; Santa or the elf by kind of toy', () => {
  const promos = [{ id: 'p1', label: 'Christmas Promo', theme: 'christmas', active: true }, { id: 'p2', label: 'Old', active: false }];
  assert.equal(toyPromo({ promo_id: 'p1', price: 200, sale_price: 150 }, promos).label, 'Christmas Promo');
  assert.equal(toyPromo({ promo_id: 'p1', price: 200, sale_price: null }, promos), null);
  assert.equal(toyPromo({ promo_id: 'p2', price: 200, sale_price: 150 }, promos), null);
  assert.equal(toyPromo({ promo_id: 'p1', price: 200, sale_price: 150 }, new Map([['p1', promos[0]]])).id, 'p1');
  assert.equal(toyPromo({ price: 200, sale_price: 150 }, promos), null);
  assert.equal(promoFace({ category: 'Soft Toys' }), 'elf');
  assert.equal(promoFace({ category: 'Dolls & Accessories' }), 'elf');
  assert.equal(promoFace({ category: 'Cars & Vehicles' }), 'santa');
  assert.equal(promoFace({ category: 'Soft Toys', promo_face: 'santa' }), 'santa');
});

test('holds count only open shop time (Mon-Sat 09:00-17:00 Lusaka)', async () => {
  const { holdEnd, holdLabel, isShopOpen, nextOpenLabel } = await import('../assets/js/lib.js');
  const s = { hold_minutes: 120 };
  const end = (iso) => holdEnd(s, Date.parse(iso)).toISOString();
  // Monday 14:10 Lusaka: plain two hours.
  assert.equal(end('2026-12-28T12:10:00Z'), '2026-12-28T14:10:00.000Z');
  // Friday 23:17: held until Saturday 11:00.
  assert.equal(end('2026-11-06T21:17:00Z'), '2026-11-07T09:00:00.000Z');
  // Monday 16:30: half an hour today, the rest Tuesday morning (10:30).
  assert.equal(end('2026-12-28T14:30:00Z'), '2026-12-29T08:30:00.000Z');
  // Monday 17:30, after closing: Tuesday 11:00.
  assert.equal(end('2026-12-28T15:30:00Z'), '2026-12-29T09:00:00.000Z');
  // Saturday 16:30: Sunday is closed, so Monday 10:30.
  assert.equal(end('2026-12-26T14:30:00Z'), '2026-12-28T08:30:00.000Z');
  // Sunday noon: Monday 11:00.
  assert.equal(end('2026-12-27T10:00:00Z'), '2026-12-28T09:00:00.000Z');
  // Monday 08:30, before opening: 11:00.
  assert.equal(end('2026-12-28T06:30:00Z'), '2026-12-28T09:00:00.000Z');
  assert.equal(isShopOpen(s, Date.parse('2026-12-28T06:30:00Z')), false);
  assert.equal(isShopOpen(s, Date.parse('2026-12-28T07:00:00Z')), true);
  assert.equal(isShopOpen(s, Date.parse('2026-12-28T15:00:00Z')), false);
  assert.equal(isShopOpen(s, Date.parse('2026-12-28T12:10:00Z')), true);
  assert.equal(isShopOpen(s, Date.parse('2026-12-27T10:00:00Z')), false);
  assert.equal(isShopOpen(s, Date.parse('2026-12-28T16:00:00Z')), false);
  const now = Date.parse('2026-12-26T15:30:00Z');
  assert.equal(holdLabel('2026-12-26T15:45:00Z', now), '17:45 today');
  assert.equal(holdLabel('2026-12-27T08:00:00Z', now), '10:00 tomorrow');
  assert.equal(holdLabel('2026-12-28T07:30:00Z', now), 'Mon 09:30');
  assert.equal(nextOpenLabel(s, Date.parse('2026-12-26T17:00:00Z')), 'Mon 09:00');
  assert.equal(nextOpenLabel(s, Date.parse('2026-12-28T05:00:00Z')), '09:00 today');
});

test('codeDiscount takes the percentage off full-price toys only, rounded down', async () => {
  const { codeDiscount } = await import('../assets/js/lib.js');
  const lines = [
    { qty: 2, toy: { price: 105, sale_price: null } },
    { qty: 1, toy: { price: 200, sale_price: 150 } },
  ];
  const code = { code: 'FAMILY10', percent: 10, full_price_only: true, ends_at: null };
  assert.equal(codeDiscount(lines, code), 21);
  assert.equal(codeDiscount(lines, { ...code, full_price_only: false }), 36);
  assert.equal(codeDiscount(lines, { ...code, ends_at: '2020-01-01T00:00:00Z' }), 0);
  assert.equal(codeDiscount(lines, null), 0);
});

test('orderMessage shows the discount code and the amount off', async () => {
  const { orderMessage } = await import('../assets/js/lib.js');
  const msg = orderMessage({ code: 'O-1', items: [], item_count: 2, subtotal: 189, discount: 21, discount_code: 'FAMILY10',
    discount_percent: 10, total: 189, delivery_method: 'pickup', delivery_fee: 0, customer_name: 'Ann', location: 'lusaka' });
  assert.match(msg, /\*Toys total:\* K210/);
  assert.match(msg, /\*Discount \(FAMILY10, 10% off\):\* -K21/);
  assert.match(msg, /\*TOTAL TO PAY:\* K189/);
});

test('mobile money withdrawal charge: bands, cash out of total plus charge, cash and bank free', async () => {
  const { momoFee, kwachaExact, payLines } = await import('../assets/js/lib.js');
  assert.equal(momoFee(100, 'mtn'), 2.5);
  assert.equal(momoFee(149, 'mtn'), 5, 'K149 + K2.50 cashes out K151.50, the K5 band');
  assert.equal(momoFee(250, 'airtel'), 5);
  assert.equal(momoFee(1500, 'mtn'), 30);
  assert.equal(momoFee(1500, 'airtel'), 35);
  assert.equal(momoFee(20000, 'mtn'), 60, 'above the last band the last fee is used');
  assert.equal(momoFee(100, 'cash'), 0);
  assert.equal(momoFee(100, 'bank'), 0);
  assert.equal(momoFee(0, 'mtn'), 0);
  // The shop's own table from Settings wins over the built-in one.
  assert.equal(momoFee(100, 'mtn', { momo_fees: { mtn: [{ max: 500, fee: 4 }], airtel: [] } }), 4);
  assert.equal(momoFee(100, 'airtel', { momo_fees: { mtn: [], airtel: [] } }), 2.5, 'an empty table falls back');
  assert.equal(kwachaExact(102.5), 'K102.50');
  assert.equal(kwachaExact(105), 'K105');
  const lines = payLines(100, null, { cash: false }).join('\n');
  assert.match(lines, /\*MTN Money\* 0762750240[\s\S]*Order K100 \+ MTN Money withdrawal charge K2\.50 = \*K102\.50\*/);
  assert.match(lines, /Bank:\* FNB[^\n]*: \*K100\*/);
  assert.doesNotMatch(lines, /Cash when you collect/);
  assert.match(payLines(100, null, { cash: true }).join('\n'), /Cash when you collect: \*K100\*/);
});

test('the WhatsApp order shows the mobile money charge on its own line', () => {
  const m = orderMessage({ ...order, delivery_method: 'pickup', location: 'lusaka', delivery_fee: 0, total: 220, payment: 'airtel', momo_fee: 5 }, '');
  assert.match(m, /\*Airtel Money withdrawal charge:\* K5\n\*TOTAL TO PAY:\* K225\n/);
  const cash = orderMessage({ ...order, total: 310, payment: 'cash', momo_fee: 5 }, '');
  assert.doesNotMatch(cash, /charge:/);
  assert.match(cash, /\*TOTAL TO PAY:\* K310\n/);
  const later = orderMessage({ ...order, delivery_fee: null, total: 220, payment: 'mtn', momo_fee: 5 }, '');
  assert.match(later, /\*MTN Money withdrawal charge:\* K5 \(we update it with the Platinum fee\)\n\*TOTAL TO PAY:\* K225 \+ Platinum fee/);
});

test('Platinum courier: packing on its own line, the Platinum estimate after packing', async () => {
  const { courierParts, platinumInvoice, payLines } = await import('../assets/js/lib.js');
  const base = { ...order, courier: 'Platinum', address: null, parcel_size: null, packing_fee: 40, delivery_estimate: 150 };
  // Checkout: Platinum fee not set yet, the total is toys + packing.
  const held = { ...base, delivery_fee: null, total: 260 };
  assert.deepEqual(courierParts(held), { packing: 40, platinum: null, pending: true });
  const m = orderMessage(held, '');
  assert.match(m, /\*Delivery:\* Platinum Courier to Kitwe\n/);
  assert.match(m, /\*Packing and drop-off at Platinum:\* K40\n/);
  assert.match(m, /\*Platinum fee \(estimate\):\* please send it once my toys are packed \(Platinum's list says about K150\)/);
  assert.match(m, /\*TOTAL TO PAY:\* K260 \+ Platinum fee/);
  // Staff set K150: delivery money is packing + Platinum.
  const set = { ...base, delivery_fee: 190, total: 410 };
  assert.deepEqual(courierParts(set), { packing: 40, platinum: 150, pending: false });
  assert.match(orderMessage(set, ''), /\*Platinum fee \(estimate\):\* K150\n[\s\S]*\*TOTAL TO PAY:\* K410\n/);
  const inv = platinumInvoice(set, null);
  assert.match(inv, /\*Toys:\* K220\n\*Packing and drop-off at Platinum:\* K40\n\*Platinum fee \(estimate\):\* K150\n\*Total to pay:\* K410/);
  assert.ok(inv.includes(payLines(410, null).join('\n')));
  assert.equal(platinumInvoice(held, null), '');
  // Older courier orders and other methods have no split.
  assert.equal(courierParts(order), null);
  assert.equal(courierParts({ delivery_method: 'pickup', packing_fee: 40 }), null);
});

test('stock price filter: ranges, one price, custom, titles and batch changes', async () => {
  const { priceRange, inPriceRange, stockPriceOptions, pricePackTitle, sortByPrice, batchPriceChanges } = await import('../assets/js/lib.js');
  const t = (id, price, sale_price = null, status = 'available') => ({ id, price, sale_price, status, created_at: `2026-12-${10 + id}` });
  const list = [t(1, 50), t(2, 80), t(3, 100, 70), t(4, 120), t(5, 600)];
  assert.deepEqual(priceRange(''), null);
  assert.deepEqual(priceRange('r:51-100'), { min: 51, max: 100 });
  assert.deepEqual(priceRange('r:501-'), { min: 501, max: Infinity });
  assert.deepEqual(priceRange('p:80'), { min: 80, max: 80 });
  assert.deepEqual(priceRange('custom', { min: '200', max: '' }), { min: 200, max: Infinity });
  assert.deepEqual(priceRange('custom', { min: '300', max: '100' }), { min: 100, max: 300 });
  assert.equal(priceRange('custom', { min: '', max: '' }), null);
  // The special price is what counts: K100 on special at K70 is in K51 to K100 and at K70.
  assert.deepEqual(list.filter((x) => inPriceRange(x, priceRange('r:51-100'))).map((x) => x.id), [2, 3]);
  assert.deepEqual(list.filter((x) => inPriceRange(x, priceRange('p:70'))).map((x) => x.id), [3]);
  const opts = stockPriceOptions(list);
  assert.deepEqual(opts.ranges.map((o) => [o.label, o.count]), [['Up to K50', 1], ['K51 to K100', 2], ['K101 to K200', 1], ['K201 to K500', 0], ['Over K500', 1]]);
  assert.deepEqual(opts.prices.map((o) => [o.value, o.count]), [['p:50', 1], ['p:70', 1], ['p:80', 1], ['p:120', 1], ['p:600', 1]]);
  assert.deepEqual(pricePackTitle(priceRange('r:51-100')), { title: 'Toys up to K100', line: 'Hand-picked toys for less.', fromTop: undefined });
  assert.equal(pricePackTitle(priceRange('p:80')).title, 'Toys at just K80');
  assert.equal(pricePackTitle(priceRange('p:80')).fromTop, 'each');
  assert.equal(pricePackTitle(priceRange('r:501-')).title, 'Toys over K500');
  assert.equal(pricePackTitle(priceRange('custom', { min: 200 })).title, 'Toys from K200');
  assert.deepEqual(pricePackTitle(priceRange('r:0-50'), 'Learning Toys'), { title: 'Learning Toys', line: 'Up to K50, while they last.', fromTop: undefined });
  assert.deepEqual(pricePackTitle(null, 'Learning Toys'), { title: 'Learning Toys', line: undefined });
  assert.deepEqual(sortByPrice(list, 'low').map((x) => x.id), [1, 3, 2, 4, 5]);
  assert.deepEqual(sortByPrice(list, 'high').map((x) => x.id), [5, 4, 2, 3, 1]);
  assert.equal(sortByPrice(list, 'new'), list);
  // Set all to K100: the K100 toy on special at K70 keeps its special; held and sold toys are left alone.
  const batch = [...list, t(6, 80, null, 'reserved'), t(7, 80, null, 'sold')];
  const set = batchPriceChanges(batch, 'set', 100);
  assert.deepEqual(set.groups, [{ ids: [1, 2, 4, 5], changes: { price: 100 } }]);
  assert.deepEqual(set.skipped.map((x) => x.id), [6, 7]);
  // Lower by K40: the special K70 is not below the new K60, so it comes off.
  const down = batchPriceChanges(list, 'down', 40);
  assert.deepEqual(down.groups.find((g) => g.ids.includes(3)).changes, { price: 60, sale_price: null, is_special: false });
  assert.deepEqual(batchPriceChanges(list, 'down', 50).skipped.map((x) => x.id), [1]);
  assert.deepEqual(batchPriceChanges(list, 'up', 20, { endSpecials: true }).groups.find((g) => g.ids.includes(3)).changes, { price: 120, sale_price: null, is_special: false });
});
