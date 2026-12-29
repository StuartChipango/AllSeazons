// PREVIEW ONLY: a pretend database for tests/harness/staff-phone.html, so the
// staff app can be opened on a phone-sized screen with made-up orders and
// toys, no sign-in and no real data. Same exports as assets/js/db.js.
const now = Date.now();
const ago = (h) => new Date(now - h * 3600e3).toISOString();
const photo = (i) => `toy${(i % 3) + 1}.jpg`;

const TOY_NAMES = ['Wood Letters Board', 'Wooden Xylophone', 'Wooden Number Board', 'Wooden Shape Stacker', 'Color Stacker',
  'Laugh and Learn Puppy', 'Monster Truck', 'Barbie Camper', 'Teddy Bear', 'Stacking Blocks', 'Remote Control Bumper Cars', 'Doctor Kit'];
// More made-up toys so the Stock price filter has prices to sort through.
const MORE = ['Shape Sorter Bus', 'Alphabet Puzzle', 'Counting Bears', 'Toy Kitchen Set', 'Lego Duplo Farm', 'Fire Engine', 'Baby Rattle Set',
  'Musical Mat', 'Dinosaur Set', 'Tea Party Set', 'Building Blocks Tub', 'Ride-on Car', 'Story Books (5)', 'Peppa Play House'];
const MORE_PRICES = [80, 50, 80, 250, 180, 100, 30, 120, 100, 80, 150, 600, 50, 200];
TOY_NAMES.push(...MORE);
const toys = TOY_NAMES.map((name, i) => ({
  id: `toy-${i}`, code: `AS-${String(500 + i).padStart(4, '0')}`, name, audience: ['neutral', 'boys', 'girls'][i % 3],
  condition: i % 3 ? 'new' : 'used', category: i < 5 || [13, 14, 19].includes(i) ? 'Learning Toys' : i >= 12 ? 'Baby and Toddler' : 'Vehicles', age_range: '3-5', brand: null,
  description: 'A made-up toy for the preview.', price: [80, 50, 80, 140, 50, 120, 100, 150, 60, 70, 400, 90, ...MORE_PRICES][i], sale_price: i === 6 ? 80 : i === 22 ? 75 : null,
  is_special: i === 6 || i === 22, quantity: 1, status: i === 9 ? 'review' : 'available', box_id: 'B1', raw_path: null,
  image_path: photo(i), thumb_path: photo(i), photo_path: null, media: [], ai_labels: null, needs_attention: false,
  sold_count: 0, created_at: ago(24 * (i + 1)), approved_at: ago(24 * i), sold_at: null, updated_at: ago(2), tagline: null,
  focus: null, framing: null, has_cutout: false, is_featured: false,
}));

const item = (n, toyIdx, qty = 1) => ({ id: n, toy_id: toys[toyIdx].id, toy_code: toys[toyIdx].code, name: toys[toyIdx].name,
  condition: toys[toyIdx].condition, price: toys[toyIdx].price, qty, image_path: toys[toyIdx].image_path });
