// Promos (such as the Christmas Promo): start a promo, tick the toys that go
// on it, choose the discount, and the new prices are worked out and shown
// before anything changes. The website then shows the promo tag, the old
// price crossed out and the new price. Ending the promo puts every toy back
// to its normal price. The database checks the same "Stock list" tick
// (supabase/promos.sql).
import { esc, kwacha, PROMO_KINDS, promoPrice, promoFace } from '../lib.js';
import { supabase, imageUrl, friendlyError } from '../db.js';
import { shared } from './app.js';
import { $, $$, toast, confirmBox, busy } from './ui.js';
import { searchToys, wireSearchBox } from '../search.js';
import { daysOnSite, LAST_CHANCE } from '../slow-lib.js';
import { promoLook, promoOff, stickerUrl, hasNumber, fillStickerNumbers } from '../promo-stickers.js';
import { lookTagHtml, lookPickerHtml, wireLookPicker } from './promo-look.js';
import { socialPack } from './social-pack.js';
import { newFilter, filterToys, filterBarHtml, wireFilterBar, refreshPriceMenu } from './toy-filters.js';

const COLUMNS = 'id,code,name,brand,category,audience,condition,age_range,price,sale_price,is_special,status,quantity,thumb_path,image_path,promo_id,promo_face,approved_at,restocked_at,created_at';
const SHOWN = 200;

let root = null;
let promos = [];
let toys = [];
let promoId = null; // the promo this page works on
let missing = false; // the promos update is not in the database yet
const picked = new Set();
const view = { q: '', kind: 'percent', value: '25', minDays: 0 };
// Type, price, boys/girls, used/new and order, the same as on Stock.
const pf = newFilter();
const pool = () => toys.filter((t) => !t.promo_id);
let fromSlow = false; // opened from Slow toys: a Last chance promo, slow toys first
let suggested = {}; // toy id -> suggested price, from the toys picked in Slow toys
let editLook = null; // { sticker, colour } while the look is being changed
const startLook = { sticker: 'discount-percent', colour: 'yellow' }; // for a new promo

export async function show(main) {
  root = main;
  fromSlow = location.hash.includes('?slow');
  if (fromSlow) {
    Object.assign(view, { minDays: 30, kind: 'percent', value: '20' });
    try { suggested = JSON.parse(sessionStorage.getItem('as-slow-picks') || '{}') || {}; } catch { suggested = {}; }
    if (Object.keys(suggested).length) {
      view.kind = 'suggested';
      for (const id of Object.keys(suggested)) picked.add(id);
    }
  }
  await shared.refresh();
  await load();
}
export function leave() { root = null; }

async function load() {
  const p = await supabase.from('promos').select('*').order('created_at', { ascending: false });
  missing = Boolean(p.error);
  promos = p.data || [];
  const all = [];
  if (!missing) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('toys').select(COLUMNS).in('status', ['available', 'reserved'])
        .order('approved_at', { ascending: false, nullsFirst: false }).range(from, from + 999);
      if (error) throw error;
      all.push(...data);
      if (data.length < 1000) break;
    }
  }
  toys = all;
  const running = promos.filter((x) => x.active);
  // From Slow toys: work on the Last chance promo, or start one.
  if (fromSlow && !running.some((x) => x.id === promoId)) promoId = running.find((x) => x.label.trim().toLowerCase() === LAST_CHANCE.toLowerCase())?.id || null;
  else if (!running.some((x) => x.id === promoId)) promoId = running[0]?.id || null;
  for (const id of [...picked]) if (!toys.some((t) => t.id === id && !t.promo_id)) picked.delete(id);
  render();
}

const current = () => promos.find((x) => x.id === promoId && x.active) || null;
const onPromo = (p) => toys.filter((t) => t.promo_id === p.id);
const faceImg = (t, size = 34) => `<img class="promo-face" src="../assets/img/promo/${promoFace(t)}.svg" alt="${promoFace(t) === 'elf' ? 'Elf' : 'Santa'}" width="${size}" height="${size}">`;
const tagPreview = (p, t = null) => lookTagHtml(promoLook(p), p.label, t ? promoOff(t) : '25%');
// The small sticker on each toy's row, with that toy's own saving.
function rowSticker(t, look) {
  if (look.sticker === 'none') return '<span></span>';
  const num = hasNumber(look.sticker) ? promoOff(t) : '';
  return `<span class="row-sticker"><img src="${esc(stickerUrl(look.sticker, true))}" alt=""${num ? ` data-sticker="${esc(look.sticker)}" data-num="${esc(num)}"` : ''}></span>`;
}

