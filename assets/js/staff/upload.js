import { esc, kwacha, parseCsv, packLabels, labelKey } from '../lib.js';
import { readZip } from '../unzip.js';
import { friendlyError } from '../db.js';
import { shared } from './app.js';
import { imageUrl } from '../db.js';
import { $, $$, seg, toastAction } from './ui.js';
import { openCamera, cameraSupported } from './camera.js';
import { namingMode, setNamingMode } from './photos.js';
import { prefs, setPref } from './prefs.js';
import * as queue from './upload-queue.js';

// Kept on the window, because this page's file is loaded fresh each visit.
const opts = (window.__snapOpts ??= { price: null, audience: '', condition: '', box_id: '', group: 'on' });
let root = null;
let notice = null;
let moreOpen = false;
const onChange = () => { if (root) renderList(); };

export async function show(main) {
  root = main;
  if (opts.price === null) opts.price = shared.tiers[0] ?? 50;
  queue.events.addEventListener('change', onChange);
  queue.start();
  render();
  // Photos picked from the + menu.
  if (shared.pendingFiles) {
    const files = shared.pendingFiles;
    shared.pendingFiles = null;
    addFiles(files);
  }
  // "Snap new toys" in the + menu opens the camera straight away.
  if (location.hash.includes('?cam')) {
    history.replaceState(null, '', '#upload');
    startCamera();
  }
}

// The phone's own camera app is the default: it gives the natural look
// (its own HDR, sharpening and colour) and full quality. The quick camera
// inside the app takes many shots in a row without leaving the page.
function startCamera() {
  if (prefs().camera === 'phone' || !cameraSupported()) return $('#camera', root)?.click();
  openCamera({ onShot: (file) => addFiles([file]), pro: prefs().pro });
}

export function leave() {
  queue.events.removeEventListener('change', onChange);
  root?.classList.remove('page-snap');
  root?.removeAttribute('ondragover');
  if (root) root.ondragover = root.ondragleave = root.ondrop = null;
  root = null;
}

const CAMERA = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/></svg>';
const GALLERY = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>';

function render() {
  if (!root) return;
  root.classList.add('page-snap');
  const pics = prefs();
  root.innerHTML = `
    <div class="page-head"><a class="back" href="#home" aria-label="Back">‹</a><h1>Snap new toys</h1></div>

    <span class="lbl">Price for this batch</span>
    <div class="snap-price" id="tierChips">${shared.tiers.map((p) =>
      `<button class="chip" data-opt="price" data-value="${p}" aria-pressed="${p === opts.price}">${kwacha(p)}</button>`).join('')}
      <label class="chip" style="gap:4px">Other K<input type="number" min="1" id="otherPrice" style="width:72px;min-height:28px;padding:2px 6px;border-width:1.5px" value="${shared.tiers.includes(opts.price) ? '' : opts.price}"></label>
    </div>

    <div id="queueArea">${listHtml()}</div>

    <details class="more-box" id="moreOpts" ${moreOpen ? 'open' : ''}><summary>More options</summary>
      <div class="card-box opts">
        <span class="lbl">Camera</span>
        ${seg('camera', pics.camera, [['phone', 'Phone camera (natural)'], ...(cameraSupported() ? [['app', 'Quick camera (many in a row)']] : [])])}
        <small style="color:var(--muted)">Phone camera opens your phone's own camera app, so photos look just like the ones you take normally. Quick camera stays in this app for fast batches.</small>
        <span class="lbl" style="margin-top:10px">Photo look</span>
        ${seg('touchUp', pics.touchUp ? 'on' : 'off', [['off', 'Natural (no changes)'], ['on', 'Touch up colours']])}
        ${pics.camera === 'app' && cameraSupported() ? `<span class="lbl" style="margin-top:10px">Quick camera controls</span>
        ${seg('pro', pics.pro ? 'on' : 'off', [['off', 'Automatic'], ['on', 'Manual (ISO, shutter, focus…)']])}` : ''}
        <span class="lbl" style="margin-top:10px">Naming</span>
        ${seg('naming', namingMode(), [['device', 'On this device (free)'], ['online', 'Online AI (needs a key)']])}
        <span class="lbl" style="margin-top:10px">Several photos of one toy</span>
        ${seg('group', opts.group, [['on', 'Group them into one toy'], ['off', 'Every photo is a new toy']])}
        <small style="color:var(--muted)">Take the angles of one toy one after another. A video goes with the photo just before it.</small>
        <span class="lbl" style="margin-top:10px">Boys, girls or neutral</span>
        ${seg('audience', opts.audience, [['', 'Let AI decide'], ['boys', 'Boys'], ['girls', 'Girls'], ['neutral', 'Neutral']])}
        <span class="lbl" style="margin-top:10px">Used or new</span>
        ${seg('condition', opts.condition, [['', 'Let AI decide'], ['used', 'Used'], ['new', 'New']])}
        <label class="field" style="margin:10px 0 0;max-width:340px"><span>Box (optional)</span>
          <select id="boxSel"><option value="">No box</option>${shared.boxes.map((b) =>
            `<option value="${esc(b.id)}" ${b.id === opts.box_id ? 'selected' : ''}>${esc(b.id)}${b.supplier ? ' · ' + esc(b.supplier) : ''}</option>`).join('')}</select>
        </label>
        <div class="row-actions" style="justify-content:flex-start;margin-top:12px">
          <label class="btn ghost small">Choose a folder<input type="file" id="folder" webkitdirectory multiple hidden></label>
          <label class="btn ghost small">Add a Claude pack<input type="file" id="pack" accept=".zip,.csv,application/zip,text/csv,image/*" multiple hidden></label>
        </div>
        <small style="color:var(--muted)">Claude pack: the .zip Claude makes from your photos in chat, with names and groups already filled in.</small>
      </div>
    </details>

    <div class="drop drop-desk" id="drop" tabindex="0" role="button" aria-label="Add photos">
      <h2>Drop photos here</h2>
      <p>or use the buttons below. Name a file like “barbie camper.jpg” and that name is used.</p>
    </div>

    <div class="shutter">
      <label class="gal" aria-label="Pick from gallery">${GALLERY}<input type="file" id="files" accept="image/*,video/*" multiple hidden></label>
      <button type="button" class="shoot" id="shootBtn" aria-label="Take photo"><span>${CAMERA}</span></button>
      <input type="file" id="camera" accept="image/*" capture="environment" hidden>
      <input type="file" id="findFiles" accept="image/*" multiple hidden>
      <a class="btn" id="reviewGo" href="#review">Review</a>
    </div>
  `;
  wire();
}

