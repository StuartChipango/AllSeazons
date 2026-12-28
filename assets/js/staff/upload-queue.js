// The toy photo upload queue. Picked photos are saved on this phone first
// (IndexedDB), so nothing is lost if the app closes, the phone sleeps or the
// connection drops. The app then works through them one by one while it is
// open, on any page, and carries on by itself the next time it opens.
//
// A phone cannot run this work with the app fully closed: naming and the
// framed pictures are made inside the app. Closing it only pauses the queue.

import { supabase, friendlyError } from '../db.js';
import { loadBitmap, toJpeg } from '../frame.js';
import { kwacha } from '../lib.js';

const DB = 'as-uploads';
const STORE = 'jobs';
// How alike two photos must be to count as the same toy from another angle.
const SAME_TOY = 0.9;
// One photo at a time, in the order they were picked, so the toys reach
// Review in the same order as the photos on the phone (and big camera photos
// never run the phone out of memory).
const PARALLEL = 1;
// A step that takes longer than this is given up and tried again. Saving
// and naming one photo normally takes well under a minute.
// (Tests make these shorter through globalThis.AS_UPLOAD_TIMES.)
const T = { photo: 8 * 60 * 1000, video: 15 * 60 * 1000, model: 90 * 1000, wait: [15000, 60000], shop: 5 * 60 * 1000, ...globalThis.AS_UPLOAD_TIMES };
const PHOTO_LIMIT = T.photo;
const VIDEO_LIMIT = T.video;
const MODEL_LIMIT = T.model;
const TRIES = 3;
const WAIT = T.wait;
// Finished rows stay on the list for two days (their photos are removed
// from the phone straight away).
const KEEP_DONE = 2 * 24 * 3600 * 1000;

export const events = new EventTarget();
let jobs = [];
let ready = null;
let running = 0;
let started = false;
let intake = null; // { done, total } while photos are being saved on the phone
// True while nobody is signed in on this phone (for example after signing
// out on another device). Uploads wait, untouched, until someone signs in.
let signedOut = false;
// Photos the phone had no room to keep (or would not let the app copy):
// they upload straight from the gallery while the app stays open.
const inMemory = new Map(); // job id -> File, for this visit only
const NO_ROOM_WAIT = 'No room to keep a copy on this phone, so keep the app open until it uploads.';
const PICK_AGAIN = 'The app was closed before this photo uploaded. Pick it again (it is still in your gallery).';
// A row whose photo is gone (not on this phone any more): picking the same
// photo again simply takes its place.
const photoGone = (j) => j.state === 'error' && (j.noPhoto || /Could not save it on this phone|no longer on this phone|Pick it again/i.test(j.step || ''));
const SIGN_IN_WAIT = 'Waiting for you to sign in again. The photo is kept on this phone.';
// A photo that failed only because the sign-in had ended (before this check
// existed it showed "permission denied for table toys").
const signInFailure = (j) => j.state === 'error' && /permission denied|JWT|not signed in|row-level security/i.test(j.error || j.step || '');

// ---------- IndexedDB ----------
let dbp = null;
function db() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Could not save on this phone'));
  });
}
const put = (rec) => tx('readwrite', (s) => s.put(rec));
const del = (id) => tx('readwrite', (s) => s.delete(id));
const getRec = (id) => tx('readonly', (s) => s.get(id));
const allRecs = () => tx('readonly', (s) => s.getAll());

// The list keeps everything but the photo itself (that stays on disk).
const light = ({ blob, cut, plate, ...rest }) => rest;
const uuid = () => crypto.randomUUID?.() || ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, (c) =>
  (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));

function changed() {
  jobs.sort((a, b) => a.seq - b.seq);
  events.dispatchEvent(new Event('change'));
  pill();
}
async function save(job, patch) {
  Object.assign(job, patch);
  const rec = await getRec(job.id);
  if (rec) await put({ ...rec, ...patch });
  changed();
}