let itemId = 1;
const order = (o, idx) => {
  const order_items = idx.map((i) => item(itemId++, i));
  const subtotal = order_items.reduce((s, it) => s + it.price * it.qty, 0);
  const delivery_fee = o.delivery_fee === undefined ? (o.delivery_method === 'courier' ? null : 0) : o.delivery_fee;
  const total = subtotal + (delivery_fee ?? o.packing_fee ?? 0);
  return { id: `ord-${o.code}`, channel: 'online', status: 'held', location: 'lusaka', town: null, courier: null, delivery_method: 'pickup',
    address: null, note: null, parcel_size: null, item_count: order_items.length, subtotal, total, staff_note: null, hold_until: null,
    paid_at: null, discount: 0, discount_code: null, payment_method: null, packing_fee: null, delivery_estimate: null,
    created_at: ago(o.h || 1), phone: '0970000000', ...o, delivery_fee, order_items };
};
const orders = [
  order({ code: 'ORD-1201', customer_name: 'Mwila', status: 'held', note: 'Pays with MTN Money', hold_until: new Date(now + 3 * 3600e3).toISOString(), h: 1 }, [0, 1]),
  order({ code: 'ORD-1200', customer_name: 'Chanda Banda', status: 'held', note: 'Pays with Airtel Money', delivery_method: 'courier', location: 'out_of_town',
    town: 'Kitwe', courier: 'Platinum', packing_fee: 40, delivery_estimate: 120, hold_until: new Date(now + 5 * 3600e3).toISOString(), h: 2 }, [0, 1, 2, 3]),
  order({ code: 'ORD-1199', customer_name: 'Natasha Mwansa-Phiri', status: 'paid', note: 'Ordered on WhatsApp', delivery_method: 'courier',
    location: 'out_of_town', town: 'Livingstone', courier: 'Platinum', packing_fee: 40, delivery_fee: 190, parcel_size: 'medium', h: 5 }, [3, 4, 5, 6, 7]),
  order({ code: 'ORD-1198', customer_name: 'Bupe', status: 'packed', note: 'Pays with MTN Money', delivery_method: 'yango', address: 'Ibex Hill', h: 9 }, [8]),
  order({ code: 'ORD-1197', customer_name: 'Mutale', status: 'sent', note: 'Ordered on WhatsApp', delivery_method: 'yango', h: 20 }, [9, 10]),
  order({ code: 'ORD-1196', customer_name: 'Grace Tembo', status: 'delivered', note: 'Pays with Airtel Money', delivery_method: 'courier', location: 'out_of_town',
    town: 'Ndola', courier: 'Platinum', packing_fee: 40, delivery_fee: 150, parcel_size: 'small', h: 30 }, [0, 1, 2, 3, 4, 5]),
  order({ code: 'ORD-1195', customer_name: 'Walk-in customer', channel: 'shop', status: 'paid', location: 'shop', delivery_method: 'walk_in',
    payment_method: 'cash', phone: null, h: 26 }, [0, 1, 2, 3]),
  order({ code: 'ORD-1194', customer_name: 'Walk-in customer', channel: 'shop', status: 'paid', location: 'shop', delivery_method: 'walk_in',
    payment_method: 'mtn', phone: null, h: 40 }, [4]),
  order({ code: 'ORD-1193', customer_name: 'Lushomo', status: 'delivered', note: 'Ordered on WhatsApp', delivery_method: 'pickup', h: 50 }, [6, 7]),
  order({ code: 'ORD-1192', customer_name: 'Ruth', status: 'cancelled', note: 'Pays with MTN Money', h: 60 }, [8]),
  order({ code: 'ORD-1191', customer_name: 'Walk-in customer', channel: 'shop', status: 'cancelled', location: 'shop', delivery_method: 'walk_in', phone: null, h: 70 }, [9]),
  order({ code: 'ORD-1190', customer_name: 'Mapalo', status: 'expired', note: 'Pays with Airtel Money', h: 80 }, [10, 11]),
];

