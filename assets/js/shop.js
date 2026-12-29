import { supabase, imageUrl, friendlyError, configured } from './db.js';
import {
  esc, kwacha, effectivePrice, isDeal, isSpecial, isNewStock, toyPromo, promoFace, waLink, orderMessage,
  CONDITIONS, AGES, PAYMENTS, holdLabel, holdEnd, isShopOpen, nextOpenLabel, phoneSpaced, storagePolicy, waitsAtShop, upsellPicks, shopLink, readShopLink,
  similarToys, yangoRange, hoursLabel, SHOP, codeDiscount, isMomo, momoFee, momoLabel, kwachaExact,
  platinumGuide, PACKING_LABEL, PLATINUM_LABEL,
} from './lib.js';
import { track } from './track.js';
import { promoLook, promoOff, stickerUrl, hasNumber, fillStickerNumbers } from './promo-stickers.js';
import { scoreToy, searchToys, wireSearchBox } from './search.js';

const TOY_COLUMNS = 'id,code,name,audience,condition,category,age_range,brand,description,price,sale_price,is_special,is_featured,quantity,status,image_path,photo_path,thumb_path,media,created_at,approved_at,sold_at,restocked_at,promo_id,promo_face';
const $ = (sel) => document.querySelector(sel);

const state = {
  toys: [],
  sold: [],
  settings: { whatsapp_number: '', hold_minutes: 120, medium_from: 2, large_from: 5 },
  towns: [],
  // Promos running now (such as the Christmas Promo), by id.
  promos: new Map(),
  filter: { who: '', condition: '', budget: 0, category: '', age: '', deal: false, q: '', sort: 'new' },
  // A hand-picked catalog opened from a link: { title, note, codes }.
  catalog: null,
  cart: load('as_cart', []),
  // A discount link the parent opened (?code=FAMILY10), checked with the shop.
  code: load('as_code', null),
  customer: load('as_customer', { location: 'lusaka', delivery_method: 'pickup', payment: 'mtn' }),
  step: 'cart',
  lastOrder: null,
  busy: false,
};

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

function toast(text, bad = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}

// ---------------------------------------------------------------- data

function showSettings() {
  if (state.settings.announcement) {
    $('#announce').textContent = state.settings.announcement;
    $('#announce').hidden = false;
  }
  $('#footWa').href = waLink(state.settings.whatsapp_number, 'Hi All Seazons!');
  $('#topWa').href = $('#footWa').href;
  // Opening hours in the footer come from the shop's settings, like the basket.
  const hours = hoursLabel(state.settings);
  if (hours && $('#footHours')) $('#footHours').textContent = hours;
}

// The first screen of toys comes from a small file (assets/data/first.json,
// remade every 30 minutes by tools/toy_pages.mjs), so a phone shows toys
// before the whole catalogue has arrived. The live list then takes over.
async function loadFirst() {
  try {
    const res = await fetch('assets/data/first.json');
    if (!res.ok) return;
    const first = await res.json();
    if (state.toys.length || !first.toys?.length) return;
    state.first = first;
    state.partial = true;
    state.toys = first.toys;
    state.soldCount = first.sold ?? 0;
    state.categories = first.categories || [];
    state.promos = new Map((first.promos || []).map((p) => [p.id, p]));
    if (first.whatsapp_number && !state.settings.whatsapp_number) state.settings.whatsapp_number = first.whatsapp_number;
    if (first.announcement && !state.settings.announcement) state.settings.announcement = first.announcement;
    showSettings();
    render();
    autoFinder();
  } catch { /* no file yet: the live list shows the toys */ }
}

async function loadAll() {
  if (!configured) {
    $('#status').textContent = 'The shop is being set up. Please check back soon.';
    return;
  }
  loadFirst();
  supabase.rpc('release_expired_holds').then(() => {}, () => {});
  // Everything at once: settings, towns, toy types, promos and toys.
  const meta = Promise.all([
    supabase.from('settings').select('*').eq('id', 1).maybeSingle(),
    supabase.from('towns').select('*').eq('active', true).order('name'),
    supabase.from('categories').select('name').order('sort'),
  ]).then(([settings, towns, cats]) => {
    if (settings.data) state.settings = settings.data;
    state.towns = towns.data || [];
    if (cats.data?.length) state.categories = cats.data.map((c) => c.name);
    showSettings();
  });
  const [, , ok] = await Promise.all([meta, loadPromos(), loadToys(columnsInUse, { draw: false })]);
  if (!ok) return;
  render();
  if (!$('#toyDialog').open) openFromHash();
  autoFinder();
  if (pendingSearch) trackSearch(pendingSearch);
}

// Columns the database may not have yet (until the latest schema is run):
// the shop then loads without them instead of showing an error.
const NEWER_COLUMNS = ['media', 'thumb_path', 'is_featured', 'restocked_at', 'promo_id', 'promo_face'];
let columnsInUse = TOY_COLUMNS;

// Promos running now. Before the promos table exists this just finds none.
async function loadPromos() {
  const { data, error } = await supabase.from('promos').select('*').eq('active', true);
  state.promos = new Map((error ? [] : data || []).map((p) => [p.id, p]));
}
const promoOf = (t) => toyPromo(t, state.promos);

// The Sold section is only fetched when someone opens it.
let soldLoaded = false;
async function loadSold() {
  const { data } = await supabase.from('toys').select(columnsInUse).eq('status', 'sold').not('image_path', 'is', null)
    .order('sold_at', { ascending: false, nullsFirst: false }).limit(200);
  state.sold = data || [];
  soldLoaded = true;
}

async function loadToys(columns = columnsInUse, { draw = true } = {}) {
  const [live, soldCount] = await Promise.all([
    supabase.from('toys').select(columns).in('status', ['available', 'reserved'])
      .order('approved_at', { ascending: false, nullsFirst: false }).limit(2000),
    supabase.from('toys').select('id', { count: 'exact', head: true }).eq('status', 'sold').not('image_path', 'is', null),
  ]);
  if (live.error?.code === '42703' && columns === TOY_COLUMNS) {
    columnsInUse = TOY_COLUMNS.split(',').filter((c) => !NEWER_COLUMNS.includes(c)).join(',');
    return loadToys(columnsInUse, { draw });
  }
  if (live.error) {
    // The first screen stays if it showed; otherwise say what went wrong.
    if (!state.partial) $('#status').textContent = friendlyError(live.error);
    return false;
  }
  state.toys = live.data || [];
  state.partial = false;
  state.soldCount = soldCount.count ?? state.sold.length;
  if (soldLoaded) await loadSold();
  if (draw) render();
  return true;
}

let reloadTimer;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(loadToys, 2000);
}

// Staff change toys all the time while uploading and reviewing. Only
// reload when a change can show in the shop.
const SHOP_STATUSES = ['available', 'reserved', 'sold'];
function onToyChange(change) {
  if (change.eventType === 'DELETE') return scheduleReload();
  const t = change.new || {};
  const known = state.toys.some((x) => x.id === t.id) || state.sold.some((x) => x.id === t.id);
  if (SHOP_STATUSES.includes(t.status) || known) scheduleReload();
}

function subscribeLive() {
  if (!configured) return;
  supabase.channel('shop-toys')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'toys' }, onToyChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'promos' }, () => loadPromos().then(render))
    .subscribe();
  setInterval(() => { if (!document.hidden) loadToys(); }, 120_000);
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (Date.now() - hiddenAt > 30_000) scheduleReload();
  });
}

// ------------------------------------------------------------- filters

// A picture for each toy type, matched on the type's name.
const LIKE_ICONS = [
  [/animal|pet|dino/i, '🦁'], [/vehicle|car|truck|train/i, '🚗'], [/dress/i, '👗'], [/doll/i, '🪆'],
  [/build|block|lego|construct/i, '🧱'], [/learn|educat|book|letter/i, '🔤'], [/plush|soft|teddy/i, '🧸'],
  [/puzzle/i, '🧩'], [/ball|sport|outdoor/i, '⚽'], [/music|sound/i, '🎵'], [/baby|infant/i, '🍼'],
  [/game|board/i, '🎲'], [/kitchen|food|pretend/i, '🍳'], [/art|craft|draw/i, '🎨'], [/action|figure|hero/i, '🦸'],
];
const likeIcon = (name) => (LIKE_ICONS.find(([re]) => re.test(name || '')) || [null, '🎁'])[1];

// Big tap buttons instead of dropdown menus: every choice is on screen.
// Tap a chosen one again to go back to "any child".
const WHO = [
  { value: 'boy', label: 'Boy', icon: '👦', cls: 'boy' },
  { value: 'girl', label: 'Girl', icon: '👧', cls: 'girl' },
];
// Ages sit up front, next to boy and girl. 0 to 2 is the baby choice.
const AGE_CHIPS = AGES.map((a) => ({ value: a, label: a, long: `Age ${a === '9+' ? '9 and up' : a.replace('-', ' to ')}` }));
const ageWords = (a) => (a === '9+' ? '9 and up' : String(a || '').replace('-', ' to '));
const ageLabel = (a) => (a ? `Age ${ageWords(a)}` : '');
const PICKS = {
  age: [{ value: '', label: 'All ages' }, ...AGES.map((a) => ({ value: a, label: ageWords(a) }))],
  budget: [{ value: 0, label: 'Any price' }, ...[50, 100, 200].map((n) => ({ value: n, label: `Up to ${kwacha(n)}` }))],
  condition: [{ value: '', label: 'Used & new' }, { value: 'used', label: 'Used' }, { value: 'new', label: 'New' }],
  sort: [{ value: 'new', label: 'Newest' }, { value: 'low', label: 'Lowest price' }, { value: 'high', label: 'Highest price' }],
};
const pressed = (a, b) => String(String(a) === String(b));

