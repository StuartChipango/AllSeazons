// The cover picture that leads every social media pack: the pack's type
// (Learning Toys, Cars & Vehicles…) as the headline, how many toys and the
// from-price, and the pricier toys of the pack as glazed 3D tiles floating
// over the shop window stage, with prices in the frames' blob tags. Built from the post maker's own pieces (render.js), so
// it matches the posts made there: master pink or blue, the mascot pattern
// in two corners, the logo untouched, Fredoka and the brand script.

import { loadStudioAssets, renderPage } from './render.js';
import { loadBitmap, blobPath, guessFocus } from '../frame.js';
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
  // "Toys up to K100" -> ["Toys up to", "K100"]: a price gets a line of its own.
  if (/^K\d/.test(words[words.length - 1])) return [words.slice(0, -1).join(' '), words[words.length - 1]];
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
// Mixed shapes, like a toy box: the big one a soft square, then a flower,
// a circle and a star. POP (how far a toy rises out of its tile) is off:
// reading the toy from an ordinary photo leaves bits of wall, so it waits
// for proper cut-out photos.
const SHAPES = ['square', 'flower', 'circle', 'star'];
const POP = [0, 0, 0, 0];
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
// The outline of a tile, centred on 0 with half-size h. Mixed playful shapes
// like a toy box: a soft star, a circle, a scalloped flower, a squircle.
function tilePath(ctx, shape, h, grow = 0) {
  const R = h + grow;
  ctx.beginPath();
  if (shape === 'circle') { ctx.arc(0, 0, R, 0, Math.PI * 2); return; }
  if (shape === 'square') { rrect(ctx, -R, -R, 2 * R, 2 * R, h * 0.26 + grow); return; }
  // Star and flower: a radius that swells and dips round the middle.
  const n = shape === 'star' ? 7 : 9;
  const N = 240;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * Math.PI * 2 - Math.PI / 2;
    const wave = 0.5 + 0.5 * Math.cos(n * (t + Math.PI / 2));
    const rr = shape === 'star' ? R * (0.8 + 0.2 * wave ** 1.4) : R * (0.9 + 0.1 * wave);
    const x = Math.cos(t) * rr, y = Math.sin(t) * rr;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
}

// Where the photo sits in a tile: zoomed so the toy's top (from the photo's
// focus box) rises above the tile's top edge by pop x size, when it can.
function photoPlace(img, size, pop) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const base = Math.max(size / iw, size / ih);
  if (!pop) return { s: base, x: -iw * base / 2, y: -ih * base / 2 };
  const [l, t, r] = guessFocus(img);
  // A toy that already touches the photo's top has no wall above it to rise
  // into, so it stays inside its tile.
  if (t < 0.06) return { s: base, x: -iw * base / 2, y: -ih * base / 2 };
  const z = Math.min(1.7, Math.max(1, (1 + pop) / Math.max(0.3, 1 - t)));
  const s = base * z;
  const W = iw * s, H = ih * s;
  const h = size / 2;
  let y = -h - pop * size - t * H;
  y = Math.min(-h, Math.max(h - H, y));
  let x = -((l + r) / 2) * W;
  x = Math.min(-h, Math.max(h - W, x));
  return { s, x, y, pop: true, l, r };
}

