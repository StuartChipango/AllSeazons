// The cover picture that leads every social media pack: the pack's type
// (Learning Toys, Cars & Vehicles…) as the headline, how many toys and the
// from-price, and the pricier toys of the pack in white photo cards on the
// shop window stage. Built from the post maker's own pieces (render.js), so
// it matches the posts made there: master pink or blue, the mascot pattern
// in two corners, the logo untouched, Fredoka and the brand script.

import { loadStudioAssets, renderPage } from './render.js';
import { loadBitmap } from '../frame.js';
import { effectivePrice, kwacha } from '../lib.js';

const INK = '#231f20';
let n = 0;
const uid = () => `c${(n++).toString(36)}`;

// A short, honest line under the headline for each toy type.
export const COVER_LINES = {
  'Learning Toys': 'Play that teaches.',
  'Baby & Toddler': 'First toys for little hands.',
  'Cars & Vehicles': 'Ready, set, vroom!',
  'Dolls & Accessories': 'Dress up and play pretend.',
  'Action Figures': 'Heroes for every adventure.',
  'Soft Toys': 'Soft friends to hug.',
  'Pretend Play': 'Little chefs, doctors and builders.',
  'Outdoor & Sports': 'Get them up and moving.',
  'Puzzles & Games': 'Family game night, sorted.',
  'Building & Blocks': 'Build, stack, imagine.',
  Books: 'Stories to share at bedtime.',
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

// toys: [{ src, price }] priciest first (src is a key in the images map).
// count: how many toys are in the pack's type; from: the lowest price, as text.
export function coverPage({ title, line, count, from, toys = [], theme, site = 'allseazons.shop', wa = '0762 750 240' }) {
  const th = theme || coverTheme(title);
  const [l1, l2] = headlineLines(title);
  const cards = toys.slice(0, 4);
  const spots = SPOTS[cards.length] || [];
  const left = 66;
  // Small cards first, so the big one sits in front.
  const order = spots.map((p, i) => ({ p, toy: cards[i] })).reverse();
  const layers = [
    { id: uid(), kind: 'deco', type: 'pattern', x: 0, y: 0, s: 1 },
    { id: uid(), kind: 'deco', type: 'spot', x: 0, y: 0, s: 1, cx: 740, cy: 560, r: 560 },
    { id: uid(), kind: 'deco', type: 'stage', x: 0, y: 0, s: 1, top: 925, rise: 130 },
    ...order.flatMap(({ p: [x, y, size, tilt, tx, ty], toy }) => [
      { id: uid(), kind: 'photo', s: 1, zoom: 1, px: 0, py: 0, radius: Math.round(size * 0.11), src: toy.src, x, y, w: size, h: size, tilt },
      toy.price ? text({ text: toy.price, x: x + size * tx, y: y + size * ty - 4 * Math.sign(ty), size: size > 300 ? 46 : 38, tilt: tilt * 0.6,
        color: INK, box: { fill: '#f9bb16', pad: 14 } }) : null,
    ]),
    count ? text({ text: `${count} toy${count === 1 ? '' : 's'} in the shop`, x: left, y: 96, anchor: 'left', align: 'left', size: 34, maxW: 520,
      color: INK, box: { fill: '#ffffff', radius: 18, pad: 16 } }) : null,
    { id: uid(), kind: 'sticker', s: 1, src: 'logo', x: 930, y: 96, h: 104 },
    text({ text: l1, x: left, y: 228, anchor: 'left', align: 'left', size: 104, maxW: 560, maxLines: 1, color: INK }),
    l2 ? text({ text: l2, x: left, y: 340, anchor: 'left', align: 'left', size: 104, maxW: 560, maxLines: 1, color: '#ffffff', style: 'sticker', glow: INK, outline: INK }) : null,
    text({ text: line || COVER_LINES[title] || DEFAULT_LINE, x: left, y: l2 ? 446 : 340, anchor: 'left', align: 'left', size: 40, font: 'soft', maxW: 400, color: INK, lh: 1.2 }),
    from ? { id: uid(), kind: 'badge', s: 1, shape: 'burst', x: 200, y: 640, r: 122, big: from, over: 'from', small: '', fill: '#f9bb16', color: INK, tilt: -0.1 } : null,
    text({ text: site, x: 540, y: 990, size: 60, maxW: 980, color: INK }),
    text({ text: `WhatsApp ${wa}  ·  Delivery across Zambia`, x: 540, y: 1045, size: 28, font: 'soft', maxW: 980, color: '#4a4356' }),
  ].filter(Boolean);
  return { theme: th, layers };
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
  const base = await loadStudioAssets();
  const images = new Map(base);
  const cards = [];
  for (const [i, t] of toys.slice(0, 4).entries()) {
    try {
      const res = await fetch(t.url);
      if (!res.ok) continue;
      images.set(`cover${i}`, await loadBitmap(await res.blob()));
      cards.push({ src: `cover${i}`, price: t.price });
    } catch { /* a missing photo just leaves that card out */ }
  }
  const canvas = renderPage(coverPage({ ...opts, toys: cards }), images, px);
  const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not make the cover.'))), 'image/jpeg', 0.93));
  canvas.width = canvas.height = 0;
  return blob;
}
