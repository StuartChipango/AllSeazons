// Small helpers shared by the shop and the staff app. No browser-only APIs
// here, so these can be tested with Node.

export const AUDIENCES = {
  boys: { label: 'Boys' },
  girls: { label: 'Girls' },
  neutral: { label: 'Neutral' },
};
export const CONDITIONS = { used: 'Used', new: 'New' };
export const AGES = ['0-2', '3-5', '6-8', '9+'];

// How customers can pay, shown at checkout and after the order.
export const PAYMENTS = {
  mtn: { label: 'MTN Money', how: 'MTN Money to 0762750240 (Lashiwe Nyirenda)', number: '0762750240', name: 'Lashiwe Nyirenda' },
  airtel: { label: 'Airtel Money', how: 'Airtel Money to 0778816648 (Lashiwe Nyirenda)', number: '0778816648', name: 'Lashiwe Nyirenda' },
  bank: { label: 'Bank', how: 'FNB Zambia, Varsity Square Marketing Limited, account 63219834917, branch Commercial Suite (260001)' },
  cash: { label: 'Cash at pickup', how: 'Cash when you collect' },
};

// Mobile money withdrawal charge. A parent who pays by MTN or Airtel Money
// also pays the charge the shop has when it cashes the money out, shown on
// its own line. Cash and bank pay nothing extra. Each table is the
// network's withdrawal bands: up to `max` kwacha costs `fee`. Staff can
// change them in Settings (settings.momo_fees); these are the fallback.
// Airtel: Airtel Zambia tariff guide, effective 4 Jan 2026.
// MTN: MTN Zambia publishes no table on its site; these bands match two
// independent fee sites (Dec 2026) and should be checked with MTN.
export const MOMO_FEES = {
  airtel: [
    { max: 150, fee: 2.5 }, { max: 300, fee: 5 }, { max: 500, fee: 10 }, { max: 1000, fee: 20 },
    { max: 3000, fee: 35 }, { max: 5000, fee: 55 }, { max: 10000, fee: 60 },
  ],
  mtn: [
    { max: 150, fee: 2.5 }, { max: 300, fee: 5 }, { max: 500, fee: 10 }, { max: 1000, fee: 20 },
    { max: 2000, fee: 30 }, { max: 3000, fee: 40 }, { max: 5000, fee: 55 }, { max: 10000, fee: 60 },
  ],
};
export const isMomo = (way) => way === 'mtn' || way === 'airtel';

// The fee table in use: the shop's own from Settings when it is valid.
export function momoTable(wallet, settings) {
  const own = settings?.momo_fees?.[wallet];
  const ok = Array.isArray(own) && own.length && own.every((b) => Number(b.max) > 0 && Number(b.fee) >= 0);
  return (ok ? own : MOMO_FEES[wallet] || []).map((b) => ({ max: Number(b.max), fee: Number(b.fee) }))
    .sort((a, b) => a.max - b.max);
}

// The charge to add to a total paid with this wallet. The shop cashes out
// the total plus the charge, so the band is found on that sum: a K149 order
// plus K2.50 is K151.50, which is in the K5 band. Above the last band the
// last fee is used. 0 for cash, bank or an empty total.
export function momoFee(total, wallet, settings) {
  const amount = Number(total) || 0;
  if (!isMomo(wallet) || amount <= 0) return 0;
  const table = momoTable(wallet, settings);
  if (!table.length) return 0;
  const band = (a) => (table.find((b) => a <= b.max) || table[table.length - 1]).fee;
  let fee = band(amount);
  for (let i = 0; i < 4; i++) {
    const next = band(amount + fee);
    if (next === fee) break;
    fee = next;
  }
  return fee;
}