function load() {
  ready ??= allRecs().then(async (recs) => {
    const now = Date.now();
    jobs = [];
    for (const r of recs) {
      if (r.state === 'done' && now - (r.doneAt || 0) > KEEP_DONE) { await del(r.id); continue; }
      // "Already uploaded" notices go after two days too, freeing their photos.
      if (r.state === 'dup' && now - (r.addedAt || 0) > KEEP_DONE) { await del(r.id); continue; }
      // Kept only in memory and the app has closed since: pick it again.
      if (r.memOnly && !r.blob && r.state !== 'done' && r.state !== 'dup') {
        r.state = 'error'; r.step = PICK_AGAIN; r.noPhoto = true; await put(r).catch(() => {});
      }
      // A photo that was being worked on when the app closed starts again.
      if (r.state === 'working') { r.state = 'waiting'; r.step = 'Carrying on'; await put(r); }
      jobs.push(light(r));
    }
    changed();
  }).catch((e) => { console.error('upload queue', e); ready = null; throw e; });
  return ready;
}

// ---------- Public ----------
export function list() { return jobs; }
export const isGone = photoGone;
// The lost photos, for telling the person which ones to find: their names
// and, when the phone gave real dates, when they were taken.
export function missing() {
  const gone = jobs.filter(photoGone).sort((a, b) => a.seq - b.seq);
  // Some phones give every picked photo the time it was picked instead of
  // when it was taken; those dates say nothing, so leave them out.
  const real = gone.filter((j) => j.lastModified && Math.abs((j.addedAt || 0) - j.lastModified) > 10 * 60 * 1000);
  const times = real.map((j) => j.lastModified).sort((a, b) => a - b);
  return { list: gone, from: times[0] || null, to: times.at(-1) || null, dated: real.length === gone.length && gone.length > 0 };
}
export function saving() { return intake; }
export function counts() {
  const c = { total: jobs.length, done: 0, waiting: 0, working: 0, error: 0, dup: 0, memOnly: 0, gone: 0 };
  for (const j of jobs) {
    c[j.state] = (c[j.state] || 0) + 1;
    if (j.memOnly && (j.state === 'waiting' || j.state === 'working')) c.memOnly++;
    if (photoGone(j)) c.gone++;
  }
  // Failed rows that Try again can actually send.
  c.retryable = c.error - c.gone;
  c.left = c.waiting + c.working;
  return c;
}

// Start the queue once the staff member is signed in.
export async function start() {
  if (started) return;
  started = true;
  try { await load(); } catch { started = false; return; }
  // Uploads only work while someone is signed in. Wait when the sign-in
  // ends, and carry on by themselves as soon as someone signs in again.
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || !session) { signedOut = true; pill(); return; }
    // Supabase asks for no database work inside this callback.
    setTimeout(() => signedIn(), 0);
  });
  addEventListener('online', pump);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { pump(); keepAwake(); }
  });
  pump();
}

async function haveSession() {
  try { const { data } = await supabase.auth.getSession(); return !!data?.session; } catch { return true; }
}

// Someone is signed in: photos that were waiting for that carry on, and any
// that failed only because the sign-in had ended start again from scratch.
async function signedIn() {
  if (!(await haveSession())) return;
  signedOut = false;
  for (const j of jobs.filter((x) => signInFailure(x) || (x.state === 'waiting' && x.step === SIGN_IN_WAIT))) {
    const rec = await getRec(j.id);
    if (!rec?.blob) continue;
    await save(j, { state: 'waiting', step: 'Carrying on', attempts: 0, error: null, notBefore: 0 });
  }
  pump();
}

