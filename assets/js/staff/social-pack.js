// The social media pack: a cover, then the framed picture of each toy and
// captions to copy, in one zip (on a phone, each picture saved on its own).
// From the Stock page (a type, a price, ticked toys) and from the Promos page
// (a promo: its name on the cover, its sticker, and its tag and promo price
// on every toy's picture).
import { kwacha, CONDITIONS, effectivePrice, shopLink, pricePackTitle, inPriceRange, promoFace } from '../lib.js';
import { imageUrl, friendlyError } from '../db.js';
import { toast, confirmBox, busy } from './ui.js';
import { framedCanvas } from './photos.js';
import { canvasBlob, loadBitmap } from '../frame.js';
import { prefs } from './prefs.js';
import { makeZip } from '../unzip.js';
import { promoLook, promoOff, stickerCanvas, drawPromoTag, hasNumber } from '../promo-stickers.js';

// The framed pictures (the ones with the brand frame and name) are for
// Facebook, Instagram, WhatsApp status and so on; the website shows the
// plain photos. One zip: 001-name.jpg... plus captions.txt to copy from.
const PACK_MAX = 60;
const slugOf = (words) => String(words || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
function saveBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// What the pack is about: the type picked in the filter, or the one type all
// the toys share, or none (a mix).
function packTitle(list, category) {
  if (category) return category;
  const types = new Set(list.map((t) => t.category).filter(Boolean));
  return types.size === 1 && list.every((t) => t.category) ? [...types][0] : '';
}

// The cover leads every pack: the type as the headline, how many of its toys
// are in the shop and the lowest price, and the four priciest in photo cards.
async function packCover(list, title, line, fromTop, promo = null) {
  const { makeCover, coverFacts } = await import('../studio/cover.js');
  const facts = coverFacts(list, title, (t) => imageUrl(t.photo_path || t.image_path), { was: Boolean(promo) });
  if (line) facts.line = line;
  if (fromTop) facts.fromTop = fromTop;
  if (promo) {
    const look = promoLook(promo);
    if (look.sticker !== 'none' && look.sticker !== 'christmas') {
      facts.sticker = await stickerCanvas(look.sticker, hasNumber(look.sticker) ? commonOff(list) : '', 600);
    }
  }
  const blob = await makeCover(facts);
  return { data: new Uint8Array(await blob.arrayBuffer()), count: facts.count, low: facts.low };
}

export async function socialPack(list, button, { category = '', range = null, promo = null } = {}) {
  const ready = list.filter((t) => t.image_path);
  if (!ready.length) return toast('None of these toys has a picture yet.', true);
  if (ready.length > PACK_MAX && !(await confirmBox(`That is ${ready.length} toys. Download the first ${PACK_MAX}? Use the filters or tick toys to choose. The cover counts all ${ready.length}.`))) return;
  const picks = ready.slice(0, PACK_MAX);
  busy(button, true, 'Making pack…');
  try {
    const files = [];
    const captions = [];
    // A price filter names the pack (Toys up to K100), or adds a line under
    // the type (Learning Toys: Up to K100, while they last).
    const named = promo ? { title: promo.label, line: promoLine(ready) }
      : pricePackTitle(range && ready.every((t) => inPriceRange(t, range)) ? range : null, packTitle(ready, category));
    const title = named.title;
    const look = promo ? promoLook(promo) : null;
    // The cover first. If it can't be made (no connection to a photo), the
    // pack still comes, without it.
    busy(button, true, 'Making the cover…');
    try {
      const cover = await packCover(ready, title, named.line, named.fromTop, promo);
      files.push({ name: `000-cover${title ? `-${slugOf(title)}` : ''}.jpg`, data: cover.data });
      const cat = !promo && title && title === packTitle(ready, category) ? title : '';
      const budget = range && range.max !== Infinity ? range.max : 0;
      const link = shopLink(new URL('../', location.href).href, { filter: { category: cat, budget } });
      captions.push([`000. Cover${title ? `: ${title}` : ''}`,
        promo ? `${title} at All Seazons Play: ${named.line}${cover.low ? ` From ${kwacha(cover.low)}.` : ''}`
          : `${title || 'Our toys'} at All Seazons Play${cover.low ? `, from ${kwacha(cover.low)}` : ''}.`,
        'Delivery across Zambia at your cost. Order on WhatsApp 0762 750 240.',
        `See them all: ${link}`].join('\n'));
    } catch (e) {
      console.warn('cover', e);
      toast('The cover could not be made this time. The toy pictures still come.', true);
    }
    // Best quality: each picture is drawn fresh from the original photo at
    // 2160 x 2160 (frame, badge and name drawn sharp at that size). Toys with
    // no original kept fall back to the saved 1080 picture.
    const best = prefs().pack !== 'standard';
    for (const [i, t] of picks.entries()) {
      busy(button, true, `Making pack… ${i + 1}/${picks.length}`);
      let data = null;
      if (promo) {
        data = await promoPicture(t, look, promo.label, best);
      } else if (best && t.raw_path) {
        try { data = new Uint8Array(await (await framedBlob(t, 2)).arrayBuffer()); } catch { data = null; }
      }
      if (!data) {
        const res = await fetch(imageUrl(t.image_path));
        if (!res.ok) throw new Error(`The picture of ${t.name} could not be downloaded.`);
        data = new Uint8Array(await res.arrayBuffer());
      }
      const num = String(i + 1).padStart(3, '0');
      files.push({ name: `${num}-${slugOf(t.name) || 'toy'}.jpg`, data });
      const link = new URL(`../#${encodeURIComponent(t.code)}`, location.href).href;
      captions.push([`${num}. ${t.name}${t.tagline ? ` (${t.tagline})` : ''}`,
        `${kwacha(effectivePrice(t))}${promo && effectivePrice(t) < t.price ? ` (was ${kwacha(t.price)}, ${promo.label})` : ''} · ${CONDITIONS[t.condition]}${t.age_range ? ` · ${t.age_range} yrs` : ''}`,
        t.description || '', `Order: ${link}`].filter(Boolean).join('\n'));
    }
    const text = captions.join('\n\n') + '\n';
    // On a phone a zip is hard to open: save each picture on its own, so it
    // lands in the gallery ready to post, and put the captions on the clipboard.
    if (window.matchMedia('(pointer: coarse)').matches) {
      for (const f of files) {
        saveBlob(f.name, new Blob([f.data], { type: 'image/jpeg' }));
        await new Promise((r) => setTimeout(r, 350));
      }
      saveBlob('captions.txt', new Blob([text], { type: 'text/plain' }));
      try { await navigator.clipboard.writeText(text); } catch { /* not allowed: captions.txt is saved too */ }
      toast(`${files.length} pictures saved. Captions copied.`);
      return;
    }
    files.push({ name: 'captions.txt', data: text });
    saveBlob(`${promo ? 'promo-pack' : 'social-media-pack'}-${title ? `${slugOf(title)}-` : ''}${new Date().toISOString().slice(0, 10)}.zip`, makeZip(files));
    toast(`${files.length - 1} pictures ready to post`);
  } catch (e) {
    toast(friendlyError(e), true);
  } finally {
    busy(button, false);
  }
}


async function framedBlob(t, scale) {
  const c = await framedCanvas(t, scale);
  const b = await canvasBlob(c, scale > 1 ? 0.95 : 0.92);
  c.width = c.height = 0;
  return b;
}

// The line under a promo pack's name: the biggest real saving.
function promoLine(list) {
  const pcts = list.filter((t) => effectivePrice(t) < t.price).map((t) => ((t.price - effectivePrice(t)) / t.price) * 100);
  if (!pcts.length) return 'While they last.';
  const top = Math.floor(Math.max(...pcts));
  const low = Math.floor(Math.min(...pcts));
  return top === low ? `${top}% off, while they last.` : `Up to ${top}% off, while they last.`;
}

// The saving most toys in a promo share ("25%"), for a sticker on the cover.
function commonOff(list) {
  const counts = new Map();
  for (const t of list) {
    const v = promoOff(t);
    if (v) counts.set(v, (counts.get(v) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}

// A toy's picture for a promo pack: the framed picture with the promo's tag
// (sticker and name in its colour) under the logo, and the promo price, with
// the old one, in the gold blob on the right, as the website shows it.
async function promoPicture(t, look, label, best) {
  let canvas = null;
  let scale = best ? 2 : 1;
  if (t.raw_path) {
    try { canvas = await framedCanvas(t, scale); } catch { canvas = null; }
  }
  if (!canvas) {
    const res = await fetch(imageUrl(t.image_path));
    if (!res.ok) throw new Error(`The picture of ${t.name} could not be downloaded.`);
    const img = await loadBitmap(await res.blob());
    scale = (img.width || 1080) / 1080;
    canvas = document.createElement('canvas');
    canvas.width = img.width; canvas.height = img.height;
    canvas.getContext('2d').drawImage(img, 0, 0);
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(scale, scale);
  await drawPromoTag(ctx, { look, label, value: promoOff(t), face: promoFace(t), x: 128, y: 150, k: 1.45 });
  const p = effectivePrice(t);
  if (p < t.price) {
    const { blobTag } = await import('../studio/cover.js');
    blobTag(ctx, { x: 922, y: 690, k: 1.4, tilt: -0.08, top: `was ${kwacha(t.price)}`, words: kwacha(p) });
  }
  ctx.restore();
  const blob = await canvasBlob(canvas, best ? 0.95 : 0.92);
  canvas.width = canvas.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}