// The toy's own pixels from the upper part of the photo: the wall behind it
// is read from the photo's top rows, and anything clearly different from it
// is the toy. Returns a canvas the size of the photo, toy only, soft edged.
function popLayer(img, { row, left, right }) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const sc = Math.min(1, 720 / Math.max(iw, ih));
  const w = Math.round(iw * sc), h = Math.round(ih * sc);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h);
  const px = d.data;
  // Wall colour: the median of the top rows.
  const rows = Math.max(2, Math.round(h * 0.04));
  const ch = [[], [], []];
  for (let y = 0; y < rows; y++) for (let x = 0; x < w; x += 2) { const i = (y * w + x) * 4; ch[0].push(px[i]); ch[1].push(px[i + 1]); ch[2].push(px[i + 2]); }
  const med = ch.map((a) => a.sort((p, q) => p - q)[a.length >> 1]);
  const a = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < a.length; i += 4, j++) {
    const dist = Math.hypot(px[i] - med[0], px[i + 1] - med[1], px[i + 2] - med[2]);
    a[j] = Math.max(0, Math.min(255, (dist - 40) * 6));
  }
  // Keep only the toy: drop thin specks by an opening (erode then dilate).
  const morph = (src, keepMax) => {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = keepMax ? 0 : 255;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const yy = Math.min(h - 1, Math.max(0, y + dy)), xx = Math.min(w - 1, Math.max(0, x + dx));
        const v = src[yy * w + xx];
        m = keepMax ? Math.max(m, v) : Math.min(m, v);
      }
      out[y * w + x] = m;
    }
    return out;
  };
  const mask = morph(morph(a, false), true);
  // Keep only what is joined to the toy inside the tile: start from the
  // toy's pixels on the tile's top edge and grow upwards through toy pixels,
  // within the toy's own width. Anything else on the wall stays hidden.
  const seed = Math.max(1, Math.min(h - 2, Math.round(row * h)));
  const c0 = Math.max(0, Math.floor(left * w)), c1 = Math.min(w - 1, Math.ceil(right * w));
  const keep = new Uint8Array(w * h);
  const stack = [];
  for (let y = seed; y < Math.min(h, seed + 6); y++) for (let x = c0; x <= c1; x++) { const j = y * w + x; if (mask[j] > 150) { keep[j] = 1; stack.push(j); } }
  while (stack.length) {
    const j = stack.pop();
    const x = j % w, y = (j / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, -1], [0, 1]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < c0 || xx > c1 || yy < 0 || yy > seed + 6) continue;
      const q = yy * w + xx;
      if (!keep[q] && mask[q] > 80) { keep[q] = 1; stack.push(q); }
    }
  }
  for (let j = 0; j < mask.length; j++) px[j * 4 + 3] = keep[j] ? mask[j] : 0;
  g.putImageData(d, 0, 0);
  // Soften the edge.
  const soft = document.createElement('canvas');
  soft.width = w; soft.height = h;
  const sg = soft.getContext('2d');
  sg.filter = 'blur(1.2px)';
  sg.drawImage(c, 0, 0);
  return soft;
}

