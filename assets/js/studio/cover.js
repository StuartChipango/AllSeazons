// The cover picture that leads every social media pack: the pack's type
// (Learning Toys, Cars & Vehicles…) as the headline, how many toys and the
// from-price, and the pricier toys of the pack as glazed 3D tiles floating
// over the shop window stage, with prices in the frames' blob tags. Built from the post maker's own pieces (render.js), so
// it matches the posts made there: master pink or blue, the mascot pattern
// in two corners, the logo untouched, Fredoka and the brand script.

import { loadStudioAssets, renderPage } from './render.js';
import { loadBitmap, blobPath } from '../frame.js';
import { effectivePrice, kwacha } from '../lib.js';

const INK = '#231f20';
let n = 0;
const uid = () => `c${(n++).toString(36)}`;

// A short, honest line under the headline for each toy type.
export const COVER_LINES = {
  'Learning Toys': 'Play that teaches.',
  'Baby & Toddler': 'Toys for tiny hands.',
  'Cars & Vehicles': 'Ready, set, vroom!',
  'Dolls & Accessories': 'Dress up and play.',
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

// Where the photo cards sit, by how many there are: [x, y, size, tilt, and
// where the price tag goes as a share of the size across and down]. The
// first (priciest) is the big one in front; every card and tag stays inside
// the picture.
const SPOTS = {
  1: [[720, 590, 500, 0.03, 0.3, 0.5]],
  2: [[730, 560, 440, 0.035, 0.3, 0.5], [450, 790, 280, -0.07, 0.3, 0.5]],
  3: [[720, 560, 430, 0.035, 0.3, 0.5], [445, 790, 270, -0.07, 0.3, 0.5], [930, 300, 220, 0.09, -0.25, -0.5]],
  4: [[700, 560, 420, 0.035, 0.3, 0.5], [440, 790, 270, -0.07, 0.3, 0.5], [925, 300, 220, 0.09, -0.25, -0.5], [935, 805, 210, 0.07, -0.3, 0.5]],
};

const text = (o) => ({ id: uid(), kind: 'text', s: 1, font: 'round', size: 60, maxW: 900, ...o });

// The page under the photos: background, pattern, light, stage, logo and
// the short line. The 3D headline, photo tiles, price tags, from-price and
// footer are drawn on top of it (drawCoverTop), as they are not post maker
// layers.
export function coverPage({ title, line, theme }) {
  const th = theme || coverTheme(title);
  const [, l2] = headlineLines(title);
  const left = 66;
  const layers = [
    { id: uid(), kind: 'deco', type: 'pattern', x: 0, y: 0, s: 1 },
    { id: uid(), kind: 'deco', type: 'spot', x: 0, y: 0, s: 1, cx: 740, cy: 560, r: 560 },
    { id: uid(), kind: 'deco', type: 'stage', x: 0, y: 0, s: 1, top: 925, rise: 130 },
    { id: uid(), kind: 'sticker', s: 1, src: 'logo', x: 930, y: 96, h: 104 },
    text({ text: line || COVER_LINES[title] || DEFAULT_LINE, x: left, y: l2 ? 462 : 350, anchor: 'left', align: 'left', size: 40, font: 'soft', maxW: 410, color: INK, lh: 1.2 }),
  ].filter(Boolean);
  return { theme: th, layers };
}

// ---------- glazed tiles and blob tags ----------

// The same gold as the NEW blob on the social frames.
const GOLD = '#f6b400';
// A little 3D lean per spot (skew across, skew down), so the tiles look
// turned in the air rather than lying flat.
// Which way each small tile drifted in from (the big one is still).
const TRAIL = [null, [1, -0.3], [-0.8, 0.7], [-0.9, -0.4]];
const LEAN = [[-0.05, 0.03], [0.06, -0.025], [-0.04, 0.05], [0.05, 0.035]];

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

// Shadow sizes are in real pixels, not in the 1080 grid: k scales them.
const unit = (ctx) => Math.hypot(ctx.getTransform().a, ctx.getTransform().b) || 1;

// One photo as a thick glazed tile floating above the stage: a soft shadow
// far below it (height), a slab edge (thickness), the photo set in a white
// glaze, a gloss sweep and a light rim on top.
function glazedTile(ctx, img, { x, y, size, tilt, lean, flare, trail }) {
  const h = size / 2;
  const r = size * 0.13;
  const depth = size * 0.07;
  ctx.save();
  ctx.translate(x, y);
  const k = unit(ctx);
  // Floating shadow, well below the tile. Drawn from a copy far off the
  // page, so only its soft shadow lands here.
  ctx.save();
  const far = 6000;
  ctx.shadowColor = 'rgba(35,31,32,.30)';
  ctx.shadowBlur = size * 0.11 * k;
  ctx.shadowOffsetX = far * k;
  ctx.shadowOffsetY = size * 0.15 * k;
  ctx.fillStyle = '#000000';
  rrect(ctx, -h * 0.84 - far, -h * 0.8, size * 0.84, size * 0.84, r);
  ctx.fill();
  ctx.restore();
  ctx.rotate(tilt);
  ctx.transform(1, lean[1], lean[0], 1, 0, 0);
  // Air trail: two faint ghosts behind the small tiles, as if they are
  // still drifting into place.
  if (trail) {
    for (const [t, a] of [[0.16, 0.10], [0.08, 0.16]]) {
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      rrect(ctx, -h - size * t * trail[0], -h - size * t * trail[1], size, size, r);
      ctx.fill();
    }
  }
  // Slab edge: the tile's thickness, shaded darker towards the bottom.
  const side = ctx.createLinearGradient(0, h - depth, 0, h + depth);
  side.addColorStop(0, '#ebe4e8');
  side.addColorStop(1, '#9d929a');
  ctx.fillStyle = side;
  for (let i = depth; i > 0; i -= depth / 6) { rrect(ctx, -h + i * 0.35, -h + i, size, size, r); ctx.fill(); }
  // Face.
  ctx.fillStyle = '#ffffff';
  rrect(ctx, -h, -h, size, size, r);
  ctx.fill();
  // Photo set into the glaze.
  const b = size * 0.05;
  ctx.save();
  rrect(ctx, -h + b, -h + b, size - 2 * b, size - 2 * b, r - b * 0.6);
  ctx.clip();
  if (img) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const s = Math.max((size - 2 * b) / iw, (size - 2 * b) / ih);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, -iw * s / 2, -ih * s / 2, iw * s, ih * s);
  }
  // Inner shade where the photo sits under the glaze.
  const inner = ctx.createLinearGradient(0, -h, 0, h);
  inner.addColorStop(0, 'rgba(35,31,32,.10)');
  inner.addColorStop(0.12, 'rgba(35,31,32,0)');
  inner.addColorStop(0.9, 'rgba(35,31,32,0)');
  inner.addColorStop(1, 'rgba(35,31,32,.08)');
  ctx.fillStyle = inner;
  ctx.fillRect(-h, -h, size, size);
  ctx.restore();
  // Gloss over the whole face: a bright sweep from the top left, a thin
  // glare stripe, and a soft shade at the bottom right.
  ctx.save();
  rrect(ctx, -h, -h, size, size, r);
  ctx.clip();
  const gloss = ctx.createLinearGradient(-h, -h, h, h);
  gloss.addColorStop(0, 'rgba(255,255,255,.55)');
  gloss.addColorStop(0.28, 'rgba(255,255,255,.14)');
  gloss.addColorStop(0.5, 'rgba(255,255,255,0)');
  gloss.addColorStop(1, 'rgba(35,31,32,.07)');
  ctx.fillStyle = gloss;
  ctx.fillRect(-h, -h, size, size);
  ctx.fillStyle = 'rgba(255,255,255,.16)';
  ctx.beginPath();
  ctx.moveTo(-h * 0.2, -h - 2); ctx.lineTo(h * 0.12, -h - 2); ctx.lineTo(-h - 2, h * 0.12); ctx.lineTo(-h - 2, -h * 0.2);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.12)';
  ctx.beginPath();
  ctx.moveTo(h * 0.26, -h - 2); ctx.lineTo(h * 0.36, -h - 2); ctx.lineTo(-h - 2, h * 0.36); ctx.lineTo(-h - 2, h * 0.26);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  // Light rim on the top and left edges.
  const rim = ctx.createLinearGradient(-h, -h, h * 0.4, h * 0.4);
  rim.addColorStop(0, 'rgba(255,255,255,1)');
  rim.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = size * 0.012;
  rrect(ctx, -h + size * 0.006, -h + size * 0.006, size - size * 0.012, size - size * 0.012, r);
  ctx.stroke();
  if (flare) lensFlare(ctx, h * 0.66, -h * 0.74, size * flare);
  ctx.restore();
}

