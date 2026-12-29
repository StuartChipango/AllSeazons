import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promoOff, promoLook, stickerColour, STICKERS } from '../assets/js/promo-stickers.js';

test('promo saving on numbered stickers is never more than the real saving', () => {
  assert.equal(promoOff({ price: 100, sale_price: 75 }), '25%');
  assert.equal(promoOff({ price: 200, sale_price: 100 }), '50%');
  assert.equal(promoOff({ price: 130, sale_price: 100 }), 'K30'); // 23.1%: say the kwacha
  assert.equal(promoOff({ price: 98, sale_price: 73 }), '25%'); // 25.5%: just over 25%
  assert.equal(promoOff({ price: 100, sale_price: 100 }), '');
  assert.equal(promoOff({ price: 100, sale_price: null }), '');
});

test('promo look: old promos keep theirs, new ones use the sticker and colour', () => {
  assert.equal(promoLook({ theme: 'christmas' }).sticker, 'christmas');
  assert.equal(promoLook({ theme: 'christmas' }).colour, 'red');
  assert.equal(promoLook({ theme: 'plain' }).sticker, 'none');
  assert.equal(promoLook({ sticker: 'easter-egg' }).colour, 'pink');
  assert.equal(promoLook({ sticker: 'gift-cake', colour: 'ink' }).bg, '#231f20');
  assert.equal(promoLook({ sticker: 'made-up', theme: 'plain' }).sticker, 'none');
  assert.equal(stickerColour('mascot-sammy-sign'), 'yellow');
  assert.equal(Object.keys(STICKERS).length, 19);
});