function renderPicks() {
  const f = state.filter;
  const extra = [f.condition].filter(Boolean).length + (f.budget ? 1 : 0) + (f.sort !== 'new' ? 1 : 0);
  const open = !$('#moreChoices').hidden;
  const who = WHO.map((w) => `<button type="button" class="fchip ${w.cls}" data-who="${w.value}" aria-pressed="${pressed(f.who, w.value)}"><span aria-hidden="true">${w.icon}</span>${w.label}</button>`).join('')
    + `<button type="button" class="fchip more-chip" data-more-choices aria-expanded="${open}" aria-controls="moreChoices">Price${extra ? `<b class="badge">${extra}</b>` : ''}<span aria-hidden="true">${open ? '▴' : '▾'}</span></button>`;
  if ($('#who').innerHTML !== who) $('#who').innerHTML = who;
  const ages = AGE_CHIPS.map((a) => `<button type="button" class="fchip age" data-age="${a.value}" aria-pressed="${pressed(f.age, a.value)}" aria-label="${esc(a.long)}">${a.value === '0-2' ? '<span aria-hidden="true">👶</span>' : ''}${esc(a.label)}</button>`).join('');
  if ($('#ages').innerHTML !== ages) $('#ages').innerHTML = ages;
  for (const box of document.querySelectorAll('[data-pick]')) {
    const key = box.dataset.pick === 'band' ? 'budget' : box.dataset.pick;
    const html = PICKS[key].map((o) => `<button type="button" class="tap" data-set-filter="${key}" data-value="${esc(o.value)}" aria-pressed="${pressed(f[key], o.value)}">${esc(o.label)}</button>`).join('');
    if (box.innerHTML !== html) box.innerHTML = html;
  }
}

// One picture button per toy type that has toys, with how many there are.
function renderCats() {
  const counts = new Map();
  let all = 0;
  if (state.partial && !isFiltered() && !state.filter.q && state.first?.cats) {
    // First screen: the counts come with the small file.
    for (const [c, n] of Object.entries(state.first.cats)) counts.set(c, n);
    all = state.first.count;
  } else for (const t of state.toys) {
    if (!matches(t, { ignoreCategory: true })) continue;
    all++;
    if (t.category) counts.set(t.category, (counts.get(t.category) || 0) + 1);
  }
  const f = state.filter;
  const known = (state.categories || []).filter((c) => counts.has(c) || c === f.category);
  const extra = [...counts.keys()].filter((c) => !known.includes(c));
  const n = (k) => `${k} ${k === 1 ? 'toy' : 'toys'}`;
  // Short words on the chips ("Dolls" for "Dolls & Accessories"), so more fit.
  const short = (label) => label.split(/\s*[&,/]\s*/)[0];
  // "All toys" is pressed only when no type and no Promos is picked.
  const chip = (value, icon, label, k) => `<button type="button" class="fchip type" data-cat="${esc(value)}" aria-pressed="${value ? pressed(f.category, value) : String(!f.category && !f.deal)}" aria-label="${esc(label)}, ${n(k)}"><span aria-hidden="true">${icon}</span>${esc(short(label))}${value ? `<small>${k}</small>` : ''}</button>`;
  // "All toys" stays in place; the toy types slide sideways next to it.
  const allHtml = chip('', '🎁', 'All toys', all) + dealChipHtml();
  if ($('#allChip').innerHTML !== allHtml) $('#allChip').innerHTML = allHtml;
  const html = [...known, ...extra].map((c) => chip(c, likeIcon(c), c, counts.get(c) || 0)).join('');
  if ($('#cats').innerHTML !== html) $('#cats').innerHTML = html;
}

// How many toys are on a promo or a special price now, for the other
// choices the parent has made. null while only the first screen is in.
function dealCount(f = state.filter) {
  if (state.partial) return null;
  return state.toys.filter((t) => isDeal(t) && matches(t, { noSearch: true }, { ...f, deal: false, q: '' })).length;
}
// "Promos" sits next to "All toys", so a parent who came for the deals sees
// it at once. It hides when nothing is on a promo, so nobody lands on an
// empty page.
function dealChipHtml() {
  const f = state.filter;
  const n = dealCount();
  const running = state.partial ? state.promos.size > 0 || state.toys.some(isDeal) : state.toys.some(isDeal);
  if (!running && !f.deal) return '';
  return `<button type="button" class="fchip deal" data-deal aria-pressed="${f.deal}" aria-label="Toys on promo${n != null ? `, ${n} ${n === 1 ? 'toy' : 'toys'}` : ''}"><span aria-hidden="true">🏷️</span>Promos${n != null ? `<small>${n}</small>` : ''}</button>`;
}

// An arrow at the end of a sliding row while there is more to see.
function updateArrows() {
  for (const arrow of document.querySelectorAll('[data-scroller]')) {
    const row = document.getElementById(arrow.dataset.scroller);
    const more = row.scrollWidth - row.clientWidth - row.scrollLeft > 4;
    arrow.hidden = !more;
    row.parentElement.classList.toggle('has-more', more);
  }
}

const isFiltered = () => {
  const f = state.filter;
  return Boolean(f.who || f.category || f.age || f.budget || f.condition || f.deal);
};

// "Cars & Vehicles for a girl, up to K100" for the heading over the results.
function describe() {
  const f = state.filter;
  const parts = [f.category || 'Toys'];
  if (f.who === 'boy') parts.push('for a boy');
  if (f.who === 'girl') parts.push('for a girl');
  if (f.who === 'baby') parts.push('for a baby');
  const more = [];
  if (f.age) more.push(`age ${ageWords(f.age)}`);
  if (f.deal) parts.push('on promo');
  if (f.budget) more.push(`up to ${kwacha(f.budget)}`);
  if (f.condition) more.push(CONDITIONS[f.condition].toLowerCase());
  return parts.join(' ') + (more.length ? `, ${more.join(', ')}` : '');
}

function matches(t, { ignoreCategory = false, noSearch = false } = {}, f = state.filter) {
  // Toys for boys and girls suit both, so they show for either.
  if (f.who === 'boy' && !['boys', 'neutral'].includes(t.audience)) return false;
  if (f.who === 'girl' && !['girls', 'neutral'].includes(t.audience)) return false;
  if (f.who === 'baby' && t.age_range !== '0-2') return false;
  if (f.condition && t.condition !== f.condition) return false;
  if (!ignoreCategory && f.category && t.category !== f.category) return false;
  if (f.age && t.age_range !== f.age) return false;
  if (f.budget && effectivePrice(t) > f.budget) return false;
  if (f.deal && !isDeal(t)) return false;
  // Forgiving search: spelling slips, plurals and related words (search.js).
  if (f.q && !noSearch && !scoreToy(t, f.q)) return false;
  return true;
}

function sorted(list) {
  const s = state.filter.sort;
  const copy = [...list];
  if (s === 'low') copy.sort((a, b) => effectivePrice(a) - effectivePrice(b));
  else if (s === 'high') copy.sort((a, b) => effectivePrice(b) - effectivePrice(a));
  // Toys staff pinned to the top come first when showing the newest.
  if (s === 'new') copy.sort((a, b) => Boolean(b.is_featured) - Boolean(a.is_featured));
  // Toys you can buy first, then toys on hold.
  copy.sort((a, b) => (a.status === 'reserved') - (b.status === 'reserved'));
  return copy;
}

// --------------------------------------------------------------- render

function priceHtml(t) {
  const p = effectivePrice(t);
  const promo = promoOf(t) ? ' promo' : '';
  return `<span class="price${promo}">${kwacha(p)}${p < t.price ? `<s><span class="sr-only">was </span>${kwacha(t.price)}</s>` : ''}</span>`;
}

// The promo tag: the promo's name in its colour, with its sticker (Santa or
// the elf on a Christmas promo; a sticker with the toy's own saving, such as
// Sammy holding up "25%"). It sits over the card's top corner and reaches
// past its edge.
function promoFaceImg(t, look) {
  if (look.sticker === 'christmas') return `<img class="face" src="assets/img/promo/${promoFace(t)}.svg" alt="" width="64" height="62" decoding="async">`;
  if (look.sticker === 'none') return '';
  const num = hasNumber(look.sticker) ? promoOff(t) : '';
  return `<img class="face sticker s-${esc(look.sticker)}" src="${esc(stickerUrl(look.sticker, true))}" alt="" decoding="async"${num ? ` data-sticker="${esc(look.sticker)}" data-num="${esc(num)}"` : ''}>`;
}
function promoTagHtml(t, promo, hidden = true) {
  const look = promoLook(promo);
  return `<span class="promo-tag ${look.sticker === 'none' ? '' : 'with-face'}" style="--tag-bg:${look.bg};--tag-fg:${look.fg}"${hidden ? ' aria-hidden="true"' : ''}>${promoFaceImg(t, look)}<span class="label">${esc(promo.label)}</span></span>`;
}

// The website shows the plain photo; the framed picture is for social media.
const photoUrl = (t) => imageUrl(t?.photo_path || t?.image_path);
// Toy cards use the small copy: a few KB each instead of the full photo.
const thumbUrl = (t) => imageUrl(t?.thumb_path || t?.photo_path || t?.image_path);

function inCart(id) {
  return state.cart.find((c) => c.id === id);
}

// "3 photos · video" on a card whose toy has more than one picture.
function moreHtml(t) {
  const media = t.media || [];
  if (!media.length) return '';
  const photos = 1 + media.filter((m) => m.type !== 'video').length;
  const video = media.some((m) => m.type === 'video');
  return `<span class="more">${photos > 1 ? `${photos} photos` : ''}${photos > 1 && video ? ' · ' : ''}${video ? '▶ video' : ''}</span>`;
}

const PLUS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
const TICK = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';

// "Buy" puts the toy in "My order"; the same words everywhere.
const addButton = (id, added) => `<button class="add ${added ? 'in-cart' : ''}" data-add="${id}">${added ? TICK + '<span>In my order</span>' : PLUS + '<span>Buy</span>'}</button>`;