// Kwacha with ngwee when there are any: K2.50, K105.
export function kwachaExact(n) {
  if (n === null || n === undefined || n === '') return '';
  const v = Math.round(Number(n) * 100) / 100;
  return Number.isInteger(v) ? kwacha(v)
    : 'K' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// "MTN Money charge" for the separate line on totals and invoices.
export const momoLabel = (wallet) => `${PAYMENTS[wallet]?.label || 'Mobile money'} withdrawal charge`;

// "How to pay" lines for a WhatsApp invoice: every way to pay with what to
// send, the mobile money withdrawal charge written out on its own.
export function payLines(total, settings, { cash = false, pending = false } = {}) {
  const extra = pending ? ' + Platinum fee' : '';
  return Object.entries(PAYMENTS).filter(([k]) => cash || k !== 'cash').flatMap(([k, p]) => {
    if (isMomo(k)) {
      const fee = momoFee(total, k, settings);
      return [`- *${p.label}* ${p.number} (${p.name})`,
        fee ? `  Order ${kwacha(total)} + ${p.label} withdrawal charge ${kwachaExact(fee)} = *${kwachaExact(total + fee)}*${extra}`
          : `  *${kwacha(total)}*${extra}`];
    }
    return [`- ${k === 'bank' ? `*Bank:* ${p.how}` : p.how}: *${kwacha(total)}*${extra}`];
  });
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

export function kwacha(n) {
  if (n === null || n === undefined || n === '') return '';
  return 'K' + Math.round(Number(n)).toLocaleString('en-US');
}

export const effectivePrice = (toy) => (toy.sale_price ?? null) !== null ? toy.sale_price : toy.price;
// A toy on a promo or a special price: it costs less than its usual price now.
export const isDeal = (toy) => toy.status !== 'sold' && effectivePrice(toy) < toy.price;
// Paid toys are kept for a while, then a small storage fee per toy per day.
export const STORAGE = { hours: 72, feePerDay: 10 };
export const storagePolicy = (short = false) => short
  ? `Collect within ${STORAGE.hours} hours of paying. After that, ${kwacha(STORAGE.feePerDay)} a day per toy for storage.`
  : `After you pay, we keep your toys for ${STORAGE.hours} hours (3 days). After that we charge a storage fee of ${kwacha(STORAGE.feePerDay)} per toy for every day they are not collected.`;
// "Add one more?" at checkout: toys like the ones already picked (same
// type, age and boy/girl), cheapest first, never one already in the order.
export function upsellPicks(toys, cartIds, limit = 8) {
  const ids = new Set(cartIds);
  const picked = toys.filter((t) => ids.has(t.id));
  const cats = new Set(picked.map((t) => t.category).filter(Boolean));
  const ages = new Set(picked.map((t) => t.age_range).filter(Boolean));
  const auds = new Set(picked.map((t) => t.audience));
  const top = Math.max(0, ...picked.map(effectivePrice));
  const score = (t) => (cats.has(t.category) ? 3 : 0) + (ages.has(t.age_range) ? 2 : 0)
    + (auds.has(t.audience) || t.audience === 'neutral' ? 1 : 0) + (effectivePrice(t) <= top ? 1 : 0);
  return toys
    .filter((t) => t.status === 'available' && !ids.has(t.id))
    .map((t) => ({ t, s: score(t) }))
    .sort((a, b) => b.s - a.s || effectivePrice(a.t) - effectivePrice(b.t))
    .slice(0, limit)
    .map((x) => x.t);
}

// "More like this" on a toy's page: toys of the same type first, then the
// same age, the same boy/girl, and a price close to this one. Only toys on
// sale now, never the toy itself.
export function similarToys(toys, toy, limit = 10) {
  if (!toy) return [];
  const price = effectivePrice(toy);
  const near = (t) => {
    const p = effectivePrice(t);
    return price > 0 && p >= price * 0.5 && p <= price * 1.6;
  };
  const score = (t) => (toy.category && t.category === toy.category ? 4 : 0)
    + (toy.age_range && t.age_range === toy.age_range ? 3 : 0)
    + (t.audience === toy.audience ? 2 : t.audience === 'neutral' || toy.audience === 'neutral' ? 1 : 0)
    + (near(t) ? 1 : 0);
  return toys
    .filter((t) => t.status === 'available' && t.id !== toy.id)
    .map((t) => ({ t, s: score(t) }))
    .filter((x) => x.s >= 3)
    .sort((a, b) => b.s - a.s || Math.abs(effectivePrice(a.t) - price) - Math.abs(effectivePrice(b.t) - price))
    .slice(0, limit)
    .map((x) => x.t);
}

// The shop itself, shown in the basket for pickup.
export const SHOP = {
  address: '19/23 Lilayi Road, Lilayi, Lusaka',
  maps: 'https://www.google.com/maps/search/?api=1&query=All%20Seazons%20Play%2C%2019%2F23%20Lilayi%20Road%2C%20Lusaka',
};

// A rough Yango fee from the shop, set by staff in Settings ("K60 to K120").
// Empty when staff have not set it, so the shop never shows a made-up price.
export function yangoRange(settings = {}) {
  const lo = Number(settings.yango_from) || 0;
  const hi = Number(settings.yango_to) || 0;
  if (!lo && !hi) return '';
  if (lo && hi && hi > lo) return `${kwacha(lo)} to ${kwacha(hi)}`;
  return `${kwacha(lo || hi)}`;
}

// Courier parcels are sent out; pickup and Yango orders wait at the shop.
export const waitsAtShop = (method) => method !== 'courier';

export const isSpecial = (toy) => Boolean(toy.is_special) || ((toy.sale_price ?? null) !== null && toy.sale_price < toy.price);

// ---- Promos (such as the Christmas Promo): staff pick toys and a discount.
// The promo price of a toy from its normal price. kind: 'percent' (25 = 25%
// off), 'amount' (K off) or 'price' (the new price itself). Percent prices
// are rounded to the nearest K5 so they look tidy (K130 at 25% off = K100,
// not K97.50). Returns null when the result would not be below the normal
// price (the discount is too small for that toy).
export const PROMO_KINDS = { percent: '% off', amount: 'K off', price: 'New price' };
export function promoPrice(price, kind, value) {
  const p = Number(price);
  const v = Number(value);
  if (!Number.isFinite(p) || !Number.isFinite(v) || v <= 0 || p <= 0) return null;
  let out;
  if (kind === 'percent') {
    if (v >= 100) return null;
    out = Math.round((p * (100 - v)) / 100 / 5) * 5;
  } else if (kind === 'amount') out = p - v;
  else if (kind === 'price') out = v;
  else return null;
  out = Math.max(0, Math.round(out));
  return out < p ? out : null;
}
// The promo a toy is on, if it shows a promo price right now.
export function toyPromo(toy, promos) {
  if (!toy?.promo_id || !promos) return null;
  const promo = promos instanceof Map ? promos.get(toy.promo_id) : promos.find((x) => x.id === toy.promo_id);
  if (!promo || promo.active === false) return null;
  if ((toy.sale_price ?? null) === null || toy.sale_price >= toy.price) return null;
  return promo;
}
// The face on a Christmas tag: staff can choose it; otherwise soft,
// baby, doll and pretend-play toys get the elf, and the rest get Santa.
const ELF_KINDS = /doll|soft|plush|baby|toddler|pretend/i;
export function promoFace(toy) {
  if (toy?.promo_face === 'santa' || toy?.promo_face === 'elf') return toy.promo_face;
  return ELF_KINDS.test(toy?.category || '') ? 'elf' : 'santa';
}

// ---- Discount links (?code=FAMILY10): a percentage off the online order.
// code: { code, percent, full_price_only, ends_at } from check_discount_code.
// Toys already on a promo or special price get nothing more when
// full_price_only is set. Rounded down to the kwacha, as the database does.
export function codeDiscount(lines, code, now = Date.now()) {
  if (!code || !(code.percent > 0)) return 0;
  if (code.ends_at && new Date(code.ends_at).getTime() <= now) return 0;
  const base = lines.reduce((s, l) => {
    const t = l.toy;
    if (!t) return s;
    const p = effectivePrice(t);
    return code.full_price_only && p < t.price ? s : s + p * (l.qty || 1);
  }, 0);
  return Math.floor((base * code.percent) / 100);
}

// A sold-out toy that staff put back on sale shows a small "New stock" tag
// for this many days.
export const NEW_STOCK_DAYS = 14;
export const isNewStock = (toy, now = Date.now()) => Boolean(toy.restocked_at)
  && now - new Date(toy.restocked_at).getTime() < NEW_STOCK_DAYS * 86400000;

// Parcel size from the number of items, using the shop's settings.
export function parcelSize(count, settings = {}) {
  const medium = settings.medium_from ?? 2;
  const large = settings.large_from ?? 5;
  if (count >= large) return 'large';
  if (count >= medium) return 'medium';
  return 'small';
}

// Courier fee for a town and parcel size; null means "confirmed on WhatsApp".
export function courierFee(town, size) {
  if (!town) return null;
  const fee = town['fee_' + size];
  return fee === undefined || fee === null || fee === '' ? null : Number(fee);
}

// Suggested courier fee shown at checkout: the town's lowest fee plus
// packaging. Platinum charges by parcel size, which nobody knows until
// the toys are packed, so staff set the real fee when they confirm.
// null means the town has no fees: "confirmed on WhatsApp".
export function courierEstimate(town, packaging = 0) {
  if (!town) return null;
  const fees = ['small', 'medium', 'large'].map((s) => courierFee(town, s)).filter((f) => f !== null);
  return fees.length ? Math.min(...fees) + Number(packaging || 0) : null;
}

// Out of town (Dec 2026): always Platinum Courier. The parent pays it all
// to us upfront: the toys, our flat packing and drop-off fee (order.
// packing_fee, K40 in Settings) and Platinum's fee, which staff estimate
// once the toys are packed. We then pay Platinum ourselves.
// order.delivery_fee is packing + Platinum, null until staff set it.
export const PACKING_LABEL = 'Packing and drop-off at Platinum';
export const PLATINUM_LABEL = 'Platinum fee (estimate)';
// Platinum's list price to a town (its smallest parcel): a guide only.
export const platinumGuide = (town) => courierEstimate(town, 0);
// The two delivery lines of a courier order. null for other orders and
// for older courier orders, which had one combined fee.
export function courierParts(order) {
  if (order?.delivery_method !== 'courier' || order.packing_fee === null || order.packing_fee === undefined) return null;
  const packing = Number(order.packing_fee) || 0;
  const pending = order.delivery_fee === null || order.delivery_fee === undefined;
  return { packing, platinum: pending ? null : Math.max(0, Number(order.delivery_fee) - packing), pending };
}

// The message staff send once the Platinum fee is set: the full total, so
// the parent pays everything before the parcel goes to Platinum.
export function platinumInvoice(order, settings) {
  const parts = courierParts(order);
  if (!parts || parts.pending) return '';
  const discount = Number(order.discount) || 0;
  return [
    `Hi ${order.customer_name}! Your toys for order ${order.code} are packed and ready to go to ${order.town} with Platinum Courier.`, '',
    `*Toys:* ${kwacha(order.subtotal)}${discount ? ` (after ${kwacha(discount)} off)` : ''}`,
    `*${PACKING_LABEL}:* ${kwacha(parts.packing)}`,
    `*${PLATINUM_LABEL}:* ${kwacha(parts.platinum)}`,
    `*Total to pay:* ${kwacha(order.total)}`, '',
    'You can pay with:', ...payLines(order.total, settings), '',
    `Reference: ${order.code}. Once the full payment is in, we take your parcel to Platinum and you collect it at the Platinum office in ${order.town}.`,
  ].join('\n');
}

// Zambian numbers: 0977 123 456 -> 260977123456 (the form wa.me needs).
export function waNumber(phone) {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 10 && d.startsWith('0')) d = '260' + d.slice(1);
  if (d.length === 9) d = '260' + d;
  return d;
}

export function waLink(phone, text) {
  return `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;
}

// Opens the customer's own WhatsApp chat with the message typed in, with no
// "choose an app" step. On Android: WhatsApp Business first, and if this
// phone does not have it, the normal WhatsApp (through wa.me). Elsewhere
// (iPhone, computer): wa.me, which opens WhatsApp straight into the chat.
export function waChatLink(phone, text, { android = false } = {}) {
  const web = waLink(phone, text);
  if (!android) return web;
  const q = `phone=${waNumber(phone)}&text=${encodeURIComponent(text)}`;
  return `intent://send/?${q}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=${encodeURIComponent(web)};end`;
}

const SIZE_LABEL = { small: 'small', medium: 'medium', large: 'large' };

export function deliveryLine(order) {
  if (order.delivery_method === 'pickup') return 'Pickup in Lusaka (free)';
  if (order.delivery_method === 'yango') return 'Yango delivery in Lusaka (fee paid to the driver)';
  if (order.delivery_method === 'walk_in') return 'Bought in the shop';
  if (courierParts(order)) return `Platinum Courier to ${order.town}`;
  const where = `Courier to ${order.town}${order.courier ? ' via ' + order.courier : ''}`;
  if (order.delivery_fee === null || order.delivery_fee === undefined) {
    const est = order.delivery_estimate;
    return `${where} (fee to be confirmed when packed${est ? `, about ${kwacha(est)}` : ''})`;
  }
  const size = SIZE_LABEL[order.parcel_size];
  return `${where}${size ? `, ${size} parcel` : ''} - ${kwacha(order.delivery_fee)}`;
}

export const METHOD_LABEL = {
  pickup: 'Pickup',
  yango: 'Yango delivery',
  courier: 'Courier',
  walk_in: 'Walk-in',
};

export function timeLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lusaka' });
}

