import { esc, kwacha, AGES, AUDIENCES, CONDITIONS, effectivePrice, isNewStock, parseCsv, toCsv, legacyRowToToy, shopLink,
  priceRange, inPriceRange, stockPriceOptions, pricePackTitle, priceWords, sortByPrice, batchPriceChanges, rangeLabel } from '../lib.js';
import { supabase, imageUrl, friendlyError } from '../db.js';
import { shared, refreshBadges, can } from './app.js';
import { $, $$, toast, openPanel, closePanel, confirmBox, seg, download, busy, dateLabel } from './ui.js';
import { reframe, replacePhoto, deleteToyFiles, flipToy, framedBlob } from './photos.js';
import { openAdjust } from './adjust.js';
import { prefs } from './prefs.js';
import { makeZip } from '../unzip.js';
import { mediaHtml, wireMedia } from './media.js';
import { scoreToy, searchToys, wireSearchBox } from '../search.js';
import { openCatalog } from './catalog.js';

const STATUS_LABEL = {
  available: 'In shop', review: 'Needs review', reserved: 'On hold', sold: 'Sold', damaged: 'Damaged', hidden: 'Hidden',
};
// price: '' (any), 'r:51-100' (a range), 'p:80' (one price) or 'custom'
// (from min to max). sort: 'new', 'low' (cheapest first) or 'high'.
const filter = { q: '', status: 'instock', audience: '', condition: '', category: '', box: '', price: '', min: '', max: '', sort: 'new' };
const pickedRange = () => priceRange(filter.price, filter);
// "at K80", "up to K50", "K51 to K100", "over K500".
const rangeText = (r) => (r.min === r.max ? `at ${kwacha(r.min)}` : r.max === Infinity || !r.min ? priceWords(r) : rangeLabel(r.min, r.max));
let root = null;
let toys = [];
const selected = new Set();

export async function show(main) {
  root = main;
  await load();
}
export function leave() { root = null; }

async function load() {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('toys').select('*').order('created_at', { ascending: false }).range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) break;
  }
  toys = all;
  render();
  // #stock?toy=<id> (from Review's possible duplicates) opens that toy.
  const want = new URLSearchParams(location.hash.split('?')[1] || '').get('toy');
  const t = want && toys.find((x) => x.id === want);
  if (t && can('inventory')) edit(t);
}

// Typed in at the till: off the website until it has a photo.
const needsTillPhoto = (t) => Boolean(t.till_added_at) && !t.image_path;

function matches(t, { anyPrice = false } = {}) {
  const f = filter;
  if (!anyPrice && !inPriceRange(t, pickedRange())) return false;
  if (f.status === 'instock' && !['available', 'reserved'].includes(t.status)) return false;
  if (f.status === 'till' && !needsTillPhoto(t)) return false;
  if (f.status && !['instock', 'till'].includes(f.status) && t.status !== f.status) return false;
  if (f.audience && t.audience !== f.audience) return false;
  if (f.condition && t.condition !== f.condition) return false;
  if (f.category && t.category !== f.category) return false;
  if (f.box && t.box_id !== f.box) return false;
  return true;
}

// The toys the filters and search pick, best search matches first.
// Search forgives spelling slips and finds related words (search.js).
function listed() {
  const list = toys.filter((t) => matches(t));
  const found = filter.q ? searchToys(list, filter.q) : { toys: list, close: false };
  return { ...found, toys: sortByPrice(found.toys, filter.sort) };
}

// The price menu: wide ranges, then every price a toy is at now, each with
// how many toys (of the other filters) it holds.
function priceMenu() {
  const { ranges, prices } = stockPriceOptions(toys.filter((t) => matches(t, { anyPrice: true })));
  const opt = (o) => `<option value="${o.value}" ${filter.price === o.value ? 'selected' : ''}>${esc(o.label)} (${o.count})</option>`;
  // A price picked before that no toy is at now stays in the menu.
  const lost = filter.price.startsWith('p:') && !prices.some((o) => o.value === filter.price)
    ? opt({ value: filter.price, label: kwacha(filter.price.slice(2)), count: 0 }) : '';
  return `<option value="">Any price</option>
    <optgroup label="Price range">${ranges.map(opt).join('')}</optgroup>
    <optgroup label="One price">${lost}${prices.map(opt).join('')}</optgroup>
    <option value="custom" ${filter.price === 'custom' ? 'selected' : ''}>Choose from and to…</option>`;
}

