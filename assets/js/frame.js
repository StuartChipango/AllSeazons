// Social media pictures: draws a toy photo into the owner's frame (blue for
// boys, pink for girls, pink-to-blue for neutral, logo top left, red USED/NEW
// badge top right). The frame is drawn in shapes, not loaded from the
// picture files in assets/img/frames (kept as the design reference), so it
// is sharp at any size. The toy's name sits at the bottom in a bubble of the
// frame colour: a thin line on top (tagline, e.g. "Big & Small") and the big
// name under it ("Barbie Set").
// The website itself shows the plain photo (renderPhoto, at the bottom).

const SIZE = 1080;
// The see-through window in the frame files.
const WIN = { x: 61, y: 56, w: 961, h: 898 };
export const FRAME_WINDOW = WIN;
// Space kept between the toy and the edges of its area.
const GAP = 36;

// Bubble colour, big-name colour and tagline colour, as in the examples.
const STYLE = {
  boys: { bubble: '#7eb2ca', name: '#ffffff', tagline: '#111111' },
  girls: { bubble: '#f2d3e3', name: '#111111', tagline: '#ffffff' },
  neutral: { bubble: '#f2d3e3', name: '#111111', tagline: '#ffffff' },
};
export const FRAME_COLORS = Object.fromEntries(Object.entries(STYLE).map(([k, v]) => [k, v.bubble]));

// The brand font is Glina Script. Until its files are in assets/fonts the
// frames fall back to Fredoka.
const BRAND = 'Glina Script';
const FALLBACK = 'Fredoka';
let fontsReady;
export function loadFrameFonts() {
  if (!fontsReady) {
    const base = new URL('../fonts/', import.meta.url);
    const add = (family, file, weight) => new FontFace(family, `url(${new URL(file, base)})`, { weight: String(weight) })
      .load().then((f) => { document.fonts.add(f); return true; }).catch(() => false);
    fontsReady = Promise.all([
      add(BRAND, 'glina-script.otf', 700),
      add(BRAND, 'glina-script-thin.otf', 300),
      add(FALLBACK, 'fredoka-latin-400-normal.woff2', 300),
      add(FALLBACK, 'fredoka-latin-600-normal.woff2', 700),
    ]).then(([bold, thin]) => ({ bold: bold ? BRAND : FALLBACK, thin: thin ? BRAND : FALLBACK }));
  }
  return fontsReady;
}

// The frame is drawn, not loaded as a picture, so it stays sharp at any size
// (1080 px for the shop's copy, 2160 px for "Best quality" downloads). The
// shapes match the owner's frame files: a coloured band with round corners,
// the photo window inside it, the logo sticker top left, the USED/NEW badge
// top right.
const OUTER = { x: 38, y: 34, w: 1007, h: 1007, r: 60 };
const WIN_R = { top: 24, bottom: 60 };
const FRAME_FILL = {
  boys: ['#7eb2ca'],
  girls: ['#f2d3e3'],
  neutral: ['#ead1e1', '#8bb5cd'], // pink on the left to blue on the right
};

function roundRect(ctx, x, y, w, h, rTop, rBottom = rTop) {
  ctx.moveTo(x + rTop, y);
  ctx.arcTo(x + w, y, x + w, y + h, rTop);
  ctx.arcTo(x + w, y + h, x, y + h, rBottom);
  ctx.arcTo(x, y + h, x, y, rBottom);
  ctx.arcTo(x, y, x + w, y, rTop);
  ctx.closePath();
}
function windowPath(ctx, grow = 0) {
  roundRect(ctx, WIN.x - grow, WIN.y - grow, WIN.w + 2 * grow, WIN.h + 2 * grow, WIN_R.top + grow, WIN_R.bottom + grow);
}

let logoImage;
function loadLogo() {
  if (!logoImage) {
    logoImage = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = new URL('../img/logo.png', import.meta.url).href;
    });
  }
  return logoImage;
}

// The logo sticker with a thin coloured edge, as on the frame files.
// x, y, w in the 1080 layout; scale = how many real pixels per layout pixel.
export async function drawLogo(ctx, x, y, w, edge = '#7eb2ca', scale = 1) {
  const logo = await loadLogo();
  if (!logo) return;
  const h = w * (logo.naturalHeight || 1559) / (logo.naturalWidth || 2963);
  const pad = 6;
  const c = document.createElement('canvas');
  c.width = Math.ceil((w + 2 * pad) * scale);
  c.height = Math.ceil((h + 2 * pad) * scale);
  const g = c.getContext('2d');
  g.scale(scale, scale);
  g.drawImage(logo, pad, pad, w, h);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = edge;
  g.fillRect(0, 0, w + 2 * pad, h + 2 * pad);
  for (let a = 0; a < 16; a++) {
    const t = (a / 16) * Math.PI * 2;
    ctx.drawImage(c, x - pad + Math.cos(t) * 2.6, y - pad + Math.sin(t) * 2.6, w + 2 * pad, h + 2 * pad);
  }
  ctx.drawImage(logo, x, y, w, h);
}

// The badge's soft blob shape, traced from the owner's frame files: its
// distance from the middle every 7.5 degrees, clockwise from the right.
const BLOB = [79.2, 79.1, 79.8, 80.5, 80.9, 80.4, 79.0, 76.9, 75.4, 74.1, 74.4, 75.3, 76.9, 79.0, 80.2, 81.3,
  81.5, 80.9, 80.1, 79.5, 79.2, 80.3, 81.7, 83.3, 83.9, 82.9, 81.4, 78.5, 76.3, 74.9, 75.1, 76.2,
  77.7, 79.0, 79.3, 79.0, 78.1, 77.0, 76.2, 76.3, 77.6, 79.5, 81.4, 82.7, 83.4, 83.1, 81.9, 80.3];
const BLOB_CENTRE = { x: 991.8, y: 89.1 };

function blobPath(ctx, cx, cy, k = 1) {
  const n = BLOB.length;
  const at = (i) => {
    const t = (2 * Math.PI * i) / n;
    return [cx + Math.cos(t) * BLOB[i % n] * k, cy + Math.sin(t) * BLOB[i % n] * k];
  };
  const mid = (i) => { const [ax, ay] = at(i); const [bx, by] = at(i + 1); return [(ax + bx) / 2, (ay + by) / 2]; };
  ctx.beginPath();
  ctx.moveTo(...mid(0));
  for (let i = 1; i <= n; i++) ctx.quadraticCurveTo(...at(i), ...mid(i));
  ctx.closePath();
}

