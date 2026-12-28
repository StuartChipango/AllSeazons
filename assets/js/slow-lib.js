// Slow toys: toys that have been on the website a long time without
// selling. Used by the staff app's Slow toys page, the Home card and the
// Promos page. Pure functions, so they are tested in tests/slow.test.mjs.
import { promoPrice, esc, kwacha } from './lib.js';

const DAY = 86400e3;

// Days since the toy went on the website, or since it was last restocked.
export function daysOnSite(t, now = Date.now()) {
  const times = [t.restocked_at, t.approved_at].filter(Boolean).map((x) => Date.parse(x)).filter(Number.isFinite);
  const from = times.length ? Math.max(...times) : Date.parse(t.created_at);
  return Number.isFinite(from) ? Math.max(0, Math.floor((now - from) / DAY)) : 0;
}

// The suggested "last chance" discount grows the longer a toy has waited.
// Our suggestion only: the owner chooses in Promos.
export const SLOW_BANDS = [
  { from: 60, label: '60 days or more', pct: 40 },
  { from: 45, label: '45 to 59 days', pct: 30 },
  { from: 30, label: '30 to 44 days', pct: 20 },
];
export const SLOW_DAYS = 30;
export const LAST_CHANCE = 'Last chance';

export const bandFor = (days) => SLOW_BANDS.find((b) => days >= b.from) || null;

// "Keep the price" was chosen in the last 30 days: off the list until then.
export const isKept = (t, now = Date.now()) => Boolean(t.slow_checked_at) && now - Date.parse(t.slow_checked_at) < SLOW_DAYS * DAY;

// Live toys over 30 days, oldest first, in bands. Toys already on a promo
// or a special price are counted apart (they already have a lower price),
// and so are toys kept at full price lately.
export function slowReport(toys, now = Date.now()) {
  const live = toys.filter((t) => t.status === 'available' && (t.quantity ?? 1) > 0);
  const old = live.map((t) => ({ toy: t, days: daysOnSite(t, now) })).filter((r) => r.days >= SLOW_DAYS)
    .sort((a, b) => b.days - a.days);
  const discounted = (t) => Boolean(t.promo_id) || (t.sale_price != null && t.sale_price < t.price);
  const kept = old.filter((r) => !discounted(r.toy) && isKept(r.toy, now));
  const ready = old.filter((r) => !discounted(r.toy) && !isKept(r.toy, now));
  const bands = SLOW_BANDS.map((b) => {
    const list = ready.filter((r) => bandFor(r.days) === b).map((r) => ({ ...r, newPrice: promoPrice(r.toy.price, 'percent', b.pct) }));
    return { ...b, rows: list, value: list.reduce((sum, r) => sum + r.toy.price * (r.toy.quantity || 1), 0) };
  }).filter((b) => b.rows.length);
  const byType = new Map();
  for (const r of ready) byType.set(r.toy.category || 'Not set', (byType.get(r.toy.category || 'Not set') || 0) + 1);
  return {
    live: live.length,
    old: old.length,
    // Due for a price check: 30+ days, full price, not kept lately.
    count: ready.length,
    value: ready.reduce((sum, r) => sum + r.toy.price * (r.toy.quantity || 1), 0),
    discounted: old.length - ready.length - kept.length,
    kept: kept.length,
    // Crossed 30 days in the last 7: new on this week's list.
    newThisWeek: ready.filter((r) => r.days < SLOW_DAYS + 7).length,
    bands,
    types: [...byType.entries()].sort((a, b) => b[1] - a[1]),
  };
}

// The choice on each toy: 'keep' (Keep the price) or 'promo' (Discount).
export function choiceCounts(choices) {
  const v = Object.values(choices);
  return { keep: v.filter((x) => x === 'keep').length, promo: v.filter((x) => x === 'promo').length };
}

// The bar at the bottom of the Slow toys page.
export function slowBarHtml(choices) {
  const c = choiceCounts(choices);
  if (!c.keep && !c.promo) return '';
  return `<div class="bulkbar slow-bar">
    <strong>${[c.promo && `${c.promo} to discount`, c.keep && `${c.keep} keep the price`].filter(Boolean).join(' · ')}</strong>
    <button class="btn small" type="button" id="slowSave">Save my choices</button>
    <button class="btn small" type="button" id="slowClear">Clear</button></div>`;
}