// Shop hours, in Lusaka time (UTC+2 all year, no daylight saving).
// The database has the same rule (public.hold_end); this copy is only
// for showing a parent when their hold ends before they order.
const LUSAKA_MS = 2 * 3600_000;
const DAY_MS = 24 * 3600_000;
const minutesOf = (hhmm, fallback) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};
export function shopHours(settings = {}) {
  const days = Array.isArray(settings.open_days) && settings.open_days.length ? settings.open_days.map(Number) : [1, 2, 3, 4, 5, 6];
  return { days, from: minutesOf(settings.open_from, 9 * 60), to: minutesOf(settings.open_to, 17 * 60) };
}
// ISO weekday (1 = Monday ... 7 = Sunday) of a Lusaka day start.
const isoDay = (lusakaDayStart) => ((new Date(lusakaDayStart).getUTCDay() + 6) % 7) + 1;

export function isShopOpen(settings = {}, at = Date.now()) {
  const h = shopHours(settings);
  const local = at + LUSAKA_MS;
  const dayStart = local - (local % DAY_MS);
  const mins = (local - dayStart) / 60_000;
  return h.days.includes(isoDay(dayStart)) && mins >= h.from && mins < h.to;
}

// When a hold that starts now ends, counting only open shop time.
export function holdEnd(settings = {}, at = Date.now()) {
  const h = shopHours(settings);
  let left = (Number(settings.hold_minutes) || 120) * 60_000;
  if (!h.days.length || h.to <= h.from) return new Date(at + left);
  let local = at + LUSAKA_MS;
  let dayStart = local - (local % DAY_MS);
  for (let i = 0; i <= 21; i++, dayStart += DAY_MS) {
    if (!h.days.includes(isoDay(dayStart))) continue;
    const start = Math.max(local, dayStart + h.from * 60_000);
    const end = dayStart + h.to * 60_000;
    if (start >= end) continue;
    if (start + left <= end) return new Date(start + left - LUSAKA_MS);
    left -= end - start;
  }
  return new Date(at + (Number(settings.hold_minutes) || 120) * 60_000);
}

