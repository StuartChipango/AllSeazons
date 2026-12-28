// The shop till (point of sale). Scan or type a tag code, or tap toys, then
// take the payment. Each sale is a paid shop order: the toys come off the
// stock and the website at once, and the sale counts in the Books.
// Till staff see prices but cannot change them; Stock staff and owners can.
// "Today" is the cash-up: the day's sales by payment and by person.
import { esc, kwacha, isNewStock } from '../lib.js';
import { TILL_PAY, payLabel, cartAdd, cartStep, cartCount, cartTotal, changeDue, quickCash, findByCode, newToyLine, saleItems, discountAmount } from '../till-lib.js';
import { receiptPanel, printReceipt, shopName } from './sale-receipt.js';
import { supabase, imageUrl, friendlyError } from '../db.js';
import { shared, can, refreshBadges } from './app.js';
import { $, $$, openPanel, closePanel, busy, toast } from './ui.js';
import { searchToys } from '../search.js';

const PAGE = 90;
// Phone layout: small screens, and touch screens up to tablet size (also a
// phone showing the "desktop site"). A list of toys instead of big tiles,
// the search stays at the top, and the sale opens from the bar at the bottom.
const NARROW = window.matchMedia('(max-width: 820px), (pointer: coarse) and (max-width: 1180px)');
let root = null;
let toys = [];
let q = '';
let cat = '';
let shown = PAGE;
let watcher = null;
let cart = [];
let pay = '';
let cash = '';
let customer = { name: '', phone: '', known: null };
let lookup = 0; // the latest returning-customer lookup, so a slow answer never shows for an old number
let disc = { kind: '', value: '' }; // a discount on the whole sale: kind 'pct' or 'k'
const DISC_PCT = [5, 10, 15];

// The toys, the discount and what the customer pays.
function sums() {
  const sub = cartTotal(cart);
  const off = discountAmount(sub, disc.kind, disc.value);
  return { sub, off, total: sub - off };
}
const thumb = (t) => imageUrl(t.thumb_path || t.photo_path || t.image_path);
const short = (label) => label.split(/\s*[&,/]\s*/)[0];
const priceOk = () => can('prices inventory');

async function loadToys() {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('toys').select('*').eq('status', 'available').gt('quantity', 0)
      .order('approved_at', { ascending: false, nullsFirst: false }).order('id').range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  toys = out;
  // Keep the cart in step with the stock (another phone may have sold a toy).
  cart = cart.flatMap((l) => {
    if (l.toy.isNew) return [l];
    const t = toys.find((x) => x.id === l.toy.id);
    return t ? [{ ...l, toy: t, qty: Math.min(l.qty, t.quantity) }] : [];
  });
}

export async function show(main) {
  root = main;
  if (location.hash.includes('?today')) return showToday();
  await loadToys();
  // Toys picked on the Stock page and sent to the till.
  if (shared.tillPicks?.length) {
    for (const t of shared.tillPicks) {
      const live = toys.find((x) => x.id === t.id);
      if (live) cart = cartAdd(cart, live).cart;
    }
    shared.tillPicks = null;
  }
  render();
}
export function leave() {
  if (root) { root.onclick = null; root.oninput = null; }
  watcher?.disconnect();
  NARROW.onchange = null;
  root = null;
}

// ------------------------------------------------------------------ picking
const searched = () => (q ? searchToys(toys, q).toys : toys);
const listNow = () => (cat ? searched().filter((t) => t.category === cat) : searched());

function chipsHtml() {
  const counts = new Map();
  for (const t of searched()) if (t.category) counts.set(t.category, (counts.get(t.category) || 0) + 1);
  const known = shared.categories.filter((c) => counts.has(c) || c === cat);
  const extra = [...counts.keys()].filter((c) => !known.includes(c));
  const chip = (value, label, k) => `<button type="button" class="chip" data-cat="${esc(value)}" aria-pressed="${cat === value}">${esc(label)} <b>${k}</b></button>`;
  return chip('', 'All', searched().length) + [...known, ...extra].map((c) => chip(c, short(c), counts.get(c) || 0)).join('');
}