// files: picked photos and videos. extra: { options, labels, extras, group }
// labels: Map of file key -> labels from a Claude pack; extras: Map of
// "<key>-cut.png" / "<key>-plate.jpg" -> Blob.
// findOnly: the person is picking photos again to find the ones the app
// lost. Only photos that match a lost row are kept (in that row's old place);
// every other photo in the pick is ignored, so picking a whole day is fine.
export async function add(files, { options, labels = new Map(), extras = new Map(), group = false, keyOf, findOnly = false }) {
  await load();
  navigator.storage?.persist?.().catch(() => {});
  const batch = uuid();
  const base = Date.now() * 1000;
  // Quick-camera shots arrive one at a time: a shot taken soon after the
  // last one may still be another angle of the same toy.
  const last = jobs.filter((j) => !j.video).at(-1);
  let prevId = group && last?.group && Date.now() - last.addedAt < 120000 ? last.id : null;
  intake = { done: 0, total: files.length, found: 0, finding: findOnly };
  changed();
  let failed = 0;
  let found = 0;
  let ignored = 0;
  // Once the phone has said it is full, store smaller copies, and once even
  // those do not fit, keep the rest in memory only (no copy on the phone).
  let room = 'full-size';
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const video = file.type.startsWith('video/') || /\.(mp4|mov|webm|3gp)$/i.test(file.name);
    const key = keyOf(file.name);
    const rec = {
      id: uuid(),
      batch,
      seq: base + i,
      name: file.name,
      type: file.type || (video ? 'video/mp4' : 'image/jpeg'),
      video,
      group: !!group,
      prevId,
      options: { ...options, labels: labels.get(key) || null },
      toyId: video ? null : uuid(),
      // Its place in the order picked, so the list can say "photo 12 of 75".
      pos: i + 1,
      of: files.length,
      size: file.size,
      lastModified: file.lastModified || null,
      state: 'waiting',
      step: 'Saved on this phone',
      attempts: 0,
      addedAt: Date.now(),
    };
    // Lost rows this photo could be (same size), checked before reading it,
    // so ignoring the rest of a big pick is quick.
    const could = video ? [] : jobs.filter((j) => photoGone(j) && j.size === file.size);
    if (findOnly && !could.length) {
      ignored++;
      intake = { done: i + 1, total: files.length, failed, found, ignored, finding: findOnly };
      changed();
      continue;
    }
    try {
      // Read one photo at a time, so 75 big photos never sit in memory together.
      const buf = await readFile(file);
      rec.hash = await fingerprint(buf);
      // Picked again after it could not be kept: this one takes its place,
      // keeping its old number and its place in the upload order.
      const old = could.find((j) => (rec.hash && j.hash === rec.hash) || j.name === rec.name
        || (rec.lastModified && j.lastModified === rec.lastModified));
      if (findOnly && !old) {
        ignored++;
        intake = { done: i + 1, total: files.length, failed, found, ignored, finding: findOnly };
        changed();
        continue;
      }
      if (old) {
        found++;
        Object.assign(rec, {
          id: old.id, batch: old.batch, seq: old.seq, pos: old.pos, of: old.of, toyId: old.toyId || rec.toyId,
          group: old.group, prevId: old.prevId ?? null, options: old.options || rec.options, addedAt: old.addedAt || rec.addedAt,
        });
        jobs = jobs.filter((j) => j.id !== old.id);
      }
      const twin = sameFileInList(rec);
      if (twin) {
        rec.state = 'dup';
        rec.dupOf = { job: twin.id };
        const where = twin.pos ? `photo ${twin.pos}` : twin.name;
        rec.step = twin.state === 'done' && twin.toyCode ? `Already uploaded as ${twin.toyCode} ${twin.toyName || ''}. Not uploaded again.`.replace(' .', '.')
          : twin.batch === batch ? `Picked twice: same photo as ${where}. Not uploaded again.`
          : `Already on this list as ${where} of an earlier pick. Not uploaded again.`;
      }
      rec.cut = extras.get(`${key}-cut.png`) || null;
      rec.plate = extras.get(`${key}-plate.jpg`) || null;
      room = await keep(rec, file, buf, room);
      jobs.push(light(rec));
      if (!old) prevId = rec.id;
    } catch (e) {
      // The phone would not even let the app read it. Keep hold of the photo
      // for this visit, so Try again can read it again.
      failed++;
      console.error('could not keep', file.name, e);
      inMemory.set(rec.id, file);
      const bad = { ...light(rec), state: 'error', memOnly: true,
        step: 'The phone would not let the app read this photo. Tap Try again.', error: friendlyError(e) };
      jobs.push(bad);
      put(bad).catch(() => {});
      prevId = rec.id;
    }
    intake = { done: i + 1, total: files.length, failed, found, ignored, finding: findOnly };
    changed();
  }
  intake = null;
  changed();
  pump();
  const stillMissing = jobs.filter(photoGone).length;
  return { saved: files.length - failed - ignored, failed, found, ignored, stillMissing };
}

