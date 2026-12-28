// The cover picture that leads every social media pack: the pack's type
// (Learning Toys, Cars & Vehicles…) as the headline, how many toys and the
// from-price, and the pricier toys of the pack in white photo cards on the
// shop window stage. Built from the post maker's own pieces (render.js), so
// it matches the posts made there: master pink or blue, the mascot pattern
// in two corners, the logo untouched, Fredoka and the brand script.

import { loadStudioAssets, mascotPattern } from './render.js';
import { loadBitmap, loadFrameFonts } from '../frame.js';
import { effectivePrice, kwacha } from '../lib.js';

const INK = '#231f20';

// A short, honest line under the headline for each toy type.
export const COVER_LINES = {
  'Learning Toys': 'Play that teaches.',
  'Baby & Toddler': 'Toys for tiny hands.',
  'Cars & Vehicles': 'Ready, set, vroom!',
  'Dolls & Accessories': 'Dress up, play pretend.',
  'Action Figures': 'Heroes for every adventure.',
  'Soft Toys': 'Soft friends to hug.',
  'Pretend Play': 'Little chefs and doctors.',
  'Outdoor & Sports': 'Get them up and moving.',
  'Puzzles & Games': 'Game night, sorted.',
  'Building & Blocks': 'Build, stack, imagine.',
  Books: 'Stories to share.',
};
const DEFAULT_LINE = 'Quality toys for less.';

// Pink for the softer types, the brand blue for the rest.
const PINK = new Set(['Baby & Toddler', 'Dolls & Accessories', 'Soft Toys', 'Pretend Play', 'Books']);
export const coverTheme = (title) => (PINK.has(title) ? 'pink' : 'brand');

// "Cars & Vehicles" -> ["Cars &", "Vehicles"]; "Learning Toys" -> ["Learning", "Toys"].
export function headlineLines(title) {
  const words = String(title || '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return [words[0] || 'Our toys', ''];
  const amp = words.indexOf('&');
  const cut = amp > 0 ? amp + 1 : Math.ceil(words.length / 2);
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
}

// ---------- the designed covers ----------
// Drawn straight onto the canvas in a 1080 grid (scaled for 2160), with one
// margin (72), master colours only, soft shadows instead of ink outlines, and
// at most three photos so the page stays calm.

const PINK_HEX = '#f2cce5';
const BLUE_HEX = '#81b4cc';
const M = 72;
const S = 1080;

function rrect(ctx, x, y, w, h, r) {
  const k = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}
// A shop-window arch: round top, square bottom corners softened.
function arch(ctx, x, y, w, h, foot = 28) {
  const r = w / 2;
  ctx.beginPath();
  ctx.moveTo(x, y + r);
  ctx.arc(x + r, y + r, r, Math.PI, 0);
  ctx.lineTo(x + w, y + h - foot);
  ctx.arcTo(x + w, y + h, x + w - foot, y + h, foot);
  ctx.lineTo(x + foot, y + h);
  ctx.arcTo(x, y + h, x, y + h - foot, foot);
  ctx.closePath();
}
// Fills the current path's box with the photo (cover fit, centred).
function fillPhoto(ctx, img, x, y, w, h) {
  ctx.save();
  ctx.clip();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x, y, w, h);
  if (img) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const k = Math.max(w / iw, h / ih);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, x + (w - iw * k) / 2, y + (h - ih * k) / 2, iw * k, ih * k);
  }
  ctx.restore();
}
function softShadow(ctx, draw, { blur = 40, y = 18, a = 0.18 } = {}) {
  ctx.save();
  ctx.shadowColor = `rgba(35,31,32,${a})`;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetY = y;
  draw();
  ctx.restore();
}
function font(ctx, kind, size, fonts) {
  if (kind === 'script') ctx.font = `700 ${size}px "${fonts.script}", Fredoka, sans-serif`;
  else ctx.font = `${kind} ${size}px Fredoka, sans-serif`;
}
// Shrinks the size until the words fit maxW.
function fit(ctx, kind, words, size, maxW, fonts) {
  for (; size > 24; size -= 4) { font(ctx, kind, size, fonts); if (ctx.measureText(words).width <= maxW) break; }
  return size;
}
function pill(ctx, words, cx, cy, { size = 34, fill = '#ffffff', color = INK, fonts }) {
  font(ctx, 600, size, fonts);
  const w = ctx.measureText(words).width + size * 1.1;
  const h = size * 1.6;
  softShadow(ctx, () => { ctx.fillStyle = fill; rrect(ctx, cx - w / 2, cy - h / 2, w, h, h / 2); ctx.fill(); }, { blur: 18, y: 6, a: 0.16 });
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(words, cx, cy + size * 0.04);
}
function drawLogo(ctx, logo, x, y, h) {
  if (!logo) return;
  const w = (h * (logo.naturalWidth || logo.width)) / (logo.naturalHeight || logo.height);
  ctx.drawImage(logo, x, y, w, h); // evenly scaled, never stretched
}
function pattern(ctx, images, spots) {
  mascotPattern(ctx, images.get('pattern:mascots'), { size: 520, spots });
}
function footer(ctx, d, fonts, { color = INK, y = 1010 } = {}) {
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  font(ctx, 700, 40, fonts);
  ctx.textAlign = 'left';
  ctx.fillText(d.site, M, y);
  font(ctx, 500, 30, fonts);
  ctx.textAlign = 'right';
  ctx.fillText(`Delivery across Zambia  ·  ${d.wa}`, S - M, y + 2);
}
function kicker(ctx, d) {
  return [d.count ? `${d.count} toy${d.count === 1 ? '' : 's'} in the shop` : '', d.from ? `from ${d.from}` : ''].filter(Boolean).join('  ·  ');
}