// A soft light glint on a tile's corner: a glow, a four-point star and a few
// faint ghosts along the line of the light, like sun catching the glaze.
function lensFlare(ctx, fx, fy, size) {
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const glow = ctx.createRadialGradient(fx, fy, 0, fx, fy, size * 0.2);
  glow.addColorStop(0, 'rgba(255,255,255,.95)');
  glow.addColorStop(0.25, 'rgba(255,250,235,.45)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(fx, fy, size * 0.2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  const ray = (len, w, a) => {
    ctx.save(); ctx.translate(fx, fy); ctx.rotate(a);
    ctx.beginPath(); ctx.moveTo(-len, 0); ctx.quadraticCurveTo(0, -w, len, 0); ctx.quadraticCurveTo(0, w, -len, 0); ctx.fill();
    ctx.restore();
  };
  ray(size * 0.2, size * 0.014, 0);
  ray(size * 0.13, size * 0.012, Math.PI / 2);
  ray(size * 0.06, size * 0.008, Math.PI / 4);
  ray(size * 0.06, size * 0.008, -Math.PI / 4);
  // Ghosts towards the middle of the tile.
  for (const [t, rr, c] of [[0.42, 0.035, 'rgba(242,204,229,.35)'], [0.62, 0.02, 'rgba(255,255,255,.3)'], [0.8, 0.05, 'rgba(129,180,204,.22)']]) {
    ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(fx * (1 - t), fy * (1 - t), size * rr, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function fitFont(ctx, words, weight, start, maxW) {
  let size = start;
  for (; size > 14; size -= 2) {
    ctx.font = `${weight} ${size}px Fredoka, sans-serif`;
    if (ctx.measureText(words).width <= maxW) break;
  }
  return size;
}

// A tag in the frames' own blob shape (the NEW badge), gold with ink words
// and the ink pop shadow, tilted a touch like the tags on the shop's tiles.
function blobTag(ctx, { x, y, k, tilt = -0.08, top = '', words }) {
  const r = 80 * k;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  blobPath(ctx, 0, r * 0.09, k);
  ctx.fillStyle = INK; ctx.fill();
  blobPath(ctx, 0, 0, k);
  ctx.fillStyle = GOLD; ctx.fill();
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (top) {
    fitFont(ctx, top, 500, r * 0.36, r * 1.2);
    ctx.fillText(top, 0, -r * 0.4);
    fitFont(ctx, words, 700, r * 0.72, r * 1.5);
    ctx.fillText(words, 0, r * 0.14);
  } else {
    fitFont(ctx, words, 700, r * 0.6, r * 1.55);
    ctx.fillText(words, 0, r * 0.05);
  }
  ctx.restore();
}

// cards: [{ img, price }] priciest first. Small tiles first, so the big one
// floats in front; then the from-price on top of everything.
export function drawTiles(ctx, { cards = [], from }) {
  const list = cards.slice(0, 4);
  const spots = SPOTS[list.length] || [];
  const order = spots.map((p, i) => ({ p, c: list[i], i })).reverse();
  for (const { p: [x, y, size, tilt, tx, ty], c, i } of order) {
    glazedTile(ctx, c.img, { x, y, size, tilt, lean: LEAN[i], flare: i === 0 ? 1 : i === 2 ? 0.7 : 0, trail: TRAIL[i] });
    if (c.price) blobTag(ctx, { x: x + size * tx * 0.95, y: y + size * ty * 0.9, k: size > 300 ? 0.72 : 0.6, tilt: tilt * 0.6 - 0.07, words: c.price });
  }
  if (from) blobTag(ctx, { x: 196, y: 650, k: 1.5, tilt: -0.1, top: 'from', words: from });
}

// ---------- soft plastic 3D type ----------

const BLUE_C = '#81b4cc';
const PINK_C = '#f2cce5';
// The sides of the letters: [deep, light], saturated so they never look grey.
const SIDES = { '#81b4cc': ['#3d7694', '#6aa3bf'], '#f2cce5': ['#c06fa3', '#e0a6cc'] };
function mix(a, b, t) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`;
}
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(f < 0 ? v * (1 + f) : v + (255 - v) * f));
  return `rgb(${c.join(',')})`;
}

// Words as chunky soft-plastic letters, like a toy's moulded name: a soft
// shadow under them, a solid side in a deeper shade of the face colour, a
// thin ink outline, and a face with a rounded bevel and a glossy top.
// x is the left edge, y the baseline (1080 grid). Returns the width.
function plasticText(ctx, words, x, y, size, { face = BLUE_C, side = SIDES[BLUE_C], depth = size * 0.13 } = {}) {
  const k = unit(ctx);
  ctx.save();
  ctx.font = `700 ${size}px Fredoka, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  const w = ctx.measureText(words).width;
  const dx = 0.42;
  // Soft shadow on the page.
  ctx.save();
  const far = 6000;
  ctx.shadowColor = 'rgba(35,31,32,.28)';
  ctx.shadowBlur = size * 0.14 * k;
  ctx.shadowOffsetX = far * k;
  ctx.shadowOffsetY = depth * 1.4 * k;
  ctx.fillStyle = '#000';
  ctx.fillText(words, x - far + depth * dx, y);
  ctx.restore();
  // Ink outline round the whole letter block.
  ctx.strokeStyle = INK;
  ctx.lineWidth = size * 0.085;
  for (let i = depth; i >= 0; i -= Math.max(1, depth / 10)) ctx.strokeText(words, x + i * dx, y + i);
  // The side: deep at the back, lighter near the face.
  const steps = Math.max(4, Math.round(depth));
  for (let s = steps; s >= 1; s--) {
    const i = (s / steps) * depth;
    ctx.fillStyle = mix(side[1], side[0], s / steps);
    ctx.fillText(words, x + i * dx, y + i);
  }
  // The face, on its own canvas so the bevel and gloss stay inside the letters.
  const pad = size * 0.2;
  const W = w + 2 * pad;
  const H = size * 1.5;
  const c = document.createElement('canvas');
  c.width = Math.ceil(W * k);
  c.height = Math.ceil(H * k);
  const g = c.getContext('2d');
  g.scale(k, k);
  g.font = ctx.font;
  g.textBaseline = 'alphabetic';
  const by = size * 1.1;
  const top = by - size * 0.78;
  const faceFill = g.createLinearGradient(0, top, 0, by);
  faceFill.addColorStop(0, shade(face, 0.32));
  faceFill.addColorStop(1, face);
  g.fillStyle = faceFill;
  g.fillText(words, pad, by);
  g.globalCompositeOperation = 'source-atop';
  // Rounded bevel: a darker rim at the bottom right, light at the top left.
  g.fillStyle = face === '#ffffff' ? mix('#ffffff', side[1], 0.6) : shade(face, -0.22);
  g.fillRect(0, 0, W, H);
  g.filter = `blur(${size * 0.035 * k}px)`;
  g.fillStyle = faceFill;
  g.fillText(words, pad - size * 0.025, by - size * 0.04);
  g.filter = 'none';
  // Gloss on the upper half, and a fine highlight line near the top edge.
  const gloss = g.createLinearGradient(0, top, 0, top + size * 0.5);
  gloss.addColorStop(0, 'rgba(255,255,255,.75)');
  gloss.addColorStop(0.55, 'rgba(255,255,255,.18)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gloss;
  g.fillRect(0, top - size * 0.1, W, size * 0.5);
  g.filter = `blur(${size * 0.012 * k}px)`;
  g.fillStyle = 'rgba(255,255,255,.55)';
  g.fillText(words, pad - size * 0.012, by - size * 0.012);
  g.globalCompositeOperation = 'source-atop';
  g.filter = 'none';
  g.fillStyle = faceFill;
  g.globalAlpha = 0.6;
  g.fillText(words, pad + size * 0.01, by + size * 0.01);
  g.globalAlpha = 1;
  ctx.drawImage(c, x - pad, y - by, W, H);
  ctx.restore();
  return w;
}

function headline3D(ctx, { title, theme }) {
  const [l1, l2] = headlineLines(title);
  // Letters in the page colour, standing on the blob of the other colour.
  const face = theme === 'pink' ? PINK_C : BLUE_C;
  ctx.save();
  let size = 112;
  ctx.font = `700 ${size}px Fredoka, sans-serif`;
  for (const w of [l1, l2].filter(Boolean)) {
    while (size > 60 && (ctx.font = `700 ${size}px Fredoka, sans-serif`, ctx.measureText(w).width > 420)) size -= 4;
  }
  ctx.restore();
  plasticText(ctx, l1, 66, 262, size, { face, side: SIDES[face] });
  // Second line white, with sides in the same colour, so it pops off the blob.
  if (l2) plasticText(ctx, l2, 66, 262 + size * 1.04, size, { face: '#ffffff', side: SIDES[face] });
}

// The foot: the website as small plastic letters (blue "allseazons", pink
// ".shop") and a pink and blue band with a soft wave for WhatsApp and
// delivery.
function footer3D(ctx, { site = 'allseazons.shop', wa = '0762 750 240' }) {
  const dot = site.lastIndexOf('.');
  const [a, b] = dot > 0 ? [site.slice(0, dot), site.slice(dot)] : [site, ''];
  const size = 58;
  ctx.save();
  ctx.font = `700 ${size}px Fredoka, sans-serif`;
  const total = ctx.measureText(a + b).width;
  ctx.restore();
  let x = 540 - total / 2 - 4;
  x += plasticText(ctx, a, x, 990, size, { face: BLUE_C, side: SIDES[BLUE_C], depth: 6 });
  if (b) plasticText(ctx, b, x, 990, size, { face: PINK_C, side: SIDES[PINK_C], depth: 6 });
  // Band: pink on the left, blue on the right, meeting in a soft wave.
  const top = 1022;
  ctx.fillStyle = PINK_C;
  ctx.fillRect(0, top, 1080, 58);
  ctx.fillStyle = BLUE_C;
  ctx.beginPath();
  ctx.moveTo(520, 1080);
  ctx.bezierCurveTo(540, 1050, 520, top + 18, 560, top);
  ctx.lineTo(1080, top); ctx.lineTo(1080, 1080); ctx.closePath(); ctx.fill();
  ctx.fillStyle = INK;
  ctx.textBaseline = 'middle';
  ctx.font = '700 28px Fredoka, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`WhatsApp ${wa}`, 270, top + 30);
  ctx.fillText('Delivery across Zambia', 810, top + 30);
  ctx.restore();
}

// The whole cover as a canvas of px x px.
export function renderCover(opts, images, px = 2160) {
  const th = opts.theme || coverTheme(opts.title);
  const canvas = renderPage(coverPage({ ...opts, theme: th }), images, px);
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(px / 1080, px / 1080);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  headline3D(ctx, { title: opts.title, theme: th });
  drawTiles(ctx, opts);
  footer3D(ctx, opts);
  ctx.restore();
  return canvas;
}

// What goes on the cover of a pack of these toys: the four priciest on sale
// (by the price a parent pays), how many are on sale, and the lowest price.
// photoUrl(toy) gives the plain photo's address.
export function coverFacts(list, title, photoUrl) {
  const onSale = list.filter((t) => t.status === 'available' && t.image_path);
  const pool = onSale.length ? onSale : list.filter((t) => t.image_path);
  const priciest = [...pool].sort((a, b) => effectivePrice(b) - effectivePrice(a) || String(b.created_at).localeCompare(String(a.created_at))).slice(0, 4);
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
  const images = await loadStudioAssets();
  const cards = [];
  for (const t of toys.slice(0, 4)) {
    try {
      const res = await fetch(t.url);
      if (!res.ok) continue;
      cards.push({ img: await loadBitmap(await res.blob()), price: t.price });
    } catch { /* a missing photo just leaves that tile out */ }
  }
  const canvas = renderCover({ ...opts, cards }, images, px);
  const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not make the cover.'))), 'image/jpeg', 0.93));
  canvas.width = canvas.height = 0;
  return blob;
}