function tileHtml(t) {
  const inCart = cart.find((l) => l.toy.id === t.id);
  return `
    <div class="pick-cell">
      <button type="button" class="pick" data-add="${t.id}" aria-pressed="${Boolean(inCart)}">
        ${isNewStock(t) ? '<span class="stock-tag">New stock</span>' : ''}<img src="${esc(thumb(t))}" alt="" loading="lazy" decoding="async" width="160" height="160">
        <div>${esc(t.name)}<b>${kwacha(t.sale_price ?? t.price)}</b><small>${esc(t.code)}${t.quantity > 1 ? ` · ${t.quantity} left` : ''}</small></div>
        ${inCart && inCart.qty > 1 ? `<i class="till-qty">${inCart.qty}</i>` : ''}
      </button>
    </div>`;
}

// One toy as a row (phone layout): small photo, name, price, a big +.
function rowHtml(t) {
  const inCart = cart.find((l) => l.toy.id === t.id);
  return `
    <button type="button" class="till-row" data-add="${t.id}" aria-pressed="${Boolean(inCart)}">
      <img src="${esc(thumb(t))}" alt="" loading="lazy" decoding="async" width="56" height="56">
      <span class="nm">${esc(t.name)}<small>${esc(t.code)}${t.quantity > 1 ? ` · ${t.quantity} left` : ''}${isNewStock(t) ? ' · New stock' : ''}</small></span>
      <b class="pr">${kwacha(t.sale_price ?? t.price)}</b>
      <span class="add" aria-hidden="true">+</span>
      ${inCart && inCart.qty > 1 ? `<i class="till-qty">${inCart.qty}</i>` : ''}
    </button>`;
}

function gridHtml() {
  return listNow().slice(0, shown).map(NARROW.matches ? rowHtml : tileHtml).join('') || `<div><p class="lead">No toys match. Check the code on the tag, or search by name.</p>
    <button type="button" class="btn ghost" data-new-toy="${esc(q && !/^(as-?)?\d+$/i.test(q.replace(/\s+/g, '')) ? q : '')}">+ Add it as a new toy</button></div>`;
}

function refreshGrid({ chips = true } = {}) {
  if (!root) return;
  shown = PAGE;
  if (chips) $('#tillChips', root).innerHTML = chipsHtml();
  const n = listNow().length;
  $('#tillCount', root).textContent = `${n} toy${n === 1 ? '' : 's'} in stock${q || cat ? ' match' : ''}`;
  $('#tillGrid', root).innerHTML = gridHtml();
  watchEnd();
}

function watchEnd() {
  watcher?.disconnect();
  const end = $('#tillEnd', root);
  if (!end || listNow().length <= shown) return;
  watcher = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting) || !root) return;
    shown += PAGE;
    $('#tillGrid', root).innerHTML = gridHtml();
    if (listNow().length <= shown) watcher.disconnect();
  }, { rootMargin: '600px' });
  watcher.observe(end);
}

function add(t) {
  const r = cartAdd(cart, t);
  if (!r.ok) { toast(r.reason, true); return; }
  cart = r.cart;
  changed();
}

// A toy that is not on the system yet (new stock just opened, or one that
// was missed): type it in and it goes into the sale. The sale adds it to
// the stock and the Books; any more left on the shelf stay in stock.
function newToyPanel(name = '') {
  const body = openPanel(`
    <h2>New toy</h2>
    <p class="lead" style="margin:0 0 14px">For a toy that is not on the system yet. It is added to the stock with this sale. It stays off the website until someone adds a photo on the Stock page.</p>
    <form id="newToyForm" autocomplete="off">
      <label class="field"><span>Name</span><input type="text" name="name" value="${esc(name)}" maxlength="120" required placeholder="e.g. Blue kite"></label>
      <label class="field"><span>Price (K)</span><input type="number" name="price" min="1" inputmode="numeric" required></label>
      <label class="field"><span>Type (optional)</span><select name="category"><option value="">Choose…</option>${shared.categories.map((c) => `<option>${esc(c)}</option>`).join('')}</select></label>
      <div class="mini">
        <label class="field"><span>How many in this sale</span><input type="number" name="qty" min="1" value="1" inputmode="numeric"></label>
        <label class="field"><span>More left on the shelf</span><input type="number" name="extra" min="0" value="0" inputmode="numeric"></label>
      </div>
      <p class="error-text" id="newToyErr" role="alert"></p>
      <button class="btn go block" type="submit">Add to the sale</button>
    </form>`);
  const form = $('#newToyForm', body);
  form.elements[name ? 'price' : 'name'].focus();
  form.onsubmit = (e) => {
    e.preventDefault();
    const r = newToyLine(Object.fromEntries(new FormData(form)));
    if (r.error) { $('#newToyErr', body).textContent = r.error; return; }
    cart = [...cart, r.line];
    closePanel();
    changed();
    toast(`${r.line.toy.name} added to the sale`);
  };
}