// One toy's row: photo, name, days, price now and the suggested price,
// with the two choices.
function rowHtml({ toy: t, days, newPrice }, img, choice) {
  return `
    <div class="item-row slow-row ${choice ? 'is-' + choice : ''}" data-row="${esc(t.id)}">
      <img src="${esc(img(t.thumb_path || t.photo_path || t.image_path))}" alt="" loading="lazy" decoding="async">
      <div><div class="nm">${esc(t.name)}</div><div class="mt">${esc(t.code || '')}${t.category ? ' · ' + esc(t.category) : ''} · ${days} days</div>
        <div class="slow-price">${kwacha(t.price)}${newPrice != null ? ` <span>→ ${kwacha(newPrice)} on promo</span>` : ''}</div></div>
      <div class="slow-pick">
        <button type="button" class="chip" data-choose="keep" data-id="${esc(t.id)}" aria-pressed="${choice === 'keep'}">Keep price</button>
        <button type="button" class="chip" data-choose="promo" data-id="${esc(t.id)}" aria-pressed="${choice === 'promo'}" ${newPrice == null ? 'disabled' : ''}>Discount</button>
      </div>
    </div>`;
}

// The Slow toys page (staff app #slow). img(path) gives a photo's address;
// choices maps a toy id to 'keep' or 'promo'.
export function slowPageHtml(r, img, choices = {}) {
  const plan = SLOW_BANDS.slice().reverse().map((b) => `${b.pct}% off at ${b.label.toLowerCase()}`).join(', ');
  return `
    <div class="page-head"><a class="back" href="#stock" aria-label="Back to stock">‹</a><h1>Slow toys</h1></div>
    <p class="lead">Toys on the website for 30 days or more at full price. Some are good toys that just take time. Choose for each one: keep the price, or discount it. Nothing changes on the website until you confirm in Promos.</p>
    <div class="kpis">
      <div class="kpi"><div class="l">Due for a price check</div><div class="n">${r.count}</div><div class="l">of ${r.live} toys in the shop</div></div>
      <div class="kpi"><div class="l">Worth at full price</div><div class="n">${kwacha(r.value)}</div></div>
      <div class="kpi"><div class="l">New on the list this week</div><div class="n">${r.newThisWeek}</div></div>
    </div>
    ${r.count ? `
    <section class="card-box slow-plan">
      <h2>Suggested discounts</h2>
      <p>For toys you choose to discount, on a plain “${esc(LAST_CHANCE)}” tag: ${esc(plan)}. You can change any price in Promos before it shows.</p>
      ${r.types.length ? `<p class="sub">Waiting longest: ${r.types.slice(0, 4).map(([k, n]) => `${esc(k)} ${n}`).join(' · ')}</p>` : ''}
      ${r.kept ? `<p class="sub">${r.kept} toy${r.kept === 1 ? '' : 's'} you kept at full price will come back on the list 30 days after you chose.</p>` : ''}
      ${r.discounted ? `<p class="sub">${r.discounted} slow toy${r.discounted === 1 ? ' is' : 's are'} already on a promo or special price.</p>` : ''}
      <p class="sub">A reminder comes every Monday morning with the Morning to-do alert.</p>
    </section>
    ${r.bands.map((b) => `
      <div class="slow-band">
        <h2 class="promo-h">${esc(b.label)} <small>${b.rows.length} toy${b.rows.length === 1 ? '' : 's'} · ${b.pct}% off suggested</small></h2>
        <div class="slow-all"><button type="button" class="btn ghost small" data-all="keep" data-band="${b.from}">Keep all</button><button type="button" class="btn ghost small" data-all="promo" data-band="${b.from}">Discount all</button></div>
      </div>
      <div class="list">${b.rows.map((x) => rowHtml(x, img, choices[x.toy.id])).join('')}</div>`).join('')}
    <div id="slowBar">${slowBarHtml(choices)}</div>`
    : '<section class="card-box"><h2>No slow toys to check</h2><p class="sub">Every toy at full price went up, or was checked, in the last 30 days.</p></section>'}`;
}
