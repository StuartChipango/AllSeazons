// Turning a phone photo into the plain website photo and the framed social
// media picture, automatically.
import { supabase, imageUrl } from '../db.js';
import { loadBitmap, toJpeg, canvasBlob, blobToBase64, renderFrame, renderPhoto, mirrored, touchUp, shrinkTo, sharpness, BLUR_LIMIT } from '../frame.js';

// The original photo is kept at up to 2560 px on its longest side (sharp
// enough for the 2160 px social pictures, about 1 MB). Naming always works
// from a small 512 px copy, so a bigger original never slows it down.
const RAW_MAX = 2560;
const RAW_QUALITY = 0.92;
import { nameFromFile } from '../lib.js';
import { packVector } from './toy-vectors.js';

// Recently used original photos, so redrawing a frame doesn't download them
// again. Only the last few are kept: big photos fill a phone's memory fast.
const bitmaps = new Map();
const KEEP = 6;
function remember(id, src) {
  bitmaps.delete(id);
  bitmaps.set(id, src);
  while (bitmaps.size > KEEP) bitmaps.delete(bitmaps.keys().next().value);
}

async function functionError(error) {
  try {
    const body = await error.context?.json();
    if (body?.error) return body.error;
  } catch { /* not JSON */ }
  const status = error.context?.status;
  return status ? `the AI service answered ${status}` : error.message || 'The AI labeller did not answer.';
}

// How toys get named: 'device' (free, recognised in this browser) or
// 'online' (the label-toy function with a Gemini or Anthropic key).
export function namingMode() {
  try { return localStorage.getItem('naming') === 'online' ? 'online' : 'device'; } catch { return 'device'; }
}
export function setNamingMode(mode) {
  try { localStorage.setItem('naming', mode); } catch { /* blocked: stays on device */ }
}

// vector: the photo's numbers, when the upload page already worked them out.
export async function nameToy(image, onStep = () => {}, vector = null) {
  if (namingMode() === 'online') return askAI(image);
  const { recogniseToy } = await import('./recognise.js');
  return recogniseToy(await toJpeg(image, 512, 0.85), onStep, vector);
}

export async function askAI(image) {
  const small = await toJpeg(image, 1024, 0.8);
  const body = { image: await blobToBase64(small), media_type: 'image/jpeg' };
  // The free AI allows only a few photos a minute and is sometimes busy:
  // wait and try again.
  for (let attempt = 0; ; attempt++) {
    const { data, error } = await supabase.functions.invoke('label-toy', { body });
    if (!error) return data.labels;
    const status = error.context?.status;
    if ([429, 500, 502, 503, 504, 546].includes(status) && attempt < 4) {
      await new Promise((r) => setTimeout(r, status === 429 ? 15000 : 6000 * (attempt + 1)));
      continue;
    }
    throw new Error(await functionError(error));
  }
}

// src: { image, cutout, plate } (cutout and plate come with Claude packs).
async function uploadFramed(toyId, src, fields) {
  const canvas = await renderFrame({ ...src, name: fields.name, tagline: fields.tagline, audience: fields.audience,
    condition: fields.condition, focus: fields.focus, framing: fields.framing });
  return uploadCanvas(`${toyId}/${Date.now()}.jpg`, canvas);
}

// The social media picture made fresh from the original photo, for
// downloading: scale 2 = 2160 x 2160 ("Best quality"), 1 = 1080 x 1080.
export async function framedBlob(toy, scale = 2) {
  const canvas = await framedCanvas(toy, scale);
  const blob = await canvasBlob(canvas, scale > 1 ? 0.95 : 0.92);
  canvas.width = canvas.height = 0; // let the phone free the memory now
  return blob;
}
// The same picture as a canvas, for drawing more on it (the promo tag).
// logo: false leaves the logo off (the promo pack puts the promo's sticker there).
export async function framedCanvas(toy, scale = 2, { logo = true } = {}) {
  const src = await sourceImage(toy, { keep: false });
  return renderFrame({ ...src, name: toy.name, tagline: toy.tagline, audience: toy.audience,
    condition: toy.condition, focus: toy.focus, framing: toy.framing, scale, logo });
}

async function uploadCanvas(path, canvas) {
  const blob = await canvasBlob(canvas, 0.92);
  const { error } = await supabase.storage.from('toys').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (error) throw error;
  return path;
}