// ------------------------------------------------------------------ the cart
function cartHtml() {
  const { sub, off, total } = sums();
  const change = pay === 'cash' ? changeDue(total, cash) : null;
  const ready = cart.length && pay && (pay !== 'cash' || cash === '' || change !== null);
  if (!cart.length) {
    return `<h2>Sale</h2><p class="lead">Scan or type the code on a toy's tag, or tap a toy, to add it here.</p>
      <a class="btn ghost block" href="#till?today">Today's sales</a>`;
  }
  return `
    <h2>Sale <small>${cartCount(cart)} toy${cartCount(cart) === 1 ? '' : 's'}</small></h2>
    <ul class="till-lines">${cart.map((l) => `
      <li><img src="${esc(thumb(l.toy))}" alt="" width="44" height="44">
        <span class="nm">${esc(l.toy.name)}<small>${esc(l.toy.code)}</small></span>
        <span class="qt"><button type="button" class="btn ghost small" data-step="-1" data-id="${l.toy.id}" aria-label="One less ${esc(l.toy.name)}">−</button>
          <b>${l.qty}</b>
          <button type="button" class="btn ghost small" data-step="1" data-id="${l.toy.id}" aria-label="One more ${esc(l.toy.name)}" ${l.qty >= l.toy.quantity ? 'disabled' : ''}>+</button></span>
        ${priceOk()
          ? `<input class="pr" type="number" min="0" inputmode="numeric" data-price="${l.toy.id}" value="${l.price}" aria-label="Price of ${esc(l.toy.name)}">`
          : `<span class="pr">${kwacha(l.price * l.qty)}</span>`}
      </li>`).join('')}
    </ul>
    <div class="field"><span>Discount</span>
      <div class="till-disc"><button type="button" class="chip" data-disc="" aria-pressed="${!off}">None</button>${DISC_PCT.map((n) => `<button type="button" class="chip" data-disc="${n}" aria-pressed="${disc.kind === 'pct' && Number(disc.value) === n}">${n}%</button>`).join('')}
        <input type="number" min="0" inputmode="numeric" id="tillDisc" placeholder="K off" aria-label="Discount in kwacha" value="${disc.kind === 'k' ? esc(disc.value) : ''}"></div></div>
    <div class="till-sums" id="tillSums">${sumsHtml(sub, off)}</div>
    <p class="till-total"><span>Total</span><b>${kwacha(total)}</b></p>
    <div class="till-phone">
      <label class="field"><span>Customer's phone <small>(optional)</small></span><input type="tel" data-cust="phone" inputmode="tel" value="${esc(customer.phone)}" placeholder="e.g. 097 123 4567" autocomplete="off"></label>
      <p class="till-known" id="tillKnown" role="status">${knownLine()}</p>
      <details class="till-cust" ${customer.name ? 'open' : ''}><summary>Add their name</summary>
        <label class="field"><span>Name</span><input type="text" data-cust="name" value="${esc(customer.name)}" autocomplete="off"></label>
      </details>
    </div>
    <div class="field"><span>How are they paying?</span>
      <div class="till-pay">${Object.entries(TILL_PAY).map(([k, label]) => `<button type="button" class="chip" data-pay="${k}" aria-pressed="${pay === k}">${label}</button>`).join('')}</div></div>
    ${pay === 'cash' ? `
      <label class="field"><span>Cash given (K)</span><input type="number" min="0" inputmode="numeric" id="tillCash" value="${esc(cash)}" placeholder="${total}"></label>
      <div class="till-quick">${quickCash(total).map((v) => `<button type="button" class="chip" data-cash="${v}">${kwacha(v)}</button>`).join('')}</div>
      <p class="till-change ${change === null && cash !== '' ? 'bad' : ''}" id="tillChange">${changeLine(total)}</p>` : ''}
    <p class="error-text" id="tillErr" role="alert"></p>
    <button type="button" class="btn go block till-done" id="tillDone" ${ready ? '' : 'disabled'}>${pay ? `Complete sale · ${kwacha(total)}` : 'Choose how they pay'}</button>
    <button type="button" class="linkish" id="tillClear">Clear the sale</button>`;
}