// The type as two lines in the brand display face, in ink (white on the pale
// pink or blue is too faint on a phone). Returns where the block ends.
function headline(ctx, d, fonts, { x, top, maxW, size: start }) {
  const words = headlineLines(d.title).filter(Boolean);
  let size = start;
  for (const w of words) size = Math.min(size, fit(ctx, 'script', w, start, maxW, fonts));
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  words.forEach((w, i) => {
    font(ctx, 'script', size, fonts);
    ctx.fillStyle = INK;
    ctx.fillText(w, x, top + size * 0.8 + i * size * 0.98);
  });
  return top + size * 0.8 + (words.length - 1) * size * 0.98;
}
// A photo with a thin white mat and a soft shadow, so photos taken on
// different tables still sit together as one set.
function matted(ctx, path, img, x, y, w, h, mat = 10) {
  softShadow(ctx, () => { ctx.fillStyle = '#ffffff'; path(x, y, w, h); ctx.fill(); });
  path(x + mat, y + mat, w - 2 * mat, h - 2 * mat);
  fillPhoto(ctx, img, x + mat, y + mat, w - 2 * mat, h - 2 * mat);
}
// Sammy (yellow) shows up on both the pink and the blue band.
const mascotFor = () => 'sammy';

// 1. The grid: a calm editorial page on one 72 margin. The type, line and
// from-price on the left; the priciest toy as one big photo and the next two
// under it on the same grid; a partner-colour band at the foot with the
// website, and Sammy peeking over it.
function lookGrid(ctx, d, images, fonts) {
  const bg = d.theme === 'pink' ? PINK_HEX : BLUE_HEX;
  const band = d.theme === 'pink' ? BLUE_HEX : PINK_HEX;
  ctx.fillStyle = bg; ctx.fillRect(0, 0, S, S);
  pattern(ctx, images, [[0, 0, 380, 0.16]]);
  ctx.fillStyle = band; ctx.fillRect(0, 928, S, 152);
  drawLogo(ctx, images.get('logo'), M, 64, 96);
  // Photos: one big, two under it.
  const gx = 486, gy = 72, gw = S - M - gx, big = 452, gap = 22;
  const box = (x, y, w, h) => rrect(ctx, x, y, w, h, 40);
  matted(ctx, box, d.cards[0]?.img, gx, gy, gw, big);
  if (d.cards[0]?.price) pill(ctx, d.cards[0].price, gx + gw - 82, gy + big - 52, { size: 38, fonts });
  const small = (gw - gap) / 2;
  d.cards.slice(1, 3).forEach((c, i) => {
    const x = gx + i * (small + gap), y = gy + big + gap;
    matted(ctx, (a, b, w, h) => rrect(ctx, a, b, w, h, 32), c.img, x, y, small, small, 8);
    if (c.price) pill(ctx, c.price, x + small - 60, y + small - 42, { size: 30, fonts });
  });
  // Type.
  let y = headline(ctx, d, fonts, { x: M, top: 236, maxW: 380, size: 124 });
  font(ctx, 500, 38, fonts); ctx.fillStyle = INK; ctx.textAlign = 'left';
  for (const ln of wrapWords(ctx, d.line, 370)) { y += 62; ctx.fillText(ln, M, y); }
  y += 56;
  ctx.fillRect(M, y, 56, 6);
  if (d.from) {
    font(ctx, 500, 34, fonts); ctx.fillText('from', M, y + 72);
    font(ctx, 700, 92, fonts); ctx.fillText(d.from, M - 4, y + 160);
  }
  if (d.count) { font(ctx, 600, 32, fonts); ctx.fillText(`${d.count} toys in the shop`, M, y + (d.from ? 214 : 72)); }
  const m = images.get(`mascot:${mascotFor(band)}`);
  if (m) { const h = 170; const w = (h * m.width) / m.height; ctx.drawImage(m, 350, 928 - h + 16, w, h); } // standing on the band
  ctx.fillStyle = INK; ctx.textBaseline = 'middle';
  font(ctx, 700, 42, fonts); ctx.textAlign = 'left'; ctx.fillText(d.site, M, 1004);
  font(ctx, 500, 30, fonts); ctx.textAlign = 'right'; ctx.fillText(`Delivery across Zambia  ·  ${d.wa}`, S - M, 1006);
}