// One photo as a thick glazed tile floating above the stage: a soft shadow
// far below it (height), a slab edge (thickness), the photo set in a white
// glaze, a gloss sweep and a light rim on top. With pop, the toy rises a
// little out over the tile's top edge.
function glazedTile(ctx, img, { x, y, size, tilt, lean, flare, trail, shape = 'square', pop = 0 }) {
  const h = size / 2;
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
  ctx.translate(-far, h * 0.04);
  tilePath(ctx, shape, h * 0.84);
  ctx.fill();
  ctx.restore();
  ctx.rotate(tilt);
  ctx.transform(1, lean[1], lean[0], 1, 0, 0);
  if (trail) {
    for (const [t, a] of [[0.16, 0.10], [0.08, 0.16]]) {
      ctx.save();
      ctx.translate(-size * t * trail[0], -size * t * trail[1]);
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      tilePath(ctx, shape, h);
      ctx.fill();
      ctx.restore();
    }
  }
  // Slab edge: the tile's thickness, shaded darker towards the bottom.
  const side = ctx.createLinearGradient(0, h - depth, 0, h + depth);
  side.addColorStop(0, '#ebe4e8');
  side.addColorStop(1, '#9d929a');
  ctx.fillStyle = side;
  for (let i = depth; i > 0; i -= depth / 6) {
    ctx.save(); ctx.translate(i * 0.35, i); tilePath(ctx, shape, h); ctx.fill(); ctx.restore();
  }
  // Face.
  ctx.fillStyle = '#ffffff';
  tilePath(ctx, shape, h);
  ctx.fill();
  const b = size * 0.05;
  const place = img ? photoPlace(img, size - 2 * b, pop) : null;
  ctx.save();
  tilePath(ctx, shape, h - b);
  ctx.clip();
  if (img) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, place.x, place.y, (img.naturalWidth || img.width) * place.s, (img.naturalHeight || img.height) * place.s);
  }
  const inner = ctx.createLinearGradient(0, -h, 0, h);
  inner.addColorStop(0, 'rgba(35,31,32,.10)');
  inner.addColorStop(0.12, 'rgba(35,31,32,0)');
  inner.addColorStop(0.9, 'rgba(35,31,32,0)');
  inner.addColorStop(1, 'rgba(35,31,32,.08)');
  ctx.fillStyle = inner;
  ctx.fillRect(-h, -h, size, size);
  ctx.restore();
  // Gloss.
  ctx.save();
  tilePath(ctx, shape, h);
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
  // Light rim.
  const rim = ctx.createLinearGradient(-h, -h, h * 0.4, h * 0.4);
  rim.addColorStop(0, 'rgba(255,255,255,1)');
  rim.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = size * 0.012;
  tilePath(ctx, shape, h - size * 0.006);
  ctx.stroke();
  // The toy popping out: its own pixels, only outside the tile and only in
  // the upper part, with a soft shadow on the tile edge below it.
  if (img && place.pop) {
    try {
      const iw = (img.naturalWidth || img.width) * place.s;
      const ih = (img.naturalHeight || img.height) * place.s;
      const layer = popLayer(img, { row: (-h + b - place.y) / ih, left: place.l - 0.02, right: place.r + 0.02 });
      ctx.save();
      tilePath(ctx, shape, h - b * 0.5); // starts the path
      ctx.rect(-h * 1.6, -h * 1.8, size * 1.6, h * 1.25);
      ctx.clip('evenodd');
      ctx.shadowColor = 'rgba(35,31,32,.35)';
      ctx.shadowBlur = size * 0.03 * k;
      ctx.shadowOffsetY = size * 0.015 * k;
      ctx.drawImage(layer, place.x, place.y, iw, ih);
      ctx.restore();
    } catch { /* a photo that can't be read just stays inside its tile */ }
  }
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
export function blobTag(ctx, { x, y, k, tilt = -0.08, top = '', words }) {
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
export function drawTiles(ctx, { cards = [], from, fromTop = 'from' }) {
  const list = cards.slice(0, 4);
  const spots = SPOTS[list.length] || [];
  const order = spots.map((p, i) => ({ p, c: list[i], i })).reverse();
  for (const { p: [x, y, size, tilt, tx, ty], c, i } of order) {
    glazedTile(ctx, c.img, { x, y, size, tilt, lean: LEAN[i], flare: i === 0 ? 1 : i === 2 ? 0.7 : 0, trail: TRAIL[i], shape: SHAPES[i], pop: POP[i] });
    if (c.price) blobTag(ctx, { x: x + size * tx * 0.95, y: y + size * ty * 0.9, k: size > 300 ? 0.72 : 0.6, tilt: tilt * 0.6 - 0.07, words: c.price, top: c.was ? `was ${c.was}` : '' });
  }
  if (from) blobTag(ctx, { x: 196, y: 650, k: 1.5, tilt: -0.1, top: fromTop, words: from });
}

// ---------- stacked 3D type ----------

const BLUE_C = '#81b4cc';
const PINK_C = '#f2cce5';
// Words in the flat stacked 3D style: a white face with an ink outline,
// standing on solid layers of colour stepped back behind it (like cut paper
// letters stacked up), each layer edged in ink. No gradients, no gloss.
// x is the left edge, y the baseline. Returns the width.
function stackedText(ctx, words, x, y, size, { face = '#ffffff', bands = [PINK_C, BLUE_C], step = size * 0.11 } = {}) {
  ctx.save();
  ctx.font = `700 ${size}px Fredoka, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  const w = ctx.measureText(words).width;
  const dx = 0.55, dy = 1;
  const line = Math.max(2.5, size * 0.028);
  const depth = step * bands.length;
  const at = (d, draw) => draw(x + d * dx, y + d * dy);
  // Outline round the whole stack.
  ctx.strokeStyle = INK;
  ctx.lineWidth = line * 2;
  for (let d = depth; d >= 0; d -= 1) at(d, (px, py) => ctx.strokeText(words, px, py));
  // Each band, back to front, solid, with an ink line where it meets the next.
  for (let k = bands.length - 1; k >= 0; k--) {
    const from = step * (k + 1), to = step * k;
    ctx.fillStyle = bands[k];
    for (let d = from; d > to; d -= 0.75) at(d, (px, py) => ctx.fillText(words, px, py));
    ctx.lineWidth = line;
    at(to, (px, py) => ctx.strokeText(words, px, py));
  }
  // Face.
  ctx.fillStyle = face;
  ctx.fillText(words, x, y);
  ctx.lineWidth = line;
  ctx.strokeText(words, x, y);
  ctx.restore();
  return w;
}

function headline3D(ctx, { title, theme }) {
  const [l1, l2] = headlineLines(title);
  // On the blue page the layers go pink then blue; on the pink page, blue then pink.
  const bands = theme === 'pink' ? [BLUE_C, PINK_C] : [PINK_C, BLUE_C];
  ctx.save();
  let size = 116;
  for (const w of [l1, l2].filter(Boolean)) {
    while (size > 60 && (ctx.font = `700 ${size}px Fredoka, sans-serif`, ctx.measureText(w).width > 392)) size -= 4;
  }
  ctx.restore();
  stackedText(ctx, l1, 62, 248, size, { bands });
  if (l2) stackedText(ctx, l2, 62, 248 + size * 1.16, size, { bands });
}

// The foot, on the white stage: the website, a fine line under it, then
// WhatsApp and delivery.
function footer3D(ctx, { site = 'allseazons.shop', wa = '0762 750 240' }) {
  ctx.save();
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '700 58px Fredoka, sans-serif';
  ctx.fillText(site, 540, 1000);
  ctx.fillRect(540 - 300, 1018, 600, 3);
  ctx.font = '500 28px Fredoka, sans-serif';
  ctx.fillStyle = '#4a4356';
  ctx.fillText(`WhatsApp ${wa}  ·  Delivery across Zambia`, 540, 1058);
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
  // A promo pack: the promo's sticker over the big photo's top corner, as
  // the tag sits on the website's toy cards.
  if (opts.sticker) {
    const s = opts.sticker;
    const h = 230;
    const w = h * (s.width / s.height);
    ctx.save();
    ctx.translate(585, 318);
    ctx.rotate(-0.08);
    ctx.drawImage(s, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  footer3D(ctx, opts);
  ctx.restore();
  return canvas;
}

// What goes on the cover of a pack of these toys: the four priciest on sale
// (by the price a parent pays), how many are on sale, and the lowest price.
// photoUrl(toy) gives the plain photo's address.
// was: also give each toy's normal price when it is lower now (promo packs).
export function coverFacts(list, title, photoUrl, { was = false } = {}) {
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
    toys: priciest.map((t) => ({ url: photoUrl(t), price: kwacha(effectivePrice(t)),
      was: was && effectivePrice(t) < t.price ? kwacha(t.price) : '' })),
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
      cards.push({ img: await loadBitmap(await res.blob()), price: t.price, was: t.was });
    } catch { /* a missing photo just leaves that tile out */ }
  }
  const canvas = renderCover({ ...opts, cards }, images, px);
  const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not make the cover.'))), 'image/jpeg', 0.93));
  canvas.width = canvas.height = 0;
  return blob;
}