// The line under the phone box: why we ask, or who this customer is.
function knownLine() {
  const k = customer.known;
  if (k === 'new') return 'New customer. Their number goes on the receipt and the customer list.';
  if (k && k.orders) {
    const last = new Date(k.last).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    return `<b>Welcome back${k.name ? `, ${esc(k.name.split(' ')[0])}` : ''}!</b> ${k.orders} order${k.orders === 1 ? '' : 's'} before, last on ${esc(last)}.`;
  }
  return 'For their WhatsApp receipt and birthday reminders. Skip it if they would rather not.';
}

// Typed a full number: is this a returning customer? Quietly does nothing
// if the database update for this is not in yet.
const digits = (v) => String(v || '').replace(/\D/g, '');
async function findCustomer(el) {
  const ask = ++lookup;
  const phone = customer.phone;
  customer.known = null;
  const show = () => document.querySelectorAll('#tillKnown').forEach((p) => { p.innerHTML = knownLine(); });
  if (digits(phone).length < 9) return show();
  const { data, error } = await supabase.rpc('till_customer', { p_phone: phone });
  if (ask !== lookup || error) return;
  customer.known = data || 'new';
  if (data?.name && !customer.name) {
    customer.name = data.name;
    $$('[data-cust="name"]', el).forEach((i) => { i.value = data.name; i.closest('details').open = true; });
  }
  show();
}

function sumsHtml(sub, off) {
  return off ? `<p><span>Toys</span><span>${kwacha(sub)}</span></p><p class="off"><span>Discount</span><span>−${kwacha(off)}</span></p>` : '';
}

function changeLine(total) {
  if (cash === '') return 'Type the cash, or tap an amount. Leave it empty if they paid the exact amount.';
  const c = changeDue(total, cash);
  return c === null ? `Not enough: ${kwacha(total - Number(cash))} short` : `Change: <b>${kwacha(c)}</b>`;
}

function barHtml() {
  return cart.length ? `<button type="button" class="linkish" id="tillOpen">${cartCount(cart)} toy${cartCount(cart) === 1 ? '' : 's'} · ${kwacha(sums().total)}</button>
    <button class="btn small" id="tillPay" type="button">Take payment</button>` : '';
}

// Something in the cart changed: redraw the cart, the bar and the ticks.
function changed() {
  if (!root) return;
  const { total } = sums();
  if (cash !== '' && pay === 'cash' && Number(cash) < total && !document.activeElement?.matches?.('#tillCash')) cash = '';
  const side = $('#tillCart', root);
  if (side) side.innerHTML = cartHtml();
  const panel = document.querySelector('dialog.panel .till-cart-panel');
  if (panel) panel.innerHTML = cartHtml();
  const bar = $('#tillBar', root);
  bar.innerHTML = barHtml();
  bar.hidden = !cart.length || !NARROW.matches;
  $('.till', root)?.classList.toggle('has-sale', Boolean(cart.length));
  $$('[data-add]', root).forEach((b) => {
    const l = cart.find((x) => x.toy.id === b.dataset.add);
    b.setAttribute('aria-pressed', String(Boolean(l)));
    b.querySelector('.till-qty')?.remove();
    if (l && l.qty > 1) b.insertAdjacentHTML('beforeend', `<i class="till-qty">${l.qty}</i>`);
  });
}