function cardHtml(t, i = 99) {
  const sold = t.status === 'sold';
  const hold = t.status === 'reserved';
  const promo = !sold && promoOf(t);
  // One tag over the top left corner, in the same tilted style as the promo tag.
  const tagOf = (kind, word) => `<span class="promo-tag ${kind}"><span class="label">${word}</span></span>`;
  const ribbon = sold ? tagOf('sold', 'Sold')
    : hold ? tagOf('hold', 'On hold')
    : promo ? ''
    : isNewStock(t) ? tagOf('fresh', 'New stock')
    : isSpecial(t) ? tagOf('deal', 'Special') : '';
  const button = sold || hold ? '' : addButton(t.id, inCart(t.id));
  return `
    <article class="card for-${esc(t.audience || 'neutral')} ${sold ? 'is-sold' : ''} ${hold ? 'is-hold' : ''} ${promo ? 'is-promo' : ''}" data-id="${t.id}">
      ${promo ? promoTagHtml(t, promo) : ribbon}
      <span class="cond ${t.condition === 'new' ? 'new' : ''}">${esc(CONDITIONS[t.condition] || 'Used')}</span>
      <button class="pic" data-open="${t.id}" aria-label="See ${esc(t.name)}${promo ? ', ' + esc(promo.label) : ''}">
        ${moreHtml(t)}
        <img ${i < 4 ? `src="${esc(thumbUrl(t))}" fetchpriority="${i < 2 ? 'high' : 'auto'}"` : `data-src="${esc(thumbUrl(t))}"`} alt="${esc(t.name)}" decoding="async" width="480" height="480">
      </button>
      <div class="body">
        <div class="name">${esc(t.name)}</div>
        ${t.age_range ? `<div class="meta">${esc(ageLabel(t.age_range))}</div>` : ''}
        ${sold ? '<div class="meta">Found a new home</div>' : priceHtml(t)}
        ${button}
      </div>
    </article>`;
}

// While someone searches, the filters fold away and results come first.
function renderTop() {
  const searching = Boolean(state.filter.q);
  $('#choose').hidden = searching;
  $('.steps').hidden = searching;
  $('#finderOpen').hidden = searching;
}

// ---- Sections: plain grids that grow downwards; nothing to swipe.
// Short sections (sold) show 4 toys and a "See all" button.
const SHORT = 4;
const PAGE = 24;
const unfolded = new Map(); // section key -> how many cards a grid shows
let sectionsHtml = '';
const gridHtml = new Map(); // section key -> the cards it last drew

function buildSections() {
  const f = state.filter;
  const list = sorted(state.toys.filter((t) => matches(t)));
  const sold = sorted(state.sold.filter((t) => matches(t)));
  const soldSection = { key: 'sold', title: 'Found new homes', icon: '💛', toys: sold, sold: true,
    note: `${state.soldCount ?? state.sold.length} toys have found new homes. This is the kind of thing we stock. Message us if you want something similar!` };
  if (f.q) {
    // Best matches first (unless the shopper picked a price order). If no toy
    // has every word, the closest toys show instead of nothing.
    const found = searchToys(state.toys.filter((t) => matches(t, { noSearch: true })), f.q);
    const toys = f.sort === 'new' ? found.toys : sorted(found.toys);
    const title = found.close ? `Nothing exactly like “${f.q}”. Closest toys:` : `Results for “${f.q}”`;
    const soldFound = searchToys(state.sold.filter((t) => matches(t, { noSearch: true })), f.q);
    return [{ key: 'search', title, icon: '🔎', toys, main: true, clear: true }, { ...soldSection, toys: soldFound.close ? [] : soldFound.toys }];
  }
  if (state.catalog) {
    const byCode = new Map(state.toys.map((t) => [t.code, t]));
    const picks = state.catalog.codes.map((c) => byCode.get(c)).filter(Boolean);
    const gone = state.catalog.codes.length - picks.length;
    const note = [state.catalog.note, gone ? `${gone} ${gone === 1 ? 'toy from this list has' : 'toys from this list have'} already found a new home.` : ''].filter(Boolean).join(' ');
    const rest = state.toys.filter((t) => !state.catalog.codes.includes(t.code));
    return [
      { key: 'catalog', title: state.catalog.title, icon: '📖', toys: picks, main: true, clear: true, share: true, note },
      { key: 'more', title: 'More toys in the shop', icon: '🎁', toys: sorted(rest) },
    ];
  }
  if (state.found && isFiltered()) return finderSections(list, soldSection);
  if (isFiltered()) return [{ key: 'pick', share: true, title: describe(), icon: f.category ? likeIcon(f.category) : f.deal ? '🏷️' : '🎁', toys: list, main: true, clear: true }, soldSection];
  const sections = [];
  sections.push({ key: 'all', title: 'All toys', icon: '🎁', toys: list, main: true });
  sections.push(soldSection);
  return sections;
}

function sectionHtml(s) {
  const n = s.toys.length;
  if (s.sold && !soldLoaded) {
    if (!(state.soldCount > 0)) return '';
    return `<section class="sec sold-sec" data-sec="sold" id="soldSec"><div class="sec-head"><h2><span aria-hidden="true">${s.icon}</span> ${esc(s.title)}</h2></div><p class="status">Loading…</p></section>`;
  }
  if (!n && !s.main) return '';
  const count = s.sold ? state.soldCount ?? n : s.key === 'all' && state.partial ? state.first.count : n;
  const shown = unfolded.get(s.key) || s.start || (s.main ? PAGE : SHORT);
  const share = s.share && s.toys.length ? '<button type="button" class="sec-btn" data-share-list>📤 Share</button>' : '';
  const toggle = s.clear ? `${share}<button type="button" class="sec-btn" data-clear>✕ Show all toys</button>`
    : s.main ? ''
    : unfolded.has(s.key) ? `<button type="button" class="sec-btn" data-fold="${esc(s.key)}">Show less</button>`
    : n > SHORT ? `<button type="button" class="sec-btn" data-unfold="${esc(s.key)}">See all ${count} ›</button>` : '';
  // While only the first screen is in, a toy type's count would be too low.
  const small = s.noCount || (state.partial && s.main && s.key !== 'all') ? '' : ` <small>${count} ${count === 1 ? 'toy' : 'toys'}</small>`;
  const head = `<div class="sec-head"><h2><span aria-hidden="true">${s.icon}</span> ${esc(s.title)}${small}</h2>${toggle}</div>`;
  const sub = s.sub ? `<p class="sec-sub"><span>${esc(s.sub)}</span><button type="button" class="sec-change" data-finder-open>Change</button></p>` : '';
  const note = s.note ? `<p class="sold-intro">${esc(s.note)}</p>` : '';
  // While only the first screen of toys is in, "no toys match" would be wrong
  // (a link to learning toys showed it for a second): say it is loading.
  const none = state.partial && s.main ? '<p class="status">Loading the toys…</p>' : s.empty || emptyHtml();
  if (!n) return `<section class="sec" data-sec="${esc(s.key)}">${head}${sub}${none}</section>`;
  return `<section class="sec" data-sec="${esc(s.key)}">${head}${sub}${note}
    <div class="grid">${s.toys.slice(0, shown).map((t, i) => cardHtml(t, s.main ? i : 99)).join('')}</div>
    ${state.partial && s.main ? '<p class="status">Loading the rest of the toys…</p>'
      : n > shown && (s.main || unfolded.has(s.key)) ? `<button type="button" class="btn ghost block show-more" data-more="${esc(s.key)}">Show more toys (${n - shown} more)</button>` : ''}
  </section>`;
}

// Nothing matches: never a dead end, offer to ask the shop.
function emptyHtml() {
  const what = state.filter.q || describe().toLowerCase();
  const link = waLink(state.settings.whatsapp_number, `Hi All Seazons! Do you have ${what}?`);
  return `<div class="nothing">
    <p>No toys match right now. We get new toys every week, so ask us. We may have it!</p>
    <a class="btn wa block big" href="${esc(link)}" target="_blank" rel="noopener">Ask us on WhatsApp</a>
    <button type="button" class="btn ghost block" data-clear>Show all toys</button>
  </div>`;
}

let soldWatch;
// The address bar always holds a link to what is showing (a toy type, a
// catalog), so copying it from the browser shares the same view.
function syncLink() {
  const here = new URL(location.href);
  const want = new URL(shopLink(here.origin + here.pathname, { filter: state.filter, catalog: state.catalog }));
  if (want.search !== here.search) history.replaceState(null, '', want.pathname + want.search + here.hash);
}

