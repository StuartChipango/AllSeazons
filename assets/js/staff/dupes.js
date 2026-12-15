// "Possible duplicates" at the top of Review: toys in the shop or in Review
// whose pictures look the same. For each pair the owner opens either toy,
// deletes one, or taps Keep both (then that pair is never shown again).

import { esc, kwacha } from '../lib.js';
import { supabase, imageUrl, friendlyError } from '../db.js';
import { confirmBox, toast } from './ui.js';
import { deleteToyFiles } from './photos.js';
import { shopToys, vectorsFor, lookAlikePairs } from './toy-vectors.js';

const STATUS = { available: 'In the shop', review: 'In Review', hidden: 'Hidden' };
const SHOW = 20; // pairs shown at once

let state = { pairs: [], checking: null, checkedAll: false, missing: 0, error: '' };
let root = null;
let onDeleted = () => {};

export function html() {
  const s = state;
  const button = s.checking
    ? `<p class="dup-why" role="status">Checking pictures: ${s.checking.done} of ${s.checking.total}. You can keep reviewing meanwhile.</p>`
    : `<button type="button" class="btn soft small" id="dupScan">${s.checkedAll ? 'Check again for duplicates' : 'Look for duplicate toys'}</button>`;
  const note = s.error ? `<p class="st bad">${esc(s.error)}</p>`
    : !s.checking && !s.checkedAll && s.missing ? `<p class="dup-why">${s.missing} older toys have not been checked yet. The first check takes a few minutes.</p>`
    : s.checkedAll && !s.pairs.length ? '<p class="st ok">No duplicates found.</p>' : '';
  const pairs = s.pairs.slice(0, SHOW);
  return `<section class="dups" aria-label="Possible duplicates">
    ${s.pairs.length ? `<h2>Possible duplicates (${s.pairs.length})</h2>
      <p class="dup-why">These look like the same toy. If they are different, tap Keep both. If they are the same, delete the one you don't want.</p>` : ''}
    ${pairs.map(pairHtml).join('')}
    ${s.pairs.length > SHOW ? `<p class="dup-why">and ${s.pairs.length - SHOW} more pairs after these.</p>` : ''}
    ${note}
    <div class="row-actions" style="justify-content:flex-start">${button}</div>
  </section>`;
}

function toyHtml(t) {
  const pic = t.thumb_path || t.photo_path || t.image_path;
  return `<div class="dup-toy">
    <img src="${esc(imageUrl(pic))}" alt="${esc(t.name)}" loading="lazy" decoding="async">
    <div><b>${esc(t.code || '')}</b> ${esc(t.name)}</div>
    <div class="st">${esc(STATUS[t.status] || t.status)} · ${esc(kwacha(t.price))}${t.quantity > 1 ? ` · ${t.quantity} in stock` : ''}</div>
    <div class="row-actions">
      <a class="btn ghost small" href="#stock?toy=${esc(t.id)}">Open</a>
      <button type="button" class="btn ghost small" data-dup-del="${esc(t.id)}">Delete</button>
    </div>
  </div>`;
}

function pairHtml(p) {
  const same = p.sim >= 0.98 ? 'Same photo' : 'Look alike';
  return `<div class="dup-pair" data-pair="${esc(p.a.id)}|${esc(p.b.id)}">
    <p class="dup-why">${same} (${Math.round(p.sim * 100)}% match)</p>
    <div class="dup-two">${toyHtml(p.a)}${toyHtml(p.b)}</div>
    <div class="row-actions" style="justify-content:flex-start;margin-top:8px">
      <button type="button" class="btn soft small" data-dup-keep="${esc(p.a.id)}|${esc(p.b.id)}">Keep both</button>
    </div>
  </div>`;
}

function draw() {
  const area = root?.querySelector('#dupsArea');
  if (!area) return;
  area.innerHTML = html();
  wireArea();
}

export function wire(page, { deleted } = {}) {
  root = page;
  if (deleted) onDeleted = deleted;
  wireArea();
}
export function leave() { root = null; }

function wireArea() {
  if (!root) return;
  const scan = root.querySelector('#dupScan');
  if (scan) scan.onclick = () => check(true);
  root.querySelectorAll('[data-dup-keep]').forEach((b) => b.onclick = () => keepBoth(...b.dataset.dupKeep.split('|')));
  root.querySelectorAll('[data-dup-del]').forEach((b) => b.onclick = () => remove(b.dataset.dupDel));
}

// make = false: only toys that already have a fingerprint (quick, on every
// visit). make = true: work out the rest from their pictures too.
export async function check(make = false) {
  if (state.checking) return;
  state = { ...state, checking: make ? { done: 0, total: 0 } : null, error: '' };
  if (make) draw();
  try {
    const toys = await shopToys();
    const vectors = await vectorsFor(toys, {
      make,
      onProgress: (done, total) => {
        if (!make) return;
        state.checking = { done, total };
        if (done % 5 === 0 || done === total) draw();
      },
    });
    state.pairs = lookAlikePairs(toys, vectors);
    state.missing = toys.filter((t) => !vectors.has(t.id)).length;
    if (make) state.checkedAll = true;
  } catch (e) {
    state.error = `Could not check for duplicates: ${friendlyError(e)}`;
  }
  state.checking = null;
  draw();
}

async function keepBoth(a, b) {
  try {
    for (const [id, other] of [[a, b], [b, a]]) {
      // Read it fresh, so nothing else in ai_labels is lost.
      const { data, error } = await supabase.from('toys').select('ai_labels').eq('id', id).single();
      if (error) throw error;
      const labels = data.ai_labels || {};
      const not = [...new Set([...(labels.not_duplicate || []), other])];
      const res = await supabase.from('toys').update({ ai_labels: { ...labels, not_duplicate: not } }).eq('id', id);
      if (res.error) throw res.error;
    }
    state.pairs = state.pairs.filter((p) => !((p.a.id === a && p.b.id === b) || (p.a.id === b && p.b.id === a)));
    draw();
  } catch (e) {
    toast(friendlyError(e), true);
  }
}

async function remove(id) {
  const t = state.pairs.flatMap((p) => [p.a, p.b]).find((x) => x.id === id);
  if (!t) return;
  const where = t.status === 'available' ? ' It comes off the shop.' : '';
  if (!(await confirmBox(`Delete ${t.code || ''} “${t.name}”?${where} Its photos are removed too.`, { ok: 'Delete', danger: true }))) return;
  const { data: full } = await supabase.from('toys').select('*').eq('id', id).maybeSingle();
  const { error } = await supabase.from('toys').delete().eq('id', id);
  if (error) return toast(friendlyError(error), true);
  if (full) deleteToyFiles(full);
  state.pairs = state.pairs.filter((p) => p.a.id !== id && p.b.id !== id);
  toast(`${t.code || t.name} deleted`);
  draw();
  onDeleted(id);
}