// The USED / NEW badge in the same blob shape and place as on the owner's
// frame files: red with "Used", gold with "New" so new toys stand out.
export const BADGE_COLORS = { used: { fill: '#d50808', text: '#ffffff' }, new: { fill: '#f6b400', text: '#1a1424' } };
export function drawBadge(ctx, word, { x = BLOB_CENTRE.x, y = BLOB_CENTRE.y, scale = 1, fill, text, family = FALLBACK } = {}) {
  const look = BADGE_COLORS[String(word).toLowerCase()] || BADGE_COLORS.used;
  ctx.save();
  blobPath(ctx, x, y, scale);
  ctx.fillStyle = fill || look.fill;
  ctx.fill();
  ctx.translate(x, y + 1 * scale);
  ctx.rotate(-0.04);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const t = fit(ctx, word, 118 * scale, 66 * scale, 40 * scale, 700, family);
  ctx.font = font(700, t.size, family);
  ctx.fillStyle = text || look.text;
  ctx.fillText(t.text, 0, 3 * scale);
  ctx.restore();
}

function drawFrameBand(ctx, style) {
  const fill = FRAME_FILL[style] || FRAME_FILL.neutral;
  let paint = fill[0];
  if (fill.length > 1) {
    paint = ctx.createLinearGradient(OUTER.x, 0, OUTER.x + OUTER.w, 0);
    fill.forEach((col, i) => paint.addColorStop(i / (fill.length - 1), col));
  }
  ctx.beginPath();
  roundRect(ctx, OUTER.x, OUTER.y, OUTER.w, OUTER.h, OUTER.r);
  windowPath(ctx);
  ctx.fillStyle = paint;
  ctx.fill('evenodd');
}