async function shareList() {
  const url = shopLink(location.origin + location.pathname, { filter: state.filter, catalog: state.catalog });
  const title = state.catalog ? state.catalog.title : describe();
  const text = `${title} at All Seazons Play`;
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); } catch { /* closed the menu */ }
  } else {
    window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`, '_blank', 'noopener');
  }
}

function render({ reset = false } = {}) {
  if (reset) for (const k of unfolded.keys()) unfolded.set(k, PAGE);
  syncLink();
  renderTop();
  renderPicks();
  renderCats();
  requestAnimationFrame(updateArrows);
  const sections = buildSections();
  const html = sections.map(sectionHtml).join('');
  // Nothing changed (a background refresh): leave the page alone, so
  // pictures do not flicker and the lines keep their place.
  if (html !== sectionsHtml) {
    // A grid of the same cards keeps its pictures (no flash when the live
    // list replaces the first screen); only the parts that changed are new.
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    for (const grid of tpl.content.querySelectorAll('.sec[data-sec] > .grid')) {
      const key = grid.parentElement.dataset.sec;
      const old = $('#sections').querySelector(`.sec[data-sec="${CSS.escape(key)}"] > .grid`);
      if (old && gridHtml.get(key) === grid.innerHTML) grid.replaceWith(old);
      gridHtml.set(key, grid.innerHTML);
    }
    $('#sections').replaceChildren(tpl.content);
    fillStickerNumbers($('#sections'));
    sectionsHtml = html;
    watchSold();
    watchMore();
    watchPics();
  }
  $('#status').textContent = '';
  if ($('#finderDialog').open) renderFinder();
  renderFrom();
  renderCartCount();
  requestAnimationFrame(updateMoreBelow);
}

// "Toys from K20": the lowest price on sale right now, from the toys themselves.
function renderFrom() {
  const el = $('#fromPrice');
  if (!el) return;
  const prices = state.partial ? [state.first.lowest] : state.toys.filter((t) => t.status === 'available').map(effectivePrice);
  const low = Math.min(...prices.filter((p) => p > 0));
  if (Number.isFinite(low)) el.textContent = `from ${kwacha(low)}`;
}

// Card photos below the first four load as they come near the screen.
// The browser's own lazy loading starts far ahead on a slow connection
// (about 20 photos at once), which holds up the photos people can see.
let picWatch;
function watchPics() {
  picWatch?.disconnect();
  const pics = document.querySelectorAll('#sections img[data-src]');
  const show = (img) => { img.src = img.dataset.src; img.removeAttribute('data-src'); };
  if (!('IntersectionObserver' in window)) { pics.forEach(show); return; }
  picWatch = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { picWatch.unobserve(e.target); show(e.target); }
  }, { rootMargin: '300px 0px' });
  pics.forEach((img) => picWatch.observe(img));
}

// Sold toys are only fetched when someone scrolls down to them.
function watchSold() {
  const sec = $('#soldSec');
  soldWatch?.disconnect();
  if (!sec) return;
  if (!('IntersectionObserver' in window)) { loadSold().then(() => render()); return; }
  soldWatch = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) {
      soldWatch.disconnect();
      loadSold().then(() => render());
    }
  }, { rootMargin: '600px 0px' });
  soldWatch.observe(sec);
}

// The next screenful of toys loads by itself as people scroll down;
// the "Show more toys" button stays for phones without the observer.
let moreWatch;
function watchMore() {
  moreWatch?.disconnect();
  const btn = document.querySelector('.show-more');
  if (!btn || !('IntersectionObserver' in window)) return;
  moreWatch = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { moreWatch.disconnect(); btn.click(); }
  }, { rootMargin: '400px 0px' });
  moreWatch.observe(btn);
}

// "More toys ⌄": shown while the toys go on below the screen. It sits
// above the "My order" bar and never covers it.
function updateMoreBelow() {
  const main = document.querySelector('#sections .sec .grid');
  const arrow = $('#moreBelow');
  if (!main || document.querySelector('dialog[open]')) { arrow.hidden = true; return; }
  const bottom = main.getBoundingClientRect().bottom;
  const gone = bottom < innerHeight + 40;
  arrow.hidden = gone;
  // After the first scroll it shrinks to a small round arrow, out of the way.
  arrow.classList.toggle('small', scrollY > 120);
}
addEventListener('scroll', () => requestAnimationFrame(updateMoreBelow), { passive: true });
addEventListener('resize', () => { updateMoreBelow(); updateArrows(); });

// Ticks the Buy buttons in place, so the lines do not jump back to the start.
function refreshButtons(id) {
  document.querySelectorAll(`[data-add="${CSS.escape(id)}"]`).forEach((b) => {
    if (b.closest('#toyBody')) return;
    b.outerHTML = addButton(id, inCart(id));
  });
  sectionsHtml = '';
}

// After a choice, bring the results into view under the sticky header.
function scrollToSections() {
  const top = $('#sections').getBoundingClientRect().top + scrollY - $('.top').offsetHeight - 10;
  scrollTo({ top, behavior: 'smooth' });
}

function renderCartCount() {
  if (state.partial) return; // the toys in "My order" may not be on the first screen
  const lines = cartLines().filter((l) => l.toy && l.toy.status === 'available');
  const n = lines.reduce((s, c) => s + c.qty, 0);
  $('#cartCount').textContent = n;
  $('#cartWord').textContent = n === 1 ? 'toy' : 'toys';
  $('#cartTotal').textContent = `${kwacha(lines.reduce((s, l) => s + effectivePrice(l.toy) * l.qty, 0) - codeDiscount(lines, state.code))} →`;
  $('#cartBtn').hidden = !n;
  document.body.classList.toggle('has-cart', n > 0);
}

// ----------------------------------------------------------- toy detail

function findToy(id) {
  return state.toys.find((t) => t.id === id) || state.sold.find((t) => t.id === id);
}

// The main photo, then any other angles and videos: swipe, or tap a thumbnail.
function galleryHtml(t) {
  const slides = [{ url: photoUrl(t), type: 'image' }, ...(t.media || []).map((m) => ({ url: imageUrl(m.path), type: m.type }))];
  const slide = (s, i) => s.type === 'video'
    ? `<video src="${esc(s.url)}" controls playsinline preload="metadata" data-slide="${i}"></video>`
    : `<img src="${esc(s.url)}" alt="${esc(t.name)}${i ? ` (photo ${i + 1})` : ''}" data-slide="${i}" ${i ? 'loading="lazy"' : `style="background:#f4eef1 center / cover no-repeat url('${esc(thumbUrl(t))}')"`}>`;
  if (slides.length === 1) return `<div class="gallery"><div class="slides">${slide(slides[0], 0)}</div></div>`;
  return `
    <div class="gallery">
      <div class="slides" tabindex="0" aria-label="Photos of ${esc(t.name)}">${slides.map(slide).join('')}</div>
      <div class="thumbs">${slides.map((s, i) => `<button type="button" data-goto="${i}" aria-label="${s.type === 'video' ? 'Video' : `Photo ${i + 1}`}">
        ${s.type === 'video' ? '<span>▶</span>' : `<img src="${esc(s.url)}" alt="" loading="lazy">`}</button>`).join('')}</div>
    </div>`;
}

const FOR_WHO = { boys: 'For boys', girls: 'For girls', neutral: 'For boys and girls' };

// The toy's own link (/t/<code>/). Shared on WhatsApp or Facebook, it shows the
// toy's picture and price (pages made by tools/toy_pages.mjs), then opens the toy here.
function toyLink(t) {
  return new URL(`t/${encodeURIComponent(t.code)}/`, new URL('./', location.href)).href;
}

// Opens WhatsApp with the toy's name, code, price and a link back to it.
function askLink(t) {
  const page = toyLink(t);
  return waLink(state.settings.whatsapp_number, `Hi All Seazons! I'd like to ask about the ${t.name} (${t.code}), ${kwacha(effectivePrice(t))}. ${page}`);
}

// Baby toys (age 0-2) get a short small-parts line on the toy sheet.
function babySafetyHtml(t) {
  if (t.age_range !== '0-2' || t.status === 'sold') return '';
  return `<p class="baby-safe"><span aria-hidden="true">👶</span><span><b>For little ones:</b> please check every piece before play and stay close while they play. Small parts can be a choking risk for children under 3.</span></p>`;
}

function openToy(t) {
  const sold = t.status === 'sold';
  const hold = t.status === 'reserved';
  $('#toyBody').innerHTML = `
    <div class="inner toy-detail">
      ${galleryHtml(t)}
      ${!sold && promoOf(t) ? `<div class="promo-line">${promoTagHtml(t, promoOf(t), false)}</div>` : ''}
      <h2 id="toyTitle">${esc(t.name)}</h2>
      ${sold ? '<p><strong>Sold.</strong> Ask us on WhatsApp if you want something similar.</p>' : priceHtml(t)}
      ${hold ? '<p><strong>On hold</strong> for another customer. It may come back soon.</p>' : ''}
      <div class="toy-actions">
        ${sold || hold ? '' : inCart(t.id)
          ? `<p class="in-order">✓ This toy is in my order</p>
             <div class="two-btn"><button type="button" class="btn ghost block" data-keep>Keep shopping</button><button class="btn wa block" data-finish>Finish order →</button></div>`
          : `<button class="btn buy block big" data-add="${t.id}">${PLUS} Buy this toy</button>`}
        <a class="btn ghost block ask" href="${esc(askLink(t))}" target="_blank" rel="noopener">💬 Ask us about this toy</a>
        ${sold ? '' : `<button type="button" class="btn ghost block" data-share="${esc(t.code)}">📤 Share this toy</button>`}
      </div>
      <div class="tags">
        <span class="tag ${t.audience}">${esc(FOR_WHO[t.audience] || FOR_WHO.neutral)}</span>
        <span class="tag">${esc(CONDITIONS[t.condition])}</span>
        ${isNewStock(t) && !sold ? '<span class="tag fresh">New stock</span>' : ''}
        ${t.category ? `<span class="tag">${esc(t.category)}</span>` : ''}
        ${t.age_range ? `<span class="tag">${esc(ageLabel(t.age_range))}</span>` : ''}
        ${t.brand ? `<span class="tag">${esc(t.brand)}</span>` : ''}
        ${t.quantity > 1 && !sold ? `<span class="tag">${t.quantity} in stock</span>` : ''}
      </div>
      ${babySafetyHtml(t)}
      ${t.description ? `<p>${esc(t.description)}</p>` : ''}
      <p class="meta" style="color:var(--muted);font-size:13px">Toy code ${esc(t.code)}</p>
      ${similarHtml(t)}
      <button type="button" class="btn ghost block keep-big" data-keep>← Keep shopping</button>
    </div>`;
  fillStickerNumbers($('#toyBody'));
  const slides = $('#toyBody .slides');
  document.querySelectorAll('#toyBody [data-goto]').forEach((b) => b.onclick = () => {
    const target = slides.querySelector(`[data-slide="${b.dataset.goto}"]`);
    slides.scrollTo({ left: target.offsetLeft - slides.offsetLeft, behavior: 'smooth' });
  });
  if (state.openId !== t.id) $('#toyDialog').scrollTop = 0;
  state.openId = t.id;
  requestAnimationFrame(updateArrows);
  if (location.hash !== '#' + t.code) history.replaceState(null, '', '#' + t.code);
  if (!$('#toyDialog').open) {
    $('#toyDialog').showModal();
    track('toy', { toy_code: t.code });
  }
}