// 2. The arch: the priciest toy alone in a tall shop-window arch with a flat
// offset in the partner colour (the logo's pink and blue), the from-price as
// an ink seal on its corner, the next two toys as small circles on the left.
function lookArch(ctx, d, images, fonts) {
  const bg = d.theme === 'pink' ? PINK_HEX : BLUE_HEX;
  const partner = d.theme === 'pink' ? BLUE_HEX : PINK_HEX;
  ctx.fillStyle = bg; ctx.fillRect(0, 0, S, S);
  pattern(ctx, images, [[0, 1080, 380, 0.14]]);
  drawLogo(ctx, images.get('logo'), M, 64, 96);
  const ax = 520, ay = 72, aw = S - M - 22 - ax, ah = 790;
  ctx.fillStyle = partner; arch(ctx, ax + 22, ay + 22, aw, ah, 40); ctx.fill();
  matted(ctx, (x, y, w, h) => arch(ctx, x, y, w, h, 34), d.cards[0]?.img, ax, ay, aw, ah, 12);
  if (d.cards[0]?.price) pill(ctx, d.cards[0].price, ax + aw - 84, ay + ah - 58, { size: 38, fonts });
  if (d.from) {
    // A seal on the arch's shoulder, away from the small toys.
    const cx = ax + aw - 26, cy = ay + 190, r = 92;
    softShadow(ctx, () => { ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); }, { blur: 24, y: 10, a: 0.2 });
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    font(ctx, 500, 30, fonts); ctx.fillText('from', cx, cy - 40);
    fit(ctx, 700, d.from, 68, 150, fonts); ctx.fillText(d.from, cx, cy + 14);
  }
  let y = headline(ctx, d, fonts, { x: M, top: 236, maxW: 400, size: 124 });
  font(ctx, 500, 38, fonts); ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  for (const ln of wrapWords(ctx, d.line, 380)) { y += 62; ctx.fillText(ln, M, y); }
  if (d.count) { font(ctx, 600, 32, fonts); ctx.fillText(`${d.count} toys in the shop`, M, y + 62); }
  const r = 82;
  d.cards.slice(1, 3).forEach((c, i) => {
    const cx = M + r + 8 + i * (2 * r + 44), cy = 712;
    matted(ctx, (x, yy, w) => { ctx.beginPath(); ctx.arc(x + w / 2, yy + w / 2, w / 2, 0, Math.PI * 2); }, c.img, cx - r - 8, cy - r - 8, 2 * r + 16, 2 * r + 16, 8);
    if (c.price) pill(ctx, c.price, cx, cy + r + 14, { size: 28, fonts });
  });
  ctx.fillStyle = 'rgba(35,31,32,.2)'; ctx.fillRect(M, 940, S - 2 * M, 2);
  footer(ctx, d, fonts);
}