// "10:00 today", "10:00 tomorrow" or "Mon 10:00", in Lusaka time.
export function holdLabel(iso, now = Date.now()) {
  if (!iso) return '';
  const d = new Date(iso);
  const day = (t) => Math.floor((t + LUSAKA_MS) / DAY_MS);
  const diff = day(d.getTime()) - day(now);
  const time = timeLabel(iso);
  if (diff === 0) return `${time} today`;
  if (diff === 1) return `${time} tomorrow`;
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'Africa/Lusaka' })} ${time}`;
}

// When the shop next opens, as "09:00 tomorrow" or "Mon 09:00".
export function nextOpenLabel(settings = {}, at = Date.now()) {
  const h = shopHours(settings);
  const local = at + LUSAKA_MS;
  let dayStart = local - (local % DAY_MS);
  for (let i = 0; i <= 14; i++, dayStart += DAY_MS) {
    const open = dayStart + h.from * 60_000;
    if (h.days.includes(isoDay(dayStart)) && open > local) return holdLabel(new Date(open - LUSAKA_MS).toISOString(), at);
  }
  return '';
}

// "Monday to Saturday, 09:00 to 17:00 · Closed on Sunday", from the shop hours.
// Times in 24-hour notation with two digits, as used in Zambia.
const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function hoursLabel(settings = {}) {
  const h = shopHours(settings);
  const t = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const days = [...new Set(h.days)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  if (!days.length) return '';
  const run = days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  const when = days.length === 1 ? DAY_NAMES[days[0]]
    : run ? `${DAY_NAMES[days[0]]} to ${DAY_NAMES[days[days.length - 1]]}`
      : days.map((d) => DAY_NAMES[d]).join(', ');
  const closed = [1, 2, 3, 4, 5, 6, 7].filter((d) => !days.includes(d)).map((d) => DAY_NAMES[d]);
  return `${when}, ${t(h.from)} to ${t(h.to)}${closed.length ? ` · Closed on ${closed.join(' and ')}` : ''}`;
}

// Phone number written the easy way to read: 0762 750 240.
export const phoneSpaced = (n) => String(n || '').replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3');

// The WhatsApp message the customer sends us. Built from the order the
// database returned, so the prices and totals are the shop's own.
export function orderMessage(order, picturesUrl) {
  const lines = [];
  lines.push(`*NEW ORDER ${order.code}*`);
  lines.push(`Hi All Seazons! I'd like to order these toys:`);
  lines.push('');
  (order.items || []).forEach((it, i) => {
    const qty = it.qty > 1 ? ` x${it.qty}` : '';
    lines.push(`${i + 1}. ${it.name}${qty} (${it.code}) - ${CONDITIONS[it.condition] || ''} - ${kwacha(it.price * (it.qty || 1))}`);
  });
  lines.push('');
  lines.push(`*Items:* ${order.item_count}`);
  if (order.discount > 0) {
    lines.push(`*Toys total:* ${kwacha(order.subtotal + order.discount)}`);
    lines.push(`*Discount (${order.discount_code}${order.discount_percent ? `, ${order.discount_percent}% off` : ''}):* -${kwacha(order.discount)}`);
  } else {
    lines.push(`*Toys total:* ${kwacha(order.subtotal)}`);
  }
  lines.push(`*Delivery:* ${deliveryLine(order)}`);
  const pending = order.delivery_method === 'courier' && (order.delivery_fee === null || order.delivery_fee === undefined);
  const parts = courierParts(order);
  if (parts) {
    lines.push(`*${PACKING_LABEL}:* ${kwacha(parts.packing)}`);
    lines.push(`*${PLATINUM_LABEL}:* ${parts.pending
      ? `please send it once my toys are packed${order.delivery_estimate ? ` (Platinum's list says about ${kwacha(order.delivery_estimate)})` : ''}`
      : kwacha(parts.platinum)}`);
  }
  // Mobile money: the withdrawal charge on its own line, worked out by the
  // shop at checkout (order.momo_fee). Cash and bank have none.
  const charge = isMomo(order.payment) ? Number(order.momo_fee) || 0 : 0;
  if (charge > 0) lines.push(`*${momoLabel(order.payment)}:* ${kwachaExact(charge)}${pending ? ' (we update it with the Platinum fee)' : ''}`);
  lines.push(`*TOTAL TO PAY:* ${kwachaExact(Number(order.total) + charge)}${pending ? ' + Platinum fee' : ''}`);
  lines.push('');
  lines.push(`*Name:* ${order.customer_name}`);
  if (order.phone) lines.push(`*Phone:* ${order.phone}`);
  lines.push(`*Location:* ${order.location === 'lusaka' ? 'Lusaka' : `Out of town - ${order.town}`}`);
  lines.push(`*Delivery method:* ${METHOD_LABEL[order.delivery_method] || order.delivery_method}${order.courier ? ` (${order.courier})` : ''}`);
  if (order.address) lines.push(`*Address:* ${order.address}`);
  if (order.note) lines.push(`*Note:* ${order.note}`);
  if (PAYMENTS[order.payment]) lines.push(`*I'll pay with:* ${PAYMENTS[order.payment].label}`);
  if (picturesUrl) {
    lines.push('');
    lines.push(`*Pictures of my toys:* ${picturesUrl}`);
  }
  if (order.hold_until) lines.push(`(Held for me until ${holdLabel(order.hold_until)})`);
  if (waitsAtShop(order.delivery_method)) {
    lines.push('');
    lines.push(`*Collection rule:* _${storagePolicy()}_`);
  }
  return lines.join('\n');
}