// The top of the page (buttons, search box, filters) is drawn once; only the
// list below it is redrawn, so the search box is never rebuilt while in use.
function render() {
  if (!root) return;
  if (!root.querySelector('#invBody')) {
    root.innerHTML = `
    <div class="page-head">
      <h1>${can('inventory') ? 'Stock' : 'Toys'}</h1>
      ${can('catalog') ? `<button class="btn small" id="catalogBtn" title="A link and a picture of the toys listed below (in the shop), to send to customers">Catalog</button>
      <button class="btn small" id="socialPack" title="A cover picture, then the framed pictures and captions of the toys listed below, for Facebook and the other pages">Social media pack</button>` : ''}
      ${can('inventory') ? `<button class="btn ghost small" id="exportCsv">Export CSV</button>
      <label class="btn ghost small">Import CSV<input type="file" accept=".csv,text/csv" id="importCsv" hidden></label>` : ''}
    </div>
    <nav class="stories" aria-label="Stock jobs" id="invStories"></nav>
    <div class="toolbar">
      <input type="search" id="q" placeholder="Search toys: teddy, car, AS-0012…" value="${esc(filter.q)}" autocomplete="off" autocapitalize="off" spellcheck="false">
      <button class="btn small search-go" type="button" id="qGo">Search</button>
      <select id="fStatus">
        <option value="instock" ${filter.status === 'instock' ? 'selected' : ''}>In shop and on hold</option>
        <option value="" ${filter.status === '' ? 'selected' : ''}>Everything</option>
        <option value="till" ${filter.status === 'till' ? 'selected' : ''}>Added at the till, needs a photo</option>
        ${Object.entries(STATUS_LABEL).map(([v, l]) => `<option value="${v}" ${filter.status === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <select id="fAudience"><option value="">Boys, girls, neutral</option>${Object.entries(AUDIENCES).map(([v, a]) => `<option value="${v}" ${filter.audience === v ? 'selected' : ''}>${a.label}</option>`).join('')}</select>
      <select id="fCondition"><option value="">Used and new</option>${Object.entries(CONDITIONS).map(([v, l]) => `<option value="${v}" ${filter.condition === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select id="fCategory"><option value="">All types</option>${shared.categories.map((c) => `<option ${filter.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select id="fBox"><option value="">All boxes</option>${shared.boxes.map((b) => `<option ${filter.box === b.id ? 'selected' : ''}>${esc(b.id)}</option>`).join('')}</select>
      <select id="fPrice" aria-label="Price"></select>
      <span class="price-custom" id="priceCustom" ${filter.price === 'custom' ? '' : 'hidden'}>
        <label>From K<input type="number" inputmode="numeric" min="0" id="fMin" value="${esc(filter.min)}" placeholder="0"></label>
        <label>to K<input type="number" inputmode="numeric" min="0" id="fMax" value="${esc(filter.max)}" placeholder="any"></label>
      </span>
      <select id="fSort" aria-label="Order">
        <option value="new" ${filter.sort === 'new' ? 'selected' : ''}>Newest first</option>
        <option value="low" ${filter.sort === 'low' ? 'selected' : ''}>Cheapest first</option>
        <option value="high" ${filter.sort === 'high' ? 'selected' : ''}>Priciest first</option>
      </select>
    </div>
    <div id="invBody"></div>
    <div class="mobile-more"><a class="btn ghost" href="../" target="_blank">View shop</a></div>`;
    wireTop();
  }
  const found = listed();
  const list = found.toys;
  // Pick a type (Learning Toys…) and the pack button says so: one tap makes
  // that type's pack, cover first, for an ad about the type.
  const packBtn = $('#socialPack', root);
  const range = pickedRange();
  const packName = [filter.category, range && (range.min === range.max ? kwacha(range.min) : rangeText(range))].filter(Boolean).join(', ');
  if (packBtn && packBtn.dataset.busy !== '1') packBtn.textContent = packName ? `Social pack: ${packName}` : 'Social media pack';
  $('#fPrice', root).innerHTML = priceMenu();
  const value = list.filter((t) => ['available', 'reserved'].includes(t.status)).reduce((s, t) => s + effectivePrice(t) * t.quantity, 0);
  $('#invStories', root).innerHTML = `
      ${can('upload') ? '<a class="story" href="#upload"><div class="ring"><div class="in">📷</div></div>Snap</a>' : ''}
      ${can('review') ? `<a class="story ${toys.some((t) => t.status === 'review') ? '' : 'quiet'}" href="#review"><div class="ring"><div class="in">${toys.filter((t) => t.status === 'review').length}</div></div>Review</a>` : ''}
      ${can('inventory') ? '<a class="story quiet" href="#boxes"><div class="ring"><div class="in">📦</div></div>Boxes</a>' : ''}
      ${can('inventory') ? `<a class="story ${toys.some((t) => t.promo_id) ? '' : 'quiet'}" href="#promo"><div class="ring"><div class="in"><img src="../assets/img/promo/santa.svg" alt="" width="38" height="38"></div></div>Promos</a>` : ''}
      ${can('inventory') ? '<a class="story quiet" href="#slow"><div class="ring"><div class="in">⏳</div></div>Slow toys</a>' : ''}
`;
  $('#invBody', root).innerHTML = `
    <p class="lead" style="margin:0 0 10px">${found.close ? `No toy matches every word of “${esc(filter.q)}”. Closest: ` : ''}${list.length} toy${list.length === 1 ? '' : 's'}${range ? ` ${esc(rangeText(range))}` : ''}${value ? ` · shop value ${kwacha(value)}` : ''}
      ${list.length ? (list.every((t) => selected.has(t.id))
        ? '<button class="btn ghost small tick-all" id="tickAll" data-on="0">Untick all</button>'
        : `<button class="btn ghost small tick-all" id="tickAll" data-on="1">Tick all ${list.length}</button>`) : ''}</p>
    <div class="list">${list.slice(0, 400).map(rowHtml).join('')}
      ${list.length > 400 ? `<p class="lead">Showing the first 400. Use search or filters to find others.</p>` : ''}
    </div>
    ${selected.size ? `
      <div class="bulkbar">
        <strong>${selected.size} selected</strong>
        ${can('till') ? '<button class="btn small" data-bulk="sell">Sell in shop</button>' : ''}
        ${can('inventory') ? `<button class="btn small" data-bulk="price">Change price</button>
        <button class="btn small" data-bulk="special">Make special</button>
        <button class="btn small" data-bulk="unspecial">Remove special</button>
        <button class="btn small" data-bulk="feature">Pin to top of shop</button>
        <button class="btn small" data-bulk="unfeature">Unpin from top</button>
        <button class="btn small" data-bulk="show">Show in shop</button>
        <button class="btn small" data-bulk="hide">Hide</button>` : ''}
        ${can('catalog') ? `<button class="btn small" data-bulk="catalog">Catalog</button>
        <button class="btn small" data-bulk="social">Social media pack</button>` : ''}
        <button class="btn small" data-bulk="clear">Clear</button>
      </div>` : ''}
`;
  wire();
}

// One toy in the list: name with its price next to it, and on the right a
// quick price box, so prices can be changed going down the list without
// opening each toy. Toys on hold or sold show their price only.
// K or %: the last one picked stays for the next rows.
let qpUnit = 'pct';
const canQuick = (t) => can('inventory') && !['reserved', 'sold'].includes(t.status);
function rowHtml(t) {
  const p = effectivePrice(t);
  const special = p < t.price;
  return `
      <div class="item-row stock-row" data-id="${t.id}">
        <input type="checkbox" data-pick="${t.id}" ${selected.has(t.id) ? 'checked' : ''} aria-label="Select ${esc(t.name)}">
        <img src="${esc(imageUrl(t.thumb_path || t.image_path))}" alt="" loading="lazy" decoding="async">
        <div class="row-main"><div class="nm">${esc(t.name)} <span class="row-price">${kwacha(p)}${special ? ` <s>${kwacha(t.price)}</s>` : ''}</span></div>
          <div class="mt">${esc(t.code)} · ${esc(AUDIENCES[t.audience]?.label)} · ${esc(CONDITIONS[t.condition])}${t.box_id ? ' · ' + esc(t.box_id) : ''}${t.quantity > 1 ? ` · ${t.quantity} left` : ''}${isNewStock(t) ? ' · <span class="stock-tag inline">New stock</span>' : ''}${needsTillPhoto(t) ? ' · <span class="warn-text">Added at the till: needs a photo</span>' : ''}
            <span class="pill ${t.status}">${STATUS_LABEL[t.status]}</span></div></div>
        ${canQuick(t) ? `<div class="quick-price" data-quick="${t.id}">
          <label class="qp-box"><span><i class="qp-word">Price </i>K</span><input type="number" inputmode="numeric" min="1" data-qp="price" value="${t.price}" aria-label="Price of ${esc(t.name)}"></label>
          <label class="qp-box"><span>Off</span><input type="number" inputmode="decimal" min="0" data-qp="off" value="" placeholder="0" aria-label="Discount on ${esc(t.name)}"></label>
          <div class="qp-unit" role="group" aria-label="Discount in kwacha or percent"><button type="button" data-qp-unit="k" aria-pressed="${qpUnit === 'k'}">K</button><button type="button" data-qp-unit="pct" aria-pressed="${qpUnit === 'pct'}">%</button></div>
          <span class="qp-sum" data-qp="sum">${special ? `Special ${kwacha(p)}` : ''}</span>
          <button type="button" class="btn small" data-qp="save">Save</button>
          ${special ? '<button type="button" class="linkish qp-end" data-qp="end">End special</button>' : ''}
        </div>` : ''}
      </div>`;
}

// What the quick box would save: a new price, and a special price when a
// discount (K or %) is typed. The discount works off the new price.
function quickPlan(t, box) {
  const price = Math.round(Number($('[data-qp=price]', box).value));
  const off = Number($('[data-qp=off]', box).value);
  const pct = $('[data-qp-unit=pct]', box).getAttribute('aria-pressed') === 'true';
  if (!(price > 0)) return { error: 'Type a price above K0.' };
  const changes = {};
  if (price !== t.price) changes.price = price;
  if (off > 0) {
    const sale = Math.round(pct ? price * (1 - off / 100) : price - off);
    if (!(sale > 0) || sale >= price) return { error: pct ? 'Take off less than 100%.' : `Take off less than ${kwacha(price)}.` };
    Object.assign(changes, { sale_price: sale, is_special: true });
  } else if (t.sale_price !== null && t.sale_price !== undefined && t.sale_price >= price) {
    // The special would no longer be below the price, so it comes off.
    Object.assign(changes, { sale_price: null, is_special: false });
  }
  return { changes, price, sale: changes.sale_price ?? (t.sale_price !== null && t.sale_price !== undefined && !('sale_price' in changes) ? t.sale_price : null) };
}

function wireQuick(box) {
  const t = toys.find((x) => x.id === box.dataset.quick);
  if (!t) return;
  box.addEventListener('click', (e) => e.stopPropagation());
  const sum = () => {
    const plan = quickPlan(t, box);
    const out = $('[data-qp=sum]', box);
    out.classList.toggle('warn-text', Boolean(plan.error));
    out.textContent = plan.error || (plan.sale ? `Special ${kwacha(plan.sale)}` : '');
  };
  $$('[data-qp-unit]', box).forEach((b) => b.onclick = () => {
    $$('[data-qp-unit]', box).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    qpUnit = b.dataset.qpUnit;
    sum();
  });
  $$('input', box).forEach((i) => {
    i.oninput = sum;
    i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); saveQuick(t, box, { next: true }); } };
  });
  $('[data-qp=save]', box).onclick = () => saveQuick(t, box);
  $('[data-qp=end]', box)?.addEventListener('click', () => saveQuick(t, box, { changes: { sale_price: null, is_special: false } }));
}

// Saves one toy's price, redraws just that row and, after Enter, moves to
// the next toy's price so the list can be worked down quickly.
async function saveQuick(t, box, { next = false, changes = null } = {}) {
  const plan = changes ? { changes } : quickPlan(t, box);
  if (plan.error) return toast(plan.error, true);
  const row = box.closest('.item-row');
  const after = () => {
    if (!next) return;
    const nextRow = row.nextElementSibling?.matches('.item-row') ? row.nextElementSibling : null;
    const inp = nextRow?.querySelector('[data-qp=price]');
    if (inp) { inp.focus(); inp.select(); }
  };
  if (!Object.keys(plan.changes).length) return after();
  const btn = $('[data-qp=save]', box);
  busy(btn, true, 'Saving…');
  const { error } = await supabase.from('toys').update(plan.changes).eq('id', t.id).not('status', 'in', '(reserved,sold)');
  if (error) { busy(btn, false); return toast(friendlyError(error), true); }
  Object.assign(t, plan.changes);
  const fresh = document.createElement('div');
  fresh.innerHTML = rowHtml(t).trim();
  const newRow = fresh.firstElementChild;
  row.replaceWith(newRow);
  wireRow(newRow);
  newRow.classList.add('saved');
  toast(`${t.name}: ${kwacha(effectivePrice(t))}${effectivePrice(t) < t.price ? ` (was ${kwacha(t.price)})` : ''}`);
  const nextRow = newRow.nextElementSibling?.matches('.item-row') ? newRow.nextElementSibling : null;
  if (next) { const inp = nextRow?.querySelector('[data-qp=price]'); if (inp) { inp.focus(); inp.select(); } }
}

function wireTop() {
  // Search runs on Search / Enter or when the box is left, never while typing.
  wireSearchBox($('#q', root), (text) => { filter.q = text; render(); }, { button: $('#qGo', root) });
  for (const [id, key] of [['#fStatus', 'status'], ['#fAudience', 'audience'], ['#fCondition', 'condition'], ['#fCategory', 'category'], ['#fBox', 'box'], ['#fSort', 'sort']]) {
    $(id, root).onchange = (e) => { filter[key] = e.target.value; render(); };
  }
  $('#fPrice', root).onchange = (e) => {
    filter.price = e.target.value;
    $('#priceCustom', root).hidden = filter.price !== 'custom';
    if (filter.price === 'custom') $('#fMin', root).focus();
    render();
  };
  // From and to run when the box is left or Enter is pressed, not every key.
  for (const [id, key] of [['#fMin', 'min'], ['#fMax', 'max']]) {
    $(id, root).onchange = (e) => { filter[key] = e.target.value; render(); };
  }
  if (can('inventory')) {
    $('#exportCsv', root).onclick = exportCsv;
    $('#importCsv', root).onchange = (e) => importCsv(e.target.files[0]);
  }
  if (can('catalog')) {
    $('#socialPack', root).onclick = (e) => socialPack(listed().toys, e.currentTarget, { category: filter.category, range: pickedRange() });
    $('#catalogBtn', root).onclick = () => openCatalog(listed().toys);
  }
}

function wireRow(row) {
  row.addEventListener('click', (e) => {
    if (e.target.matches('input[type=checkbox]')) return;
    // Without the stock tick a toy cannot be changed: tapping it ticks it.
    if (!can('inventory')) { const c = row.querySelector('[data-pick]'); c.checked = !c.checked; c.onchange(); return; }
    edit(toys.find((t) => t.id === row.dataset.id));
  });
  const c = row.querySelector('[data-pick]');
  c.onchange = () => {
    if (c.checked) selected.add(c.dataset.pick); else selected.delete(c.dataset.pick);
    render();
  };
  const box = row.querySelector('[data-quick]');
  if (box) wireQuick(box);
}

function wire() {
  $$('.item-row', root).forEach(wireRow);
  $$('[data-bulk]', root).forEach((b) => b.onclick = () => bulk(b.dataset.bulk, b));
  $('#tickAll', root)?.addEventListener('click', (e) => {
    const on = e.currentTarget.dataset.on === '1';
    for (const t of listed().toys) { if (on) selected.add(t.id); else selected.delete(t.id); }
    render();
  });
}

async function bulk(action, button) {
  const ids = [...selected];
  const picked = toys.filter((t) => selected.has(t.id));
  if (action === 'clear') { selected.clear(); return render(); }
  if (action === 'sell') return toTill(picked);
  if (action === 'social') return socialPack(picked, button, { category: filter.category, range: pickedRange() });
  if (action === 'price') return changePrices(picked);
  if (action === 'catalog') return openCatalog(picked);
  let changes;
  if (action === 'special') {
    const v = prompt('Special price in kwacha for all selected toys (leave empty to just mark them special)', '');
    if (v === null) return;
    changes = { is_special: true, sale_price: v.trim() ? parseInt(v, 10) : null };
  } else if (action === 'unspecial') changes = { is_special: false, sale_price: null };
  else if (action === 'feature') changes = { is_featured: true };
  else if (action === 'unfeature') changes = { is_featured: false };
  else if (action === 'hide') changes = { status: 'hidden' };
  else if (action === 'show') changes = { status: 'available' };
  let q = supabase.from('toys').update(changes).in('id', ids);
  if (action === 'show') q = q.in('status', ['hidden', 'damaged']).not('image_path', 'is', null).gt('quantity', 0);
  if (action === 'hide') q = q.in('status', ['available', 'damaged']);
  busy(button, true);
  const { error } = await q;
  if (error) { busy(button, false); return toast(friendlyError(error), true); }
  toast('Updated');
  selected.clear();
  await load();
}

// One new price for all the ticked toys, or every price up or down by the
// same amount. Toys on hold or sold keep their price (their order has it).
function changePrices(picked) {
  const prices = [...new Set(picked.map((t) => t.price))].sort((a, b) => a - b);
  const now = prices.length === 1 ? `Full price now ${kwacha(prices[0])} for all.` : `Full price now ${kwacha(prices[0])} to ${kwacha(prices[prices.length - 1])}.`;
  const specials = picked.filter((t) => t.sale_price !== null && t.sale_price !== undefined && !['reserved', 'sold'].includes(t.status)).length;
  const held = picked.filter((t) => ['reserved', 'sold'].includes(t.status)).length;
  let how = 'set';
  const body = openPanel(`
    <h2>Change the price of ${picked.length} toy${picked.length === 1 ? '' : 's'}</h2>
    <p class="lead">${now}${held ? ` ${held} on hold or sold keep${held === 1 ? 's' : ''} ${held === 1 ? 'its' : 'their'} price.` : ''}</p>
    <div class="field"><span>How</span>${seg('how', how, [['set', 'Same new price'], ['up', 'Raise by'], ['down', 'Lower by']])}</div>
    <label class="field"><span id="amountLabel">New price (K)</span><input type="number" inputmode="numeric" min="1" id="newPrice" required></label>
    <div class="tiers price-tiers" id="tierPicks">${shared.tiers.map((p) => `<button type="button" class="chip" data-tier="${p}">${kwacha(p)}</button>`).join('')}</div>
    ${specials ? `<label class="field" style="display:flex;gap:10px;align-items:center;flex-direction:row"><input type="checkbox" id="endSpecials" style="width:auto;min-height:0;flex:none"> Also take off the special price (${specials} ha${specials === 1 ? 's' : 've'} one)</label>
      <p class="mt" style="color:var(--muted);font-size:13px">A special price that would be the same as or higher than the new price comes off by itself.</p>` : ''}
    <p class="lead" id="priceSum" style="margin:12px 0"></p>
    <div class="row-actions"><button type="button" class="btn ghost" id="pcCancel">Go back</button><button type="button" class="btn" id="pcSave">Change prices</button></div>`);
  const input = $('#newPrice', body);
  const plan = () => batchPriceChanges(picked, how, input.value, { endSpecials: Boolean($('#endSpecials', body)?.checked) });
  const sum = () => {
    const n = Math.round(Number(input.value));
    if (!(n > 0)) { $('#priceSum', body).textContent = ''; return; }
    const { groups, skipped } = plan();
    const count = groups.reduce((a, g) => a + g.ids.length, 0);
    const after = picked.filter((t) => groups.some((g) => g.ids.includes(t.id))).map((t) => (how === 'set' ? n : how === 'up' ? t.price + n : t.price - n));
    const low = Math.min(...after); const high = Math.max(...after);
    // Toys whose special stays on: parents still pay the special price.
    const keep = picked.filter((t) => groups.some((g) => g.ids.includes(t.id) && !('sale_price' in g.changes)) && t.sale_price !== null && t.sale_price !== undefined).length
      + picked.filter((t) => !groups.some((g) => g.ids.includes(t.id)) && !skipped.includes(t) && t.sale_price !== null && t.sale_price !== undefined).length;
    $('#priceSum', body).textContent = !count ? 'No price changes.'
      : `${count} price${count === 1 ? '' : 's'} change${count === 1 ? 's' : ''} to ${low === high ? kwacha(low) : `${kwacha(low)} to ${kwacha(high)}`}.${skipped.length - held > 0 ? ` ${skipped.length - held} would go to K0 or below and stay as they are.` : ''}${keep ? ` ${keep} keep${keep === 1 ? 's its' : ' their'} special price.` : ''}`;
  };
  $$('[data-seg="how"]', body).forEach((b) => b.onclick = () => {
    how = b.dataset.value;
    $$('[data-seg="how"]', body).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    $('#amountLabel', body).textContent = how === 'set' ? 'New price (K)' : how === 'up' ? 'Raise each price by (K)' : 'Lower each price by (K)';
    $('#tierPicks', body).hidden = how !== 'set';
    sum();
  });
  $$('[data-tier]', body).forEach((b) => b.onclick = () => { input.value = b.dataset.tier; sum(); });
  input.oninput = sum;
  $('#endSpecials', body)?.addEventListener('change', sum);
  $('#pcCancel', body).onclick = closePanel;
  $('#pcSave', body).onclick = async (e) => {
    if (!(Math.round(Number(input.value)) > 0)) { input.focus(); return toast('Type the amount in kwacha.', true); }
    const { groups } = plan();
    if (!groups.length) return toast('No price changes.', true);
    const btn = e.currentTarget;
    busy(btn, true, 'Saving…');
    let done = 0;
    for (const g of groups) {
      const { error } = await supabase.from('toys').update(g.changes).in('id', g.ids).not('status', 'in', '(reserved,sold)');
      if (error) { busy(btn, false); toast(`${done} changed, then: ${friendlyError(error)}`, true); return load(); }
      done += g.ids.length;
    }
    toast(`${done} price${done === 1 ? '' : 's'} changed`);
    selected.clear();
    closePanel();
    load();
  };
  input.focus();
}

// Selling from the Stock page: the picked toys go into the till's sale.
function toTill(picked) {
  shared.tillPicks = picked.filter((t) => t.status === 'available');
  if (!shared.tillPicks.length) return toast('None of these toys are on sale.', true);
  closePanel();
  location.hash = '#till';
}

function edit(t) {
  const editable = !['reserved', 'sold'].includes(t.status);
  const body = openPanel(`
    <h2>${esc(t.name)} <span class="pill ${t.status}">${STATUS_LABEL[t.status]}</span></h2>
    ${needsTillPhoto(t) ? '<p class="notice">This toy was typed in at the till. Check the name and price, and add a photo: it shows on the website once it has one.</p>' : ''}
    <img class="preview" src="${esc(imageUrl(t.image_path))}" alt="">
    <div class="field"><span>More photos and video for the shop page</span><div id="mediaBox">${mediaHtml(t)}</div></div>
    <div class="row-actions" style="justify-content:flex-start;margin-bottom:12px">
      <label class="btn ghost small">Replace photo<input type="file" accept="image/*" id="newPhoto" hidden></label>
      ${t.image_path ? '<button type="button" class="btn ghost small" id="adjustPhoto" title="Zoom and move the photo inside the frame">✥ Adjust photo</button>' : ''}
      ${t.image_path ? '<button type="button" class="btn ghost small" id="flipPhoto" title="For photos where writing reads backwards">⇋ Flip photo</button>' : ''}
      ${t.status === 'available' ? '<button class="btn ghost small" id="sellOne">Sell in shop</button>' : ''}
      ${t.status === 'sold' && t.image_path ? '<button class="btn go small" id="relistOne">Relist as new stock</button>' : ''}
    </div>
    <form id="editForm">
      <label class="field"><span>Small top line on the picture (optional)</span><input type="text" name="tagline" maxlength="30" value="${esc(t.tagline || '')}"></label>
      <label class="field"><span>Name</span><input type="text" name="name" maxlength="40" required value="${esc(t.name)}"></label>
      <div class="field"><span>Boys, girls or neutral</span>${seg('audience', t.audience, [['boys', 'Boys'], ['girls', 'Girls'], ['neutral', 'Neutral']])}</div>
      <div class="field"><span>Condition</span>${seg('condition', t.condition, [['used', 'Used'], ['new', 'New']])}</div>
      <div class="form-grid">
        <label class="field"><span>Price (K)</span><input type="number" name="price" min="0" required value="${t.price}"></label>
        <label class="field"><span>Special price (K)</span><input type="number" name="sale_price" min="0" value="${t.sale_price ?? ''}" placeholder="None"></label>
        <label class="field"><span>How many in stock</span><input type="number" name="quantity" min="0" value="${t.quantity}" ${editable ? '' : 'disabled'}></label>
        <label class="field"><span>Status</span><select name="status" ${editable ? '' : 'disabled'}>
          ${(editable ? ['available', 'review', 'hidden', 'damaged'] : [t.status]).map((s) => `<option value="${s}" ${s === t.status ? 'selected' : ''}>${STATUS_LABEL[s]}</option>`).join('')}
        </select></label>
        <label class="field"><span>Type</span><select name="category"><option value="">—</option>${shared.categories.map((c) => `<option ${c === t.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label class="field"><span>Age</span><select name="age_range"><option value="">—</option>${AGES.map((a) => `<option ${a === t.age_range ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
        <label class="field"><span>Brand</span><input type="text" name="brand" value="${esc(t.brand || '')}"></label>
        <label class="field"><span>Box</span><select name="box_id"><option value="">No box</option>${shared.boxes.map((b) => `<option ${b.id === t.box_id ? 'selected' : ''}>${esc(b.id)}</option>`).join('')}</select></label>
      </div>
      <label class="field"><input type="checkbox" name="is_special" ${t.is_special ? 'checked' : ''} style="width:auto;min-height:0"> Show in Specials</label>
      ${'is_featured' in t ? `<label class="field"><input type="checkbox" name="is_featured" ${t.is_featured ? 'checked' : ''} style="width:auto;min-height:0"> Pin to the top of the shop (shows first in All toys)</label>` : ''}
      <label class="field"><span>Description for customers</span><textarea name="description">${esc(t.description || '')}</textarea></label>
      ${!editable ? `<p class="notice">${t.status === 'sold' ? 'This toy is sold or sold out. When more come in, tap <b>Relist as new stock</b> above.' : 'This toy is on hold for an order. Change its order on the Orders page to put it back on sale.'}</p>` : ''}
      <p class="mt" style="color:var(--muted);font-size:13px">Code ${esc(t.code)}${t.legacy_id ? ` · old ID ${esc(t.legacy_id)}` : ''} · added ${dateLabel(t.created_at)}${t.sold_count ? ` · sold ${t.sold_count}` : ''}</p>
      <div class="row-actions">
        <button type="button" class="btn danger" id="del">Delete</button>
        <button type="submit" class="btn">Save</button>
      </div>
    </form>`, { wide: false });

  const media = $('#mediaBox', body);
  const wireBox = () => wireMedia(media, t, (updated) => {
    Object.assign(t, updated);
    media.innerHTML = mediaHtml(t);
    wireBox();
  });
  wireBox();

  const segVals = { audience: t.audience, condition: t.condition };
  $$('[data-seg]', body).forEach((b) => b.onclick = () => {
    segVals[b.dataset.seg] = b.dataset.value;
    $$(`[data-seg="${b.dataset.seg}"]`, body).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });

  $('#editForm', body).onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const num = (k) => (f.get(k) === '' || f.get(k) === null ? null : parseInt(f.get(k), 10));
    const changes = {
      name: String(f.get('name')).trim(),
      tagline: String(f.get('tagline') || '').trim() || null,
      audience: segVals.audience,
      condition: segVals.condition,
      price: num('price') ?? t.price,
      sale_price: num('sale_price'),
      category: f.get('category') || null,
      age_range: f.get('age_range') || null,
      brand: String(f.get('brand') || '').trim() || null,
      box_id: f.get('box_id') || null,
      is_special: f.get('is_special') === 'on',
      ...('is_featured' in t ? { is_featured: f.get('is_featured') === 'on' } : {}),
      description: String(f.get('description') || '').trim() || null,
    };
    if (editable) {
      changes.quantity = num('quantity') ?? t.quantity;
      changes.status = f.get('status');
      if (changes.status === 'available' && changes.quantity === 0) changes.status = 'hidden';
    }
    const btn = e.submitter;
    busy(btn, true, 'Saving…');
    try {
      const reframeNeeded = ['name', 'tagline', 'audience', 'condition'].some((k) => (changes[k] ?? null) !== (t[k] ?? null)) && t.raw_path;
      if (reframeNeeded) await reframe(t, changes);
      else {
        const { error } = await supabase.from('toys').update(changes).eq('id', t.id);
        if (error) throw error;
      }
      toast('Saved');
      closePanel();
      load();
      refreshBadges();
    } catch (err) {
      busy(btn, false);
      toast(friendlyError(err), true);
    }
  };

  $('#newPhoto', body).onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const relabel = await confirmBox('Should the AI rename this toy from the new photo? Choose "Go back" to keep the current details.', { ok: 'Yes, rename it' });
    try {
      toast('Updating photo…');
      await replacePhoto(t, file, { relabel });
      toast('Photo updated');
      load();
    } catch (err) {
      toast(friendlyError(err), true);
    }
  };

  $('#flipPhoto', body)?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    busy(b, true, 'Flipping…');
    try {
      Object.assign(t, await flipToy(t));
      $('.preview', body).src = imageUrl(t.image_path);
      toast('Photo flipped');
      load();
    } catch (err) {
      toast(friendlyError(err), true);
    }
    busy(b, false);
  });

  $('#adjustPhoto', body)?.addEventListener('click', () => openAdjust(t, (updated) => {
    Object.assign(t, updated);
    $('.preview', body).src = imageUrl(t.image_path);
    load();
  }));

  $('#sellOne', body)?.addEventListener('click', () => toTill([t]));
  $('#relistOne', body)?.addEventListener('click', async () => {
    const { relistPanel } = await import('./sale.js');
    relistPanel(t, load);
  });

  $('#del', body).onclick = async () => {
    if (!(await confirmBox(`Delete “${t.name}” for good? Past orders keep their record.`, { ok: 'Delete', danger: true }))) return;
    const { error } = await supabase.from('toys').delete().eq('id', t.id);
    if (error) return toast(friendlyError(error), true);
    deleteToyFiles(t);
    toast('Deleted');
    closePanel();
    load();
  };
}

function exportCsv() {
  const cols = ['code', 'tagline', 'name', 'audience', 'condition', 'category', 'age_range', 'brand', 'price', 'sale_price', 'is_special',
    'quantity', 'status', 'box_id', 'sold_count', 'created_at', 'approved_at', 'sold_at', 'legacy_id', 'description'];
  download(`all-seazons-stock-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(listed().toys, cols));
}

async function importCsv(file) {
  if (!file) return;
  const rows = parseCsv(await file.text());
  if (!rows.length) return toast('That file has no rows.', true);
  const records = rows.map(legacyRowToToy);
  const ok = await confirmBox(`Import ${records.length} toys from “${file.name}”? Available toys arrive on the Review page so you can add photos.`, { ok: 'Import' });
  if (!ok) return;
  const boxIds = [...new Set(records.map((r) => r.box_id).filter(Boolean))].filter((id) => !shared.boxes.some((b) => b.id === id));
  if (boxIds.length) {
    const { error } = await supabase.from('boxes').insert(boxIds.map((id) => ({ id })));
    if (error) return toast(friendlyError(error), true);
  }
  const known = new Set(shared.categories);
  for (const r of records) if (r.category && !known.has(r.category)) r.category = r.category.slice(0, 40);
  for (let i = 0; i < records.length; i += 200) {
    const { error } = await supabase.from('toys').insert(records.slice(i, i + 200));
    if (error) return toast(`Stopped at row ${i + 1}: ${friendlyError(error)}`, true);
  }
  await shared.refresh();
  toast(`Imported ${records.length} toys`);
  load();
  refreshBadges();
}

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
async function packCover(list, title, line, fromTop) {
  const { makeCover, coverFacts } = await import('../studio/cover.js');
  const facts = coverFacts(list, title, (t) => imageUrl(t.photo_path || t.image_path));
  if (line) facts.line = line;
  if (fromTop) facts.fromTop = fromTop;
  const blob = await makeCover(facts);
  return { data: new Uint8Array(await blob.arrayBuffer()), count: facts.count, low: facts.low };
}

async function socialPack(list, button, { category = '', range = null } = {}) {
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
    const named = pricePackTitle(range && ready.every((t) => inPriceRange(t, range)) ? range : null, packTitle(ready, category));
    const title = named.title;
    // The cover first. If it can't be made (no connection to a photo), the
    // pack still comes, without it.
    busy(button, true, 'Making the cover…');
    try {
      const cover = await packCover(ready, title, named.line, named.fromTop);
      files.push({ name: `000-cover${title ? `-${slugOf(title)}` : ''}.jpg`, data: cover.data });
      const cat = title && title === packTitle(ready, category) ? title : '';
      const budget = range && range.max !== Infinity ? range.max : 0;
      const link = shopLink(new URL('../', location.href).href, { filter: { category: cat, budget } });
      captions.push([`000. Cover${title ? `: ${title}` : ''}`,
        `${title || 'Our toys'} at All Seazons Play${cover.low ? `, from ${kwacha(cover.low)}` : ''}.`,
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
      if (best && t.raw_path) {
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
        `${kwacha(effectivePrice(t))} · ${CONDITIONS[t.condition]}${t.age_range ? ` · ${t.age_range} yrs` : ''}`,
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
    saveBlob(`social-media-pack-${title ? `${slugOf(title)}-` : ''}${new Date().toISOString().slice(0, 10)}.zip`, makeZip(files));
    toast(`${files.length - 1} pictures ready to post`);
  } catch (e) {
    toast(friendlyError(e), true);
  } finally {
    busy(button, false);
  }
}
