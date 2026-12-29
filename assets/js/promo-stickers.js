// Promo stickers and tag colours (Dec 2026). Each promo has a sticker (or
// Santa and the elf for Christmas, or none) and a colour for its tag. The
// website's toy tags, the Promos page and the promo social pack all use
// these, so a promo looks the same everywhere.
import { STICKERS, STICKER_GROUPS } from './promo-sticker-list.js';

export { STICKERS, STICKER_GROUPS };

const INK = '#231f20';
// The tag colours staff can pick. Master pink and blue, the shop's yellow,
// ink, and the Christmas red; green and orange from the mascots.
export const TAG_COLOURS = {
  red: { bg: '#d02030', fg: '#ffffff', name: 'Red' },
  yellow: { bg: '#f8b514', fg: INK, name: 'Yellow' },
  pink: { bg: '#f2cce5', fg: INK, name: 'Pink' },
  blue: { bg: '#81b4cc', fg: INK, name: 'Blue' },
  ink: { bg: INK, fg: '#ffffff', name: 'Black' },
  green: { bg: '#a7d431', fg: INK, name: 'Green' },
  orange: { bg: '#f26522', fg: '#ffffff', name: 'Orange' },
};

// A promo's look: { sticker, colour, bg, fg }. sticker is a name from
// STICKERS, 'christmas' (Santa and the elf) or 'none'. Promos made before
// stickers keep their old look: Christmas ones Santa and red, others plain red.
export function promoLook(promo) {
  const saved = promo?.sticker;
  const sticker = saved && (STICKERS[saved] || saved === 'christmas' || saved === 'none') ? saved
    : promo?.theme === 'christmas' ? 'christmas' : 'none';
  const group = STICKER_GROUPS.find((g) => g.id === STICKERS[sticker]?.group);
  const colour = TAG_COLOURS[promo?.colour] ? promo.colour : group?.colour || 'red';
  return { sticker, colour, ...TAG_COLOURS[colour] };
}

// The colour a new promo's tag gets when its sticker is picked.
export const stickerColour = (name) => (name === 'christmas' || name === 'none'
  ? 'red' : STICKER_GROUPS.find((g) => g.id === STICKERS[name]?.group)?.colour || 'red');

// How much a toy on a promo is off, for the stickers that show a number:
// "25%" when the saving is a whole percent (or just over a round 5%),
// otherwise the exact kwacha off ("K30"). Never more than it really is.
export function promoOff(toy) {
  const p = Number(toy?.price);
  if (toy?.sale_price == null) return '';
  const s = Number(toy.sale_price);
  if (!(p > 0) || !(s >= 0) || s >= p) return '';
  const pct = ((p - s) / p) * 100;
  if (Math.abs(pct - Math.round(pct)) < 0.01) return `${Math.round(pct)}%`;
  const near = Math.floor(pct / 5) * 5;
  if (near >= 5 && pct - near < 1) return `${near}%`;
  return `K${Math.round(p - s)}`;
}

export const hasNumber = (name) => Boolean(STICKERS[name]?.num);

// The sticker picture. small: the 220 px copy for the website's tags.
export function stickerUrl(name, small = false) {
  if (name === 'christmas') return new URL('../img/promo/santa.svg', import.meta.url).href;
  return new URL(`../img/promo/stickers/${name}${small ? '-sm' : ''}.webp`, import.meta.url).href;
}

const loaded = new Map();
function loadImage(url) {
  if (!loaded.has(url)) {
    loaded.set(url, new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('A promo sticker could not be loaded.'));
      img.src = url;
    }));
  }
  return loaded.get(url);
}

let fontsReady = null;
function fonts() {
  if (!fontsReady) {
    fontsReady = (typeof document !== 'undefined' && document.fonts
      ? document.fonts.load('700 60px Fredoka').catch(() => null) : Promise.resolve());
  }
  return fontsReady;
}