function summary() {
  const c = queue.counts();
  const saving = queue.saving();
  const real = c.total - c.dup;
  const held = c.dup ? ` ${c.dup} already uploaded, held back.` : '';
  if (saving && saving.finding) return { h: `Checked ${saving.done} of ${saving.total} photos`, p: `Found ${saving.found || 0} of the missing ones so far. Keep the app open a moment.` };
  if (saving) return { h: `Saving ${saving.done} of ${saving.total} on this phone`, p: 'Keep the app open a moment. Once saved, nothing is lost even if the app closes.' };
  if (!c.total) return { h: 'Ready when you are', p: 'Tap the orange button. One photo per toy, or a few angles in a row.' };
  if (c.left && c.memOnly) return { h: `${c.done} of ${real} uploaded`, p: `Your phone is short of space, so ${c.memOnly} photo${c.memOnly === 1 ? ' is' : 's are'} not saved on it. Keep the app open until they upload. If it closes, pick those again: they are still in your gallery.${held}` };
  if (c.left) return { h: `${c.done} of ${real} uploaded`, p: `Uploading in the order you picked them. All saved on this phone, so if the app closes it carries on next time.${held}${c.gone ? ` ${c.gone} still to find: tap Find the missing photos.` : ''}` };
  if (c.gone) return { h: `${c.gone} photo${c.gone === 1 ? '' : 's'} to find again`, p: `${c.gone === 1 ? 'This photo was' : 'These photos were'} never saved in the app, so Try again has nothing to send. ${c.gone === 1 ? 'It is' : 'They are'} still in your gallery${whenTaken()}. Tap Find the missing photos and select all your toy photos from then. Extras are fine: the app keeps only the missing ones, in their old order, and ignores the rest. Already uploaded them another way? Tap Clear all.${held}` };
  if (c.error) return { h: `${c.done} uploaded, ${c.error} failed`, p: `Tap Try all failed again to send them all at once.${held}` };
  if (c.dup) return { h: `${c.done} uploaded, ${c.dup} held back`, p: 'These look already uploaded. Tap Upload anyway if one is really a different toy, or Skip.' };
  return { h: `All ${c.done} uploaded`, p: 'Check them in Review.' };
}