// Read a picked photo, with one more try: phones sometimes refuse a read
// for a moment while a big batch is being copied out of the gallery.
async function readFile(file) {
  try { return await file.arrayBuffer(); } catch {
    await new Promise((r) => setTimeout(r, 800));
    return await file.arrayBuffer();
  }
}

// Keep a copy of the photo on the phone. When the phone is full, keep a
// smaller copy (the same size the shop stores anyway); when even that does
// not fit, keep it in memory only and upload it while the app stays open.
async function keep(rec, file, buf, room) {
  if (room === 'full-size') {
    try { await put({ ...rec, blob: new Blob([buf], { type: rec.type }) }); return room; } catch (e) {
      // Usually "storage full", but phones word it in many ways.
      console.warn('could not keep a full copy', rec.name, e);
      room = rec.video ? 'memory' : 'smaller';
    }
  }
  if (room === 'smaller') {
    try {
      const small = await toJpeg(await loadBitmap(new Blob([buf], { type: rec.type })), 2560, 0.92);
      await put({ ...rec, blob: small, type: 'image/jpeg', smaller: true });
      return room;
    } catch (e) {
      console.warn('no room for a smaller copy either', e);
      room = 'memory';
    }
  }
  inMemory.set(rec.id, file);
  rec.memOnly = true;
  rec.step = NO_ROOM_WAIT;
  await put(rec).catch(() => {}); // just the row; if even that fails it lives in memory
  return room;
}

// The photo to upload: the copy on the phone, or the gallery photo itself.
async function photoOf(job) {
  const rec = await getRec(job.id).catch(() => null);
  if (rec?.blob) return rec;
  const file = inMemory.get(job.id);
  if (file) return { ...(rec || job), blob: file };
  return null;
}

export async function retry(id) {
  await load();
  const targets = id ? jobs.filter((j) => j.id === id) : jobs.filter((j) => j.state === 'error');
  for (const j of targets) {
    if (!(await photoOf(j))) continue; // nothing left to send: pick the photo again
    await save(j, { state: 'waiting', step: j.memOnly ? NO_ROOM_WAIT : 'Trying again', attempts: 0, error: null, notBefore: 0 });
  }
  pump();
}

// A photo held back as already uploaded: upload it anyway.
export async function allowDup(id) {
  await load();
  const j = jobs.find((x) => x.id === id);
  if (!j || j.state !== 'dup') return;
  if (!(await photoOf(j))) return;
  await save(j, { state: 'waiting', step: 'Uploading anyway', allowDup: true, dupOf: null, attempts: 0, notBefore: 0 });
  pump();
}

// Take a photo off the list. A half-made toy it left in Review goes too.
export async function remove(id) {
  const j = jobs.find((x) => x.id === id);
  if (!j || j.state === 'working') return;
  if (j.state !== 'done' && j.toyId) {
    const { data } = await supabase.from('toys').select('id, raw_path, image_path, name').eq('id', j.toyId).maybeSingle();
    if (data && !data.image_path) {
      await supabase.from('toys').delete().eq('id', j.toyId);
      if (data.raw_path) supabase.storage.from('raw').remove([data.raw_path]).catch(() => {});
    }
  }
  jobs = jobs.filter((x) => x.id !== id);
  inMemory.delete(id);
  await del(id);
  changed();
}

// Take photos off this phone's list only. Nothing in the shop is touched:
// no toy, Review row or stored photo is deleted. Returns what was taken off,
// so undo() can put it back for a few seconds.
export async function forget(ids) {
  await load();
  const want = new Set(ids);
  const taken = [];
  for (const j of jobs.filter((x) => want.has(x.id) && x.state !== 'working')) {
    const rec = await getRec(j.id).catch(() => null);
    taken.push({ rec: rec || { ...j }, file: inMemory.get(j.id) || null });
    inMemory.delete(j.id);
    await del(j.id).catch(() => {});
  }
  const gone = new Set(taken.map((t) => t.rec.id));
  jobs = jobs.filter((x) => !gone.has(x.id));
  changed();
  return taken;
}