const LAYER = { yellow: '#f8b514', pink: '#f2cce5', blue: '#81b4cc' };
// The stickers' 3D lettering: a white face with an ink outline on coloured
// layers stepping down to the right (as on the sticker art and the covers).
function lettering(ctx, words, x, y, size, layers) {
  const step = size * 0.06;
  const line = size * 0.1;
  ctx.font = `700 ${size}px Fredoka, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.lineWidth = line;
  ctx.strokeStyle = INK;
  const all = [...layers.map((c) => LAYER[c] || c), '#ffffff'];
  all.forEach((fill, i) => {
    const off = step * (all.length - 1 - i);
    ctx.strokeText(words, x + off, y + off);
    ctx.fillStyle = fill;
    ctx.fillText(words, x + off, y + off);
  });
}

// The sticker as a canvas of about px tall, with the promo's number drawn
// on it where the sticker has one (Sammy's sign: "25%").
export async function stickerCanvas(name, value = '', px = 480) {
  const info = STICKERS[name];
  const img = await loadImage(stickerUrl(name, px <= 220));
  await fonts();
  const h = px;
  const w = Math.round(px * (info ? info.w / info.h : img.naturalWidth / img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const num = info?.num;
  if (num && value) {
    ctx.save();
    if (num.rot) {
      ctx.translate(num.rx * w, num.ry * h);
      ctx.rotate((num.rot * Math.PI) / 180);
      ctx.translate(-num.rx * w, -num.ry * h);
    }
    let size = num.size * w;
    ctx.font = `700 ${size}px Fredoka, sans-serif`;
    while (size > 8 && ctx.measureText(value).width > num.maxw * w) {
      size -= 1;
      ctx.font = `700 ${size}px Fredoka, sans-serif`;
    }
    lettering(ctx, value, num.x * w, num.y * h, size, num.layers);
    ctx.restore();
  }
  return c;
}

// For the website's tags: a picture address for the sticker with its number.
const madeSrc = new Map();
export function stickerSrc(name, value = '') {
  if (!hasNumber(name) || !value) return Promise.resolve(stickerUrl(name, true));
  const key = `${name}|${value}`;
  if (!madeSrc.has(key)) madeSrc.set(key, stickerCanvas(name, value, 220).then((c) => c.toDataURL('image/png')));
  return madeSrc.get(key);
}

// Sticker <img> tags drawn with data-sticker and data-num get their number
// put on once the picture is made.
export function fillStickerNumbers(root = document) {
  for (const img of root.querySelectorAll('img[data-sticker][data-num]:not([data-filled])')) {
    img.dataset.filled = '1';
    stickerSrc(img.dataset.sticker, img.dataset.num).then((src) => { img.src = src; }).catch(() => {});
  }
}

// The promo tag drawn on a picture (the promo pack's toy posts): the sticker
// over the left end of a tilted pill in the promo's colour, as on the
// website. x, y = the pill's top left; k = size (1 = the 1080 post).
export async function drawPromoTag(ctx, { look, label, value = '', face = 'santa', x, y, k = 1, tilt = -0.07 }) {
  await fonts();
  const pillH = 74 * k;
  const pad = 30 * k;
  const stickerH = look.sticker === 'none' ? 0 : 150 * k;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.font = `700 ${38 * k}px Fredoka, sans-serif`;
  const textW = ctx.measureText(label).width;
  const lead = stickerH ? stickerH * 0.52 : 0;
  const w = textW + pad * 2 + lead;
  const r = pillH / 2;
  const pill = (dy) => {
    ctx.beginPath();
    ctx.moveTo(r, dy); ctx.lineTo(w - r, dy);
    ctx.arc(w - r, dy + r, r, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(r, dy + pillH);
    ctx.arc(r, dy + r, r, Math.PI / 2, -Math.PI / 2);
    ctx.closePath();
  };
  pill(6 * k); ctx.fillStyle = INK; ctx.fill();
  pill(0); ctx.fillStyle = look.bg; ctx.fill();
  ctx.lineWidth = 4.5 * k; ctx.strokeStyle = INK; ctx.stroke();
  ctx.fillStyle = look.fg;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, lead + pad, pillH / 2 + 2 * k);
  if (stickerH) {
    const s = look.sticker === 'christmas'
      ? await loadImage(new URL(`../img/promo/${face === 'elf' ? 'elf' : 'santa'}.svg`, import.meta.url).href)
      : await stickerCanvas(look.sticker, value, Math.round(stickerH * 1.5));
    const sw = look.sticker === 'christmas' ? stickerH * (215 / 210) : stickerH * (s.width / s.height);
    ctx.drawImage(s, -sw * 0.38, pillH / 2 - stickerH * 0.58, sw, stickerH);
  }
  ctx.restore();
  return { w, h: pillH };
}

// The promo pack's toy pictures: the sticker alone in the top left corner,
// in the logo's own spot and the same size as the logo with its white edge
// (the same area, about 230 x 125 of the 1080 picture, never wider than 230
// or taller than 175), so it shows clearly but never covers the toy.
// (His word, 29 Dec 2026.)
export const CORNER_BOX = { x: 8, y: 4, area: 230 * 125, maxW: 230, maxH: 175 };
export async function drawCornerSticker(ctx, look, value = '', face = 'santa') {
  let img;
  let ratio;
  if (look.sticker === 'christmas') {
    img = await loadImage(new URL(`../img/promo/${face === 'elf' ? 'elf' : 'santa'}.svg`, import.meta.url).href);
    ratio = 215 / 210;
  } else {
    img = await stickerCanvas(look.sticker, value, 420);
    ratio = img.width / img.height;
  }
  const { x, y, area, maxW, maxH } = CORNER_BOX;
  let w = Math.sqrt(area * ratio);
  let h = w / ratio;
  if (w > maxW) { w = maxW; h = w / ratio; }
  if (h > maxH) { h = maxH; w = h * ratio; }
  ctx.drawImage(img, x, y, w, h);
}

// The promo pack's toy pictures (his word, 29 Dec 2026): the whole promo tag,
// sticker in front of the promo's name, in the logo's corner at about the
// logo's height, so it reads clearly without covering the toy.
export async function drawCornerTag(ctx, { look, label, value = '', face = 'santa' }) {
  const k = 1.15;
  const stickerH = look.sticker === 'none' ? 0 : 150 * k;
  const left = stickerH ? 12 + stickerH * 0.4 : 18;
  await drawPromoTag(ctx, { look, label, value, face, x: left, y: stickerH ? 64 : 26, k, tilt: -0.04 });
}