const day = (t) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
// ", taken 14 Dec 9:05 AM to 15 Dec 4:10 PM", when the phone gave real dates.
function whenTaken() {
  const m = queue.missing();
  if (!m.from) return '';
  return m.to - m.from < 60000 ? `, taken ${day(m.from)}` : `, taken between ${day(m.from)} and ${day(m.to)}`;
}

// Batches newest first; inside a batch, the order the photos were picked.
function batches() {
  const groups = new Map();
  for (const j of queue.list()) {
    if (!groups.has(j.batch)) groups.set(j.batch, []);
    groups.get(j.batch).push(j);
  }
  return [...groups.values()]
    .map((list) => list.sort((x, y) => (x.pos || 0) - (y.pos || 0) || x.seq - y.seq))
    .sort((x, y) => y[0].seq - x[0].seq);
}

// "Up to photo 34 of 75": the last photo done, so you know where to carry on.
function lastDone(list) {
  const done = list.filter((j) => j.state === 'done' || j.state === 'dup');
  if (!done.length) return '';
  const last = done.reduce((m, j) => ((j.pos || 0) > (m.pos || 0) ? j : m));
  const of = last.of || list.length;
  return `Last one done: photo ${last.pos || list.indexOf(last) + 1} of ${of}, ${last.name}.`;
}

function rowHtml(j, n) {
  const pic = j.toyThumb ? imageUrl(j.toyThumb) : j.thumb || '';
  const num = j.pos || n;
  const icon = j.video ? '<span class="vid-thumb" aria-hidden="true">▶</span>'
    : pic ? `<img src="${esc(pic)}" alt="" loading="lazy">` : `<span class="vid-thumb num" aria-hidden="true">${num}</span>`;
  const cls = j.state === 'done' ? 'ok' : j.state === 'error' || j.state === 'dup' ? 'bad' : '';
  const gone = queue.isGone(j);
  const real = gone && j.lastModified && Math.abs((j.addedAt || 0) - j.lastModified) > 10 * 60 * 1000;
  const step = gone ? `Not saved in the app. Still in your gallery${real ? `, taken ${day(j.lastModified)}` : ''}.` : j.step || '';
  const actions = gone
    ? `<button type="button" class="btn soft small" data-find="1">Find it</button> <button type="button" class="btn ghost small" data-remove="${esc(j.id)}" aria-label="Remove ${esc(j.name)}">×</button>`
    : j.state === 'error'
    ? `<button type="button" class="btn soft small" data-retry="${esc(j.id)}">Try again</button> <button type="button" class="btn ghost small" data-remove="${esc(j.id)}" aria-label="Remove ${esc(j.name)}">×</button>`
    : j.state === 'dup'
      ? `<button type="button" class="btn soft small" data-anyway="${esc(j.id)}">Upload anyway</button> <button type="button" class="btn ghost small" data-skip="${esc(j.id)}">Skip</button>`
      : j.toyCode ? `<span class="pill">${esc(j.toyCode)}</span>` : '';
  const title = j.toyName && j.toyName !== j.name ? `${j.name} → ${j.toyName}` : j.name;
  return `<li data-job="${esc(j.id)}">${icon}
    <div><div class="nm"><span class="q-pos">${num}.</span> ${esc(title)}</div><div class="st ${cls}">${esc(step)}</div></div>
    <div>${actions}</div></li>`;
}