function render() {
  if (!root) return;
  if (missing) {
    root.innerHTML = `
      <div class="page-head"><h1>Promos</h1></div>
      <div class="card-box"><h2>Promos are not switched on yet</h2>
        <p class="sub">The database needs the promos update (supabase/promos.sql) first.</p></div>`;
    return;
  }
  const p = current();
  root.innerHTML = p ? runningHtml(p) : startHtml();
  wire(p);
  fillStickerNumbers(root);
}

function startHtml() {
  const ended = promos.filter((x) => !x.active).slice(0, 5);
  return `
    <div class="page-head"><h1>Promos</h1></div>
    <p class="lead">A promo puts a tag on the toys you pick and lowers their price. The website shows the old price crossed out next to the new one.</p>
    ${picked.size ? `<p class="lead slow-note">${picked.size} toy${picked.size === 1 ? '' : 's'} from Slow toys ${picked.size === 1 ? 'is' : 'are'} waiting. Start the promo, then check the prices before anything shows on the website.</p>` : ''}
    <form class="card-box" id="startForm">
      <h2>Start a promo</h2>
      <label class="field"><span>Name on the tag</span><input type="text" name="label" maxlength="40" required value="${fromSlow ? LAST_CHANCE : ''}" placeholder="Big Discount"></label>
      <h3 class="look-h">Sticker and colour</h3>
      <div id="startLook">${lookPickerHtml(startLook, fromSlow ? LAST_CHANCE : 'Big Discount')}</div>
      <div class="row-actions"><button class="btn go" type="submit">Start the promo</button></div>
    </form>
    ${ended.length ? `<h2 class="promo-h">Promos that ended</h2>
      <div class="list">${ended.map((x) => `<div class="item-row promo-old"><span></span><span></span><div><div class="nm">${esc(x.label)}</div>
        <div class="mt">Ended ${esc(new Date(x.ended_at || x.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }))}</div></div><span></span></div>`).join('')}</div>` : ''}`;
}

