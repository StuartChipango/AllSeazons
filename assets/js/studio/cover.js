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

// 1. The arch: the priciest toy in a tall shop-window arch with a flat offset
// in the partner colour (like the logo's pink and blue), the type in the
// brand script over its edge, two more toys in circles.
function lookArch(ctx, d, images, fonts) {
  const bg = d.theme === 'pink' ? PINK_HEX : BLUE_HEX;
  const partner = d.theme === 'pink' ? BLUE_HEX : PINK_HEX;
  ctx.fillStyle = bg; ctx.fillRect(0, 0, S, S);
  pattern(ctx, images, [[1080, 0, 420, 0.2], [0, 1080, 380, 0.14]]);
  drawLogo(ctx, images.get('logo'), M, 58, 92);
  // Hero arch.
  const ax = 452, ay = 150, aw = 470, ah = 680;
  ctx.fillStyle = partner; arch(ctx, ax + 24, ay + 24, aw, ah); ctx.fill();
  softShadow(ctx, () => { ctx.fillStyle = '#ffffff'; arch(ctx, ax, ay, aw, ah); ctx.fill(); }, { blur: 50, y: 20, a: 0.14 });
  arch(ctx, ax, ay, aw, ah); fillPhoto(ctx, d.cards[0]?.img, ax, ay, aw, ah);
  if (d.cards[0]?.price) pill(ctx, d.cards[0].price, ax + aw - 70, ay + ah - 54, { size: 38, fonts });
  // Two more toys in circles, tucked against the arch.
  const circles = [[914, 214, 104], [960, 610, 88]];
  d.cards.slice(1, 3).forEach((c, i) => {
    const [cx, cy, r] = circles[i];
    softShadow(ctx, () => { ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(cx, cy, r + 10, 0, Math.PI * 2); ctx.fill(); }, { blur: 30, y: 12, a: 0.16 });
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); fillPhoto(ctx, c.img, cx - r, cy - r, 2 * r, 2 * r);
    if (c.price) pill(ctx, c.price, cx, cy + r + 8, { size: 28, fonts });
  });
  // The type in the brand script, over the arch's edge, with a halo in the
  // background colour so it reads on the photo.
  const [l1, l2] = headlineLines(d.title);
  const words = [l1, l2].filter(Boolean);
  let size = 150;
  for (const w of words) size = Math.min(size, fit(ctx, 'script', w, 150, 600, fonts));
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
  const top = 420;
  words.forEach((w, i) => {
    const y = top + i * size * 0.95;
    font(ctx, 'script', size, fonts);
    ctx.strokeStyle = bg; ctx.lineWidth = size * 0.2; ctx.strokeText(w, M, y);
    ctx.fillStyle = INK; ctx.fillText(w, M, y);
  });
  let y = top + (words.length - 1) * size * 0.95 + 76;
  font(ctx, 500, 38, fonts); ctx.fillStyle = INK;
  ctx.fillText(d.line, M, y);
  // The from-price as a clean ink disc.
  if (d.from) {
    const cx = M + 92, cy = 760;
    ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(cx, cy, 92, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    font(ctx, 500, 30, fonts); ctx.fillText('from', cx, cy - 38);
    fit(ctx, 700, d.from, 66, 150, fonts); ctx.fillText(d.from, cx, cy + 14);
  }
  if (d.count) { ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; font(ctx, 600, 30, fonts); ctx.fillStyle = INK; ctx.fillText(`${d.count} toys in the shop`, M + 210, 760); }
  ctx.fillStyle = 'rgba(35,31,32,.18)'; ctx.fillRect(M, 940, S - 2 * M, 2);
  footer(ctx, d, fonts);
}

