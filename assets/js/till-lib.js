// The shop till: cart, change and receipt helpers (no page or database code,
// so they can be tested on their own).
import { effectivePrice, kwacha } from './lib.js';

// Ways a customer pays at the till. No tax lines anywhere on a receipt:
// turnover tax is worked out in the Books, never charged to the customer.
export const TILL_PAY = {
  cash: 'Cash',
  mtn: 'MTN Money',
  airtel: 'Airtel Money',
  card: 'Card',
};
export const payLabel = (key) => TILL_PAY[key] || (key === 'bank' ? 'Bank' : key === 'other' ? 'Other' : 'Not recorded');

// A cart is a list of { toy, qty, price }. Adding a toy that is already in
// the cart adds one more, never more than the shop has.
export function cartAdd(cart, toy) {
  const line = cart.find((l) => l.toy.id === toy.id);
  const have = Math.max(0, toy.quantity ?? 1);
  if (line) {
    if (line.qty >= have) return { cart, ok: false, reason: `Only ${have} ${toy.name} in stock` };
    return { cart: cart.map((l) => (l === line ? { ...l, qty: l.qty + 1 } : l)), ok: true };
  }
  if (have < 1) return { cart, ok: false, reason: `${toy.name} is out of stock` };
  return { cart: [...cart, { toy, qty: 1, price: effectivePrice(toy) }], ok: true };
}

// Change a line's count by +1 / -1; zero takes it out of the cart.
export function cartStep(cart, toyId, step) {
  return cart
    .map((l) => (l.toy.id === toyId ? { ...l, qty: Math.min(Math.max(0, l.qty + step), Math.max(1, l.toy.quantity ?? 1)) } : l))
    .filter((l) => l.qty > 0);
}

export const cartCount = (cart) => cart.reduce((n, l) => n + l.qty, 0);
export const cartTotal = (cart) => cart.reduce((s, l) => s + Math.max(0, Math.round(l.price || 0)) * l.qty, 0);

// Change to give back, or null when the cash is not enough yet.
export function changeDue(total, given) {
  const g = Number(given);
  if (!Number.isFinite(g) || g < total) return null;
  return Math.round(g - total);
}

// Quick cash buttons: the exact amount, then the next round notes up.
export function quickCash(total) {
  if (!(total > 0)) return [];
  const out = [total];
  for (const step of [50, 100, 200, 500]) {
    const up = Math.ceil(total / step) * step;
    if (up > total && !out.includes(up)) out.push(up);
  }
  return out.slice(0, 4);
}

// A toy's tag code typed or scanned at the till (AS-0123, as-123, 0123).
export function findByCode(toys, text) {
  const raw = String(text || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!raw) return null;
  const exact = toys.find((t) => String(t.code || '').toUpperCase() === raw);
  if (exact) return exact;
  const digits = raw.replace(/^AS-?/, '');
  if (!/^\d+$/.test(digits)) return null;
  const code = 'AS-' + digits.padStart(4, '0');
  return toys.find((t) => String(t.code || '').toUpperCase() === code) || null;
}

// Receipt as WhatsApp text. sale = the order row; items = its order_items.
// A discount on the whole sale: a percentage or an amount in kwacha, never
// more than the sale itself. Returns whole kwacha.
export function discountAmount(subtotal, kind, value) {
  const v = Number(value);
  if (!(subtotal > 0) || !Number.isFinite(v) || v <= 0) return 0;
  const k = kind === 'pct' ? Math.round((subtotal * Math.min(v, 100)) / 100) : Math.round(v);
  return Math.min(Math.max(0, k), subtotal);
}

// The money part of any receipt (till sale or website or WhatsApp order):
// the toys, then any discount and delivery, the total and how it was paid.
export function receiptMoney(sale, items) {
  const toys = items.reduce((s, it) => s + it.price * it.qty, 0);
  const discount = Math.max(0, sale.discount || 0);
  const delivery = Math.max(0, sale.delivery_fee || 0);
  const rows = [];
  if (discount || delivery) rows.push(['Toys', toys]);
  if (discount) rows.push(['Discount', -discount]);
  if (delivery) rows.push(['Delivery', delivery]);
  const paid = sale.payment_method ? `Paid with ${payLabel(sale.payment_method)}` : '';
  const change = sale.payment_method === 'cash' && sale.cash_given != null && sale.cash_given >= sale.total
    ? `Cash ${kwacha(sale.cash_given)} · Change ${kwacha(sale.cash_given - sale.total)}` : '';
  return { rows, total: sale.total, paid, change };
}