function runningHtml(p) {
  const on = onPromo(p);
  const running = promos.filter((x) => x.active);
  return `
    <div class="page-head"><h1>Promos</h1>
      ${running.length > 1 ? `<select id="pickPromo">${running.map((x) => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>` : ''}
      <button class="btn ghost small" id="newPromo">Start another promo</button></div>
    <div class="card-box promo-now">
      <div class="promo-now-top">${tagPreview(p, on[0])}<span class="sub">${on.length} toy${on.length === 1 ? '' : 's'} on it</span></div>
      <button class="btn ghost small" id="lookBtn">${editLook ? 'Close' : 'Sticker and colour'}</button>
      <button class="btn small" id="promoPack" ${on.length ? '' : 'disabled'} title="A cover for the promo, then every toy on it with the promo tag and price, and captions">Social pack: ${esc(p.label)}</button>
      <a class="btn ghost small" href="../" target="_blank" rel="noopener">See it on the website</a>
      <button class="btn danger small" id="endPromo">End the promo</button>
    </div>
    ${editLook ? `<div class="card-box" id="lookBox"><h2>Sticker and colour</h2>${lookPickerHtml(editLook, p.label)}
      <div class="row-actions"><button class="btn go" id="saveLook">Save and show on the website</button><button class="btn ghost" id="cancelLook">Cancel</button></div></div>` : ''}

    <h2 class="promo-h">On the ${esc(p.label)} (${on.length})</h2>
    ${on.length ? `<div class="list">${on.map((t) => `
      <div class="item-row promo-row" data-id="${t.id}">
        ${promoLook(p).sticker === 'christmas' ? `<button type="button" class="face-btn" data-face="${t.id}" title="Swap Santa and the elf">${faceImg(t)}</button>` : rowSticker(t, promoLook(p))}
        <img src="${esc(imageUrl(t.thumb_path || t.image_path))}" alt="" loading="lazy" decoding="async">
        <div><div class="nm">${esc(t.name)}</div><div class="mt">${esc(t.code)}${t.category ? ' · ' + esc(t.category) : ''}</div></div>
        <div class="promo-price"><b>${kwacha(t.sale_price)}</b> <s>${kwacha(t.price)}</s>
          <button type="button" class="btn ghost small" data-remove="${t.id}">Take off</button></div>
      </div>`).join('')}</div>` : '<p class="lead">No toys yet. Tick toys below and choose the discount.</p>'}

    <h2 class="promo-h">Add toys</h2>
    <div class="toolbar">
      <input type="search" id="pq" placeholder="Search toys: teddy, car, AS-0012…" value="${esc(view.q)}" autocomplete="off" autocapitalize="off" spellcheck="false">
      <button class="btn small search-go" type="button" id="pqGo">Search</button>
      <span class="tf-wrap" id="pFilters">${filterBarHtml(pf, pool())}</span>
      <select id="pDays" aria-label="Time on the site">${[[0, 'Any time on the site'], [30, 'On the site 30+ days'], [45, 'On the site 45+ days'], [60, 'On the site 60+ days']].map(([d, l]) => `<option value="${d}" ${view.minDays === d ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button class="btn ghost small" type="button" id="tickShown">Tick all shown</button>
    </div>
    <div id="pickList"></div>
    <div id="promoBar"></div>`;
}

function candidates() {
  let list = filterToys(pool(), pf);
  if (view.minDays) {
    list = list.filter((t) => daysOnSite(t) >= view.minDays);
    if (pf.sort === 'new') list.sort((a, b) => daysOnSite(b) - daysOnSite(a));
  }
  if (view.q) list = searchToys(list, view.q).toys;
  // Toys picked in Slow toys come first.
  if (Object.keys(suggested).length) list = [...list.filter((t) => picked.has(t.id)), ...list.filter((t) => !picked.has(t.id))];
  return list;
}

// The new price for a toy with the discount chosen in the bar.
const newPrice = (t) => (view.kind === 'suggested'
  ? (suggested[t.id] != null && suggested[t.id] < t.price ? suggested[t.id] : null)
  : promoPrice(t.price, view.kind, view.value));

function drawPickList() {
  const box = $('#pickList', root);
  if (!box) return;
  const list = candidates();
  box.innerHTML = `
    <p class="lead" style="margin:0 0 10px">${list.length} toy${list.length === 1 ? '' : 's'}${picked.size ? ` · ${picked.size} ticked` : ''}</p>
    <div class="list">${list.slice(0, SHOWN).map((t) => {
      const np = picked.has(t.id) ? newPrice(t) : null;
      const special = t.sale_price !== null && t.sale_price < t.price;
      return `
      <label class="item-row promo-pick" data-id="${t.id}">
        <input type="checkbox" data-pick="${t.id}" ${picked.has(t.id) ? 'checked' : ''} aria-label="Tick ${esc(t.name)}">
        <img src="${esc(imageUrl(t.thumb_path || t.image_path))}" alt="" loading="lazy" decoding="async">
        <div><div class="nm">${esc(t.name)}</div><div class="mt">${esc(t.code)}${t.category ? ' · ' + esc(t.category) : ''}${view.minDays ? ` · ${daysOnSite(t)} days` : ''}${special ? ` · now special at ${kwacha(t.sale_price)}` : ''}</div></div>
        <div class="promo-price">${picked.has(t.id)
          ? (np === null ? `<span class="warn-text">Discount too small</span><br><span>${kwacha(t.price)}</span>` : `<b>${kwacha(np)}</b> <s>${kwacha(t.price)}</s>`)
          : `<span>${kwacha(t.price)}</span>`}</div>
      </label>`;
    }).join('')}
    ${list.length > SHOWN ? `<p class="lead">Showing the first ${SHOWN}. Search or pick a type to find others.</p>` : ''}</div>`;
  $$('[data-pick]', box).forEach((c) => c.onchange = () => {
    if (c.checked) picked.add(c.dataset.pick); else picked.delete(c.dataset.pick);
    drawPickList();
    drawBar();
  });
}

function drawBar() {
  const bar = $('#promoBar', root);
  const p = current();
  if (!bar || !p) return;
  if (!picked.size) { bar.innerHTML = ''; return; }
  const chosen = toys.filter((t) => picked.has(t.id));
  const ok = chosen.filter((t) => newPrice(t) !== null);
  bar.innerHTML = `
    <div class="bulkbar promo-bar">
      <strong>${picked.size} ticked</strong>
      <div class="qp-unit promo-kind" role="group" aria-label="Kind of discount">${Object.entries({ ...(Object.keys(suggested).length ? { suggested: 'Suggested' } : {}), ...PROMO_KINDS }).map(([k, l]) => `<button type="button" data-kind="${k}" aria-pressed="${view.kind === k}">${l}</button>`).join('')}</div>
      ${view.kind === 'suggested' ? '' : `<input type="number" id="pValue" min="1" inputmode="numeric" value="${esc(view.value)}" aria-label="Discount" style="width:90px">`}
      <button class="btn small" id="applyPromo" ${ok.length ? '' : 'disabled'}>Put ${ok.length} on ${esc(p.label)}</button>
      <button class="btn small" id="clearPicks">Clear</button>
      ${view.kind === 'percent' ? '<small>Prices are rounded to the nearest K5.</small>' : view.kind === 'amount' ? '<small>Each ticked toy comes down by this many kwacha.</small>' : view.kind === 'price' ? '<small>Every ticked toy goes to this one price.</small>' : ''}
    </div>`;
  const value = $('#pValue', bar);
  $$('[data-kind]', bar).forEach((b) => b.onclick = () => { view.kind = b.dataset.kind; drawPickList(); drawBar(); $('#pValue', bar)?.focus(); });
  // Redraw the prices as they type, but keep the box in place.
  if (value) value.oninput = () => { view.value = value.value; drawPickList(); refreshApply(); };
  $('#clearPicks', bar).onclick = () => { picked.clear(); drawPickList(); drawBar(); };
  $('#applyPromo', bar).onclick = (e) => apply(e.currentTarget);
}

function refreshApply() {
  const p = current();
  const btn = $('#applyPromo', root);
  if (!btn || !p) return;
  const ok = toys.filter((t) => picked.has(t.id) && newPrice(t) !== null).length;
  btn.textContent = `Put ${ok} on ${p.label}`;
  btn.disabled = !ok;
}

async function apply(btn) {
  const p = current();
  const chosen = toys.filter((t) => picked.has(t.id));
  const items = chosen.map((t) => ({ id: t.id, price: newPrice(t) })).filter((x) => x.price !== null);
  const skipped = chosen.length - items.length;
  if (!items.length) return;
  // Nothing shows on the website until the owner says so.
  if (!await confirmBox(`${items.length} toy${items.length === 1 ? '' : 's'} will show the “${p.label}” tag and the new price on the website now.`, { ok: 'Show on the website' })) return;
  busy(btn, true, 'Saving…');
  const { data, error } = await supabase.rpc('promo_add_toys', { p_promo: p.id, p_items: items });
  busy(btn, false);
  if (error) return toast(friendlyError(error), true);
  picked.clear();
  if (Object.keys(suggested).length) {
    suggested = {};
    try { sessionStorage.removeItem('as-slow-picks'); } catch { /* private mode */ }
    if (view.kind === 'suggested') view.kind = 'percent';
  }
  toast(`${data} toy${data === 1 ? ' is' : 's are'} on the ${p.label}.${skipped ? ` ${skipped} left out: the discount was too small for them.` : ''}`);
  await load();
}

// Save a promo's sticker and colour. Returns a problem to show, or ''.
async function saveLook(id, look) {
  const { error } = await supabase.rpc('promo_set_look', { p_promo: id, p_sticker: look.sticker, p_colour: look.colour });
  if (!error) return '';
  if (/promo_set_look|schema cache|does not exist/i.test(error.message || '')) return 'Stickers are not switched on in the database yet (supabase/promo-look.sql).';
  return friendlyError(error);
}

function wire(p) {
  const start = $('#startForm', root);
  if (start) {
    wireLookPicker($('#startLook', root), startLook, () => start.label.value.trim() || 'Big Discount');
    start.label.oninput = () => { $('#startLook .look-live', root).innerHTML = lookTagHtml(startLook, start.label.value.trim() || 'Big Discount'); fillStickerNumbers(root); };
    start.onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(start);
      const btn = start.querySelector('button[type=submit]');
      busy(btn, true, 'Starting…');
      const { data, error } = await supabase.rpc('promo_start', { p_label: String(f.get('label') || '').trim(), p_theme: startLook.sticker === 'christmas' ? 'christmas' : 'plain' });
      if (error) { busy(btn, false); return toast(friendlyError(error), true); }
      const look = await saveLook(data, startLook);
      busy(btn, false);
      if (look) toast(look, true);
      promoId = data;
      await load();
    };
    return;
  }
  if (!p) return;
  $('#pickPromo', root)?.addEventListener('change', (e) => { promoId = e.target.value; editLook = null; render(); });
  $('#lookBtn', root).onclick = () => { editLook = editLook ? null : { sticker: promoLook(p).sticker, colour: promoLook(p).colour }; render(); };
  const lookBox = $('#lookBox', root);
  if (lookBox) {
    wireLookPicker(lookBox, editLook, () => p.label);
    $('#cancelLook', root).onclick = () => { editLook = null; render(); };
    $('#saveLook', root).onclick = async (e) => {
      busy(e.currentTarget, true, 'Saving…');
      const problem = await saveLook(p.id, editLook);
      if (problem) { busy(e.currentTarget, false); return toast(problem, true); }
      editLook = null;
      toast(`The ${p.label} tag has its new look on the website.`);
      await load();
    };
  }
  $('#promoPack', root).onclick = async (e) => {
    const btn = e.currentTarget;
    busy(btn, true, 'Getting the toys…');
    const { data, error } = await supabase.from('toys').select('*').eq('promo_id', p.id).in('status', ['available', 'reserved']);
    busy(btn, false);
    if (error) return toast(friendlyError(error), true);
    await socialPack(data || [], btn, { promo: p });
  };
  $('#newPromo', root).onclick = () => { promoId = null; root.innerHTML = startHtml(); wire(null); };
  $('#endPromo', root).onclick = async () => {
    const n = onPromo(p).length;
    if (!await confirmBox(`End the ${p.label}? ${n} toy${n === 1 ? '' : 's'} go back to the normal price and the tag comes off the website.`, { ok: 'End the promo', danger: true })) return;
    const { error } = await supabase.rpc('promo_end', { p_promo: p.id });
    if (error) return toast(friendlyError(error), true);
    toast(`The ${p.label} has ended. Prices are back to normal.`);
    promoId = null;
    await load();
  };
  $$('[data-remove]', root).forEach((b) => b.onclick = async () => {
    busy(b, true, '…');
    const { error } = await supabase.rpc('promo_remove_toys', { p_ids: [b.dataset.remove] });
    if (error) { busy(b, false); return toast(friendlyError(error), true); }
    await load();
  });
  $$('[data-face]', root).forEach((b) => b.onclick = async () => {
    const t = toys.find((x) => x.id === b.dataset.face);
    const next = promoFace(t) === 'santa' ? 'elf' : 'santa';
    const { error } = await supabase.rpc('promo_set_face', { p_id: t.id, p_face: next });
    if (error) return toast(friendlyError(error), true);
    t.promo_face = next;
    b.innerHTML = faceImg(t);
  });
  wireSearchBox($('#pq', root), (v) => { view.q = v; drawPickList(); }, { button: $('#pqGo', root) });
  const wireFilters = () => wireFilterBar($('#pFilters', root), pf, (f, { redraw = false } = {}) => {
    if (redraw) { $('#pFilters', root).innerHTML = filterBarHtml(pf, pool()); wireFilters(); } else refreshPriceMenu($('#pFilters', root), pf, pool());
    drawPickList();
  });
  wireFilters();
  $('#pDays', root).onchange = (e) => { view.minDays = Number(e.target.value); drawPickList(); };
  $('#tickShown', root).onclick = () => {
    for (const t of candidates().slice(0, SHOWN)) picked.add(t.id);
    drawPickList();
    drawBar();
  };
  drawPickList();
  drawBar();
}