// 2. The grid: a calm editorial page. Type on the left, the priciest toy as
// one big rounded photo and two smaller ones under it on the same grid, a
// mascot peeking over the bottom band.
function lookGrid(ctx, d, images, fonts) {
  const bg = d.theme === 'pink' ? PINK_HEX : BLUE_HEX;
  const partner = d.theme === 'pink' ? BLUE_HEX : PINK_HEX;
  ctx.fillStyle = bg; ctx.fillRect(0, 0, S, S);
  pattern(ctx, images, [[0, 0, 380, 0.16]]);
  // Bottom band in the partner colour.
  ctx.fillStyle = partner; ctx.fillRect(0, 920, S, 160);
  drawLogo(ctx, images.get('logo'), M, 64, 96);
  // Photos on the right: one big, two under it.
  const gx = 470, gy = 64, gw = S - M - gx, big = 450;
  softShadow(ctx, () => { ctx.fillStyle = '#ffffff'; rrect(ctx, gx, gy, gw, big, 44); ctx.fill(); });
  rrect(ctx, gx, gy, gw, big, 44); fillPhoto(ctx, d.cards[0]?.img, gx, gy, gw, big);
  if (d.cards[0]?.price) pill(ctx, d.cards[0].price, gx + gw - 80, gy + big - 50, { size: 36, fonts });
  const small = (gw - 24) / 2;
  d.cards.slice(1, 3).forEach((c, i) => {
    const x = gx + i * (small + 24), y = gy + big + 24;
    softShadow(ctx, () => { ctx.fillStyle = '#ffffff'; rrect(ctx, x, y, small, small, 36); ctx.fill(); });
    rrect(ctx, x, y, small, small, 36); fillPhoto(ctx, c.img, x, y, small, small);
    if (c.price) pill(ctx, c.price, x + small - 62, y + small - 40, { size: 28, fonts });
  });
  // Type.
  const [l1, l2] = headlineLines(d.title);
  const words = [l1, l2].filter(Boolean);
  let size = 112;
  for (const w of words) size = Math.min(size, fit(ctx, 700, w, 112, 360, fonts));
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  const top = 330;
  words.forEach((w, i) => { font(ctx, 700, size, fonts); ctx.fillStyle = i ? '#ffffff' : INK; ctx.fillText(w, M - 4, top + i * size * 0.98); });
  let y = top + (words.length - 1) * size * 0.98 + 70;
  font(ctx, 500, 38, fonts); ctx.fillStyle = INK; ctx.fillText(d.line, M, y);
  ctx.fillStyle = INK; ctx.fillRect(M, y + 46, 64, 6);
  font(ctx, 600, 34, fonts);
  if (d.count) ctx.fillText(`${d.count} toys in the shop`, M, y + 118);
  if (d.from) { font(ctx, 500, 34, fonts); ctx.fillText('from ', M, y + 172); const w0 = ctx.measureText('from ').width; font(ctx, 700, 56, fonts); ctx.fillText(d.from, M + w0, y + 176); }
  // A mascot peeking over the band.
  const m = images.get(`mascot:${d.mascot}`);
  if (m) { const h = 210; const w = (h * m.width) / m.height; ctx.drawImage(m, 300, 920 - h * 0.62, w, h); }
  footer(ctx, d, fonts, { y: 1010 });
}

// 3. The mosaic: a solid colour panel with the type in the brand script, and
// the three priciest toys as a tidy mosaic (one tall, two square) that runs
// off the right edge.
function lookMosaic(ctx, d, images, fonts) {
  const bg = d.theme === 'pink' ? PINK_HEX : BLUE_HEX;
  const partner = d.theme === 'pink' ? BLUE_HEX : PINK_HEX;
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 440, S);
  pattern(ctx, images, [[0, 1080, 420, 0.18]]);
  ctx.fillStyle = partner; ctx.fillRect(440, 0, S - 440, S);
  drawLogo(ctx, images.get('logo'), M, 64, 92);
  const g = 18, x0 = 440 + 40, y0 = 40, w = S - x0 - 40, h = S - 80;
  const colW = (w - g) / 2;
  const tiles = [[x0, y0, colW, h], [x0 + colW + g, y0, colW, (h - g) / 2], [x0 + colW + g, y0 + (h - g) / 2 + g, colW, (h - g) / 2]];
  d.cards.slice(0, 3).forEach((c, i) => {
    const [x, y, tw, th] = tiles[i];
    rrect(ctx, x, y, tw, th, 34); fillPhoto(ctx, c.img, x, y, tw, th);
    if (c.price) pill(ctx, c.price, x + tw - 70, y + th - 46, { size: i ? 30 : 36, fonts });
  });
  const [l1, l2] = headlineLines(d.title);
  const words = [l1, l2].filter(Boolean);
  let size = 120;
  for (const wd of words) size = Math.min(size, fit(ctx, 'script', wd, 120, 330, fonts));
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  words.forEach((wd, i) => { font(ctx, 'script', size, fonts); ctx.fillStyle = INK; ctx.fillText(wd, M, 380 + i * size * 0.95); });
  let y = 380 + (words.length - 1) * size * 0.95 + 70;
  font(ctx, 500, 34, fonts); ctx.fillStyle = INK;
  for (const ln of wrapWords(ctx, d.line, 300)) { ctx.fillText(ln, M, y); y += 44; }
  font(ctx, 600, 32, fonts);
  if (d.count) ctx.fillText(`${d.count} toys in the shop`, M, y + 40);
  if (d.from) { font(ctx, 700, 64, fonts); ctx.fillText(`from ${d.from}`, M, y + 120); }
  ctx.textBaseline = 'middle';
  font(ctx, 700, 34, fonts); ctx.fillText(d.site, M, 960);
  font(ctx, 500, 26, fonts); ctx.fillText(`WhatsApp ${d.wa}`, M, 1004);
  ctx.fillText('Delivery across Zambia', M, 1040);
}
function wrapWords(ctx, text, maxW) {
  const out = []; let line = '';
  for (const w of String(text).split(/\s+/)) { const t = line ? `${line} ${w}` : w; if (ctx.measureText(t).width > maxW && line) { out.push(line); line = w; } else line = t; }
  if (line) out.push(line);
  return out;
}

export const COVER_LOOKS = { arch: lookArch, grid: lookGrid, mosaic: lookMosaic };

// cards: [{ img, price }] priciest first.
export function drawCover(ctx, { look = 'arch', title, line, count, from, cards = [], theme, site = 'allseazons.shop', wa = '0762 750 240' }, images, fonts) {
  const th = theme || coverTheme(title);
  const d = { title, line: line || COVER_LINES[title] || DEFAULT_LINE, count, from, cards, theme: th, site, wa,
    mascot: th === 'pink' ? 'winnie' : 'sammy' };
  (COVER_LOOKS[look] || lookArch)(ctx, d, images, fonts);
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