export const receiptWhen = (sale) => new Date(sale.paid_at || sale.created_at || Date.now())
  .toLocaleString('en-GB', { timeZone: 'Africa/Lusaka', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

// The short links on every receipt: they open the shop's Google and
// Facebook review pages (set on Settings). Only the ones that are set.
export const SHOP_SITE = 'allseazons.shop';
export function reviewLines(settings = {}) {
  const out = [];
  if (settings.google_review_url) out.push(`Google: https://${SHOP_SITE}/g`);
  if (settings.facebook_review_url) out.push(`Facebook: https://${SHOP_SITE}/f`);
  return out.length ? ['Please leave us a review:', ...out] : [];
}

// The date of the sale, without the time: "13 Dec 2026".
export const receiptDate = (sale) => new Date(sale.paid_at || sale.created_at || Date.now())
  .toLocaleDateString('en-GB', { timeZone: 'Africa/Lusaka', day: 'numeric', month: 'short', year: 'numeric' });

export const SHOP_ADDRESS = '19/23 Lilai Road, Lilai';
// "260762750240" -> "0762 750 240", for people to read.
export function localPhone(phone) {
  const d = String(phone ?? '').replace(/\D/g, '');
  const n = d.length === 12 && d.startsWith('260') ? `0${d.slice(3)}` : d;
  return n.length === 10 ? `${n.slice(0, 4)} ${n.slice(4, 7)} ${n.slice(7)}` : String(phone ?? '').trim();
}

// The receipt the customer gets on WhatsApp, as text so it can be searched
// in the chat (receipt number, toy names and toy codes stay plain words).
// WhatsApp can't colour text, so it uses emojis, *bold* and _italics_.
const LINE = '━━━━━━━━━━━━━━━━';
const ROW_ICON = { Toys: '🧸', Discount: '🏷️', Delivery: '🚚' };
export function receiptText(sale, items, shopName = 'All Seazons Play', settings = {}) {
  const m = receiptMoney(sale, items);
  const who = sale.customer_name && sale.customer_name !== 'Walk-in customer' ? sale.customer_name : '';
  const lines = [
    `🎈 *${shopName.toUpperCase()}* 🎈`,
    '🧾 *RECEIPT*',
    LINE,
    `Receipt no: ${sale.code}`,
    `📅 Date: ${receiptDate(sale)}`,
  ];
  if (who) lines.push(`👤 Customer: ${who}`);
  lines.push(LINE, '🛍️ *Toys bought*',
    ...items.map((it) => `▪️ ${it.qty > 1 ? `${it.qty} x ` : ''}${it.name}${it.toy_code ? ` (${it.toy_code})` : ''} · ${kwacha(it.price * it.qty)}`),
    LINE);
  for (const [label, n] of m.rows) lines.push(`${ROW_ICON[label] || '▪️'} ${label}: ${n < 0 ? '-' : ''}${kwacha(Math.abs(n))}`);
  lines.push(`💰 *${m.paid ? 'TOTAL PAID' : 'TOTAL'}: ${kwacha(m.total)}*`);
  if (m.paid) lines.push(`💳 ${m.paid}`);
  if (m.change && sale.cash_given > sale.total) lines.push(`💵 ${m.change.replace(' · Change', ', change')}`);
  lines.push(LINE, '💖 _Thank you for shopping with us!_');
  const rv = reviewLines(settings);
  if (rv.length) lines.push('', `⭐ ${rv[0]}`, ...rv.slice(1));
  lines.push('', `📍 ${SHOP_ADDRESS}`);
  if (settings.whatsapp_number) lines.push(`📞 ${localPhone(settings.whatsapp_number)}`);
  lines.push(`🌐 ${SHOP_SITE}`);
  return lines.join('\n');
}

// A toy that is not on the system yet, typed in at the till. It goes into
// the cart as its own line; the sale adds it to the stock (with any more
// left on the shelf) and sells it in one go. Returns { line } or { error }.
let newCount = 0;
export function newToyLine({ name, price, category = '', qty = 1, extra = 0 } = {}) {
  const nm = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const pr = Math.round(Number(price));
  const q = Math.max(1, Math.round(Number(qty) || 1));
  const more = Math.min(999, Math.max(0, Math.round(Number(extra) || 0)));
  if (!nm) return { error: 'Type the name of the toy.' };
  if (!Number.isFinite(pr) || pr < 1) return { error: 'Type the price.' };
  const toy = { id: `new-${++newCount}`, code: 'New toy', name: nm, price: pr, sale_price: null, quantity: 999, category: category || null,
    isNew: { name: nm, price: pr, category: category || null, extra: more } };
  return { line: { toy, qty: q, price: pr } };
}

// What the till sends to the database for each cart line.
export function saleItems(cart, priceOk) {
  return cart.map((l) => (l.toy.isNew
    ? { qty: l.qty, new: { ...l.toy.isNew, price: Math.max(1, Math.round(l.price)) } }
    : { toy_id: l.toy.id, qty: l.qty, ...(priceOk ? { price: l.price } : {}) }));
}
