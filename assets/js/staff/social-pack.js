// The social media pack: a cover, then the framed picture of each toy and
// captions to copy, for every toy listed: zips of up to 60 pictures on a
// computer, each picture saved on its own on a phone.
// From the Stock page (a type, a price, ticked toys) and from the Promos page
// (a promo: its name on the cover, its sticker, and its tag and promo price
// on every toy's picture).
import { kwacha, CONDITIONS, effectivePrice, shopLink, pricePackTitle, inPriceRange, promoFace } from '../lib.js';
import { imageUrl, friendlyError } from '../db.js';
import { toast, busy } from './ui.js';
import { framedCanvas } from './photos.js';
import { canvasBlob, loadBitmap, renderFrame } from '../frame.js';
import { prefs } from './prefs.js';
import { makeZip } from '../unzip.js';
import { promoLook, promoOff, stickerCanvas, drawCornerTag, hasNumber } from '../promo-stickers.js';

// The framed pictures (the ones with the brand frame and name) are for
// Facebook, Instagram, WhatsApp status and so on; the website shows the
// plain photos. One zip: 001-name.jpg... plus captions.txt to copy from.
// Every toy listed goes in the pack, however many. A zip is built in the
// browser's memory, so on a computer the pictures come in zips of up to
// PART_SIZE (part 1 of 3, part 2 of 3…), each saved as soon as it is full;
// on a phone each picture is saved the moment it is made. Nothing is left
// out. (His word, 29 Dec 2026: export everything at once.)
const PART_SIZE = 60;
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
  const picks = ready;
  const phone = window.matchMedia('(pointer: coarse)').matches;
  const parts = Math.max(1, Math.ceil(picks.length / PART_SIZE));
  busy(button, true, 'Making pack…');
  try {
    let files = [];
    let captions = [];
    const allCaptions = [];
    let part = 1;
    const zipName = () => `${promo ? 'promo-pack' : 'social-media-pack'}-${title ? `${slugOf(title)}-` : ''}${new Date().toISOString().slice(0, 10)}${parts > 1 ? `-part-${part}-of-${parts}` : ''}.zip`;
    // A picture is ready: on a phone save it now; on a computer add it to
    // this part's zip, and save the zip once it is full.
    const add = async (file, caption) => {
      allCaptions.push(caption);
      if (phone) {
        saveBlob(file.name, new Blob([file.data], { type: 'image/jpeg' }));
        await new Promise((r) => setTimeout(r, 350));
        return;
      }
      files.push(file);
      captions.push(caption);
    };
    const flush = () => {
      if (phone || !files.length) return;
      files.push({ name: 'captions.txt', data: captions.join('\n\n') + '\n' });
      saveBlob(zipName(), makeZip(files));
      files = [];
      captions = [];
      part += 1;
    };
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
      const coverFile = { name: `000-cover${title ? `-${slugOf(title)}` : ''}.jpg`, data: cover.data };
      const cat = !promo && title && title === packTitle(ready, category) ? title : '';
      const budget = range && range.max !== Infinity ? range.max : 0;
      const link = shopLink(new URL('../', location.href).href, { filter: { category: cat, budget } });
      await add(coverFile, [`000. Cover${title ? `: ${title}` : ''}`,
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
      busy(button, true, `Making pack… ${i + 1}/${picks.length}${parts > 1 && !phone ? ` (part ${part} of ${parts})` : ''}`);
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
      const link = new URL(`../#${encodeURIComponent(t.code)}`, location.href).href;
      await add({ name: `${num}-${slugOf(t.name) || 'toy'}.jpg`, data }, [`${num}. ${t.name}${t.tagline ? ` (${t.tagline})` : ''}`,
        promo && effectivePrice(t) < t.price
          ? `${promo.label}: ${promoOff(t)} off. Now ${kwacha(effectivePrice(t))}, was ${kwacha(t.price)} · ${CONDITIONS[t.condition]}${t.age_range ? ` · ${t.age_range} yrs` : ''}`
          : `${kwacha(effectivePrice(t))} · ${CONDITIONS[t.condition]}${t.age_range ? ` · ${t.age_range} yrs` : ''}`,
        t.description || '', `Order: ${link}`].filter(Boolean).join('\n'));
      if (files.filter((f) => !f.name.startsWith('000-')).length >= PART_SIZE) flush();
    }
    flush();
    // On a phone the captions for every picture go on the clipboard and in
    // one captions.txt.
    if (phone) {
      const text = allCaptions.join('\n\n') + '\n';
      saveBlob('captions.txt', new Blob([text], { type: 'text/plain' }));
      try { await navigator.clipboard.writeText(text); } catch { /* not allowed: captions.txt is saved too */ }
      toast(`${picks.length} toy pictures saved. Captions copied.`);
      return;
    }
    toast(parts > 1 ? `All ${picks.length} toy pictures are ready, in ${parts} zips.` : `${picks.length} pictures ready to post`);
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

// A toy's picture for a promo pack: the framed picture with the promo's
// sticker (with the toy's own saving) where the logo usually sits. Prices go
// in the captions, not on the picture. Made fresh from the original photo, or
// from the website's plain photo when there is no original.
// (His word, 29 Dec 2026: the promo tag, sticker and name, in place of the
// logo at about its size; no price on the picture.)
export async function promoPicture(t, look, label, best) {
  const scale = best ? 2 : 1;
  let canvas = null;
  if (t.raw_path) {
    try { canvas = await framedCanvas(t, scale, { logo: false }); } catch { canvas = null; }
  }
  if (!canvas && t.photo_path) {
    const res = await fetch(imageUrl(t.photo_path));
    if (res.ok) {
      const image = await loadBitmap(await res.blob());
      canvas = await renderFrame({ image, name: t.name, tagline: t.tagline, audience: t.audience, condition: t.condition, scale, logo: false });
    }
  }
  let k = scale;
  if (!canvas) {
    // Last resort: the saved social picture, with the sticker over its logo.
    const res = await fetch(imageUrl(t.image_path));
    if (!res.ok) throw new Error(`The picture of ${t.name} could not be downloaded.`);
    const img = await loadBitmap(await res.blob());
    canvas = document.createElement('canvas');
    canvas.width = img.width; canvas.height = img.height;
    canvas.getContext('2d').drawImage(img, 0, 0);
    k = img.width / 1080;
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  // The frame's canvas comes back already scaled (renderFrame draws the 1080
  // layout at 2x for Best quality), so start from a clean scale; otherwise
  // the tag is drawn twice too big (the 29 Dec bug).
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.scale(k, k);
  await drawCornerTag(ctx, { look, label, value: promoOff(t), face: promoFace(t) });
  ctx.restore();
  const blob = await canvasBlob(canvas, best ? 0.95 : 0.92);
  canvas.width = canvas.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}