// "More like this": a sideways row of toys like this one, under its details.
// Tap a picture to see that toy here; tap Add to put it in the order.
function similarHtml(t) {
  const picks = similarToys(state.toys, t, 10);
  if (!picks.length) return '';
  const sold = t.status === 'sold';
  return `<section class="upsell similar" aria-label="More like this">
    <h3>${sold ? 'Toys like this one' : 'More like this'}</h3>
    <div class="slider"><div class="up-row" id="likeRow">${picks.map((x) => `
      <div class="up-card for-${esc(x.audience || 'neutral')}">
        <button type="button" class="up-pic" data-like="${x.id}" aria-label="See ${esc(x.name)}"><img src="${esc(thumbUrl(x))}" alt="" loading="lazy" width="96" height="96"></button>
        <div class="up-name">${esc(x.name)}</div>
        <div class="up-price">${kwacha(effectivePrice(x))}</div>
        ${inCart(x.id) ? '<span class="up-in">✓ In order</span>' : `<button type="button" class="up-add" data-add="${x.id}" aria-label="Add ${esc(x.name)} to my order">${PLUS} Add</button>`}
      </div>`).join('')}</div>
      <button type="button" class="slide-arrow" data-scroller="likeRow" aria-label="More toys like this" hidden>›</button></div>
  </section>`;
}

function openFromHash() {
  const code = decodeURIComponent(location.hash.slice(1));
  if (!code) return;
  const t = [...state.toys, ...state.sold].find((x) => x.code === code);
  if (t) openToy(t);
}

// ----------------------------------------------------------------- cart

function addToCart(id) {
  const t = findToy(id);
  if (!t || t.status !== 'available') return;
  if (!inCart(id)) {
    track('buy', { toy_code: t.code });
    state.cart.push({ id, qty: 1 });
    save('as_cart', state.cart);
    $('#cartBtn').classList.remove('bump');
    void $('#cartBtn').offsetWidth;
    $('#cartBtn').classList.add('bump');
  }
  refreshButtons(id);
  renderCartCount();
  if ($('#toyDialog').open) openToy(t);
  if ($('#cartDialog').open) {
    readForm();
    const row = $('#upRow');
    const left = row?.scrollLeft || 0;
    renderCart();
    if ($('#upRow')) $('#upRow').scrollLeft = left;
    toast(`Added ${t.name}`);
  }
}

function cartLines() {
  return state.cart.map((c) => ({ ...c, toy: state.toys.find((t) => t.id === c.id) }));
}

// Out of town: our flat fee for packing and taking the parcel to Platinum.
const packagingFee = () => Number(state.settings?.packaging_fee ?? 0);

function cartTotals(lines) {
  const ok = lines.filter((l) => l.toy && l.toy.status === 'available');
  const count = ok.reduce((s, l) => s + l.qty, 0);
  const subtotal = ok.reduce((s, l) => s + effectivePrice(l.toy) * l.qty, 0);
  const c = state.customer;
  // Out of town (Platinum only): our packing and drop-off fee is on its own
  // line in the total. Platinum's fee depends on the parcel, so staff send
  // an estimate on WhatsApp once the toys are packed; the parent pays it
  // to us with the rest. `estimate` is Platinum's list price, a guide.
  let estimate = null;
  let packing = 0;
  if (c.location === 'out_of_town') {
    const town = state.towns.find((t) => String(t.id) === String(c.town_id));
    estimate = platinumGuide(town);
    packing = packagingFee();
  }
  const discount = codeDiscount(ok, state.code);
  const total = subtotal - discount + packing;
  // Paying by MTN or Airtel Money: the network's withdrawal charge, on its
  // own line. On courier orders it is on the toys for now; staff see it
  // again once the courier fee is set.
  const charge = momoFee(total, c.payment, state.settings);
  return { ok, count, subtotal, estimate, packing, discount, total, charge, toPay: total + charge };
}

function openCart() {
  if (state.step === 'done' && !state.lastOrder) state.step = 'cart';
  renderCart();
  if (!$('#cartDialog').open) track('basket');
  $('#cartDialog').showModal();
  updateMoreBelow();
}

// "Add one more?": a short sideways line of similar toys, one tap each.
// It sits under the order list and never stands between the shopper and
// the WhatsApp button.
function upsellHtml() {
  const picks = upsellPicks(state.toys, state.cart.map((c) => c.id), 8);
  if (!picks.length) return '';
  return `<section class="upsell" aria-label="Add one more toy">
    <h3>Add one more? <small>${state.customer.location === 'out_of_town' ? 'Same parcel, no extra packing fee' : 'Same delivery, no extra fee'}</small></h3>
    <div class="slider"><div class="up-row" id="upRow">${picks.map((t) => `
      <div class="up-card for-${esc(t.audience || 'neutral')}">
        <button type="button" class="up-pic" data-open="${t.id}" aria-label="See ${esc(t.name)}"><img src="${esc(thumbUrl(t))}" alt="" loading="lazy" width="96" height="96"></button>
        <div class="up-name">${esc(t.name)}</div>
        <div class="up-price">${kwacha(effectivePrice(t))}</div>
        <button type="button" class="up-add" data-add="${t.id}" aria-label="Add ${esc(t.name)} to my order">${PLUS} Add</button>
      </div>`).join('')}</div>
      <button type="button" class="slide-arrow" data-scroller="upRow" aria-label="More toys to add" hidden>›</button></div>
  </section>`;
}