export async function undo(taken) {
  if (!taken?.length) return;
  await load();
  for (const { rec, file } of taken) {
    if (jobs.some((x) => x.id === rec.id)) continue;
    await put(rec).catch(() => {});
    if (file) inMemory.set(rec.id, file);
    jobs.push(light(rec));
  }
  changed();
  pump();
}

export async function clearDone() {
  for (const j of jobs.filter((x) => x.state === 'done')) await del(j.id);
  jobs = jobs.filter((x) => x.state !== 'done');
  changed();
}

// ---------- The worker ----------
const settled = (j) => !j || ['done', 'error', 'dup'].includes(j.state);

// Only one copy of the app works on the queue (a second tab just watches).
// 'none': not asked yet, 'asking': waiting for the other copy, 'mine'.
let lock = navigator.locks ? 'none' : 'mine';
export function pump() {
  if (!started || !jobs.length) return;
  if (lock === 'none') {
    lock = 'asking';
    navigator.locks.request('as-toy-uploads', () => new Promise(() => { lock = 'mine'; next(); }))
      .catch(() => { lock = 'mine'; next(); });
    return;
  }
  next();
}

function next() {
  if (lock !== 'mine' || !navigator.onLine || signedOut) return;
  const now = Date.now();
  while (running < PARALLEL) {
    const job = jobs.find((j) => {
      if (j.state !== 'waiting' || (j.notBefore || 0) > now) return false;
      const prev = j.prevId && jobs.find((p) => p.id === j.prevId);
      return settled(prev) || !(j.video || j.group);
    });
    if (!job) break;
    running++;
    keepAwake();
    attempt(job).finally(() => { running--; next(); idle(); });
  }
  // Wake up for a photo that is waiting a little before trying again.
  const later = jobs.filter((j) => j.state === 'waiting' && j.notBefore > now).map((j) => j.notBefore);
  if (later.length && !next.timer) {
    next.timer = setTimeout(() => { next.timer = null; next(); }, Math.max(1000, Math.min(...later) - now));
  }
}

function idle() {
  if (running || jobs.some((j) => j.state === 'waiting')) return;
  wake?.release?.().catch(() => {});
  wake = null;
}

function timeout(ms, what) {
  let t;
  const p = new Promise((_, reject) => { t = setTimeout(() => reject(new Error(`${what} took too long`)), ms); });
  p.clear = () => clearTimeout(t);
  return p;
}

// The sign-in has ended: put the photo back to wait, without counting a try.
async function waitForSignIn(job, attemptsBefore) {
  signedOut = true;
  await save(job, { state: 'waiting', step: SIGN_IN_WAIT, attempts: attemptsBefore, error: null, notBefore: 0 });
}

async function attempt(job) {
  if (!(await haveSession())) { await waitForSignIn(job, job.attempts || 0); return; }
  const attempts = (job.attempts || 0) + 1;
  await save(job, { state: 'working', step: attempts > 1 ? `Trying again (${attempts} of ${TRIES})` : 'Starting', attempts });
  const limit = timeout(job.video ? VIDEO_LIMIT : PHOTO_LIMIT, 'This photo');
  try {
    const rec = await photoOf(job);
    if (!rec?.blob) throw Object.assign(new Error(PICK_AGAIN), { final: true, noPhoto: true });
    const result = await Promise.race([work(job, rec), limit]);
    await save(job, { state: 'done', doneAt: Date.now(), error: null, ...result });
    // The toy is safe online now: free the space on the phone.
    inMemory.delete(job.id);
    const kept = await getRec(job.id);
    if (kept) await put(light(kept));
  } catch (e) {
    if (e.dup) {
      // Held back, not failed: the photo stays on the phone until the owner
      // chooses "Upload anyway" or "Skip".
      await save(job, { state: 'dup', step: e.message, dupOf: e.dup, error: null });
      return;
    }
    // Signed out part-way (the photo itself is fine): wait for a sign-in.
    if (!(await haveSession())) { await waitForSignIn(job, attempts - 1); return; }
    console.error('upload', job.name, e);
    const msg = friendlyError(e);
    if (e.noPhoto) {
      await save(job, { state: 'error', step: PICK_AGAIN, error: msg, noPhoto: true });
    } else if (e.final || attempts >= TRIES) {
      await save(job, { state: 'error', step: 'Failed: ' + msg, error: msg });
    } else {
      await save(job, { state: 'waiting', step: `Will try again: ${msg}`, error: msg, notBefore: Date.now() + WAIT[attempts - 1] });
    }
  } finally {
    limit.clear();
  }
}