// Load a File/Blob as something canvas can draw, with phone photos turned
// the right way up.
// Opens a photo for drawing. Phone cameras make very big photos that some
// phones cannot open in one go, so if the full size fails we ask the browser
// for a smaller copy (everything is saved at 2560 px or less anyway).
export async function loadBitmap(blob) {
  const reasons = [];
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (e) { reasons.push(e.name || e.message); }
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image', resizeWidth: 2560, resizeQuality: 'high' });
    } catch (e) { reasons.push(e.name || e.message); }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('img'));
      img.src = url;
    });
    if (!(img.naturalWidth > 0)) throw new Error('empty');
    return img;
  } catch (e) {
    reasons.push(e.name || e.message);
    console.warn('photo could not be opened', blob?.type, blob?.size, reasons);
    throw new Error(`This photo could not be opened (${blob?.type || 'unknown type'}, ${Math.round((blob?.size || 0) / 1e6)} MB). Try again, or send it to yourself on WhatsApp and pick that copy.`);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const dims = (img) => [img.naturalWidth || img.width, img.naturalHeight || img.height];

// The photo at most maxSide pixels on its longest side, as a canvas (the
// photo itself when it is already that small).
export function shrinkTo(img, maxSide) {
  const [w, h] = dims(img);
  const scale = maxSide / Math.max(w, h);
  if (scale >= 1) return img;
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  img.close?.();
  return c;
}

// Shrink a photo to at most maxSide pixels and return a JPEG blob.
export async function toJpeg(img, maxSide = 1600, quality = 0.88) {
  const [w, h] = dims(img);
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return canvasBlob(c, quality);
}

// "Touch up" (only when switched on): a gentle automatic fix for dim or
// greyish photos. It stretches the darkest and brightest 0.5% to black and
// white (the same amount on red, green and blue, so colours don't shift),
// and adds a little colour. Returns a canvas at most maxSide pixels.
export function touchUp(img, maxSide = 2560) {
  const [w, h] = dims(img);
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const px = data.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 16) hist[(px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8]++;
  const total = hist.reduce((a, b) => a + b, 0);
  let lo = 0, hi = 255, acc = 0;
  for (; lo < 255 && (acc += hist[lo]) < total * 0.005; lo++);
  acc = 0;
  for (; hi > 0 && (acc += hist[hi]) < total * 0.005; hi--);
  // Never stretch more than a little: a white toy on white stays white.
  lo = Math.min(lo, 40);
  hi = Math.max(hi, 215);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = ((v - lo) / (hi - lo)) * 255;
  const sat = 1.08;
  for (let i = 0; i < px.length; i += 4) {
    const r = lut[px[i]], g = lut[px[i + 1]], b = lut[px[i + 2]];
    const y = r * 0.3 + g * 0.59 + b * 0.11;
    px[i] = y + (r - y) * sat;
    px[i + 1] = y + (g - y) * sat;
    px[i + 2] = y + (b - y) * sat;
  }
  ctx.putImageData(data, 0, 0);
  return c;
}

// The photo turned back the right way round (left and right swapped), on a
// canvas. maxSide keeps very big camera photos to a size phones can handle.
export function mirrored(img, maxSide = 3000) {
  const [w, h] = dims(img);
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext('2d');
  ctx.translate(c.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

export function canvasBlob(canvas, quality = 0.9) {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not save the picture.'))), 'image/jpeg', quality));
}

export async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

function font(weight, size, family) {
  return `${weight} ${size}px "${family}", "${FALLBACK}", "Trebuchet MS", sans-serif`;
}

// Biggest size from start down to min that fits maxWidth; cut with … if needed.
function fit(ctx, text, maxWidth, start, min, weight, family) {
  let size = start;
  for (; size > min; size -= 2) {
    ctx.font = font(weight, size, family);
    if (ctx.measureText(text).width <= maxWidth) return { text, size };
  }
  ctx.font = font(weight, min, family);
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return { text: t === text ? t : t.trimEnd() + '…', size: min };
}

// "Remote Control Monster Truck" -> ["Remote Control", "Monster Truck"]: the
// later words stay big, so the split leaves the big line at most as long.
export function splitName(text) {
  const words = text.split(/\s+/);
  if (words.length < 2) return ['', text];
  const cut = Math.max(1, Math.floor(words.length / 2));
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')];
}

function drawName(ctx, { big, small, fonts, nameBase, tagBase, look, bubble, nameColor, tagColor }) {
  const bigFont = font(700, big.size, fonts.bold);
  const smallFont = small && font(300, small.size, fonts.thin);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  let tagX = SIZE / 2;
  if (look === 'tilt') {
    ctx.translate(SIZE / 2, nameBase - big.size / 2);
    ctx.rotate(-0.06);
    ctx.translate(-SIZE / 2, -(nameBase - big.size / 2));
    if (small) {
      ctx.font = bigFont;
      const bigLeft = SIZE / 2 - ctx.measureText(big.text).width / 2;
      ctx.font = smallFont;
      tagX = Math.max(80 + ctx.measureText(small.text).width / 2, bigLeft + 20 + ctx.measureText(small.text).width / 2);
    }
  }
  // 1. Bubble: fat outlines of both lines in the frame colour, over a solid
  // band so no photo peeks through between letters.
  ctx.strokeStyle = bubble;
  ctx.fillStyle = bubble;
  const band = (text, x, base, size, f) => {
    ctx.font = f;
    const w = ctx.measureText(text).width;
    ctx.fillRect(x - w / 2, base - size * 0.78, w, size * 0.78);
    ctx.lineWidth = 64;
    ctx.strokeText(text, x, base);
    return [x - w / 2, x + w / 2];
  };
  const [bl, br] = band(big.text, SIZE / 2, nameBase, big.size, bigFont);
  if (small) {
    const [sl, sr] = band(small.text, tagX, tagBase, small.size, smallFont);
    const l = Math.max(bl, sl);
    const r = Math.min(br, sr);
    if (r > l) ctx.fillRect(l, tagBase - small.size * 0.5, r - l, nameBase - tagBase);
  }
  // 2. Big name, thickened a little like the examples.
  ctx.font = bigFont;
  if (look === 'pop') {
    ctx.lineWidth = 14;
    ctx.strokeStyle = tagColor;
    ctx.strokeText(big.text, SIZE / 2, nameBase);
  }
  ctx.lineWidth = 3;
  ctx.strokeStyle = nameColor;
  ctx.strokeText(big.text, SIZE / 2, nameBase);
  ctx.fillStyle = nameColor;
  ctx.fillText(big.text, SIZE / 2, nameBase);
  // 3. Small line on top.
  if (small) {
    ctx.font = smallFont;
    ctx.fillStyle = tagColor;
    ctx.fillText(small.text, tagX, tagBase);
  }
  ctx.restore();
}

// focus: where the toy is in the photo, [left, top, right, bottom] as
// fractions of the photo (Claude packs give one). Without it the middle 84%
// is kept safe. cutout: the toy cut out of the photo (a mask whose alpha is
// the toy), which lets a tall toy pop out over the frame like the brand
// examples. plate: the photo with the toy painted out, used to carry the
// table on past the photo's edges.
export function cleanFocus(focus) {
  const f = Array.isArray(focus) ? focus.map(Number) : null;
  if (!f || f.length !== 4 || f.some((v) => !Number.isFinite(v))) return [0.08, 0.08, 0.92, 0.92];
  const [l, t, r, b] = f.map((v) => Math.min(1, Math.max(0, v)));
  return r - l < 0.05 || b - t < 0.05 ? [0.08, 0.08, 0.92, 0.92] : [l, t, r, b];
}

// Manual placement from the "Adjust photo" screen: zoom (1 = the photo just
// covers the window) and the point of the photo (fractions) at the middle.
export function cleanFraming(framing) {
  if (!framing || typeof framing !== 'object') return null;
  const zoom = Number(framing.zoom);
  const cx = Number(framing.cx);
  const cy = Number(framing.cy);
  if (![zoom, cx, cy].every(Number.isFinite)) return null;
  return { zoom: Math.min(6, Math.max(0.3, zoom)), cx: Math.min(1.5, Math.max(-0.5, cx)), cy: Math.min(1.5, Math.max(-0.5, cy)) };
}

// Where the photo stops short of the window, the gap is filled with the
// photo's own background: the strip of wall or table between the toy and the
// photo's edge is copied outwards, flipped like a mirror so it joins the photo
// with no seam, and repeated back and forth if the gap is wider. The real
// texture (wood grain, wall paint) carries on and straight lines stay
// straight, with no blur or stretching. The strip never takes in the toy: it
// stops short of `focus` (where the toy is in the photo), or uses the plate
// (the photo with the toy painted out). Where the toy touches the photo's
// edge (a wheel on the bottom edge), the toy's part of that edge strip is
// covered first with the wall or table beside it. Only when there is too
// little background on that edge does it fall back to smoothed edge colours.
const STRIP_MIN = 0.04;
const TOUCH_DEPTH = 0.12;
const SIDE_ROOM = 0.06;

const canvasOf = (w, h) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  return [c, g];
};

// Mirrored, back-and-forth copies of a strip from `edge` outwards (outward
// -1 or +1) until `limit`. draw(flipped, from, to) paints one copy.
function bounce(edge, outward, band, limit, draw) {
  if (band < 0.5) return;
  let at = edge;
  let flip = true;
  for (let i = 0; i < 400 && (outward < 0 ? at > limit : at < limit); i++) {
    const next = at + outward * band;
    draw(flip, Math.min(at, next), Math.max(at, next));
    at = next;
    flip = !flip;
  }
}

// The background strip along one side of `src`, as its own canvas in the
// same orientation as the photo, or null when there is not enough wall or
// table on that side. f: the toy's box [l, t, r, b] as fractions of src.
function edgeStrip(src, side, f, plate) {
  const [w, h] = dims(src);
  const across = side === 'left' || side === 'right';
  const len = across ? h : w;
  const full = across ? w : h;
  const [fl, ft, fr, fb] = f;
  const cap = plate ? 0.5 : 0.4;
  const pad = plate ? 0 : 0.02;
  const free = Math.min(cap, Math.max(0, { left: fl, right: 1 - fr, top: ft, bottom: 1 - fb }[side] - pad));
  const touching = !plate && free < STRIP_MIN;
  const depth = Math.round((touching ? TOUCH_DEPTH : free) * full);
  if (depth < 2) return null;
  const [c, g] = across ? canvasOf(depth, h) : canvasOf(w, depth);
  const sx = side === 'right' ? w - depth : 0;
  const sy = side === 'bottom' ? h - depth : 0;
  g.drawImage(src, sx, sy, c.width, c.height, 0, 0, c.width, c.height);
  if (!touching) return c;
  // The toy reaches this edge: cover its span of the strip with the
  // background on either side of it, each half from its own side.
  const a = Math.max(0, (across ? ft : fl) - 0.02) * len;
  const b = Math.min(1, (across ? fb : fr) + 0.02) * len;
  const before = a;
  const after = len - b;
  if (Math.max(before, after) < SIDE_ROOM * len) return null;
  const useBefore = before >= SIDE_ROOM * len;
  const useAfter = after >= SIDE_ROOM * len;
  // Copies come from a snapshot, so they never pick up earlier copies.
  const [snap, sg] = canvasOf(c.width, c.height);
  sg.drawImage(c, 0, 0);
  // One copy of snap's [srcFrom, srcFrom + srcLen] drawn on `on` over
  // [x0, x1] along the edge, kept inside [a, b].
  const copy = (on, srcFrom, srcLen, flip, x0, x1) => {
    on.save();
    on.beginPath();
    if (across) on.rect(0, a, depth, b - a); else on.rect(a, 0, b - a, depth);
    on.clip();
    if (across) {
      if (flip) { on.translate(0, x1); on.scale(1, -1); on.drawImage(snap, 0, srcFrom, depth, srcLen, 0, 0, depth, x1 - x0); }
      else on.drawImage(snap, 0, srcFrom, depth, srcLen, 0, x0, depth, x1 - x0);
    } else if (flip) { on.translate(x1, 0); on.scale(-1, 1); on.drawImage(snap, srcFrom, 0, srcLen, depth, 0, 0, x1 - x0, depth); }
    else on.drawImage(snap, srcFrom, 0, srcLen, depth, x0, 0, x1 - x0, depth);
    on.restore();
  };
  const fromBefore = (on) => {
    const take = Math.min(before, len * 0.4);
    bounce(a, 1, take, b, (flip, x0, x1) => copy(on, a - take, take, flip, x0, x1));
  };
  const fromAfter = (on) => {
    const take = Math.min(after, len * 0.4);
    bounce(b, -1, take, a, (flip, x0, x1) => copy(on, b, take, flip, x0, x1));
  };
  if (useBefore) fromBefore(g);
  if (useAfter && !useBefore) fromAfter(g);
  if (useAfter && useBefore) {
    // Both sides: the fill from the far side fades in across the toy's span,
    // so a wall that is lighter on one side changes gently, with no line.
    const [over, og] = canvasOf(c.width, c.height);
    fromAfter(og);
    og.globalCompositeOperation = 'destination-in';
    const ramp = across ? og.createLinearGradient(0, a, 0, b) : og.createLinearGradient(a, 0, b, 0);
    ramp.addColorStop(0, 'rgba(0,0,0,0)');
    ramp.addColorStop(0.5, 'rgba(0,0,0,0.5)');
    ramp.addColorStop(1, 'rgba(0,0,0,1)');
    og.fillStyle = ramp;
    og.fillRect(0, 0, over.width, over.height);
    g.drawImage(over, 0, 0);
  }
  return c;
}

export function edgeFill(ctx, image, dx, dy, dw, dh, box, { focus = null, plate = false } = {}) {
  const L = box.x, T = box.y, R = box.x + box.w, B = box.y + box.h;
  const gap = { left: dx - L, right: R - (dx + dw), top: dy - T, bottom: B - (dy + dh) };
  if (!Object.values(gap).some((v) => v > 0.5)) return;
  // The photo must overlap the box.
  if (dw < 4 || dh < 4 || dx >= R || dy >= B || dx + dw <= L || dy + dh <= T) return smearFill(ctx, image, dx, dy, dw, dh, box);
  // Without a known toy position, only a thin outer band is used.
  const f = focus ? cleanFocus(focus) : [0.17, 0.17, 0.83, 0.83];
  const k = ctx.getTransform().a || 1;
  const smeared = [];
  const has = (side) => smeared.includes(side);

  // Step 1: a row as tall as the photo, with the left and right gaps filled.
  const [row, g] = canvasOf((R - L) * k, dh * k);
  const px = (dx - L) * k;
  const pw = dw * k;
  const side = {};
  for (const s of ['left', 'right']) {
    if (gap[s] <= 0.5) continue;
    side[s] = edgeStrip(image, s, f, plate);
    if (!side[s]) smeared.push(s);
  }
  let fadeH = null;
  if (has('left') || has('right')) {
    const x0 = has('left') ? 0 : px;
    fadeH = smearFill(g, image, px, 0, pw, row.height, { x: x0, y: 0, w: (has('right') ? row.width : px + pw) - x0, h: row.height });
  }
  drawPhoto(g, image, px, 0, pw, row.height, fadeH);
  const [iw] = dims(image);
  for (const s of ['left', 'right']) {
    const strip = side[s];
    if (!strip) continue;
    const bw = strip.width * (pw / iw);
    bounce(s === 'left' ? px : px + pw, s === 'left' ? -1 : 1, bw, s === 'left' ? 0 : row.width, (flip, a, b) => {
      g.save();
      if (flip) { g.translate(b, 0); g.scale(-1, 1); g.drawImage(strip, 0, 0, b - a, row.height); }
      else g.drawImage(strip, a, 0, b - a, row.height);
      g.restore();
    });
  }

  // Step 2: the whole box, with the top and bottom gaps filled from the row,
  // so the corners carry on from the side fills.
  const [all, h] = canvasOf(row.width, (B - T) * k);
  const py = (dy - T) * k;
  // The toy's box in the row (the row is wider than the photo).
  const rf = [(px + f[0] * pw) / row.width, f[1], (px + f[2] * pw) / row.width, f[3]];
  for (const s of ['top', 'bottom']) {
    if (gap[s] <= 0.5) continue;
    side[s] = edgeStrip(row, s, rf, plate);
    if (!side[s]) smeared.push(s);
  }
  let fadeV = null;
  if (has('top') || has('bottom')) {
    const y0 = has('top') ? 0 : py;
    fadeV = smearFill(h, row, 0, py, row.width, row.height, { x: 0, y: y0, w: row.width, h: (has('bottom') ? all.height : py + row.height) - y0 });
  }
  drawPhoto(h, row, 0, py, row.width, row.height, fadeV);
  for (const s of ['top', 'bottom']) {
    const strip = side[s];
    if (!strip) continue;
    bounce(s === 'top' ? py : py + row.height, s === 'top' ? -1 : 1, strip.height, s === 'top' ? 0 : all.height, (flip, a, b) => {
      h.save();
      if (flip) { h.translate(0, b); h.scale(1, -1); h.drawImage(strip, 0, 0, row.width, b - a); }
      else h.drawImage(strip, 0, a, row.width, b - a);
      h.restore();
    });
  }
  ctx.drawImage(all, L, T, R - L, B - T);
  // Mirrored sides join the photo with no seam. Only smeared sides need the
  // photo's edge faded into the fill when the photo is drawn on top.
  // Where the toy's part of an edge was covered, the photo itself still
  // shows the toy right up to its edge, which is what it really looks like.
  if (!smeared.length) return null;
  return {
    gap: Object.fromEntries(Object.keys(gap).map((s) => [s, has(s) ? gap[s] : 0])),
    feather: Math.max(fadeH?.feather || 0, fadeV?.feather || 0) / k,
  };
}

// The older fill, kept for sides where the toy touches the photo's edge:
// carries
// the photo's own edge colours straight outwards (smoothed along the edge, so
// no lines are copied or bent), with a light film grain so it doesn't look
// flat, and the photo's edge fades softly into it. A table stays a table and
// a wall stays a wall, with no mirrored or stretched shapes.
let grainTile;
function grain() {
  if (!grainTile) {
    grainTile = document.createElement('canvas');
    grainTile.width = grainTile.height = 128;
    const g = grainTile.getContext('2d');
    const d = g.createImageData(128, 128);
    for (let i = 0; i < d.data.length; i += 4) {
      const v = Math.random() < 0.5 ? 0 : 255;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
      d.data[i + 3] = Math.round(Math.random() * 9);
    }
    g.putImageData(d, 0, 0);
  }
  return grainTile;
}

// The photo's outer band on one side, averaged down to a line of `n` colours.
function edgeLine(image, side, n) {
  const [iw, ih] = dims(image);
  const vertical = side === 'left' || side === 'right';
  const depth = Math.max(2, Math.round((vertical ? iw : ih) * 0.012));
  const c = document.createElement('canvas');
  c.width = vertical ? 1 : n;
  c.height = vertical ? n : 1;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  const sx = side === 'right' ? iw - depth : 0;
  const sy = side === 'bottom' ? ih - depth : 0;
  // Two steps down so every pixel of the band counts.
  const mid = document.createElement('canvas');
  mid.width = vertical ? 1 : Math.min(iw, n * 8);
  mid.height = vertical ? Math.min(ih, n * 8) : 1;
  mid.getContext('2d').drawImage(image, sx, sy, vertical ? depth : iw, vertical ? ih : depth, 0, 0, mid.width, mid.height);
  g.drawImage(mid, 0, 0, c.width, c.height);
  return c;
}

function smearFill(ctx, image, dx, dy, dw, dh, box) {
  const L = box.x, T = box.y, R = box.x + box.w, B = box.y + box.h;
  const gap = { left: dx - L, right: R - (dx + dw), top: dy - T, bottom: B - (dy + dh) };
  if (!Object.values(gap).some((v) => v > 0.5)) return;
  // About one colour every 6 px along the edge: straight table lines carry
  // on, small detail is smoothed away.
  const lines = {};
  const k = ctx.getTransform().a || 1;
  const count = (len) => Math.max(8, Math.min(600, Math.round((len * k) / 6)));
  for (const side of Object.keys(gap)) if (gap[side] > 0.5) lines[side] = edgeLine(image, side, side === 'left' || side === 'right' ? count(dh) : Math.ceil(count(dw) / 4));
  const feather = Math.max(8, Math.min(dw, dh) * 0.035);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Sides first (they also cover the corners), then top and bottom.
  for (const side of ['left', 'right']) {
    const line = lines[side];
    if (!line) continue;
    const n = line.height;
    const x = side === 'left' ? L : dx + dw;
    const w = gap[side] + feather;
    const xx = side === 'left' ? x : x - feather;
    ctx.drawImage(line, 0, 0, 1, n, xx, dy, w, dh);
    if (dy > T) ctx.drawImage(line, 0, 0, 1, 1, xx, T, w, dy - T);
    if (dy + dh < B) ctx.drawImage(line, 0, n - 1, 1, 1, xx, dy + dh, w, B - dy - dh);
  }
  for (const side of ['top', 'bottom']) {
    const line = lines[side];
    if (!line) continue;
    const n = line.width;
    const y = side === 'top' ? T : dy + dh - feather;
    const h = gap[side] + feather;
    const x0 = Math.max(L, dx);
    const x1 = Math.min(R, dx + dw);
    const sx0 = ((x0 - dx) / dw) * n;
    const sx1 = ((x1 - dx) / dw) * n;
    ctx.drawImage(line, sx0, 0, Math.max(0.01, sx1 - sx0), 1, x0, y, x1 - x0, h);
  }
  // Light grain over the filled parts.
  ctx.beginPath();
  if (gap.left > 0.5) ctx.rect(L, T, gap.left, B - T);
  if (gap.right > 0.5) ctx.rect(dx + dw, T, gap.right, B - T);
  if (gap.top > 0.5) ctx.rect(L, T, R - L, gap.top);
  if (gap.bottom > 0.5) ctx.rect(L, dy + dh, R - L, gap.bottom);
  ctx.clip();
  ctx.fillStyle = ctx.createPattern(grain(), 'repeat');
  ctx.fillRect(L, T, R - L, B - T);
  ctx.restore();
  return { gap, feather };
}

// How sharp a photo is: the strongest fine detail (edges) in a 512 px copy.
// Sharp phone photos score well above 20; a shaky or out-of-focus photo of a
// toy scores under BLUR_LIMIT.
export const BLUR_LIMIT = 10;
export function sharpness(img) {
  const [iw, ih] = dims(img);
  const k = Math.min(1, 512 / Math.max(iw, ih));
  const w = Math.max(3, Math.round(iw * k));
  const h = Math.max(3, Math.round(ih * k));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const y = new Float32Array(w * h);
  for (let i = 0; i < y.length; i++) y[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
  // 99th percentile of the edge strength, counted in a histogram.
  const hist = new Uint32Array(256);
  let n = 0;
  for (let r = 1; r < h - 1; r++) {
    for (let x = 1; x < w - 1; x++) {
      const i = r * w + x;
      hist[Math.min(255, Math.round(Math.abs(4 * y[i] - y[i - 1] - y[i + 1] - y[i - w] - y[i + w])))]++;
      n++;
    }
  }
  let seen = 0;
  for (let v = 0; v < 256; v++) {
    seen += hist[v];
    if (seen >= n * 0.99) return v;
  }
  return 255;
}

// A light unsharp mask on part of a canvas (x, y, w, h in the canvas's own
// layout units). Shrinking a big camera photo down softens it; this gives
// back the crispness, without touching flat areas (no grain is boosted).
export function sharpen(ctx, x, y, w, h, amount = 0.55, threshold = 4) {
  const k = ctx.getTransform().a || 1;
  const X = Math.max(0, Math.round(x * k));
  const Y = Math.max(0, Math.round(y * k));
  const Wd = Math.min(ctx.canvas.width - X, Math.round(w * k));
  const Ht = Math.min(ctx.canvas.height - Y, Math.round(h * k));
  if (Wd < 3 || Ht < 3) return;
  const img = ctx.getImageData(X, Y, Wd, Ht);
  const d = img.data;
  const src = new Uint8ClampedArray(d);
  const row = Wd * 4;
  for (let r = 1; r < Ht - 1; r++) {
    for (let c = 1; c < Wd - 1; c++) {
      const i = r * row + c * 4;
      for (let ch = 0; ch < 3; ch++) {
        const j = i + ch;
        // 3 x 3 blur, weighted to the middle.
        const blur = (src[j] * 4 + (src[j - 4] + src[j + 4] + src[j - row] + src[j + row]) * 2
          + src[j - row - 4] + src[j - row + 4] + src[j + row - 4] + src[j + row + 4]) / 16;
        const diff = src[j] - blur;
        if (diff > threshold || diff < -threshold) d[j] = src[j] + diff * amount;
      }
    }
  }
  ctx.putImageData(img, X, Y);
}

// The photo drawn with its edges fading out on the sides that have a gap, so
// it melts into the fill instead of ending on a hard line.
function drawPhoto(ctx, image, dx, dy, dw, dh, fill) {
  const fade = fill && Object.entries(fill.gap).filter(([, v]) => v > 0.5).map(([k]) => k);
  if (!fade?.length) { ctx.drawImage(image, dx, dy, dw, dh); return; }
  const k = ctx.getTransform().a || 1;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(dw * k));
  c.height = Math.max(1, Math.round(dh * k));
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-out';
  const f = fill.feather * k;
  const ramp = (x0, y0, x1, y1, rx, ry, rw, rh) => {
    const gr = g.createLinearGradient(x0, y0, x1, y1);
    gr.addColorStop(0, 'rgba(0,0,0,1)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.fillRect(rx, ry, rw, rh);
  };
  // Fade only the outer `f` pixels, from fully clear at the edge.
  if (fade.includes('left')) ramp(0, 0, f, 0, 0, 0, f, c.height);
  if (fade.includes('right')) ramp(c.width, 0, c.width - f, 0, c.width - f, 0, f, c.height);
  if (fade.includes('top')) ramp(0, 0, 0, f, 0, 0, c.width, f);
  if (fade.includes('bottom')) ramp(0, c.height, 0, c.height - f, 0, c.height - f, c.width, f);
  ctx.drawImage(c, dx, dy, dw, dh);
}

// The photo at its drawn size, kept only where the cutout mask is solid.
function cutoutCanvas(image, mask, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  const g = c.getContext('2d');
  g.drawImage(image, 0, 0, c.width, c.height);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(mask, 0, 0, c.width, c.height);
  return c;
}

// Where the photo goes in the window when nobody placed it by hand.
function autoPlace({ iw, ih, focus, pop, textTop }) {
  const cover = Math.max(WIN.w / iw, WIN.h / ih);
  // No toy position known (on-device naming): simply fill the window, with
  // the middle of the photo a little above the middle so the name does not
  // sit on the toy. No gaps, so nothing needs filling.
  if (!focus) {
    const dw = iw * cover;
    const dh = ih * cover;
    const dx = WIN.x + (WIN.w - dw) / 2;
    const want = (WIN.y + textTop) / 2 - dh / 2;
    const dy = Math.min(WIN.y, Math.max(WIN.y + WIN.h - dh, want));
    return { dx, dy, dw, dh };
  }
  // A toy position is known: the toy is centred in the space above the name,
  // as big as fits, never under the name. A toy too tall for that may pop out
  // over the top of the frame (when there is a cutout); only if it still
  // doesn't fit does the photo shrink, and the gaps get filled.
  const [fl, ft, fr, fb] = cleanFocus(focus);
  const fw = (fr - fl) * iw;
  const fh = (fb - ft) * ih;
  const zone = { l: WIN.x + GAP, r: WIN.x + WIN.w - GAP, t: pop ? 14 : WIN.y + GAP, b: textTop - GAP };
  const sideRoom = pop ? WIN.w + 2 * (WIN.x - 14) : zone.r - zone.l;
  const sFit = Math.min((zone.r - zone.l) / fw, (zone.b - (WIN.y + GAP)) / fh);
  const sMax = Math.min(sideRoom / fw, (zone.b - zone.t) / fh);
  const scale = sFit >= cover ? Math.min(sFit, cover * 2.2) : Math.min(cover, sMax);
  const dw = iw * scale;
  const dh = ih * scale;
  const toyH = fh * scale;
  const midX = WIN.x + WIN.w / 2;
  const fitsAbove = toyH <= zone.b - (WIN.y + GAP);
  const targetTop = fitsAbove ? (WIN.y + GAP + zone.b) / 2 - toyH / 2 : Math.max(zone.t, Math.min(WIN.y + GAP, zone.b - toyH));
  let dx = midX - ((fl + fr) / 2) * dw;
  let dy = targetTop - ft * dh;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  if (dw >= WIN.w) {
    const nx = clamp(dx, WIN.x + WIN.w - dw, WIN.x);
    const okX = (x) => (pop ? x + fl * dw >= 14 && x + fr * dw <= SIZE - 14 : x + fl * dw >= zone.l - 1 && x + fr * dw <= zone.r + 1);
    if (okX(nx)) dx = nx;
  }
  if (dh >= WIN.h) {
    const ny = clamp(dy, WIN.y + WIN.h - dh, WIN.y);
    if (ny + ft * dh >= zone.t - 1 && ny + fb * dh <= zone.b + 1) dy = ny;
  }
  return { dx, dy, dw, dh };
}

// The two lines the frame shows for a name with no top line set: a name too
// long for one big line gives its first words to the thin top line.
function autoLines(ctx, title, fonts) {
  return fit(ctx, title, 900, 150, 110, 700, fonts.bold).text !== title ? splitName(title) : ['', title];
}

// The thin top line the frame will draw for this name when no top line is
// set ('' when the name fits on the big line), so the Review page can show it.
export async function autoTopLine(name) {
  const fonts = await loadFrameFonts();
  const c = document.createElement('canvas').getContext('2d');
  return autoLines(c, String(name || '').trim(), fonts)[0];
}

// Where the toy is in a photo nobody marked, as a focus box [l, t, r, b]: the
// photo's outer edge is wall or table, so its colours are the background, and
// the box goes round everything that stands out from them (shadows included,
// so the box errs on the big side and the toy is never cut). When almost
// nothing stands out, the middle 84% is kept, as before.
export function guessFocus(image) {
  const fallback = [0.08, 0.08, 0.92, 0.92];
  try {
    const [w, h] = dims(image);
    if (!w || !h) return fallback;
    const k = 128 / Math.max(w, h);
    const cw = Math.max(16, Math.round(w * k));
    const ch = Math.max(16, Math.round(h * k));
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(image, 0, 0, cw, ch);
    const raw = g.getImageData(0, 0, cw, ch).data;
    // Blur away fine texture (wood grain, carpet) so it is not taken for toy.
    const R = 2;
    const blur = (src, dx, dy) => {
      const out = new Float32Array(cw * ch * 3);
      for (let y = 0; y < ch; y++) {
        for (let x = 0; x < cw; x++) {
          let r = 0, gg = 0, b = 0, n = 0;
          for (let d = -R; d <= R; d++) {
            const xx = x + d * dx, yy = y + d * dy;
            if (xx < 0 || yy < 0 || xx >= cw || yy >= ch) continue;
            const j = (yy * cw + xx) * (src === raw ? 4 : 3);
            r += src[j]; gg += src[j + 1]; b += src[j + 2]; n++;
          }
          const o = (y * cw + x) * 3;
          out[o] = r / n; out[o + 1] = gg / n; out[o + 2] = b / n;
        }
      }
      return out;
    };
    const px = blur(blur(raw, 1, 0), 0, 1);
    const at = (x, y) => (y * cw + x) * 3;
    const ring = Math.max(3, Math.round(Math.min(cw, ch) * 0.05));
    const edge = [];
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        if (x >= ring && x < cw - ring && y >= ring && y < ch - ring) continue;
        const i = at(x, y);
        edge.push([px[i], px[i + 1], px[i + 2]]);
      }
    }
    // A few background colours (wall, table, their shades), by k-means.
    const K = 8;
    let centres = Array.from({ length: K }, (_, j) => edge[Math.floor(((j + 0.5) / K) * edge.length)]);
    let shares = [];
    for (let it = 0; it < 8; it++) {
      const sum = centres.map(() => [0, 0, 0, 0]);
      for (const p of edge) {
        let best = 0;
        let bd = Infinity;
        centres.forEach((q, j) => {
          const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
          if (d < bd) { bd = d; best = j; }
        });
        const s = sum[best];
        s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
      }
      centres = sum.map((s, j) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : centres[j]));
      shares = sum.map((s) => s[3] / edge.length);
    }
    // A toy that touches the photo's edge puts a little of its own colour in
    // the edge too: only colours that cover a fair part of the edge count.
    const bg = centres.filter((_, j) => shares[j] >= 0.08);
    if (bg.length) centres = bg;
    const LIMIT = 40 ** 2;
    const fg = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const i = at(x, y);
        let near = Infinity;
        for (const q of centres) near = Math.min(near, (px[i] - q[0]) ** 2 + (px[i + 1] - q[1]) ** 2 + (px[i + 2] - q[2]) ** 2);
        if (near > LIMIT) fg[y * cw + x] = 1;
      }
    }
    // Keep only pixels inside a solid patch, not thin lines or specks.
    const cols = new Array(cw).fill(0);
    const rows = new Array(ch).fill(0);
    let total = 0;
    for (let y = 1; y < ch - 1; y++) {
      for (let x = 1; x < cw - 1; x++) {
        if (!fg[y * cw + x]) continue;
        let n = 0;
        for (let yy = -1; yy <= 1; yy++) for (let xx = -1; xx <= 1; xx++) n += fg[(y + yy) * cw + x + xx];
        if (n >= 5) { cols[x]++; rows[y]++; total++; }
      }
    }
    if (total < cw * ch * 0.03) return fallback;
    // Ignore what is left of stray bits: trim 0.5% of the toy's pixels each side.
    const span = (counts) => {
      const cut = total * 0.005;
      let acc = 0;
      let lo = 0;
      for (let i = 0; i < counts.length; i++) { acc += counts[i]; if (acc > cut) { lo = i; break; } }
      acc = 0;
      let hi = counts.length - 1;
      for (let i = counts.length - 1; i >= 0; i--) { acc += counts[i]; if (acc > cut) { hi = i; break; } }
      return [lo / counts.length, (hi + 1) / counts.length];
    };
    const pad = 0.05;
    const [l, r] = span(cols);
    const [t, b] = span(rows);
    const box = [Math.max(0, l - pad), Math.max(0, t - pad), Math.min(1, r + pad), Math.min(1, b + pad)];
    return box[2] - box[0] < 0.15 || box[3] - box[1] < 0.15 ? fallback : box;
  } catch {
    return fallback;
  }
}