function renderCart() {
  const body = $('#cartBody');
  if (state.step === 'done' && state.lastOrder) {
    const o = state.lastOrder;
    const placed = o.placed_at ? Date.parse(o.placed_at) : Date.now();
    const closed = !isShopOpen(state.settings, placed);
    const courierLater = o.order.delivery_method === 'courier' && o.order.delivery_fee == null;
    const chosen = o.order.payment;
    // Both mobile money numbers, the one they picked first.
    const wallets = ['mtn', 'airtel'].sort((a, b) => (b === chosen) - (a === chosen));
    body.innerHTML = `
      <div class="inner done">
        <h2 id="cartTitle">Almost done!</h2>
        <p>Your order number is</p>
        <div class="code">${esc(o.order.code)}</div>
        <p class="hold-line">${closed
          ? `We're closed now, so your toys are held until <strong>${esc(holdLabel(o.order.hold_until))}</strong>. We reply when we open${o.opens ? ` at ${esc(o.opens)}` : ''}.`
          : `We are holding your toys until <strong>${esc(holdLabel(o.order.hold_until))}</strong>.`}
          Send the order on WhatsApp so we can confirm it.</p>
        <a class="btn wa block big" id="waGo" href="${esc(o.link)}" target="_blank" rel="noopener">Send order on WhatsApp</a>
        <section class="pay-box" aria-labelledby="payTitle">
          <h3 id="payTitle">How to pay</h3>
          <p class="pay-when">Pay once we confirm your toys on WhatsApp.</p>
          <div class="pay-total"><span>Order total</span><strong>${kwacha(o.order.total)}${courierLater ? ' + Platinum fee' : ''}</strong></div>
          <ul class="pay-list">${wallets.map((k) => {
            const fee = momoFee(o.order.total, k, state.settings);
            return `
            <li class="${k === chosen ? 'picked' : ''}">
              <span class="pay-name">${esc(PAYMENTS[k].label)}</span>
              <span class="pay-num">${esc(phoneSpaced(PAYMENTS[k].number))}</span>
              <button type="button" class="btn small copy" data-copy="${esc(PAYMENTS[k].number)}" aria-label="Copy the ${esc(PAYMENTS[k].label)} number">Copy</button>
              ${fee ? `<span class="pay-send">Send <b>${kwachaExact(o.order.total + fee)}</b>${courierLater ? ' + Platinum fee' : ''}. That includes the ${kwachaExact(fee)} ${esc(PAYMENTS[k].label)} withdrawal charge.</span>` : ''}
            </li>`;
          }).join('')}
          </ul>
          <p class="pay-ref">Name: <b>${esc(PAYMENTS.mtn.name)}</b>. Reference: <b>${esc(o.order.code)}</b>.</p>
          ${chosen === 'bank' ? `<p class="pay-ref">Bank: ${esc(PAYMENTS.bank.how)}</p>` : ''}
          ${chosen === 'cash' ? '<p class="pay-ref">Paying cash? Pay when you collect.</p>' : ''}
          ${courierLater ? `<p class="pay-ref">Your total includes ${kwacha(o.order.packing_fee || 0)} ${PACKING_LABEL.toLowerCase()}. We send you the Platinum fee on WhatsApp once your toys are packed. Please pay it all to us, then we send your parcel.</p>` : ''}
          <p class="pay-rule">Your toys leave the shop once the full payment is in.</p>
        </section>
        ${waitsAtShop(o.order.delivery_method) ? `<p class="pay-ref">${esc(storagePolicy(true))}</p>` : ''}
        <img class="mascot" src="assets/img/mascots/spri.webp" alt="" width="80" height="95" loading="lazy" decoding="async">
        <button class="btn ghost block" id="keepShopping">Keep shopping</button>
      </div>`;
    return;
  }

  const lines = cartLines();
  const t = cartTotals(lines);
  if (!lines.length) {
    body.innerHTML = `<div class="inner"><h2 id="cartTitle">My order</h2><p class="empty">Nothing here yet. Tap <b>Buy</b> on any toy.</p></div>`;
    return;
  }

  const list = `<ul class="cart-list">${lines.map((l) => {
    const gone = !l.toy || l.toy.status !== 'available';
    const name = l.toy?.name || 'This toy';
    return `<li class="cart-item for-${esc(l.toy?.audience || 'neutral')}">
      <img src="${esc(thumbUrl(l.toy))}" alt="" width="56" height="56">
      <div><div class="name">${esc(name)}</div>
        ${gone ? '<div class="error-text">No longer available</div>'
          : `<div>${kwacha(effectivePrice(l.toy))}${l.toy.quantity > 1 ? ` · <label>Qty <select data-qty="${l.id}">${Array.from({ length: Math.min(l.toy.quantity, 10) }, (_, i) => `<option ${i + 1 === l.qty ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>` : ''}</div>`}
      </div>
      <button type="button" class="remove" data-remove="${l.id}" aria-label="Remove ${esc(name)}">Remove</button>
    </li>`;
  }).join('')}</ul>`;

  const c = state.customer;
  const s = state.settings;
  const how = c.location === 'out_of_town' ? 'courier' : c.delivery_method;
  const town = state.towns.find((x) => String(x.id) === String(c.town_id));
  const yango = yangoRange(s);
  const pays = Object.entries(PAYMENTS).filter(([k]) => k !== 'cash' || how === 'pickup');
  if (!pays.some(([k]) => k === c.payment)) c.payment = 'mtn';
  t.charge = momoFee(t.total, c.payment, s);
  t.toPay = t.total + t.charge;
  body.innerHTML = `
    <form class="inner" id="checkout" novalidate>
      <h2 id="cartTitle">My order</h2>
      <p class="calm"><b>You do not pay now.</b> We check your toys and reply on WhatsApp. Then you pay.</p>
      ${list}
      ${upsellHtml()}
      <div class="two-col">
        <label class="field"><span>Your name</span><input type="text" name="name" autocomplete="name" required value="${esc(c.name || '')}"></label>
        <label class="field"><span>WhatsApp number</span><input type="tel" name="phone" autocomplete="tel" inputmode="tel" placeholder="0977 123 456" value="${esc(c.phone || '')}"><small>Optional. We see it when you send.</small></label>
      </div>
      <div class="field"><span>How do you want to get your toys?</span>
        <div class="seg three">
          <button type="button" class="opt" data-set="how" data-value="pickup" aria-pressed="${how === 'pickup'}">Pickup<small>Free</small></button>
          <button type="button" class="opt" data-set="how" data-value="yango" aria-pressed="${how === 'yango'}">Lusaka delivery<small>${yango ? `Yango, about ${esc(yango)}` : 'Yango'}</small></button>
          <button type="button" class="opt" data-set="how" data-value="courier" aria-pressed="${how === 'courier'}">Out of town<small>Platinum Courier</small></button>
        </div>
      </div>
      ${how === 'pickup' ? shopCardHtml(s) : ''}
      ${how === 'yango' ? `<p class="fee-note">${yango ? `Yango from our shop usually costs about <strong>${esc(yango)}</strong> in Lusaka. ` : ''}${esc(s.yango_note || '')}</p><label class="field"><span>Delivery address</span><input type="text" name="address" autocomplete="street-address" placeholder="House number, street, area, landmark" required value="${esc(c.address || '')}"></label>` : ''}
      ${how === 'courier' ? `
        <label class="field"><span>Your town</span>
          <select name="town_id" required>
            <option value="">Choose your town</option>
            ${state.towns.map((x) => `<option value="${x.id}" ${String(x.id) === String(c.town_id) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}
          </select>
          <small>Not listed? Message us on WhatsApp.</small>
        </label>
        ${town ? `<p class="fee-note">Platinum Courier to ${esc(town.name)}. We pack your toys and take them to Platinum for <strong>${kwacha(t.packing)}</strong>. Platinum's fee depends on the parcel${t.estimate !== null ? `, from about <strong>${kwacha(t.estimate)}</strong>` : ''}, so we send you the estimate on WhatsApp. You pay it all to us and we pay Platinum.${s.courier_note ? ' ' + esc(s.courier_note) : ''}</p>` : ''}
      ` : ''}
      <div class="field"><span>How will you pay after we confirm?</span>
        <div class="pays">${pays.map(([k, p]) => `<button type="button" class="chip" data-set="payment" data-value="${k}" aria-pressed="${c.payment === k}">${esc(p.label)}</button>`).join('')}</div>
        ${isMomo(c.payment) ? `<small class="pay-hint">${esc(PAYMENTS[c.payment].label)} charges a fee when we cash out, so we add their withdrawal charge to your total. ${how === 'pickup' ? 'Cash at pickup and bank transfer have' : 'Bank transfer has'} no charge.</small>` : ''}
      </div>
      <details class="note-box" ${c.note || (how === 'courier' && c.address) ? 'open' : ''}><summary>Add a note${how === 'courier' ? ' or collection point' : ''}</summary>
        ${how === 'courier' ? `<label class="field"><span>Courier collection point <small>(optional)</small></span><input type="text" name="address" value="${esc(c.address || '')}"></label>` : ''}
        <label class="field"><span>Note for us <small>(optional)</small></span><input type="text" name="note" maxlength="160" value="${esc(c.note || '')}"></label>
      </details>
      <div class="totals">
        <div><span>Toys</span><span>${kwacha(t.subtotal)}</span></div>
        ${t.discount ? `<div class="off"><span>${esc(state.code.code)} · ${state.code.percent}% off</span><span>-${kwacha(t.discount)}</span></div>` : ''}
        ${how === 'courier' ? `
        <div><span>${PACKING_LABEL}</span><span>${kwacha(t.packing)}</span></div>
        <div><span>${PLATINUM_LABEL}</span><span>${t.estimate !== null && town ? `About ${kwacha(t.estimate)}` : 'On WhatsApp'}</span></div>`
        : `<div><span>Delivery</span><span>${how === 'pickup' ? 'Free' : yango ? `About ${esc(yango)}, paid to driver` : 'Paid to driver'}</span></div>`}
        ${t.charge ? `<div class="charge"><span>${esc(momoLabel(c.payment))}</span><span>${kwachaExact(t.charge)}</span></div>` : ''}
        <div class="grand"><span>Total</span><span>${kwachaExact(t.toPay)}${how === 'courier' ? ' + Platinum fee' : ''}</span></div>
      </div>
      <p class="error-text" id="checkoutError" role="alert"></p>
      <div class="send-bar">
        <button class="btn wa block big" type="submit" id="placeOrder" ${state.busy ? 'disabled' : ''}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M20 12a8 8 0 0 1-11.7 7.1L4 20l1-4A8 8 0 1 1 20 12z"/></svg>
          ${state.busy ? 'Holding your toys…' : `Send my order on WhatsApp · ${kwachaExact(t.toPay)}${how === 'courier' ? ' + Platinum fee' : ''}`}
        </button>
        <p>${isShopOpen(s)
          ? `We hold your toys for ${Math.round((s.hold_minutes || 120) / 60 * 10) / 10} hours while we confirm.`
          : `We're closed now. We hold your toys until ${esc(holdLabel(holdEnd(s).toISOString()))}, after we open.`}</p>
      </div>
    </form>`;
  requestAnimationFrame(updateArrows);
}

// Pickup: where the shop is and when it is open, with directions.
function shopCardHtml(s) {
  return `<div class="shop-card">
    <img src="assets/img/mascots/spri.webp" alt="" width="44" height="52" loading="lazy" decoding="async">
    <div><b>Collect from our shop</b>
      <span>${esc(SHOP.address)}</span>
      <span>${esc(hoursLabel(s))}</span>
      <a href="${esc(SHOP.maps)}" target="_blank" rel="noopener">Get directions</a></div>
  </div>`;
}

function readForm() {
  const f = $('#checkout');
  if (!f) return;
  const data = new FormData(f);
  for (const k of ['name', 'phone', 'address', 'town_id', 'note']) {
    if (data.has(k)) state.customer[k] = String(data.get(k)).trim();
  }
  save('as_customer', state.customer);
}

async function placeOrder() {
  readForm();
  const c = state.customer;
  const err = $('#checkoutError');
  const fail = (msg, field) => {
    err.textContent = msg;
    if (field) $(`#checkout [name="${field}"]`)?.focus();
  };
  if ((c.name || '').length < 2) return fail('Please enter your name.', 'name');
  const digits = (c.phone || '').replace(/\D/g, '').length;
  if (digits && digits < 9) return fail('Please check your WhatsApp number, or leave it empty.', 'phone');
  if (c.location === 'lusaka' && c.delivery_method === 'yango' && !c.address) return fail('Please enter your delivery address.', 'address');
  if (c.location === 'out_of_town' && !c.town_id) return fail('Please choose your town.', 'town_id');

  const lines = cartLines().filter((l) => l.toy && l.toy.status === 'available');
  if (!lines.length) return fail('Your cart is empty.');

  state.busy = true;
  renderCart();
  const customer = {
    name: c.name, phone: c.phone, location: c.location,
    note: [c.note, PAYMENTS[c.payment] ? `Pays with ${PAYMENTS[c.payment].label}` : ''].filter(Boolean).join(' · '),
    delivery_method: c.location === 'lusaka' ? c.delivery_method : 'courier',
    town_id: c.location === 'out_of_town' ? c.town_id : null,
    address: c.location === 'lusaka' && c.delivery_method === 'pickup' ? '' : (c.address || ''),
    discount_code: state.code?.code || '',
  };
  const { data, error } = await supabase.rpc('place_order', {
    p_items: lines.map((l) => ({ toy_id: l.id, qty: l.qty })),
    p_customer: customer,
  });
  state.busy = false;

  if (error) {
    if (error.hint === 'unavailable') {
      const gone = String(error.details || '').split(',').filter(Boolean);
      state.cart = state.cart.filter((x) => !gone.includes(x.id));
      save('as_cart', state.cart);
      await loadToys();
    }
    renderCart();
    const fieldMap = { name: 'name', phone: 'phone', address: 'address', town: 'town_id' };
    $('#checkoutError').textContent = friendlyError(error);
    if (fieldMap[error.hint]) $(`#checkout [name="${fieldMap[error.hint]}"]`)?.focus();
    return;
  }

  data.payment = c.payment;
  data.momo_fee = momoFee(data.total, c.payment, state.settings);
  data.note = c.note || '';
  const pictures = new URL(`order.html?o=${encodeURIComponent(data.code)}&k=${encodeURIComponent(data.link_key)}`, location.href).href;
  const link = waLink(state.settings.whatsapp_number, orderMessage(data, pictures));
  state.lastOrder = { order: data, link, placed_at: new Date().toISOString(), opens: nextOpenLabel(state.settings) };
  track('order', { order_code: data.code });
  save('as_last_order', state.lastOrder);
  state.cart = [];
  save('as_cart', state.cart);
  state.step = 'done';
  renderCart();
  loadToys();
  setTimeout(() => { window.location.href = link; }, 900);
}

// Copy a payment number, and say so on the button for a moment.
async function copyText(text, button) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    const box = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(box);
    box.select();
    try { ok = document.execCommand('copy'); } catch { /* old phone */ }
    box.remove();
  }
  const was = button.textContent;
  button.textContent = ok ? 'Copied' : text;
  setTimeout(() => { button.textContent = was; }, 1800);
}

// --------------------------------------------------------------- events

// Taps on any "chat on WhatsApp" link (not the order itself, counted above).

// ------------------------------------------------------------ toy finder
// Three quick taps (age, boy or girl, budget) take a parent straight to the
// toys that fit. It opens by itself once per phone, on the first visit, and
// asks only what the link did not already say: the learning toys ad link
// (?cat=Learning+Toys) keeps its toy type. Closing it is remembered, so a
// parent who said no is not asked again; the button on the first screen
// opens it any time.
const FINDER_SEEN = 'as_finder';
const FINDER_ASKS = {
  age: {
    title: 'How old is your child?',
    options: [
      { value: '0-2', label: '0 to 2', sub: 'Babies and toddlers', icon: '👶' },
      { value: '3-5', label: '3 to 5', sub: 'Little learners', icon: '🧸' },
      { value: '6-8', label: '6 to 8', sub: 'Big kids', icon: '🚲' },
      { value: '9+', label: '9 and up', sub: 'Older kids', icon: '🎮' },
    ],
  },
  who: {
    title: 'Is it for a boy or a girl?',
    options: [
      { value: 'boy', label: 'Boy', icon: '👦', cls: 'boy' },
      { value: 'girl', label: 'Girl', icon: '👧', cls: 'girl' },
      { value: '', label: 'Neutral', sub: 'Toys for a girl or a boy', icon: '<span class="pair">👧👦</span>', cls: 'both' },
    ],
  },
  budget: {
    title: 'What would you like to spend?',
    options: [
      { value: '50', label: 'Up to K50', text: 'K50' },
      { value: '100', label: 'Up to K100', text: 'K100' },
      { value: '200', label: 'Up to K200', text: 'K200' },
      { value: '0', label: 'Any price', sub: 'Show me everything', icon: '✨' },
      { value: 'deal', label: 'Promo toys only', sub: 'Lower prices right now', icon: '🏷️', cls: 'deal' },
    ],
  },
};
const finder = { asks: [], step: 0, picks: {}, done: false };

// The link may already say the age, who or budget; ask only for the rest.
function finderAsks(all) {
  const f = state.filter;
  if (all) return ['age', 'who', 'budget'];
  return ['age', 'who', 'budget'].filter((k) => (k === 'budget' ? !f.budget : !f[k]));
}

function autoFinder() {
  if (finder.tried) return;
  finder.tried = true;
  if (load(FINDER_SEEN, null)) return;
  if (location.hash || state.catalog || state.filter.q) return;
  if (!finderAsks(false).length) return;
  // A moment for the shop to show behind it first.
  setTimeout(() => {
    if (document.querySelector('dialog[open]')) return;
    openFinder({ all: false });
  }, 600);
}

function openFinder({ all }) {
  finder.asks = finderAsks(all);
  if (!finder.asks.length) finder.asks = ['age', 'who', 'budget'];
  finder.step = 0;
  finder.picks = {};
  finder.done = false;
  renderFinder();
  const d = $('#finderDialog');
  if (!d.open) d.showModal();
}

// The filter the parent has made so far, for the counts on each choice.
function finderDraft(extra = {}) {
  const draft = { ...state.filter, q: '', ...finder.picks, ...extra };
  draft.budget = Number(draft.budget) || 0;
  return draft;
}
function finderCount(draft) {
  return state.toys.filter((t) => t.status !== 'sold' && matches(t, { noSearch: true }, draft)).length;
}

function renderFinder() {
  const key = finder.asks[finder.step];
  const ask = FINDER_ASKS[key];
  if (!ask) return;
  const counted = !state.partial && state.toys.length > 0;
  const toyWord = (n) => `${n} ${n === 1 ? 'toy' : 'toys'}`;
  const options = ask.options.map((o) => {
    const n = counted ? finderCount(finderDraft(finderValue(key, o.value))) : null;
    // A choice with no toys at all would be a dead end: leave it out.
    // "Either" and "Any price" always stay.
    if (n === 0 && o.value && o.value !== '0') return '';
    // Already only promo toys (a ?deal=1 link): no need to offer it again.
    if (o.value === 'deal' && state.filter.deal) return '';
    // Nothing on a promo yet (first screen still loading): leave it out.
    if (o.value === 'deal' && !counted && !state.promos.size) return '';
    const sub = [o.sub, n != null ? toyWord(n) : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="fopt ${o.cls || ''}" data-finder-pick="${key}" data-value="${esc(o.value)}">
      <span class="fopt-icon${o.text ? ' txt' : ''}" aria-hidden="true">${o.text ? esc(o.text) : o.icon}</span>
      <span class="fopt-words"><b>${esc(o.label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      <span class="fopt-go" aria-hidden="true">›</span>
    </button>`;
  }).join('');
  // On the first question, a quick way straight to the promos for a parent
  // who came for them. Hidden when nothing is on a promo.
  const deals = finder.step === 0 && !state.filter.deal ? dealCount(finderDraft({ deal: false })) : null;
  const shortcut = deals ? `<button type="button" class="fopt deal finder-deals" data-finder-deals>
      <span class="fopt-icon" aria-hidden="true">🏷️</span>
      <span class="fopt-words"><b>Just show me the promos</b><small>${deals} ${deals === 1 ? 'toy' : 'toys'} at a lower price now</small></span>
      <span class="fopt-go" aria-hidden="true">›</span>
    </button>` : '';
  const total = finder.asks.length;
  const dots = finder.asks.map((_, i) => `<i class="${i < finder.step ? 'past' : i === finder.step ? 'here' : ''}"></i>`).join('');
  const cat = state.filter.category;
  const kicker = cat ? `${cat} · ${total === 1 ? 'one quick tap' : `${total} quick taps`}` : `Find the right toy in ${total === 1 ? 'one tap' : `${total} taps`}`;
  const html = `
    <div class="finder-top">
      ${finder.step ? '<button type="button" class="finder-back" data-finder-back>‹ Back</button>' : '<span></span>'}
      <span class="finder-dots" role="img" aria-label="Question ${finder.step + 1} of ${total}">${dots}</span>
      <button type="button" class="close" data-close aria-label="Close">×</button>
    </div>
    <div class="inner finder-inner">
      <img class="mascot finder-mascot" src="assets/img/mascots/winnie.webp" alt="" width="74" height="110" decoding="async">
      <p class="finder-kicker">${esc(kicker)}</p>
      <h2 id="finderTitle">${esc(ask.title)}</h2>
      <div class="finder-opts">${options}</div>
      ${shortcut ? `<p class="finder-or">or</p>${shortcut}` : ''}
      <button type="button" class="finder-skip" data-finder-skip>Skip, show me all the toys</button>
    </div>`;
  const body = $('#finderBody');
  if (body.innerHTML !== html) body.innerHTML = html;
}

// What one finder choice sets. "Promo toys only" is on the budget step:
// any price, only toys on a promo or a special price.
function finderValue(key, value) {
  if (key !== 'budget') return { [key]: value };
  if (value === 'deal') return { budget: 0, deal: true };
  return { budget: Number(value) || 0, deal: state.filter.deal };
}

function finderPick(key, value) {
  Object.assign(finder.picks, finderValue(key, value));
  if (finder.step < finder.asks.length - 1) {
    finder.step++;
    renderFinder();
    $('#finderDialog').scrollTop = 0;
    return;
  }
  finder.done = true;
  $('#finderDialog').close();
}

// Closing applies what the parent picked so far (taps are never lost), and
// is remembered on this phone so the finder does not open by itself again.
$('#finderDialog').addEventListener('close', () => {
  save(FINDER_SEEN, finder.done ? 'done' : 'closed');
  const picks = finder.picks;
  finder.picks = {};
  if (!Object.keys(picks).length) return;
  Object.assign(state.filter, picks, { q: '' });
  state.catalog = null;
  state.found = true;
  searchBox.set('');
  unfolded.delete('pick');
  render({ reset: true });
  scrollToSections();
});

// Results after the finder: the toys that match on top, more for the same
// age under them. When nothing matches, say so kindly and show the closest.
function finderSections(list, soldSection) {
  const f = state.filter;
  const sub = describe();
  const n = list.length;
  const ageWord = f.age ? `age ${ageWords(f.age)}` : '';
  if (n) {
    const inList = new Set(list.map((t) => t.id));
    // Same child (age, boy or girl), any kind of toy and any price.
    const rest = sorted(state.toys.filter((t) => !inList.has(t.id) && matches(t, { noSearch: true }, { ...f, category: '', budget: 0, condition: '', deal: false, q: '' })));
    const forWho = f.who === 'boy' ? 'a boy' : f.who === 'girl' ? 'a girl' : '';
    const restTitle = forWho || ageWord ? `More for ${[forWho, ageWord].filter(Boolean).join(', ')}` : 'More toys in the shop';
    return [
      { key: 'pick', share: true, clear: true, main: true, noCount: true, icon: '🎯', sub,
        title: state.partial ? 'Toys that match' : `${n} ${n === 1 ? 'toy matches' : 'toys match'}`, toys: list },
      { key: 'rest', title: restTitle, icon: '🎁', toys: rest, start: 8 },
      soldSection,
    ];
  }
  if (state.partial) {
    return [{ key: 'pick', main: true, clear: true, noCount: true, icon: '🎯', sub, title: 'Toys that match', toys: [] }];
  }
  // Closest first: any price, then any child, then any kind of toy.
  const tries = [{ budget: 0 }, { budget: 0, deal: false }, { budget: 0, deal: false, who: '' }, { budget: 0, deal: false, who: '', category: '' }];
  let near = [];
  for (const t of tries) {
    near = state.toys.filter((toy) => matches(toy, { noSearch: true }, { ...f, ...t, q: '' }));
    if (near.length) break;
  }
  near.sort((a, b) => effectivePrice(a) - effectivePrice(b));
  const what = sub.charAt(0).toLowerCase() + sub.slice(1);
  const link = waLink(state.settings.whatsapp_number, `Hi All Seazons! I'm looking for ${what}. Do you have anything?`);
  const empty = `<div class="nothing finder-none">
    <p>Nothing fits all of that today. Here are the closest toys we have, and new toys come in every week.</p>
    <a class="btn wa block big" href="${esc(link)}" target="_blank" rel="noopener">Ask us to look out for one</a>
  </div>`;
  return [
    { key: 'pick', main: true, clear: true, noCount: true, icon: '🎯', sub, title: 'No exact match today', toys: [], empty },
    { key: 'near', title: 'Closest to what you asked for', icon: '💡', toys: near, start: 8 },
    soldSection,
  ];
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="https://wa.me"]');
  if (a && a.id !== 'waGo') track('whatsapp');
}, true);

// Share a toy: the phone's own share menu, or WhatsApp where there is none.
async function shareToy(code) {
  const t = [...state.toys, ...state.sold].find((x) => x.code === code);
  if (!t) return;
  const url = toyLink(t);
  const text = `${t.name}, ${kwacha(effectivePrice(t))} at All Seazons Play`;
  if (navigator.share) {
    try { await navigator.share({ title: t.name, text, url }); } catch { /* closed the menu */ }
  } else {
    window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`, '_blank', 'noopener');
  }
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('button, a');
  if (!el) return;
  if (el.dataset.share !== undefined) {
    shareToy(el.dataset.share);
    return;
  }
  if (el.dataset.shareList !== undefined) {
    shareList();
    return;
  }
  if (el.id === 'finderOpen' || el.dataset.finderOpen !== undefined) {
    openFinder({ all: true });
    return;
  }
  if (el.dataset.finderPick) {
    finderPick(el.dataset.finderPick, el.dataset.value);
    return;
  }
  if (el.dataset.finderDeals !== undefined) {
    finder.picks = { deal: true };
    finder.done = true;
    $('#finderDialog').close();
    return;
  }
  if (el.dataset.finderBack !== undefined) {
    finder.step = Math.max(0, finder.step - 1);
    renderFinder();
    return;
  }
  if (el.dataset.finderSkip !== undefined) {
    finder.picks = {};
    $('#finderDialog').close();
    return;
  }
  if (el.dataset.deal !== undefined) {
    state.catalog = null;
    state.filter.deal = !state.filter.deal;
    unfolded.delete('pick');
    render({ reset: true });
    scrollToSections();
    return;
  }
  if (el.dataset.cat !== undefined) {
    state.catalog = null;
    state.filter.category = state.filter.category === el.dataset.cat ? '' : el.dataset.cat;
    // "All toys" shows everything, promo or not.
    if (!el.dataset.cat) state.filter.deal = false;
    unfolded.delete('pick');
    render({ reset: true });
    scrollToSections();
  } else if (el.dataset.age !== undefined) {
    state.catalog = null;
    state.filter.age = state.filter.age === el.dataset.age ? '' : el.dataset.age;
    unfolded.delete('pick');
    render({ reset: true });
    scrollToSections();
  } else if (el.dataset.who !== undefined) {
    state.catalog = null;
    state.filter.who = state.filter.who === el.dataset.who ? '' : el.dataset.who;
    unfolded.delete('pick');
    render({ reset: true });
    scrollToSections();
  } else if (el.dataset.setFilter) {
    const key = el.dataset.setFilter;
    if (key !== 'sort') state.catalog = null;
    state.filter[key] = key === 'budget' ? Number(el.dataset.value) : el.dataset.value;
    render({ reset: true });
  } else if (el.dataset.clear !== undefined) {
    Object.assign(state.filter, { who: '', category: '', age: '', condition: '', budget: 0, deal: false, sort: 'new', q: '' });
    state.catalog = null;
    state.found = false;
    searchBox.set('');
    render({ reset: true });
    $('#moreChoices').hidden = true;
    renderPicks();
    scrollTo({ top: 0, behavior: 'smooth' });
  } else if (el.dataset.moreChoices !== undefined) {
    $('#moreChoices').hidden = !$('#moreChoices').hidden;
    renderPicks();
  } else if (el.dataset.scroller) {
    const row = document.getElementById(el.dataset.scroller);
    row.scrollBy({ left: row.clientWidth * 0.7, behavior: 'smooth' });
  } else if (el.id === 'moreBelow') {
    scrollBy({ top: innerHeight * 0.75, behavior: 'smooth' });
  } else if (el.dataset.finish !== undefined) {
    $('#toyDialog').close();
    openCart();
  } else if (el.dataset.unfold) {
    unfolded.set(el.dataset.unfold, PAGE);
    render();
    document.querySelector(`[data-sec="${CSS.escape(el.dataset.unfold)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  } else if (el.dataset.fold) {
    unfolded.delete(el.dataset.fold);
    render();
    document.querySelector(`[data-sec="${CSS.escape(el.dataset.fold)}"]`)?.scrollIntoView({ block: 'nearest' });
  } else if (el.dataset.more) {
    unfolded.set(el.dataset.more, (unfolded.get(el.dataset.more) || PAGE) + PAGE);
    render();
  } else if (el.dataset.add) {
    addToCart(el.dataset.add);
  } else if (el.dataset.like) {
    const t = findToy(el.dataset.like);
    if (t) {
      track('toy', { toy_code: t.code });
      openToy(t);
    }
  } else if (el.dataset.keep !== undefined) {
    $('#toyDialog').close();
  } else if (el.dataset.open) {
    const t = findToy(el.dataset.open);
    if (t) openToy(t);
  } else if (el.dataset.close !== undefined) {
    el.closest('dialog').close();
  } else if (el.id === 'cartBtn') {
    openCart();
  } else if (el.dataset.remove) {
    state.cart = state.cart.filter((c) => c.id !== el.dataset.remove);
    save('as_cart', state.cart);
    renderCart();
    refreshButtons(el.dataset.remove);
    renderCartCount();
    if (!state.cart.length) $('#cartDialog').close();
  } else if (el.dataset.set) {
    readForm();
    if (el.dataset.set === 'how') {
      const how = el.dataset.value;
      state.customer.location = how === 'courier' ? 'out_of_town' : 'lusaka';
      if (how !== 'courier') state.customer.delivery_method = how;
    } else {
      state.customer[el.dataset.set] = el.dataset.value;
    }
    save('as_customer', state.customer);
    renderCart();
  } else if (el.dataset.copy) {
    copyText(el.dataset.copy, el);
  } else if (el.id === 'keepShopping') {
    state.step = 'cart';
    state.lastOrder = null;
    $('#cartDialog').close();
  }
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.qty) {
    const line = inCart(el.dataset.qty);
    if (line) line.qty = Number(el.value);
    save('as_cart', state.cart);
    renderCart();
    renderCartCount();
  } else if (el.name === 'town_id') {
    readForm();
    renderCart();
  }
});

document.addEventListener('submit', (e) => {
  if (e.target.id === 'checkout') {
    e.preventDefault();
    if (!state.busy) placeOrder();
  }
});

// Search runs only when the shopper presses Search / Enter or taps out of the
// box, never while they type, so spaces and backspaces are never lost.
const searchBox = wireSearchBox($('#search'), (text) => {
  const was = state.filter.q;
  state.filter.q = text;
  unfolded.delete('search');
  render({ reset: true });
  // The picture buttons fold away while searching: start at the results.
  if (Boolean(was) !== Boolean(state.filter.q) || text) scrollTo({ top: 0 });
  if (text) trackSearch(text);
}, { button: $('#searchGo') });

// Counts each different search once per visit, with how many toys it found
// (0 when no toy has the words), so the shop sees what parents look for.
const searched = new Set();
let pendingSearch = '';
function trackSearch(text) {
  const term = text.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!term || searched.has(term)) return;
  // Until the whole list is in, the count would be too low: wait for it.
  if (state.partial || !state.toys.length) { pendingSearch = text; return; }
  pendingSearch = '';
  searched.add(term);
  const found = searchToys(state.toys.filter((t) => matches(t, { noSearch: true })), text);
  track('search', { term, found: found.close ? 0 : found.toys.length });
}

$('#toyDialog').addEventListener('close', () => {
  state.openId = null;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
});
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
}
window.addEventListener('hashchange', openFromHash);

$('#footPolicy').textContent = storagePolicy();
document.addEventListener('scroll', (e) => {
  if (e.target.classList?.contains('chips') || e.target.classList?.contains('up-row')) updateArrows();
}, { capture: true, passive: true });
for (const d of document.querySelectorAll('dialog')) d.addEventListener('close', updateMoreBelow);

// A link to one toy type or a catalog opens straight on it.
const linked = readShopLink(location.search);
Object.assign(state.filter, linked.filter);
// Older links (and posts) used "baby"; it is the 0 to 2 age chip now.
if (state.filter.who === 'baby') Object.assign(state.filter, { who: '', age: '0-2' });
state.catalog = linked.catalog;
// A discount link: check the code with the shop, keep it for this phone
// until it ends, and say so at the top of the page.
function showCode() {
  const bar = $('#codeBar');
  const c = state.code;
  if (!c || (c.ends_at && new Date(c.ends_at) <= new Date())) {
    state.code = null;
    save('as_code', null);
    bar.hidden = true;
    return;
  }
  const until = c.ends_at ? new Date(c.ends_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
  bar.innerHTML = `${c.percent}% off your order with ${esc(c.code)}<small>Taken off in your basket${c.full_price_only ? ' (toys at full price)' : ''}${until ? ` · until ${esc(until)}` : ''}</small>`;
  bar.hidden = false;
}
async function checkCode(code) {
  const { data, error } = await supabase.rpc('check_discount_code', { p_code: code });
  if (error) return;
  if (data) {
    state.code = data;
    save('as_code', data);
  } else if (code) {
    if (state.code?.code === code) state.code = null;
    save('as_code', state.code);
    toast('That discount code has ended, but every toy is still here for you.');
  }
  showCode();
  renderCart();
}
showCode();
if (linked.discount || state.code?.code) checkCode(linked.discount || state.code.code);

loadAll().then(() => {
  if ((linked.catalog || Object.keys(linked.filter).length) && !location.hash) scrollToSections();
}).then(subscribeLive);