const step = (job) => (s) => { job.step = s; changed(); };

async function work(job, rec) {
  const photos = await import('./photos.js');
  const file = new File([rec.blob], job.name, { type: job.type });
  const prev = job.prevId ? jobs.find((p) => p.id === job.prevId) : null;
  const ownerToy = async () => {
    if (!prev?.ownerId) return null;
    const { data } = await supabase.from('toys').select('*').eq('id', prev.ownerId).maybeSingle();
    return data;
  };

  if (job.video) {
    const owner = await ownerToy();
    if (!owner) throw Object.assign(new Error('Add a photo of the toy before its video.'), { final: true });
    step(job)('Uploading video…');
    const toy = await photos.addMedia(owner, [file], job.id);
    return { ownerId: toy.id, toyName: toy.name, toyCode: toy.code, step: `Video added to ${toy.name}` };
  }

  // A small picture for this list, made once.
  if (!job.thumb) {
    try {
      const bmp = await loadBitmap(file);
      const small = await toJpeg(bmp, 120, 0.7);
      bmp.close?.();
      const thumb = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(small); });
      await save(job, { thumb });
    } catch { /* the list just shows a number */ }
  }

  // Already in the shop? The exact same photo file is held back.
  if (!job.allowDup && !job.video) {
    const same = await sameFileInShop(job);
    if (same) throw dupError(`Already uploaded as ${toyLabel(same)}. Not uploaded again.`, same);
  }

  // The photo's fingerprint: for spotting other angles of the same toy and
  // toys already in the shop (and kept with the new toy for later checks).
  let vector = job.vector || null;
  if (!vector) {
    step(job)(job.group ? 'Checking for other angles…' : 'Checking the photo…');
    const limit = timeout(MODEL_LIMIT, 'Loading the photo matcher');
    // If the matcher cannot load in time, the photo just becomes its own toy.
    vector = await Promise.race([(async () => {
      const { imageVector } = await import('./recognise.js');
      const bmp = await loadBitmap(file);
      const small = await toJpeg(bmp, 512, 0.85);
      bmp.close?.();
      return imageVector(small, (s) => step(job)(s + '…'));
    })(), limit]).catch(() => null).finally(() => limit.clear());
    if (vector) await save(job, { vector: Array.from(vector) });
  }
  if (job.group && vector && prev && !prev.video && prev.vector && prev.ownerId) {
    const { similarity } = await import('./recognise.js');
    if (similarity(vector, prev.vector) >= SAME_TOY) {
      const owner = await ownerToy();
      if (owner) {
        const toy = await photos.addMedia(owner, [file], job.id);
        return { ownerId: toy.id, toyName: toy.name, toyCode: toy.code, toyThumb: toy.thumb_path, toyId: null, step: `Another angle of ${toy.name}` };
      }
    }
  }

  // A different photo of a toy that is already in the shop.
  if (!job.allowDup && vector) {
    const alike = await lookAlikeInShop(vector, job);
    if (alike) throw dupError(`Looks like ${toyLabel(alike)}, already uploaded. Not uploaded yet.`, alike);
  }

  if (/\.heic$/i.test(job.name) && !job.type.includes('jpeg')) {
    throw Object.assign(new Error('iPhone HEIC photo: export it as JPEG (or pick it with the phone, which converts it).'), { final: true });
  }
  const { toy, aiError } = await photos.addToyFromPhoto(file, {
    ...job.options,
    toyId: job.toyId,
    vector: vector || undefined,
    file: { name: job.name, size: job.size ?? null, hash: job.hash || null, modified: job.lastModified || null, pos: job.pos || null },
    cutout: rec.cut || null,
    plate: rec.plate || null,
  }, (s) => step(job)(s + '…'));
  return {
    ownerId: toy.id,
    toyName: toy.name,
    toyCode: toy.code,
    toyThumb: toy.thumb_path,
    step: aiError ? `Ready to review. AI could not name it: ${aiError}` : `Ready to review · ${kwacha(toy.price)}`,
  };
}