// Price bands for the shop filter: each tier covers prices above the
// previous tier up to and including itself.
export function priceBands(tiers) {
  const sorted = [...new Set(tiers.map(Number))].filter((n) => n > 0).sort((a, b) => a - b);
  return sorted.map((max, i) => ({
    min: i === 0 ? 0 : sorted[i - 1] + 1,
    max,
    label: i === 0 ? `Up to ${kwacha(max)}` : kwacha(max),
  })).concat(sorted.length ? [{ min: sorted[sorted.length - 1] + 1, max: Infinity, label: `Over ${kwacha(sorted[sorted.length - 1])}` }] : []);
}

// ---- Price filter on the staff Stock page. Price is what a parent pays:
// the special price where there is one (effectivePrice).
// Wide ranges (the same as the shop's planned price filter), each from just
// above the one before up to and including its top price.
export const STOCK_PRICE_RANGES = [[0, 50], [51, 100], [101, 200], [201, 500], [501, Infinity]];
export function rangeLabel(min, max) {
  if (max === Infinity) return `Over ${kwacha(min - 1)}`;
  if (!min) return `Up to ${kwacha(max)}`;
  return `${kwacha(min)} to ${kwacha(max)}`;
}
// The picked price filter as { min, max } (max Infinity when open), or null
// for any price. value: '' | 'r:51-100' | 'p:80' | 'custom' (uses min/max).
export function priceRange(value, custom = {}) {
  if (!value) return null;
  if (value.startsWith('p:')) { const p = Number(value.slice(2)); return { min: p, max: p }; }
  if (value.startsWith('r:')) {
    const [a, b] = value.slice(2).split('-');
    return { min: Number(a) || 0, max: b === '' || b === undefined ? Infinity : Number(b) };
  }
  if (value === 'custom') {
    const min = Number(custom.min) > 0 ? Math.round(Number(custom.min)) : 0;
    const max = Number(custom.max) > 0 ? Math.round(Number(custom.max)) : Infinity;
    if (!min && max === Infinity) return null;
    return min > max ? { min: max, max: min } : { min, max };
  }
  return null;
}
export const inPriceRange = (toy, range) => !range || (effectivePrice(toy) >= range.min && effectivePrice(toy) <= range.max);
// The choices for the price menu, with how many of these toys each has:
// the wide ranges, then every price a toy is at now (cheapest first).
export function stockPriceOptions(toys) {
  const ranges = STOCK_PRICE_RANGES.map(([min, max]) => ({
    value: `r:${min}-${max === Infinity ? '' : max}`, label: rangeLabel(min, max),
    count: toys.filter((t) => inPriceRange(t, { min, max })).length,
  }));
  const counts = new Map();
  for (const t of toys) counts.set(effectivePrice(t), (counts.get(effectivePrice(t)) || 0) + 1);
  const prices = [...counts].sort((a, b) => a[0] - b[0]).map(([p, count]) => ({ value: `p:${p}`, label: kwacha(p), count }));
  return { ranges, prices };
}
// What a social pack of one price range is called, and the short line under
// it. The price word goes last, so the cover puts it on a line of its own.
export function priceWords(range) {
  if (!range) return '';
  if (range.min === range.max) return `at just ${kwacha(range.max)}`;
  if (range.max === Infinity) return range.min > 1 && STOCK_PRICE_RANGES.some(([a]) => a === range.min) ? `over ${kwacha(range.min - 1)}` : `from ${kwacha(range.min)}`;
  return `up to ${kwacha(range.max)}`;
}
export function pricePackTitle(range, category = '') {
  const words = priceWords(range);
  if (!words) return { title: category, line: undefined };
  // One price: the badge says "each K80", not "from K80".
  const fromTop = range.min === range.max ? 'each' : undefined;
  if (category) return { title: category, line: `${words[0].toUpperCase()}${words.slice(1)}, while they last.`, fromTop };
  return { title: `Toys ${words}`, line: 'Hand-picked toys for less.', fromTop };
}
// Sorting the Stock list by price.
export function sortByPrice(toys, how) {
  if (how !== 'low' && how !== 'high') return toys;
  const dir = how === 'low' ? 1 : -1;
  return [...toys].sort((a, b) => (effectivePrice(a) - effectivePrice(b)) * dir || String(b.created_at).localeCompare(String(a.created_at)));
}
// New prices for a batch change. how: 'set' | 'up' | 'down', amount in
// kwacha. A special price that would be at or above the new price is taken
// off (it would no longer be special). Toys on hold or sold are left alone.
// Returns [{ ids, changes }] grouped so each group is one update.
export function batchPriceChanges(toys, how, amount, { endSpecials = false } = {}) {
  const n = Math.round(Number(amount));
  const groups = new Map();
  const skipped = [];
  for (const t of toys) {
    if (['reserved', 'sold'].includes(t.status)) { skipped.push(t); continue; }
    const price = how === 'set' ? n : how === 'up' ? t.price + n : t.price - n;
    if (!(price > 0)) { skipped.push(t); continue; }
    const changes = { price };
    if (t.sale_price !== null && t.sale_price !== undefined && (endSpecials || t.sale_price >= price)) {
      changes.sale_price = null;
      changes.is_special = false;
    }
    if (price === t.price && !('sale_price' in changes)) continue;
    const key = JSON.stringify(changes);
    if (!groups.has(key)) groups.set(key, { ids: [], changes });
    groups.get(key).ids.push(t.id);
  }
  return { groups: [...groups.values()], skipped };
}