// scale: 1 makes 1080 x 1080, 2 makes 2160 x 2160 (the "Best quality" download).
// framing: manual zoom and position (see cleanFraming); overrides focus.
export async function renderFrame({ image, name, tagline = null, audience = 'neutral', condition = 'used', look = 'classic', focus = null, cutout = null, plate = null, framing = null, scale = 1 }) {
  const fonts = await loadFrameFonts();
  await loadLogo();
  const style = STYLE[audience] ? audience : 'neutral';
  const isNew = condition === 'new';
  const { bubble, name: nameColor, tagline: tagColor } = STYLE[style];

  const c = document.createElement('canvas');
  c.width = Math.round(SIZE * scale);
  c.height = Math.round(SIZE * scale);
  const ctx = c.getContext('2d');
  ctx.scale(scale, scale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, SIZE, SIZE);

  // Name sizes first: the photo is centred in the space above the name.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  let title = String(name || 'Unnamed toy').trim();
  let sub = String(tagline || '').trim();
  // A long name with no top line set: move its first words up to the thin
  // line. An empty top line ('') means "no top line", so the name stays whole.
  if (tagline == null) [sub, title] = autoLines(ctx, title, fonts);
  const big = fit(ctx, title, 900, 172, 70, 700, fonts.bold);
  const small = sub ? fit(ctx, sub, 760, 104, 52, 300, fonts.thin) : null;
  const nameBase = 1000;
  const tagBase = nameBase - big.size * 0.86;
  const textTop = small ? tagBase - small.size * 0.78 - 26 : nameBase - big.size * 0.78 - 26;

  const [iw, ih] = dims(image);
  const pop = !!cutout;
  const manual = cleanFraming(framing);
  // Without a known toy position, find it, so the whole toy is shown as big
  // as fits above the name, never cut by the words or the window's edges.
  if (!manual && !focus) focus = guessFocus(image);
  let place;
  if (manual) {
    const cover = Math.max(WIN.w / iw, WIN.h / ih);
    const dw = iw * cover * manual.zoom;
    const dh = ih * cover * manual.zoom;
    place = { dx: WIN.x + WIN.w / 2 - manual.cx * dw, dy: WIN.y + WIN.h / 2 - manual.cy * dh, dw, dh };
  } else {
    place = autoPlace({ iw, ih, focus, pop, textTop });
  }
  const { dx, dy, dw, dh } = place;

  ctx.save();
  ctx.beginPath();
  windowPath(ctx, 3);
  ctx.clip();
  const filled = edgeFill(ctx, plate || image, dx, dy, dw, dh, { x: WIN.x - 4, y: WIN.y - 4, w: WIN.w + 8, h: WIN.h + 8 }, { focus, plate: !!plate });
  drawPhoto(ctx, image, dx, dy, dw, dh, filled);
  ctx.restore();
  sharpen(ctx, WIN.x - 4, WIN.y - 4, WIN.w + 8, WIN.h + 8);

  drawFrameBand(ctx, style);
  await drawLogo(ctx, 14, 12, 202, bubble === '#f2d3e3' ? '#e9bcd3' : '#7eb2ca', scale);
  drawBadge(ctx, isNew ? 'New' : 'Used', { family: fonts.bold });

  // Pop-out: the parts of the toy outside the window, drawn over the frame
  // (never over the logo or the badge).
  if (pop) {
    const cut = cutoutCanvas(image, cutout, dw * scale, dh * scale);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, SIZE, SIZE);
    ctx.rect(WIN.x, WIN.y, WIN.w, WIN.h);
    ctx.rect(0, 0, 250, 140);
    ctx.rect(870, 0, 210, 185);
    ctx.clip('evenodd');
    ctx.drawImage(cut, dx, dy, dw, dh);
    ctx.restore();
  }

  drawName(ctx, { big, small, fonts, nameBase, tagBase, look, bubble, nameColor, tagColor });
  return c;
}