// ---------- Spotting a photo that was uploaded before ----------
async function fingerprint(buf) {
  try {
    const d = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

function sameFileInList(rec) {
  return jobs.find((j) => j.id !== rec.id && !j.video && j.state !== 'dup' && !photoGone(j)
    && ((rec.hash && j.hash === rec.hash) || (j.name === rec.name && j.size != null && j.size === rec.size)));
}

const toyLabel = (t) => `${t.code ? `${t.code} ` : ''}${t.name || 'a toy'}${t.status && t.status !== 'available' ? ` (${t.status === 'review' ? 'in Review' : t.status})` : ''}`;
const dupError = (message, toy) => Object.assign(new Error(message), {
  dup: { id: toy.id, code: toy.code || null, name: toy.name || null, status: toy.status || null },
});

// Toys made by this list (another angle merged in, or this very photo on an
// earlier try) never count as duplicates of it.
const ownToys = () => new Set(jobs.flatMap((j) => [j.ownerId, j.toyId]).filter(Boolean));

async function sameFileInShop(job) {
  const own = ownToys();
  const pick = (data) => (data || []).find((t) => !own.has(t.id));
  const cols = 'id, code, name, status';
  if (job.hash) {
    const { data, error } = await supabase.from('toys').select(cols).eq('ai_labels->file->>hash', job.hash).limit(5);
    if (error) throw error;
    const t = pick(data);
    if (t) return t;
  }
  if (job.size != null) {
    const { data, error } = await supabase.from('toys').select(cols)
      .eq('ai_labels->file->>name', job.name).eq('ai_labels->file->>size', String(job.size)).limit(5);
    if (error) throw error;
    return pick(data) || null;
  }
  return null;
}

// The shop's toys with fingerprints, fetched again after a few minutes.
let shop = null;
async function shopVectors() {
  if (shop && Date.now() - shop.at < T.shop) return shop;
  const tv = await import('./toy-vectors.js');
  const toys = await tv.shopToys();
  shop = { at: Date.now(), toys, vectors: await tv.vectorsFor(toys), tv };
  return shop;
}

async function lookAlikeInShop(vector, job) {
  let s;
  try { s = await shopVectors(); } catch { return null; } // cannot check now: upload it
  const own = ownToys();
  let best = null;
  for (const t of s.toys) {
    if (own.has(t.id) || t.id === job.toyId) continue;
    const sim = s.tv.similarity(vector, s.vectors.get(t.id));
    if (sim >= s.tv.SAME_PHOTO && (!best || sim > best.sim)) best = { ...t, sim };
  }
  return best;
}

// ---------- Keep the screen on while uploading ----------
let wake = null;
async function keepAwake() {
  if (wake || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  if (!running && !jobs.some((j) => j.state === 'waiting')) return;
  try {
    wake = await navigator.wakeLock.request('screen');
    wake.addEventListener('release', () => { wake = null; });
  } catch { wake = null; }
}

// ---------- A small "Uploading toys" pill on every page ----------
function pill() {
  if (typeof document === 'undefined') return;
  let el = document.getElementById('uploadPill');
  const c = counts();
  const show = (c.left || c.error || c.dup || intake) && !location.hash.startsWith('#upload');
  if (!show) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('a');
    el.id = 'uploadPill';
    el.className = 'upload-pill';
    el.href = '#upload';
    document.body.append(el);
  }
  el.classList.toggle('bad', !c.left && !!(c.error || c.dup) && !intake);
  el.textContent = intake ? `Saving photos ${intake.done} of ${intake.total}`
    : c.left && signedOut ? `Sign in again to upload ${c.left} photo${c.left === 1 ? '' : 's'}`
    : c.left ? `Uploading toys: ${c.done} of ${c.total - c.dup} done`
    : c.error ? `${c.error} photo${c.error === 1 ? '' : 's'} failed. Tap to see`
    : `${c.dup} photo${c.dup === 1 ? '' : 's'} already uploaded. Tap to see`;
}
if (typeof addEventListener === 'function') addEventListener('hashchange', pill);