// Parse CSV text (handles quotes, commas and new lines inside quotes).
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v !== '')) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

export function toCsv(rows, columns) {
  const cell = (v) => {
    const t = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return [columns.map(cell).join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n');
}

// Map a row from the old Google Sheet to a toy record.
export function legacyRowToToy(row) {
  const get = (...names) => {
    for (const n of names) {
      const key = Object.keys(row).find((k) => k.toLowerCase().replace(/[^a-z]/g, '') === n);
      if (key && row[key] !== '') return row[key];
    }
    return '';
  };
  const statusMap = { available: 'review', sold: 'sold', damaged: 'damaged', bundled: 'hidden', reserved: 'review' };
  const rawStatus = get('status').toLowerCase();
  const cond = get('condition').toLowerCase();
  const price = parseInt(String(get('price', 'pricek')).replace(/[^\d]/g, ''), 10);
  const text = `${get('category')} ${get('type', 'toytype')} ${get('tags')}`.toLowerCase();
  return {
    legacy_id: get('toyid', 'id') || null,
    name: get('name', 'toyname') || 'Unnamed toy',
    brand: get('brand') || null,
    category: get('type', 'toytype') || null,
    condition: cond.startsWith('new') ? 'new' : 'used',
    audience: /\bgirl/.test(text) ? 'girls' : /\bboy/.test(text) ? 'boys' : 'neutral',
    status: statusMap[rawStatus] || 'review',
    price: Number.isFinite(price) ? price : 50,
    box_id: get('boxid', 'box') || null,
    age_range: get('agerange', 'age') || null,
    description: get('description', 'notes') || null,
  };
}

// A file name the person chose ("barbie camper.jpg") beats the AI's guess;
// camera names ("IMG_2041.jpg") don't count.
export function nameFromFile(filename) {
  const base = String(filename || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  if (!/[a-z]{3}/i.test(base) || /^[a-z]+\s?\d+$/i.test(base)) return '';
  if (/^(img|dsc|dcim|pxl|photo|image|whatsapp|screenshot|snapchat|signal|fb|mvimg|wp|picture)\b/i.test(base)) return '';
  return base.replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 40);
}

// Labels made by Claude in a chat (labels.csv in a "Claude pack"), keyed by
// photo file name without folder or extension, lower case.
export const labelKey = (filename) => String(filename || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '').trim().toLowerCase();

// "0.1,0.2,0.9,0.8" (or percentages) -> [0.1, 0.2, 0.9, 0.8]; anything else -> null.
export function parseFocus(text) {
  const n = String(text || '').split(/[\s,;]+/).filter(Boolean).map(Number);
  if (n.length !== 4 || n.some((v) => !Number.isFinite(v))) return null;
  const f = n.some((v) => v > 1) ? n.map((v) => v / 100) : n;
  return f[2] > f[0] && f[3] > f[1] ? f.map((v) => Math.min(1, Math.max(0, Math.round(v * 1000) / 1000))) : null;
}

export function packLabels(rows) {
  const map = new Map();
  for (const r of rows) {
    const get = (k) => String(r[Object.keys(r).find((h) => h.toLowerCase().replace(/[^a-z]/g, '') === k) ?? ''] ?? '').trim();
    const key = labelKey(get('file') || get('filename') || get('photo'));
    if (!key) continue;
    const audience = get('audience').toLowerCase();
    const condition = get('condition').toLowerCase();
    const age = get('agerange').replace(/\s/g, '');
    const price = parseInt(get('price').replace(/[^\d]/g, ''), 10);
    map.set(key, {
      name: get('name').slice(0, 40) || 'Unnamed toy',
      tagline: get('tagline').slice(0, 30),
      focus: parseFocus(get('focus')),
      brand: get('brand'),
      audience: ['boys', 'girls', 'neutral'].includes(audience) ? audience : 'neutral',
      condition: condition.startsWith('new') ? 'new' : 'used',
      category: get('category'),
      age_range: AGES.includes(age) ? age : '',
      description: get('description'),
      confidence: ['high', 'medium', 'low'].includes(get('confidence').toLowerCase()) ? get('confidence').toLowerCase() : 'high',
      price: price > 0 ? price : null,
      source: 'claude-pack',
    });
  }
  return map;
}

// ------------------------------------------------------------ website traffic

// Where a visitor came from, in words the owner reads in the staff app.
export const TRAFFIC_SOURCES = {
  facebook: { label: 'Facebook' },
  whatsapp: { label: 'WhatsApp' },
  instagram: { label: 'Instagram' },
  tiktok: { label: 'TikTok' },
  search: { label: 'Google and search' },
  poster: { label: 'Poster or QR code' },
  x: { label: 'X (Twitter)' },
  youtube: { label: 'YouTube' },
  email: { label: 'Email' },
  other: { label: 'Other websites' },
  direct: { label: 'Direct or unknown' },
};

// Ready-made tracked links: allseazons.shop/?src=<code>. The code says
// where the link was posted, so visits from it are counted under that place
// even when the app (WhatsApp above all) hides where people came from.
export const LINK_CHANNELS = [
  { code: 'wa-status', source: 'whatsapp', label: 'WhatsApp status' },
  { code: 'wa-group', source: 'whatsapp', label: 'WhatsApp groups' },
  { code: 'wa-chat', source: 'whatsapp', label: 'WhatsApp chats and broadcasts' },
  { code: 'wa-bio', source: 'whatsapp', label: 'WhatsApp business profile' },
  { code: 'fb', source: 'facebook', label: 'Facebook posts' },
  { code: 'fb-ad', source: 'facebook', label: 'Facebook ads' },
  { code: 'fb-group', source: 'facebook', label: 'Facebook groups and Marketplace' },
  { code: 'ig', source: 'instagram', label: 'Instagram posts and stories' },
  { code: 'ig-bio', source: 'instagram', label: 'Instagram bio link' },
  { code: 'tiktok', source: 'tiktok', label: 'TikTok' },
  { code: 'qr', source: 'poster', label: 'Shop poster, flyer or QR code' },
];

const SRC_ALIASES = {
  facebook: 'facebook', fb: 'facebook', messenger: 'facebook', meta: 'facebook',
  whatsapp: 'whatsapp', wa: 'whatsapp', instagram: 'instagram', ig: 'instagram', insta: 'instagram',
  tiktok: 'tiktok', tt: 'tiktok', google: 'search', search: 'search', qr: 'poster', poster: 'poster', flyer: 'poster',
  x: 'x', twitter: 'x', youtube: 'youtube', yt: 'youtube', email: 'email', mail: 'email',
};

const clean = (v, n = 40) => String(v || '').toLowerCase().trim().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n);

// A tag such as "wa-status", "fb", "facebook" or "utm_source=ig" -> a source key.
export function sourceFromTag(tag) {
  const t = clean(tag);
  if (!t) return '';
  const known = LINK_CHANNELS.find((c) => c.code === t);
  if (known) return known.source;
  return SRC_ALIASES[t] || SRC_ALIASES[t.split(/[-_.]/)[0]] || 'other';
}

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}