function wrapWords(ctx, text, maxW) {
  const out = []; let line = '';
  for (const w of String(text).split(/\s+/)) { const t = line ? `${line} ${w}` : w; if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t; }
  if (line) out.push(line);
  return out;
}

export const COVER_LOOKS = { grid: lookGrid, arch: lookArch };

// cards: [{ img, price }] priciest first.
export function drawCover(ctx, { look = 'grid', title, line, count, from, cards = [], theme, site = 'allseazons.shop', wa = '0762 750 240' }, images, fonts) {
  const th = theme || coverTheme(title);
  const d = { title, line: line || COVER_LINES[title] || DEFAULT_LINE, count, from, cards, theme: th, site, wa };
  (COVER_LOOKS[look] || lookGrid)(ctx, d, images, fonts);
}

let coverFonts;
export async function loadCoverAssets() {
  const images = await loadStudioAssets();
  if (!coverFonts) {
    coverFonts = loadFrameFonts().then(async (f) => {
      await Promise.all(['500', '600', '700'].map((w) => document.fonts.load(`${w} 40px Fredoka`).catch(() => {})));
      return { script: f.bold };
    });
  }
  return { images, fonts: await coverFonts };
}

export function renderCover(opts, images, fonts, px = 2160) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const ctx = c.getContext('2d');
  ctx.scale(px / S, px / S);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  drawCover(ctx, opts, images, fonts);
  return c;
}

// What goes on the cover of a pack of these toys: the four priciest on sale
// (by the price a parent pays), how many are on sale, and the lowest price.
// photoUrl(toy) gives the plain photo's address.
export function coverFacts(list, title, photoUrl) {
  const onSale = list.filter((t) => t.status === 'available' && t.image_path);
  const pool = onSale.length ? onSale : list.filter((t) => t.image_path);
  const priciest = [...pool].sort((a, b) => effectivePrice(b) - effectivePrice(a) || String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 3);
  const low = pool.length ? Math.min(...pool.map(effectivePrice)) : 0;
  return {
    title: title || 'Toys for every age',
    line: title ? undefined : 'Hand-picked toys for less.',
    count: onSale.length,
    low,
    from: low > 0 ? kwacha(low) : '',
    toys: priciest.map((t) => ({ url: photoUrl(t), price: kwacha(effectivePrice(t)) })),
  };
}

// The finished cover as a JPEG blob. toys: [{ url, price }] priciest first.
export async function makeCover({ toys, px = 2160, ...opts }) {
  const { images, fonts } = await loadCoverAssets();
  const cards = [];
  for (const t of toys.slice(0, 3)) {
    try {
      const res = await fetch(t.url);
      if (!res.ok) continue;
      cards.push({ img: await loadBitmap(await res.blob()), price: t.price });
    } catch { /* a missing photo just leaves that toy out */ }
  }
  const canvas = renderCover({ ...opts, cards }, images, fonts, px);
  const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not make the cover.'))), 'image/jpeg', 0.93));
  canvas.width = canvas.height = 0;
  return blob;
}
