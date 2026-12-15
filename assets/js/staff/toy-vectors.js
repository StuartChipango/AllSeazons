// Picture "fingerprints" for spotting the same toy twice.
//
// The toy recogniser turns a photo into a list of numbers (a vector); two
// photos of the same toy give nearly the same numbers. New toys keep theirs
// in ai_labels.vec (small: 512 bytes as text). Toys from before that get one
// worked out from their shop picture the first time a duplicate check runs,
// kept on this phone only.

import { supabase, imageUrl } from '../db.js';

// How alike two toys must be to show them as possible duplicates.
export const LOOK_ALIKE = 0.93;
// Above this a new photo is held back as "already in the shop".
export const SAME_PHOTO = 0.95;

const SCALE = 400; // numbers are about ±0.3 at most; 400 keeps them in a byte

export function packVector(v) {
  const bytes = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) bytes[i] = Math.max(-127, Math.min(127, Math.round(v[i] * SCALE)));
  let s = '';
  for (const b of new Uint8Array(bytes.buffer)) s += String.fromCharCode(b);
  return btoa(s);
}

export function unpackVector(text) {
  try {
    const raw = atob(text);
    const bytes = new Int8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = (raw.charCodeAt(i) << 24) >> 24;
    const v = Array.from(bytes, (b) => b / SCALE);
    const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
    return v.map((x) => x / n);
  } catch {
    return null;
  }
}

export const similarity = (a, b) => {
  if (!a || !b || a.length !== b.length) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

// ---------- On-phone store of fingerprints made from shop pictures ----------
const DB = 'as-vectors';
let dbp = null;
function db() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('v');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
async function idb(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('v', mode);
    const req = fn(t.objectStore('v'));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}
const keyOf = (t) => `${t.id}|${t.thumb_path || t.photo_path || t.image_path || ''}`;

// The toy's fingerprint, from its own record or from this phone's store.
async function known(t) {
  if (t.ai_labels?.vec) return unpackVector(t.ai_labels.vec);
  const text = await idb('readonly', (s) => s.get(keyOf(t))).catch(() => null);
  return text ? unpackVector(text) : null;
}

// Fingerprints for a list of toys. Missing ones are made from the shop
// picture when make is true (slow the first time: about a second a toy).
export async function vectorsFor(toys, { make = false, onProgress = () => {} } = {}) {
  const out = new Map();
  let i = 0;
  let recognise = null;
  for (const t of toys) {
    i++;
    let v = await known(t);
    const pic = t.thumb_path || t.photo_path || t.image_path;
    if (!v && make && pic) {
      try {
        recognise ??= await import('./recognise.js');
        const res = await fetch(imageUrl(pic));
        if (!res.ok) throw new Error(`picture ${res.status}`);
        v = await recognise.imageVector(await res.blob());
        const text = packVector(v);
        await idb('readwrite', (s) => s.put(text, keyOf(t))).catch(() => {});
        v = unpackVector(text);
      } catch (e) {
        console.warn('fingerprint', t.code, e);
        v = null;
      }
    }
    if (v) out.set(t.id, v);
    onProgress(i, toys.length);
  }
  return out;
}

// Pairs of toys that look alike, most alike first. Pairs the owner marked
// "keep both" (ai_labels.not_duplicate) are left out.
export function lookAlikePairs(toys, vectors, limit = LOOK_ALIKE) {
  const list = toys.filter((t) => vectors.has(t.id));
  const pairs = [];
  for (let a = 0; a < list.length; a++) {
    for (let b = a + 1; b < list.length; b++) {
      const x = list[a];
      const y = list[b];
      if ((x.ai_labels?.not_duplicate || []).includes(y.id) || (y.ai_labels?.not_duplicate || []).includes(x.id)) continue;
      const sim = similarity(vectors.get(x.id), vectors.get(y.id));
      if (sim >= limit) pairs.push({ a: x, b: y, sim });
    }
  }
  return pairs.sort((p, q) => q.sim - p.sim);
}

// Toys in the shop or waiting in Review, with what a duplicate check needs.
export async function shopToys() {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('toys')
      .select('id, code, name, status, price, quantity, created_at, thumb_path, photo_path, image_path, ai_labels')
      .in('status', ['available', 'review', 'hidden'])
      .order('created_at')
      .range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) break;
  }
  return all;
}