// Clicks and typing inside a cart (the side column or the phone's panel).
function wireCart(el) {
  el.addEventListener('click', (e) => {
    const s = e.target.closest('[data-step]');
    if (s) { cart = cartStep(cart, s.dataset.id, Number(s.dataset.step)); if (!cart.length) closePanel(); return changed(); }
    const p = e.target.closest('[data-pay]');
    if (p) { pay = p.dataset.pay; if (pay !== 'cash') cash = ''; changed(); if (pay === 'cash') $('#tillCash', el)?.focus(); return; }
    const d = e.target.closest('[data-disc]');
    if (d) { disc = d.dataset.disc ? { kind: 'pct', value: d.dataset.disc } : { kind: '', value: '' }; return changed(); }
    const c = e.target.closest('[data-cash]');
    if (c) { cash = c.dataset.cash; return changed(); }
    if (e.target.closest('#tillDone')) return complete(e.target.closest('#tillDone'));
    if (e.target.closest('#tillClear')) { reset(); closePanel(); }
  });
  el.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'tillCash') {
      cash = t.value;
      const { total } = sums();
      const line = $('#tillChange', el);
      line.innerHTML = changeLine(total);
      line.classList.toggle('bad', cash !== '' && changeDue(total, cash) === null);
      $('#tillDone', el).disabled = !(cash === '' || changeDue(total, cash) !== null);
    } else if (t.dataset.price) {
      cart = cart.map((l) => (l.toy.id === t.dataset.price ? { ...l, price: Math.max(0, parseInt(t.value, 10) || 0) } : l));
      quickSums(el);
    } else if (t.id === 'tillDisc') {
      disc = t.value === '' ? { kind: '', value: '' } : { kind: 'k', value: t.value };
      $$('[data-disc]', el).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.disc === '' && !sums().off)));
      quickSums(el);
    } else if (t.dataset.cust) {
      customer[t.dataset.cust] = t.value;
      if (t.dataset.cust === 'phone') findCustomer(el);
    }
  });
  el.addEventListener('change', (e) => { if (e.target.dataset.price || e.target.id === 'tillCash' || e.target.id === 'tillDisc') changed(); });
}

// Update the money lines while typing, without redrawing the field being typed in.
function quickSums(el) {
  const { sub, off, total } = sums();
  $('#tillSums', el).innerHTML = sumsHtml(sub, off);
  $('.till-total b', el).textContent = kwacha(total);
  const done = $('#tillDone', el);
  if (done && pay) done.textContent = `Complete sale · ${kwacha(total)}`;
  const bar = $('#tillBar', root);
  if (bar) bar.innerHTML = barHtml();
}

function reset() {
  cart = []; pay = ''; cash = ''; customer = { name: '', phone: '', known: null }; disc = { kind: '', value: '' };
  changed();
}

async function complete(btn) {
  const { off, total } = sums();
  if (pay === 'cash' && cash !== '' && changeDue(total, cash) === null) return;
  busy(btn, true, 'Saving the sale…');
  const items = saleItems(cart, priceOk());
  const { data: sale, error } = await supabase.rpc('shop_sale', {
    p_items: items, p_customer_name: customer.name || null, p_phone: customer.phone || null,
    p_payment: pay, p_cash: pay === 'cash' ? (cash === '' ? total : parseInt(cash, 10)) : null, p_discount: off,
  });
  if (error) {
    busy(btn, false);
    const msg = /function|schema cache|p_payment|p_discount/i.test(error.message || '') && error.code !== 'P0001'
      ? 'The database needs the latest update first. Ask the owner to run the new database file in Supabase.'
      : friendlyError(error);
    document.querySelectorAll('#tillErr').forEach((el) => { el.textContent = msg; });
    if (error.hint === 'unavailable') { await loadToys(); refreshGrid(); changed(); }
    return;
  }
  const { data: items2 } = await supabase.from('order_items').select('name, toy_code, price, qty').eq('order_id', sale.id).order('id');
  const phone = customer.phone;
  reset();
  refreshBadges();
  await loadToys();
  refreshGrid();
  saleDone(sale, items2 || [], phone);
}

// ------------------------------------------------------------------ receipt
function saleDone(sale, items, phone) {
  const change = sale.payment_method === 'cash' && sale.cash_given != null ? sale.cash_given - sale.total : null;
  receiptPanel(sale, items, {
    title: `Sold: ${kwacha(sale.total)}`,
    lead: change ? `<p class="till-change big">Give change: <b>${kwacha(change)}</b></p>` : '',
    phone, done: 'Next customer', send: true, keepPhone: !phone,
    onClose: () => { if (root && !NARROW.matches) $('#tq', root)?.focus(); },
  });
}