// The website's plain photo (no frame), made once per photo, plus a small
// copy for the shop's toy cards. Returns { photo_path, thumb_path }.
// Shop cards are about 175 px wide; 480 px stays sharp on most phones and is
// about half the bytes of the old 640 px copy (first screen loads sooner).
const THUMB = 480;
function shrink(canvas, size = THUMB) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, size, size);
  return c;
}
async function uploadThumb(toyId, canvas) {
  const blob = await canvasBlob(shrink(canvas), 0.8);
  const path = `${toyId}/thumb-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from('toys').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (error) throw error;
  return path;
}
async function uploadPlain(toyId, src, focus, framing = null) {
  const canvas = renderPhoto({ ...src, focus, framing });
  const [photo_path, thumb_path] = await Promise.all([
    uploadCanvas(`${toyId}/photo-${Date.now()}.jpg`, canvas),
    uploadThumb(toyId, canvas),
  ]);
  return { photo_path, thumb_path };
}

// Toys from before thumbnails existed: make one from the plain photo.
export async function makeThumb(toy) {
  const res = await fetch(imageUrl(toy.photo_path));
  if (!res.ok) throw new Error(`photo ${res.status}`);
  const img = await loadBitmap(await res.blob());
  const c = document.createElement('canvas');
  const side = Math.min(img.width, img.height);
  c.width = c.height = side;
  c.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, side, side);
  const thumb_path = await uploadThumb(toy.id, c);
  const { error } = await saveToy(toy.id, { thumb_path });
  if (error) throw error;
  return thumb_path;
}

// Saves changes to a toy. Until the latest database file is run, some newer
// columns (like thumb_path) do not exist yet: leave those out and save the rest.
export async function saveToy(id, changes) {
  let rest = { ...changes };
  for (let i = 0; i < 4; i++) {
    const res = await supabase.from('toys').update(rest).eq('id', id).select().single();
    const missing = /Could not find the '([^']+)' column|column [^ ]*\.?"?([a-z_]+)"? of relation|column "?([a-z_]+)"? does not exist/i.exec(res.error?.message || '');
    const col = missing && (missing[1] || missing[2] || missing[3]);
    if (!col || !(col in rest)) return res;
    delete rest[col];
  }
  return supabase.from('toys').update(rest).eq('id', id).select().single();
}

// One new photo -> one toy waiting on the Review page.
// options: price, box_id, audience/condition ('' = let the AI decide),
// labels (from a Claude pack: used instead of asking the AI), cutout and plate
// (from a Claude pack: the toy cut out, and the photo with the toy painted
// out, so the frame can fill the window and let the toy pop out).
const cutPath = (id) => `${id}-cut.png`;
const platePath = (id) => `${id}-plate.jpg`;
export async function addToyFromPhoto(file, options, onStep = () => {}) {
  onStep('Preparing photo');
  const full = await loadBitmap(file);
  // "Touch up" (off unless switched on): gentle brightness and colour fix.
  // Either way the app works from a 2560 px copy, not the huge camera file.
  const image = options.touchUp ? touchUp(full, RAW_MAX) : shrinkTo(full, RAW_MAX);
  const raw = await toJpeg(image, RAW_MAX, RAW_QUALITY);

  // The upload queue picks the toy's id up front, so trying a photo again
  // carries on with the same toy instead of making a second one.
  const row = { status: 'review', price: options.labels?.price || options.price, box_id: options.box_id || null, name: 'New toy' };
  let toy;
  if (options.toyId) {
    const found = await supabase.from('toys').select().eq('id', options.toyId).maybeSingle();
    if (found.error) throw found.error;
    toy = found.data;
    // An earlier try already finished it.
    if (toy?.image_path) return { toy, aiError: '' };
    if (!toy) {
      const made = await supabase.from('toys').insert({ id: options.toyId, ...row }).select().single();
      if (made.error) throw made.error;
      toy = made.data;
    }
  } else {
    const made = await supabase.from('toys').insert(row).select().single();
    if (made.error) throw made.error;
    toy = made.data;
  }

  let rawSaved = !!toy.raw_path;
  try {
    const rawPath = `${toy.id}.jpg`;
    if (!rawSaved) {
      onStep('Uploading photo');
      const up = await supabase.storage.from('raw').upload(rawPath, raw, { contentType: 'image/jpeg', upsert: true });
      if (up.error) throw up.error;
      // The photo is safe online now: if anything after this fails, the
      // next try (or Review) starts from it instead of losing it.
      if (options.toyId) {
        const { error: rawError } = await supabase.from('toys').update({ raw_path: rawPath }).eq('id', toy.id);
        if (!rawError) rawSaved = true;
      }
    }
    const src = { image, cutout: null, plate: null };
    if (options.cutout && options.plate) {
      const [a, b] = await Promise.all([
        supabase.storage.from('raw').upload(cutPath(toy.id), options.cutout, { contentType: 'image/png', upsert: true }),
        supabase.storage.from('raw').upload(platePath(toy.id), options.plate, { contentType: 'image/jpeg', upsert: true }),
      ]);
      if (a.error || b.error) throw a.error || b.error;
      [src.cutout, src.plate] = await Promise.all([loadBitmap(options.cutout), loadBitmap(options.plate)]);
    }

    // Labels from a Claude pack come with the photo; otherwise recognise it.
    let labels = options.labels || null;
    let aiError = '';
    if (!labels) {
      onStep('Naming the toy');
      try {
        // The naming model can be slow to load on a weak connection: after
        // two minutes the toy goes to Review unnamed instead of waiting.
        let t;
        labels = await Promise.race([
          nameToy(image, onStep, options.vector),
          new Promise((_, reject) => { t = setTimeout(() => reject(new Error('naming took too long')), 120000); }),
        ]).finally(() => clearTimeout(t));
      } catch (e) {
        aiError = e.message;
      }
    }

    // A shaky or out-of-focus photo is flagged on the Review page.
    let blurry = false;
    try { blurry = sharpness(image) < BLUR_LIMIT; } catch { /* cannot tell */ }
    const fields = {
      name: (options.labels && labels.name) || nameFromFile(file.name) || labels?.name || 'Unnamed toy',
      tagline: labels?.tagline || null,
      focus: labels?.focus || null,
      audience: options.audience || labels?.audience || 'neutral',
      condition: options.condition || labels?.condition || 'used',
      category: labels?.category || null,
      age_range: labels?.age_range || null,
      brand: labels?.brand || null,
      description: labels?.description || null,
    };

    onStep('Adding the frame');
    const [imagePath, plain] = await Promise.all([uploadFramed(toy.id, src, fields), uploadPlain(toy.id, src, fields.focus)]);
    const { data: saved, error: saveError } = await saveToy(toy.id, {
      ...fields,
      raw_path: rawPath,
      has_cutout: !!src.cutout,
      image_path: imagePath,
      ...plain,
      // file: which phone photo it came from (to spot it being uploaded twice);
      // vec: the photo's fingerprint (to spot the same toy in a new photo).
      ai_labels: { ...(labels || { error: aiError }), blurry, file: options.file || undefined,
        vec: options.vector ? packVector(options.vector) : undefined },
      needs_attention: !labels || labels.confidence === 'low',
    });
    if (saveError) throw saveError;
    remember(toy.id, src);
    return { toy: saved, aiError };
  } catch (e) {
    // Don't leave a half-made toy behind, unless the queue will try it
    // again from the photo that is already online.
    if (!(options.toyId && rawSaved)) await supabase.from('toys').delete().eq('id', toy.id);
    throw e;
  }
}

export async function sourceImage(toy, { keep = true } = {}) {
  if (bitmaps.has(toy.id)) return bitmaps.get(toy.id);
  if (!toy.raw_path) throw new Error('This toy has no original photo. Use "Replace photo" to add one.');
  const get = async (path) => {
    const { data, error } = await supabase.storage.from('raw').download(path);
    if (error) throw error;
    return loadBitmap(data);
  };
  const src = { image: await get(toy.raw_path), cutout: null, plate: null };
  if (toy.has_cutout) {
    try {
      [src.cutout, src.plate] = await Promise.all([get(cutPath(toy.id)), get(platePath(toy.id))]);
    } catch {
      src.cutout = src.plate = null;
    }
  }
  if (keep) remember(toy.id, src);
  return src;
}

// Redraw the frame after the name, group or condition changed.
export async function reframe(toy, changes) {
  const fields = { name: toy.name, tagline: toy.tagline, audience: toy.audience, condition: toy.condition, focus: toy.focus, framing: toy.framing ?? null, ...changes };
  const src = await sourceImage(toy);
  const imagePath = await uploadFramed(toy.id, src, fields);
  // Toys from before the website used plain photos get theirs now.
  if (!toy.photo_path && !changes.photo_path) changes = { ...changes, ...(await uploadPlain(toy.id, src, fields.focus, fields.framing)) };
  const { data, error } = await saveToy(toy.id, { ...changes, image_path: imagePath });
  if (error) throw error;
  if (toy.image_path && toy.image_path !== imagePath) {
    supabase.storage.from('toys').remove([toy.image_path]).catch(() => {});
  }
  return data;
}

// Redo the website photo and the social picture with the automatic fit, after
// the fit itself was improved. changes are saved with them.
export async function refit(toy, changes = {}) {
  const src = await sourceImage(toy);
  const plain = await uploadPlain(toy.id, src, toy.focus, toy.framing ?? null);
  const saved = await reframe(toy, { ...changes, ...plain });
  const old = [toy.photo_path, toy.thumb_path].filter(Boolean);
  if (old.length) supabase.storage.from('toys').remove(old).catch(() => {});
  return saved;
}

// The owner's own zoom and position from the "Adjust photo" screen (null =
// back to automatic). Redoes the social picture and the website photo.
// Returns the saved toy; remembered is false until the database update with
// the framing column has been run (the pictures are still updated).
export async function setFraming(toy, framing) {
  const src = await sourceImage(toy);
  const plain = await uploadPlain(toy.id, src, toy.focus, framing);
  const saved = await reframe({ ...toy, framing }, { framing, ...plain });
  const old = [toy.photo_path, toy.thumb_path].filter(Boolean);
  if (old.length) supabase.storage.from('toys').remove(old).catch(() => {});
  return { toy: { ...saved, framing }, remembered: !!saved && 'framing' in saved };
}

// More photos (made smaller) and videos of a toy, kept in toys.media as
// [{ path, type: 'image' | 'video' }]. The first photo stays the main one.
const VIDEO_MAX = 50 * 1024 * 1024;
// key (from the upload queue) gives the file a fixed name, so trying again
// replaces it instead of adding the same photo twice.
export async function addMedia(toy, files, key = null) {
  const added = [];
  for (const file of files) {
    const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|webm|3gp)$/i.test(file.name);
    if (isVideo && file.size > VIDEO_MAX) throw new Error(`${file.name} is over 50 MB. Record a shorter video or send it smaller.`);
    const blob = isVideo ? file : await toJpeg(await loadBitmap(file), 1600, 0.86);
    const ext = isVideo ? (file.name.split('.').pop() || 'mp4').toLowerCase() : 'jpg';
    const path = key ? `${toy.id}/media-${key}-${added.length}.${ext}` : `${toy.id}/media-${Date.now()}-${added.length}.${ext}`;
    const { error } = await supabase.storage.from('toys').upload(path, blob, {
      contentType: isVideo ? file.type || 'video/mp4' : 'image/jpeg', cacheControl: '31536000', upsert: !!key,
    });
    if (error) throw error;
    added.push({ path, type: isVideo ? 'video' : 'image' });
  }
  const have = new Set((toy.media || []).map((m) => m.path));
  return saveMedia(toy, [...(toy.media || []), ...added.filter((m) => !have.has(m.path))]);
}

export async function removeMedia(toy, path) {
  const saved = await saveMedia(toy, (toy.media || []).filter((m) => m.path !== path));
  supabase.storage.from('toys').remove([path]).catch(() => {});
  return saved;
}

async function saveMedia(toy, media) {
  const { data, error } = await supabase.from('toys').update({ media }).eq('id', toy.id).select().single();
  if (error) throw error;
  return data;
}

// Ask the AI again for a toy it could not name (keeps price and stock).
export async function relabel(toy) {
  const src = await sourceImage(toy);
  const labels = await nameToy(src.image);
  return reframe(toy, {
    name: labels.name, tagline: labels.tagline || null, audience: labels.audience, condition: labels.condition,
    category: labels.category, age_range: labels.age_range, brand: labels.brand || null,
    description: labels.description, ai_labels: { ...labels, file: toy.ai_labels?.file, vec: toy.ai_labels?.vec, not_duplicate: toy.ai_labels?.not_duplicate }, needs_attention: labels.confidence === 'low',
    ...(toy.has_cutout ? {} : { focus: labels.focus || null }),
  });
}

// A new photo for an existing toy (keeps its name and details).
export async function replacePhoto(toy, file, { relabel = false } = {}) {
  const image = shrinkTo(await loadBitmap(file), RAW_MAX);
  const raw = await toJpeg(image, RAW_MAX, RAW_QUALITY);
  const rawPath = `${toy.id}.jpg`;
  const up = await supabase.storage.from('raw').upload(rawPath, raw, { contentType: 'image/jpeg', upsert: true });
  if (up.error) throw up.error;
  // A new photo: the old cutout and toy position no longer match it.
  remember(toy.id, { image, cutout: null, plate: null });
  let blurry = false;
  try { blurry = sharpness(image) < BLUR_LIMIT; } catch { /* cannot tell */ }
  let changes = { raw_path: rawPath, has_cutout: false, focus: null, framing: null, ai_labels: { ...(toy.ai_labels || {}), blurry, file: undefined, vec: undefined } };
  if (relabel) {
    const labels = await nameToy(image).catch(() => null);
    if (labels) {
      changes = { ...changes, name: labels.name, tagline: labels.tagline || null, focus: labels.focus || null, audience: labels.audience, condition: labels.condition,
        category: labels.category, age_range: labels.age_range, brand: labels.brand || null,
        description: labels.description, ai_labels: { ...labels, blurry } };
    }
  }
  const plain = await uploadPlain(toy.id, bitmaps.get(toy.id), changes.focus ?? null);
  const saved = await reframe({ ...toy, raw_path: rawPath }, { ...changes, ...plain });
  const old = [toy.photo_path, toy.thumb_path].filter(Boolean);
  if (old.length) supabase.storage.from('toys').remove(old).catch(() => {});
  return saved;
}

// Turn a toy's photo back the right way round (left and right swapped), for
// photos the camera saved mirrored. Redoes the original, the website photo,
// its small copy and the social media picture.
export async function flipToy(toy) {
  let src;
  if (toy.raw_path || bitmaps.has(toy.id) || !toy.photo_path) src = await sourceImage(toy);
  else {
    // Older toys with no original kept: start from the website photo.
    const res = await fetch(imageUrl(toy.photo_path));
    if (!res.ok) throw new Error(`photo ${res.status}`);
    src = { image: await loadBitmap(await res.blob()), cutout: null, plate: null };
  }
  const image = mirrored(src.image);
  const raw = await toJpeg(image, RAW_MAX, RAW_QUALITY);
  const rawPath = toy.raw_path || `${toy.id}.jpg`;
  const up = await supabase.storage.from('raw').upload(rawPath, raw, { contentType: 'image/jpeg', upsert: true, cacheControl: '60' });
  if (up.error) throw up.error;
  const next = { image, cutout: null, plate: null };
  if (src.cutout && src.plate) {
    next.cutout = mirrored(src.cutout);
    next.plate = mirrored(src.plate);
    const [cut, plate] = await Promise.all([
      new Promise((res, rej) => next.cutout.toBlob((b) => (b ? res(b) : rej(new Error('Could not save the picture.'))), 'image/png')),
      canvasBlob(next.plate, 0.88),
    ]);
    const [a, b] = await Promise.all([
      supabase.storage.from('raw').upload(cutPath(toy.id), cut, { contentType: 'image/png', upsert: true, cacheControl: '60' }),
      supabase.storage.from('raw').upload(platePath(toy.id), plate, { contentType: 'image/jpeg', upsert: true, cacheControl: '60' }),
    ]);
    if (a.error || b.error) throw a.error || b.error;
  }
  remember(toy.id, next);
  // Where the toy sits in the photo swaps sides too.
  const f = Array.isArray(toy.focus) && toy.focus.length === 4 ? toy.focus.map(Number) : null;
  const focus = f ? [1 - f[2], f[1], 1 - f[0], f[3]] : null;
  const framing = toy.framing ? { ...toy.framing, cx: 1 - Number(toy.framing.cx) } : null;
  const plain = await uploadPlain(toy.id, next, focus, framing);
  const saved = await reframe({ ...toy, raw_path: rawPath, focus, framing }, { raw_path: rawPath, focus, framing, has_cutout: !!next.cutout, ...plain });
  const old = [toy.photo_path, toy.thumb_path].filter(Boolean);
  if (old.length) supabase.storage.from('toys').remove(old).catch(() => {});
  return saved;
}

// The same for one of the extra gallery photos.
export async function flipMedia(toy, path) {
  const res = await fetch(imageUrl(path));
  if (!res.ok) throw new Error(`photo ${res.status}`);
  const blob = await canvasBlob(mirrored(await loadBitmap(await res.blob()), 1600), 0.86);
  const newPath = `${toy.id}/media-${Date.now()}-f.jpg`;
  const { error } = await supabase.storage.from('toys').upload(newPath, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (error) throw error;
  const saved = await saveMedia(toy, (toy.media || []).map((m) => (m.path === path ? { ...m, path: newPath } : m)));
  supabase.storage.from('toys').remove([path]).catch(() => {});
  return saved;
}

export async function deleteToyFiles(toy) {
  const jobs = [];
  const shown = [toy.image_path, toy.photo_path, toy.thumb_path, ...(toy.media || []).map((m) => m.path)].filter(Boolean);
  if (shown.length) jobs.push(supabase.storage.from('toys').remove(shown));
  if (toy.raw_path) jobs.push(supabase.storage.from('raw').remove([toy.raw_path, cutPath(toy.id), platePath(toy.id)]));
  await Promise.allSettled(jobs);
}
