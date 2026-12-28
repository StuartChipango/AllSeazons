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

// Live toys over 30 days, oldest first, in bands. Toys already on a promo
// or a special price are counted apart (they already have a lower price).
export function slowReport(toys, now = Date.now()) {
  const live = toys.filter((t) => t.status === 'available' && (t.quantity ?? 1) > 0);
  const rows = live.map((t) => ({ toy: t, days: daysOnSite(t, now) })).filter((r) => r.days >= SLOW_DAYS)
    .sort((a, b) => b.days - a.days);
  const discounted = (t) => Boolean(t.promo_id) || (t.sale_price != null && t.sale_price < t.price);
  const ready = rows.filter((r) => !discounted(r.toy));
  const bands = SLOW_BANDS.map((b) => {
    const list = ready.filter((r) => bandFor(r.days) === b).map((r) => ({ ...r, newPrice: promoPrice(r.toy.price, 'percent', b.pct) }));
    return { ...b, rows: list, value: list.reduce((s, r) => s + r.toy.price * (r.toy.quantity || 1), 0) };
  }).filter((b) => b.rows.length).reverse();
  const byType = new Map();
  for (const r of rows) byType.set(r.toy.category || 'Not set', (byType.get(r.toy.category || 'Not set') || 0) + 1);
  return {
    live: live.length,
    count: rows.length,
    value: rows.reduce((s, r) => s + r.toy.price * (r.toy.quantity || 1), 0),
    discounted: rows.length - ready.length,
    // Crossed 30 days in the last 7: new on this week's list.
    newThisWeek: rows.filter((r) => r.days < SLOW_DAYS + 7).length,
    bands,
    types: [...byType.entries()].sort((a, b) => b[1] - a[1]),
  };
}

// The Slow toys page (staff app #slow). img(path) gives a photo's address.
export function slowPageHtml(r, img) {
  const plan = SLOW_BANDS.slice().reverse().map((b) => `${b.pct}% off at ${b.label.toLowerCase()}`).join(', ');
  return `
    <div class="page-head"><a class="back" href="#stock" aria-label="Back to stock">‹</a><h1>Slow toys</h1></div>
    <p class="lead">Toys on the website for 30 days or more without selling. The list updates itself, so look at it each Monday.</p>
    <div class="kpis">
      <div class="kpi"><div class="l">On the site 30+ days</div><div class="n">${r.count}</div><div class="l">of ${r.live} toys in the shop</div></div>
      <div class="kpi"><div class="l">Worth at full price</div><div class="n">${kwacha(r.value)}</div></div>
      <div class="kpi"><div class="l">New on the list this week</div><div class="n">${r.newThisWeek}</div></div>
    </div>
    ${r.count ? `
    <section class="card-box slow-plan">
      <h2>Suggested: a “${esc(LAST_CHANCE)}” promo</h2>
      <p>Put these toys on a plain “${esc(LAST_CHANCE)}” tag: ${esc(plan)}. Run it for two weeks, then come back here to see what sold.</p>
      ${r.types.length ? `<p class="sub">Waiting longest: ${r.types.slice(0, 4).map(([k, n]) => `${esc(k)} ${n}`).join(' · ')}</p>` : ''}
      ${r.discounted ? `<p class="sub">${r.discounted} slow toy${r.discounted === 1 ? ' is' : 's are'} already on a promo or special price, so ${r.discounted === 1 ? 'it is' : 'they are'} left out below.</p>` : ''}
      <p class="sub">Nothing changes until you start it. In Promos the slow toys are already picked out: tick the oldest first with the bigger discount, then the rest.</p>
      <a class="btn go" href="#promo?slow">Plan it in Promos</a>
    </section>
    ${r.bands.map((b) => `
      <h2 class="promo-h">${esc(b.label)} <small>${b.rows.length} toy${b.rows.length === 1 ? '' : 's'} · ${b.pct}% off suggested</small></h2>
      <div class="list">${b.rows.map(({ toy: t, days, newPrice }) => `
        <div class="item-row slow-row">
          <img src="${esc(img(t.thumb_path || t.photo_path || t.image_path))}" alt="" loading="lazy" decoding="async">
          <div><div class="nm">${esc(t.name)}</div><div class="mt">${esc(t.code || '')}${t.category ? ' · ' + esc(t.category) : ''} · ${days} days</div></div>
          <div class="promo-price">${newPrice != null ? `<b>${kwacha(newPrice)}</b> <s>${kwacha(t.price)}</s>` : `<span>${kwacha(t.price)}</span>`}</div>
        </div>`).join('')}</div>`).join('')}`
    : '<section class="card-box"><h2>No slow toys</h2><p class="sub">Every toy on the site went up in the last 30 days. Stock is moving well.</p></section>'}`;
}