// Works out where this visit came from. Tracked links (?src= or utm_source=)
// win; then the page that linked here; then the app the shop is opened in.
//   { search: location.search, referrer: document.referrer, ua: navigator.userAgent, host: location.hostname }
export function trafficSource({ search = '', referrer = '', ua = '', host = '' } = {}) {
  const q = new URLSearchParams(search);
  const tag = q.get('src') || q.get('utm_source') || q.get('ref') || '';
  const campaign = clean(q.get('c') || q.get('utm_campaign'), 60);
  const refHost = hostOf(referrer);
  const ownHost = String(host || '').toLowerCase().replace(/^www\./, '');
  const ref = refHost && refHost !== ownHost ? refHost : '';
  const out = (source, via = '') => ({ source, via: clean(via, 40), campaign, referrer: ref });

  if (tag) return out(sourceFromTag(tag), tag);
  if (q.has('fbclid')) return out('facebook', ref || 'fbclid');
  if (q.has('gclid') || q.has('gbraid') || q.has('wbraid')) return out('search', 'google-ads');
  if (q.has('igshid')) return out('instagram', ref);
  if (q.has('ttclid')) return out('tiktok', ref);

  if (ref) {
    if (/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/.test(ref)) return out('facebook', ref);
    if (/(^|\.)instagram\.com$/.test(ref)) return out('instagram', ref);
    if (/(^|\.)(whatsapp\.com|whatsapp\.net|wa\.me)$/.test(ref)) return out('whatsapp', ref);
    if (/(^|\.)tiktok\.com$/.test(ref)) return out('tiktok', ref);
    if (/(^|\.)(t\.co|twitter\.com|x\.com)$/.test(ref)) return out('x', ref);
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(ref)) return out('youtube', ref);
    if (/(^|\.)(google\.[a-z.]+|bing\.com|yahoo\.com|duckduckgo\.com|yandex\.[a-z.]+|ecosia\.org|baidu\.com|search\.brave\.com|startpage\.com)$/.test(ref)
      || ref === 'com.google.android.googlequicksearchbox') return out('search', ref);
    if (/^com\.google\.android\.gm$/.test(ref) || /(^|\.)(mail\.google\.com|outlook\.live\.com|mail\.yahoo\.com)$/.test(ref)) return out('email', ref);
    if (ref === 'com.whatsapp' || ref === 'com.whatsapp.w4b') return out('whatsapp', ref);
    if (ref === 'com.facebook.katana' || ref === 'com.facebook.orca' || ref === 'com.facebook.lite') return out('facebook', ref);
    return out('other', ref);
  }

  // No referrer: the in-app browsers of Facebook and Instagram still say who they are.
  if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A|FBLC|MessengerLite/i.test(ua)) return out('facebook', 'facebook-app');
  if (/Instagram/i.test(ua)) return out('instagram', 'instagram-app');
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return out('tiktok', 'tiktok-app');
  if (/WhatsApp/i.test(ua)) return out('whatsapp', 'whatsapp-app');
  return out('direct');
}

