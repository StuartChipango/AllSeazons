// The social pack takes every toy: zips of up to 60 pictures on a computer
// (part 1 of N…), every picture saved one by one on a phone. Nothing left out.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const u = (p) => new URL(p, import.meta.url).href;
const toasts = [];
mock.module(u('../assets/js/db.js'), { namedExports: { imageUrl: (p) => `https://x/${p}`, friendlyError: (e) => String(e) } });
mock.module(u('../assets/js/staff/ui.js'), { namedExports: { toast: (m, bad) => toasts.push([m, bad]), busy: () => {} } });
mock.module(u('../assets/js/staff/photos.js'), { namedExports: { framedCanvas: async () => { throw new Error('no'); } } });
mock.module(u('../assets/js/frame.js'), { namedExports: { canvasBlob: async () => null, loadBitmap: async () => null, renderFrame: async () => null } });
mock.module(u('../assets/js/staff/prefs.js'), { namedExports: { prefs: () => ({ pack: 'standard' }) } });
mock.module(u('../assets/js/promo-stickers.js'), { namedExports: { promoLook: () => ({ sticker: 'none' }), promoOff: () => '', stickerCanvas: async () => null, drawCornerTag: async () => {}, hasNumber: () => false } });
mock.module(u('../assets/js/studio/cover.js'), { namedExports: { makeCover: async () => new Blob([new Uint8Array([1, 2])]), coverFacts: () => ({ count: 1, low: 20 }) } });

const saves = [];
let coarse = false;
globalThis.window = { matchMedia: () => ({ matches: coarse }) };
globalThis.location = { href: 'https://allseazons.shop/staff/' };
globalThis.document = { createElement: () => ({ click() { saves.push(this.download); } }) };
globalThis.URL.createObjectURL = () => 'blob:x';
globalThis.URL.revokeObjectURL = () => {};
globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([9]).buffer });
globalThis.setTimeout = (f) => { f(); return 0; };

const { socialPack } = await import('../assets/js/staff/social-pack.js');
const toys = (n) => Array.from({ length: n }, (_, i) => ({ id: i, code: `AS-${i}`, name: `Toy ${i}`, image_path: `p${i}.jpg`, price: 100, condition: 'used', category: 'Cars & Vehicles' }));

test('a computer gets every toy, in zips of up to 60', async () => {
  saves.length = 0; coarse = false;
  await socialPack(toys(125), {}, {});
  const zips = saves.filter((n) => n.endsWith('.zip'));
  assert.equal(zips.length, 3);
  assert.match(zips[0], /part-1-of-3\.zip$/);
  assert.match(zips[2], /part-3-of-3\.zip$/);
  assert.match(toasts.at(-1)[0], /All 125 toy pictures are ready, in 3 zips/);
});

test('one zip when 60 or fewer, with no part number', async () => {
  saves.length = 0; coarse = false;
  await socialPack(toys(60), {}, {});
  const zips = saves.filter((n) => n.endsWith('.zip'));
  assert.equal(zips.length, 1);
  assert.doesNotMatch(zips[0], /part/);
});

test('a phone saves every picture, cover included, and the captions', async () => {
  saves.length = 0; coarse = true;
  await socialPack(toys(130), {}, {});
  assert.equal(saves.filter((n) => n.endsWith('.jpg')).length, 131);
  assert.ok(saves.includes('captions.txt'));
});