const T = {
  toys, orders,
  order_items: orders.flatMap((o) => o.order_items.map((it) => ({ ...it, order_id: o.id }))),
  settings: [{ id: 1, shop_name: 'All Seazons Play', whatsapp: '260762750240', packaging_fee: 40, hold_hours: 24, momo_fees: null,
    pickup_note: 'We will send you the pickup location on WhatsApp.', yango_note: 'The Yango delivery fee is paid to the driver.',
    courier_note: 'You collect the parcel from the Platinum office in your town.' }],
  price_tiers: [30, 50, 70, 75, 100, 120, 150, 180, 200, 250, 300, 350, 400].map((price) => ({ price })),
  categories: ['Learning Toys', 'Vehicles', 'Dolls', 'Baby and Toddler', 'Board Games'].map((name, sort) => ({ name, sort })),
  boxes: [{ id: 'B1', name: 'Box 1', cost: 1500, created_at: ago(400) }, { id: 'B2', name: 'Box 2 from Jo\'burg', cost: 2600, created_at: ago(200) }],
  towns: [{ id: 1, name: 'Kitwe', courier: 'Platinum', fee_small: 80, fee_medium: 120, fee_large: 180, active: true },
    { id: 2, name: 'Livingstone', courier: 'Platinum', fee_small: 100, fee_medium: 150, fee_large: 220, active: true },
    { id: 3, name: 'Ndola', courier: 'Platinum', fee_small: 80, fee_medium: 110, fee_large: 170, active: true }],
  staff: [{ email: 'owner@allseazons.test', name: 'Stuart', login: 'stuart', roles: ['owner'], active: true },
    { email: 'till@staff.allseazons.shop', name: 'Shop worker', login: 'till', roles: ['till', 'orders'], active: true }],
  activity: [], posts: [], promos: [{ id: 'promo-1', label: 'BIG DISCOUNT!!', active: true, theme: 'plain', sticker: 'discount-percent', colour: 'yellow', created_at: ago(5) }], book_entries: [], book_months: [], push_subscriptions: [],
};

// --- A small copy of the PostgREST filters the app uses. ---
function parseList(str) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of str) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
function cond(expr) {
  const m = expr.match(/^(and|or)\((.*)\)$/);
  if (m) {
    const parts = parseList(m[2]).map(cond);
    return m[1] === 'and' ? (r) => parts.every((p) => p(r)) : (r) => parts.some((p) => p(r));
  }
  const [col, op, ...rest] = expr.split('.');
  const val = rest.join('.');
  return (r) => test(r[col], op, val);
}
function test(v, op, val) {
  switch (op) {
    case 'eq': return String(v) === val;
    case 'neq': return String(v) !== val;
    case 'in': return val.replace(/^\(|\)$/g, '').split(',').includes(String(v));
    case 'ilike': return new RegExp('^' + val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$', 'i').test(String(v ?? ''));
    case 'is': return val === 'null' ? v == null : String(v) === val;
    case 'gt': return v > val; case 'gte': return v >= val; case 'lt': return v < val; case 'lte': return v <= val;
    default: return true;
  }
}

class Query {
  constructor(table) { this.table = table; this.filters = []; this.opts = {}; this.one = false; this.write = false; this.lim = null; this.ord = null; }
  select(_cols, opts = {}) { this.opts = { ...this.opts, ...opts }; return this; }
  eq(c, v) { this.filters.push((r) => String(r[c]) === String(v)); return this; }
  neq(c, v) { this.filters.push((r) => String(r[c]) !== String(v)); return this; }
  in(c, vs) { this.filters.push((r) => vs.map(String).includes(String(r[c]))); return this; }
  is(c, v) { this.filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return this; }
  not(c, op, v) { const f = (r) => test(r[c], op, typeof v === 'string' ? v : String(v)); this.filters.push((r) => !f(r)); return this; }
  ilike(c, v) { this.filters.push((r) => test(r[c], 'ilike', v)); return this; }
  or(s) { this.filters.push(cond(`or(${s})`)); return this; }
  gt(c, v) { this.filters.push((r) => r[c] > v); return this; }
  gte(c, v) { this.filters.push((r) => r[c] >= v); return this; }
  lt(c, v) { this.filters.push((r) => r[c] < v); return this; }
  lte(c, v) { this.filters.push((r) => r[c] <= v); return this; }
  match(o) { Object.entries(o).forEach(([c, v]) => this.eq(c, v)); return this; }
  contains() { return this; } overlaps() { return this; } filter() { return this; } textSearch() { return this; }
  order(c, { ascending = true } = {}) { this.ord ||= [c, ascending]; return this; }
  limit(n) { this.lim = n; return this; }
  range(a, b) { this.lim = b - a + 1; return this; }
  maybeSingle() { this.one = true; return this; }
  single() { this.one = true; return this; }
  insert() { this.write = true; return this; } update(patch) { this.write = true; this.patch = patch; return this; }
  upsert() { this.write = true; return this; } delete() { this.write = true; return this; }
  then(res, rej) {
    let rows = (T[this.table] || []).filter((r) => this.filters.every((f) => f(r)));
    if (this.patch) rows.forEach((r) => Object.assign(r, this.patch));
    const count = rows.length;
    if (this.ord) {
      const [c, asc] = this.ord;
      rows = [...rows].sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1));
    }
    if (this.lim) rows = rows.slice(0, this.lim);
    const data = this.write ? null : this.opts.head ? null : this.one ? rows[0] || null : rows;
    return Promise.resolve({ data, error: null, count }).then(res, rej);
  }
}