// allseazons.shop/?src=wa-status&c=christmas (campaign is optional).
export function trackedLink(base, code, campaign = '') {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  url.searchParams.set('src', clean(code) || 'link');
  const c = clean(campaign, 60);
  if (c) url.searchParams.set('c', c);
  return url.href;
}

// ---- Shop links for one type of toy, and hand-picked catalogs.
// allseazons.shop/?cat=Learning+Toys opens the shop showing only learning
// toys (who=boy|girl|baby, age=3-5, upto=100 and cond=used|new work too).
// allseazons.shop/?toys=AS-0012,AS-0040&title=Back+to+school&note=... opens a
// catalog: only those toys, in that order, under its title. Nothing is stored:
// the link itself is the catalog, so making one needs no database change.
export const CATALOG_MAX = 60;
const WHO_VALUES = ['boy', 'girl', 'baby'];
const codeOk = (c) => /^[A-Za-z0-9-]{1,40}$/.test(c);
const textOf = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);

export function readShopLink(search = '') {
  const q = new URLSearchParams(search);
  const filter = {};
  const cat = textOf(q.get('cat'), 60);
  if (cat) filter.category = cat;
  if (WHO_VALUES.includes(q.get('who'))) filter.who = q.get('who');
  if (AGES.includes(q.get('age'))) filter.age = q.get('age');
  const upto = parseInt(q.get('upto'), 10);
  if (upto > 0) filter.budget = upto;
  if (CONDITIONS[q.get('cond')]) filter.condition = q.get('cond');
  // Only toys on a promo or a special price (?deal=1).
  if (q.get('deal') === '1') filter.deal = true;
  const codes = [...new Set(String(q.get('toys') || '').split(',').map((c) => c.trim()).filter(codeOk))].slice(0, CATALOG_MAX);
  const raw = String(q.get('code') || '').trim().toUpperCase();
  const discount = /^[A-Z0-9-]{3,20}$/.test(raw) ? raw : '';
  const catalog = codes.length ? { codes, title: textOf(q.get('title'), 60) || 'Our pick of toys', note: textOf(q.get('note'), 160) } : null;
  return { filter, catalog, discount };
}

export function shopLink(base, { filter = {}, catalog = null } = {}) {
  const url = new URL(base);
  url.search = '';
  url.hash = '';
  const p = url.searchParams;
  if (catalog?.codes?.length) {
    p.set('toys', [...new Set(catalog.codes.filter(codeOk))].slice(0, CATALOG_MAX).join(','));
    const title = textOf(catalog.title, 60);
    if (title) p.set('title', title);
    const note = textOf(catalog.note, 160);
    if (note) p.set('note', note);
    // Shows on the Traffic page as the campaign.
    const c = clean(title, 60);
    if (c) p.set('c', c);
    return url.href;
  }
  if (filter.category) p.set('cat', textOf(filter.category, 60));
  if (WHO_VALUES.includes(filter.who)) p.set('who', filter.who);
  if (AGES.includes(filter.age)) p.set('age', filter.age);
  if (filter.budget > 0) p.set('upto', String(Math.round(filter.budget)));
  if (CONDITIONS[filter.condition]) p.set('cond', filter.condition);
  if (filter.deal) p.set('deal', '1');
  return url.href;
}