function listHtml() {
  const s = summary();
  const c = queue.counts();
  let left = 150; // rows drawn at most, so a long list stays quick
  const parts = batches().map((list, i) => {
    const shown = list.slice(0, Math.max(0, left));
    left -= shown.length;
    const when = new Date(list[0].addedAt || list[0].seq / 1000);
    const head = `${list.length} photo${list.length === 1 ? '' : 's'} picked ${when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    const last = lastDone(list);
    const failed = list.filter((j) => j.state === 'error');
    const allGone = failed.length && failed.every((j) => queue.isGone(j));
    const clearBtn = failed.length
      ? `<button type="button" class="btn ghost small q-clear" data-clear-batch="${esc(String(list[0].batch))}">Clear all ${failed.length} ${allGone ? 'missing' : 'failed'}</button>`
      : '';
    return `<div class="q-batch"><div class="q-head"><b>${esc(head)}</b>${last ? ` <span>${esc(last)}</span>` : ''}${clearBtn}</div>
      ${shown.length ? `<ul class="queue">${shown.map((j, k) => rowHtml(j, k + 1)).join('')}</ul>` : ''}
      ${list.length > shown.length ? `<p class="st">and ${list.length - shown.length} more…</p>` : ''}</div>`;
  });
  return `
    <section class="snap-card" aria-live="polite">
      <h2>${esc(s.h)}</h2>
      <p>${esc(s.p)}</p>
      <img class="mascot" src="../assets/img/mascots/auty.webp" alt="" width="76" height="100" loading="lazy" decoding="async">
    </section>
    ${notice ? `<p class="${notice.bad ? 'st bad' : 'st ok'}" role="status">${esc(notice.text)}</p>` : ''}
    ${c.gone ? `<div class="row-actions" style="justify-content:flex-start"><button type="button" class="btn small" data-find="1">Find the ${c.gone} missing photo${c.gone === 1 ? '' : 's'}</button> <button type="button" class="btn ghost small" data-clear="gone">Clear all ${c.gone} missing</button></div>` : ''}
    ${c.retryable > 0 ? `<div class="row-actions" style="justify-content:flex-start"><button type="button" class="btn soft small" data-retry="">Try all ${c.retryable} failed again</button> <button type="button" class="btn ghost small" data-clear="failed">Clear all ${c.retryable} failed</button></div>` : ''}
    ${parts.join('')}
    ${c.done ? '<div class="row-actions" style="justify-content:flex-start"><button type="button" class="btn ghost small" id="clearDone">Clear finished from this list</button></div>' : ''}`;
}

function renderList() {
  const area = root && $('#queueArea', root);
  if (!area) return;
  area.innerHTML = listHtml();
  wireList();
}

function wireList() {
  $$('[data-retry]', root).forEach((b) => b.onclick = () => queue.retry(b.dataset.retry || null));
  // Opens the gallery straight away (it must happen inside the tap), and
  // sends any other failed photos again at the same time.
  $$('[data-find]', root).forEach((b) => b.onclick = () => { $('#findFiles', root)?.click(); queue.retry(null); });
  $$('[data-anyway]', root).forEach((b) => b.onclick = () => queue.allowDup(b.dataset.anyway));
  $$('[data-skip]', root).forEach((b) => b.onclick = () => queue.remove(b.dataset.skip));
  // One tap, no second question: the photo stays in the gallery and nothing
  // in the shop is deleted, and Undo brings the row back for a few seconds.
  $$('[data-remove]', root).forEach((b) => b.onclick = () => clearRows([b.dataset.remove]));
  $$('[data-clear]', root).forEach((b) => b.onclick = () => {
    const want = b.dataset.clear === 'gone' ? (j) => queue.isGone(j) : (j) => j.state === 'error' && !queue.isGone(j);
    clearRows(queue.list().filter(want).map((j) => j.id));
  });
  $$('[data-clear-batch]', root).forEach((b) => b.onclick = () => {
    clearRows(queue.list().filter((j) => String(j.batch) === b.dataset.clearBatch && j.state === 'error').map((j) => j.id));
  });
  const clear = $('#clearDone', root);
  if (clear) clear.onclick = () => queue.clearDone();
}

async function clearRows(ids) {
  if (!ids.length) return;
  const taken = await queue.forget(ids);
  if (!taken.length) return;
  const n = taken.length;
  toastAction(n === 1 ? 'Taken off the list' : `${n} photos taken off the list`, 'Undo', () => queue.undo(taken));
}

function wire() {
  wireList();
  $$('[data-opt="price"]', root).forEach((b) => b.onclick = () => { opts.price = Number(b.dataset.value); render(); });
  $('#otherPrice', root).onchange = (e) => { const v = parseInt(e.target.value, 10); if (v > 0) { opts.price = v; render(); } };
  $$('[data-seg]', root).forEach((b) => b.onclick = () => {
    if (b.dataset.seg === 'naming') setNamingMode(b.dataset.value);
    else if (b.dataset.seg === 'camera') setPref('camera', b.dataset.value);
    else if (b.dataset.seg === 'touchUp' || b.dataset.seg === 'pro') setPref(b.dataset.seg, b.dataset.value === 'on');
    else opts[b.dataset.seg] = b.dataset.value;
    render();
  });
  const shoot = $('#shootBtn', root);
  if (shoot) shoot.onclick = startCamera;
  $('#moreOpts', root).ontoggle = (e) => { moreOpen = e.target.open; };
  $('#boxSel', root).onchange = (e) => { opts.box_id = e.target.value; };
  const drop = $('#drop', root);
  for (const id of ['#files', '#camera', '#folder', '#pack']) {
    $(id, root).onchange = (e) => { const list = [...e.target.files]; e.target.value = ''; addFiles(list); };
  }
  $('#findFiles', root).onchange = (e) => { const list = [...e.target.files]; e.target.value = ''; findMissing(list); };
  root.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  root.ondragleave = () => drop.classList.remove('over');
  root.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); };
  drop.onclick = () => $('#files', root).click();
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') $('#files', root).click(); };
}

// Photos picked to find the ones the app lost: only those are kept.
async function findMissing(list) {
  const before = queue.counts().gone;
  notice = null;
  renderList();
  try {
    const r = await queue.add([...list].filter((f) => isImage(f)), {
      options: { price: opts.price, audience: opts.audience, condition: opts.condition, box_id: opts.box_id, touchUp: prefs().touchUp },
      keyOf: labelKey,
      findOnly: true,
    });
    const other = r.ignored ? ` The other ${r.ignored} photo${r.ignored === 1 ? '' : 's'} you picked ${r.ignored === 1 ? 'was' : 'were'} left alone.` : '';
    notice = r.stillMissing
      ? { bad: !r.found, text: `Found ${r.found} of ${before}, uploading in their old order. ${r.stillMissing} still missing: tap Find again and pick more.${other}` }
      : { bad: false, text: `Found all ${r.found}. Uploading them in their old order.${other}` };
  } catch (e) {
    notice = { bad: true, text: 'Could not save the photos on this phone: ' + friendlyError(e) };
  }
  renderList();
}

// Claude packs carry, next to 001.jpg, 001-cut.png (the toy cut out) and
// 001-plate.jpg (the photo with the toy painted out).
const EXTRA = /-(cut\.png|plate\.jpg)$/i;
const isImage = (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name);
const isVideo = (f) => f.type.startsWith('video/') || /\.(mp4|mov|webm|3gp)$/i.test(f.name);

// Photos, plus any Claude pack (.zip) or labels.csv that came with them.
async function addFiles(list) {
  let files = [...list];
  let labels = new Map();
  const extras = new Map();
  notice = null;
  try {
    for (const zip of files.filter((f) => /\.zip$/i.test(f.name))) {
      for (const entry of await readZip(zip)) {
        if (/\.csv$/i.test(entry.name)) labels = new Map([...labels, ...packLabels(parseCsv(await entry.blob.text()))]);
        else if (EXTRA.test(entry.name)) extras.set(entry.name.toLowerCase(), entry.blob);
        else if (/\.(jpe?g|png|webp)$/i.test(entry.name)) {
          const type = /\.png$/i.test(entry.name) ? 'image/png' : /\.webp$/i.test(entry.name) ? 'image/webp' : 'image/jpeg';
          files.push(new File([entry.blob], entry.name, { type }));
        }
      }
    }
    for (const csv of files.filter((f) => /\.csv$/i.test(f.name))) {
      labels = new Map([...labels, ...packLabels(parseCsv(await csv.text()))]);
    }
  } catch (e) {
    notice = { bad: true, text: 'Could not open the Claude pack: ' + e.message };
  }
  for (const f of files.filter((x) => EXTRA.test(x.name))) extras.set(f.name.toLowerCase(), f);
  files = files.filter((f) => (isImage(f) || isVideo(f)) && !EXTRA.test(f.name));
  if (labels.size) {
    const missing = files.filter((f) => !labels.has(labelKey(f.name))).length;
    notice = { bad: !!missing, text: `${files.length - missing} photo${files.length - missing === 1 ? '' : 's'} named by Claude.`
      + (missing ? ` ${missing} had no line in labels.csv and will be named by the AI or left as "Unnamed toy".` : '') };
  }
  renderList();
  try {
    const { failed } = await queue.add(files, {
      options: { price: opts.price, audience: opts.audience, condition: opts.condition, box_id: opts.box_id, touchUp: prefs().touchUp },
      labels,
      extras,
      group: opts.group === 'on' && !labels.size,
      keyOf: labelKey,
    });
    if (failed) notice = { bad: true, text: `${failed} photo${failed === 1 ? '' : 's'} could not be saved on this phone. Pick them again.` };
  } catch (e) {
    notice = { bad: true, text: 'Could not save the photos on this phone: ' + friendlyError(e) };
  }
  renderList();
}