// ------------------------------------------------------------------ page
function render() {
  if (!root) return;
  shown = PAGE;
  root.innerHTML = `
    <div class="page-head"><h1>Till</h1><a class="btn ghost small" href="#till?today" style="margin-left:auto">Today's sales</a></div>
    <div class="till ${NARROW.matches ? 'is-phone' : ''}">
      <section class="till-pick">
        <form class="toolbar sale-search" id="tillFind" autocomplete="off">
          <input type="search" id="tq" placeholder="Scan or type the tag code, or a name" value="${esc(q)}" autocapitalize="off" spellcheck="false" enterkeyhint="go">
          <button class="btn small" type="submit">Add</button>
          <button class="btn ghost small" type="button" data-new-toy="" title="For a toy that is not on the system yet">+ New toy</button>
        </form>
        <div class="chip-row" id="tillChips" role="group" aria-label="Toy type">${chipsHtml()}</div>
        <p class="pick-count" id="tillCount"></p>
        <div class="${NARROW.matches ? 'till-list' : 'pick-grid'}" id="tillGrid"></div>
        <div id="tillEnd"></div>
        <div style="height:90px"></div>
      </section>
      <aside class="till-cart" id="tillCart"></aside>
    </div>
    <div class="sale-bar" id="tillBar" hidden></div>`;
  refreshGrid({ chips: false });
  changed();
  wireCart($('#tillCart', root));
  // Turned the phone, or moved the window to another screen: switch layout.
  NARROW.onchange = () => render();

  const input = $('#tq', root);
  // A scanner types the code and presses Enter: add that toy straight away.
  // Anything else searches the list.
  $('#tillFind', root).onsubmit = (e) => {
    e.preventDefault();
    const text = input.value.trim();
    const t = findByCode(toys, text);
    if (t) {
      add(t);
      input.value = '';
      if (q) { q = ''; refreshGrid(); }
      toast(`${t.name} added`);
      return;
    }
    if (text && /^(as-?)?\d+$/i.test(text.replace(/\s+/g, ''))) toast(`No toy in stock with code ${text}. Tap + New toy to type it in.`, true);
    q = text;
    refreshGrid();
    if (NARROW.matches) input.blur();
  };
  input.addEventListener('search', () => { if (!input.value && q) { q = ''; refreshGrid(); } });
  if (!NARROW.matches) input.focus();

  root.onclick = (e) => {
    const c = e.target.closest('[data-cat]');
    if (c) {
      cat = cat === c.dataset.cat && c.dataset.cat ? '' : c.dataset.cat;
      $$('[data-cat]', root).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.cat === cat)));
      return refreshGrid({ chips: false });
    }
    const n = e.target.closest('[data-new-toy]');
    if (n) return newToyPanel(n.dataset.newToy);
    const a = e.target.closest('[data-add]');
    if (a) return add(toys.find((t) => t.id === a.dataset.add));
    if (e.target.closest('#tillPay, #tillOpen')) {
      const body = openPanel('<div class="till-cart-panel"></div>');
      const panel = $('.till-cart-panel', body);
      panel.innerHTML = cartHtml();
      wireCart(panel);
    }
  };
}

// ------------------------------------------------------------------ today
const lusakaDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lusaka' }).format(d);