const RPC = {
  my_staff: { email: 'owner@allseazons.test', name: 'Stuart', login: 'stuart', roles: ['owner'] },
  is_staff: true,
  traffic_report: { totals: { visitors: 412, visits: 530, toy_views: 1890, whatsapp: 61, orders: 18, sales: 3260, buys: 140, buyers: 96,
    baskets: 70, basket_people: 52, searches: 88, searches_none: 9, phones: 380, computers: 32 },
    sources: [{ source: 'facebook', visits: 300, orders: 12, sales: 2100 }, { source: 'direct', visits: 180, orders: 5, sales: 900 },
      { source: 'google', visits: 50, orders: 1, sales: 260 }],
    vias: [{ via: 'fb-learning-jan', visits: 220, orders: 9 }, { via: 'whatsapp-status', visits: 80, orders: 3 }],
    days: Array.from({ length: 7 }, (_, i) => ({ day: new Date(now - (6 - i) * 864e5).toISOString().slice(0, 10), visitors: 40 + i * 9, visits: 50 + i * 10, orders: i % 3 })),
    toys: TOY_NAMES.slice(0, 5).map((name, i) => ({ name, code: `AS-0${500 + i}`, views: 90 - i * 12 })),
    campaigns: [{ campaign: 'learning-jan', visits: 220, orders: 9, sales: 1500 }],
    terms: [{ term: 'lego', times: 12, last_found: 3 }, { term: 'baby walker', times: 7, last_found: 0 }] },
  books_report: { rate: 4, months: Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}-01`,
    turnover: 12500 + i * 300, online_sales: 4200, shop_sales: 8300 + i * 300, income: 0, stock: 5200, stock_items: 64, boxes: 2,
    expenses: 1900, setup: i === 11 ? 3500 : 0, by_category: { rent: 1200, transport: 400, data: 300 }, delivery: 640, orders: 120,
    tax_due: 500 + i * 12, tax_paid: null, entries: 14, no_receipt: 2, to_check: 1, closed: i < 10 })) },
};
const channel = () => { const c = { on: () => c, subscribe: () => c, unsubscribe: () => {} }; return c; };

export const configured = true;
export const supabase = {
  from: (t) => new Query(t),
  rpc: async (name) => ({ data: RPC[name] ?? null, error: null }),
  channel, removeChannel: () => {},
  auth: {
    getSession: async () => ({ data: { session: { user: { email: 'owner@allseazons.test' } } } }),
    getUser: async () => ({ data: { user: { email: 'owner@allseazons.test' } } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({}), signInWithPassword: async () => ({ error: null }),
  },
  storage: { from: () => ({
    getPublicUrl: (p) => ({ data: { publicUrl: imageUrl(p) } }),
    createSignedUrl: async (p) => ({ data: { signedUrl: imageUrl(p) } }),
    upload: async () => ({ error: null }), remove: async () => ({ error: null }), list: async () => ({ data: [] }),
  }) },
  functions: { invoke: async () => ({ data: null, error: null }) },
};

export function imageUrl(path) {
  return new URL(`./../fixtures/photos/${String(path || 'toy1.jpg').replace(/^.*\//, '')}`, import.meta.url).href;
}
export function friendlyError(error) {
  if (!error) return '';
  return error.message || String(error);
}