// The plain square photo the website shows: no frame, no name. The photo
// fills the square; with a toy position known the toy is kept whole and
// centred, and any gap is filled from the photo's own edge colours. framing
// (manual zoom/position) overrides both.
export function renderPhoto({ image, focus = null, plate = null, size = 1080, framing = null }) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  const [iw, ih] = dims(image);
  const cover = Math.max(size / iw, size / ih);
  const manual = cleanFraming(framing);
  let scale = cover;
  let [fl, ft, fr, fb] = [0, 0, 1, 1];
  let dx;
  let dy;
  if (manual) {
    scale = cover * manual.zoom;
    dx = size / 2 - manual.cx * iw * scale;
    dy = size / 2 - manual.cy * ih * scale;
  } else {
    if (!focus) focus = guessFocus(image);
    if (focus) {
      [fl, ft, fr, fb] = cleanFocus(focus);
      const room = size * 0.92;
      scale = Math.min(cover, room / ((fr - fl) * iw), room / ((fb - ft) * ih));
    }
    dx = size / 2 - ((fl + fr) / 2) * iw * scale;
    dy = size / 2 - ((ft + fb) / 2) * ih * scale;
  }
  const dw = iw * scale;
  const dh = ih * scale;
  if (!manual) {
    // Fill the square where the photo is big enough, keeping the toy whole.
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    if (dw >= size) {
      const nx = clamp(dx, size - dw, 0);
      if (nx + fl * dw >= 0 && nx + fr * dw <= size) dx = nx;
    }
    if (dh >= size) {
      const ny = clamp(dy, size - dh, 0);
      if (ny + ft * dh >= 0 && ny + fb * dh <= size) dy = ny;
    }
  }
  const filled = edgeFill(ctx, plate || image, dx, dy, dw, dh, { x: 0, y: 0, w: size, h: size }, { focus, plate: !!plate });
  drawPhoto(ctx, image, dx, dy, dw, dh, filled);
  sharpen(ctx, 0, 0, size, size);
  return c;
}