async function showToday(day = lusakaDay()) {
  const { data: r, error } = await supabase.rpc('till_day', { p_day: day });
  if (!root) return;
  if (error) {
    root.innerHTML = `<div class="page-head"><a class="back" href="#till" aria-label="Back">‹</a><h1>Today's sales</h1></div>
      <p class="error-text">${/function|schema cache/i.test(error.message || '') ? 'The database needs the latest update first. Ask the owner to run the new database file in Supabase.' : esc(friendlyError(error))}</p>`;
    return;
  }
  const by = r.by_payment || {};
  const keys = [...Object.keys(TILL_PAY), ...Object.keys(by).filter((k) => !TILL_PAY[k])];
  const time = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Africa/Lusaka', hour: '2-digit', minute: '2-digit' });
  const isToday = day === lusakaDay();
  const sheet = `
    <div class="receipt">
      <p class="rc-shop">${esc(shopName())}</p>
      <p class="rc-meta">Cash-up ${esc(day)}${r.everyone ? '' : `<br>${esc(shared.me?.name || shared.me?.email || '')}`}</p>
      <table>${keys.map((k) => `<tr><td>${esc(payLabel(k))}</td><td>${kwacha(by[k] || 0)}</td></tr>`).join('')}</table>
      <p class="rc-total"><span>Total</span><b>${kwacha(r.total)}</b></p>
      ${r.discounts ? `<p class="rc-meta">Discounts given: ${kwacha(r.discounts)}</p>` : ''}
      <p class="rc-meta">${r.count} sale${r.count === 1 ? '' : 's'} · ${r.toys} toy${r.toys === 1 ? '' : 's'}</p>
      ${r.everyone && r.by_cashier.length > 1 ? `<table>${r.by_cashier.map((c) => `<tr><td>${esc(c.name)} (${c.count})${c.discounts ? `<small>Discounts ${kwacha(c.discounts)}</small>` : ''}</td><td>${kwacha(c.total)}</td></tr>`).join('')}</table>` : ''}
    </div>`;
  root.innerHTML = `
    <div class="page-head"><a class="back" href="#till" aria-label="Back to the till">‹</a><h1>${isToday ? "Today's sales" : 'Sales on ' + esc(day)}</h1></div>
    <p class="lead">${r.everyone ? 'Every shop sale' : 'Your shop sales'} ${isToday ? 'today' : 'that day'}. Count the cash drawer against <b>Cash</b>, and the phone messages against MTN and Airtel.</p>
    ${r.everyone ? `<div class="toolbar"><label class="field" style="margin:0"><span>Day</span><input type="date" id="tillDay" value="${esc(day)}" max="${lusakaDay()}"></label></div>` : ''}
    <div class="kpis till-kpis">
      ${keys.map((k) => `<div class="kpi"><div class="l">${esc(payLabel(k))}</div><div class="n">${kwacha(by[k] || 0)}</div></div>`).join('')}
      ${r.discounts ? `<div class="kpi"><div class="l">Discounts given</div><div class="n">${kwacha(r.discounts)}</div></div>` : ''}
      <div class="kpi"><div class="l">Total, ${r.count} sale${r.count === 1 ? '' : 's'}</div><div class="n">${kwacha(r.total)}</div></div>
    </div>
    ${r.everyone && r.by_cashier.length ? `<section class="card-box"><h2>By person</h2><table class="table"><tbody>${r.by_cashier.map((c) => `<tr><td>${esc(c.name)}</td><td>${c.count} sale${c.count === 1 ? '' : 's'}${c.discounts ? `<br><small>${kwacha(c.discounts)} off</small>` : ''}</td><td class="num">${kwacha(c.total)}</td></tr>`).join('')}</tbody></table></section>` : ''}
    <section class="card-box"><h2>Sales</h2>
      ${r.sales.length ? `<table class="table"><tbody>${r.sales.map((s) => `
        <tr><td>${time(s.paid_at)}</td><td>${esc(s.code)}<br><small>${s.toys} toy${s.toys === 1 ? '' : 's'}${r.everyone ? ` · ${esc(s.cashier)}` : ''}</small></td>
          <td>${esc(payLabel(s.payment))}</td><td class="num">${kwacha(s.total)}${s.discount ? `<br><small>${kwacha(s.discount)} off</small>` : ''}</td>
          <td><button type="button" class="btn ghost small" data-receipt="${s.id}">Receipt</button></td></tr>`).join('')}</tbody></table>`
        : '<p class="lead" style="margin:0">No shop sales yet.</p>'}
      <p class="sub">A mistake in a sale? The owner can cancel it in the Inbox; the toys go back into stock.</p>
    </section>
    <div class="row-actions"><button type="button" class="btn ghost" id="printDay">Print cash-up</button><a class="btn go" href="#till">Back to the till</a></div>`;
  $('#tillDay', root)?.addEventListener('change', (e) => { if (e.target.value) showToday(e.target.value); });
  $('#printDay', root).onclick = () => printReceipt(sheet);
  root.onclick = async (e) => {
    const b = e.target.closest('[data-receipt]');
    if (!b) return;
    const [{ data: sale }, { data: items }] = await Promise.all([
      supabase.from('orders').select('*').eq('id', b.dataset.receipt).maybeSingle(),
      supabase.from('order_items').select('name, toy_code, price, qty').eq('order_id', b.dataset.receipt).order('id'),
    ]);
    if (sale) receiptPanel(sale, items || [], { keepPhone: true });
  };
}
