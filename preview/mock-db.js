// PREVIEW ONLY (branch promo-preview, never on main). Reads the real toys
// from the shop's database, but keeps promos in this browser only
// (localStorage), so nothing in the real shop changes.
// The preview reads as a visitor (no sign-in), so its client skips the
// sign-in lock that made every first request wait.
import { createClient } from '../assets/vendor/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../assets/js/config.js';
const real = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, lock: async (_n, _t, fn) => fn() },
});
import { promoPrice } from '../assets/js/lib.js';

export const configured = true;
const dbg = (m) => { const el = document.getElementById('dbgLog') || document.body.appendChild(Object.assign(document.createElement('pre'), { id: 'dbgLog', style: 'font-size:11px;background:#eef;white-space:pre-wrap' })); el.textContent += m + '\n'; };
dbg('mock on');

const KEY = 'as-promo-preview-v1';
const st = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } })() || { promos: [], toys: {}, seeded: false };
const save = () => localStorage.setItem(KEY, JSON.stringify(st));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
const PROMO_COLS = ['promo_id', 'promo_face'];
const strip = (cols) => String(cols).split(',').map((c) => c.trim()).filter((c) => !PROMO_COLS.includes(c)).join(',');

// First visit: a running Christmas Promo with a few toys on it.
function seed(rows) {
  if (st.seeded) return;
  st.seeded = true;
  const p = { id: uid(), label: 'Christmas Promo', theme: 'christmas', active: true, created_at: new Date().toISOString() };
  st.promos.push(p);
  for (const t of rows.filter((x) => x.price >= 60 && x.status === 'available').slice(0, 6)) {
    st.toys[t.id] = { promo_id: p.id, sale_price: promoPrice(t.price, 'percent', 25), promo_face: null };
  }
  save();
}
function merge(rows) {
  seed(rows);
  return rows.map((r) => {
    const o = st.toys[r.id];
    if (!o) return { ...r, promo_id: null, promo_face: null };
    return { ...r, ...o, is_special: false };
  });
}
function wrap(b, table) {
  return new Proxy(b, {
    get(t, prop) {
      if (prop === 'then') return (res, rej) => { dbg('ask ' + table); return t.then((r) => { dbg('got ' + table + ' ' + (r.error ? r.error.message : (r.data || []).length)); return table === 'toys' && Array.isArray(r.data) ? { ...r, data: merge(r.data) } : r; }, (e) => { dbg('fail ' + table + ' ' + e); throw e; }).then(res, rej); };
      const v = t[prop];
      if (typeof v !== 'function') return v;
      return (...a) => { const out = v.apply(t, a); return out && typeof out.then === 'function' ? wrap(out, table) : out; };
    },
  });
}
function promosQuery() {
  const f = [];
  let ord = null;
  const q = {
    select() { return q; },
    eq(c, v) { f.push((r) => r[c] === v); return q; },
    order(c, o) { ord = [c, o?.ascending !== false]; return q; },
    then(res, rej) {
      let rows = st.promos.filter((r) => f.every((fn) => fn(r))).map((r) => ({ ...r }));
      if (ord) rows.sort((a, b) => (String(a[ord[0]]) < String(b[ord[0]]) ? -1 : 1) * (ord[1] ? 1 : -1));
      return Promise.resolve({ data: rows, error: null }).then(res, rej);
    },
  };
  return q;
}
const RPC = {
  promo_start({ p_label, p_theme }) {
    const p = { id: uid(), label: p_label, theme: p_theme || 'plain', active: true, created_at: new Date().toISOString() };
    st.promos.push(p);
    return p.id;
  },
  promo_add_toys({ p_promo, p_items }) {
    for (const x of p_items) st.toys[x.id] = { promo_id: p_promo, sale_price: x.price, promo_face: x.face || st.toys[x.id]?.promo_face || null };
    return p_items.length;
  },
  promo_remove_toys({ p_ids }) {
    let n = 0;
    for (const id of p_ids) if (st.toys[id]) { delete st.toys[id]; n++; }
    return n;
  },
  promo_end({ p_promo }) {
    let n = 0;
    for (const [id, o] of Object.entries(st.toys)) if (o.promo_id === p_promo) { delete st.toys[id]; n++; }
    const p = st.promos.find((x) => x.id === p_promo);
    if (p) { p.active = false; p.ended_at = new Date().toISOString(); }
    return n;
  },
  promo_set_face({ p_id, p_face }) { if (st.toys[p_id]) st.toys[p_id].promo_face = p_face; return null; },
};

export const supabase = {
  from(table) {
    if (table === 'promos') return promosQuery();
    const b = real.from(table);
    return new Proxy(b, {
      get(t, prop) {
        if (prop === 'select') return (cols = '*', opts) => wrap(t.select(table === 'toys' ? strip(cols) : cols, opts), table);
        return t[prop];
      },
    });
  },
  async rpc(name, args = {}) {
    if (RPC[name]) { const data = RPC[name](args); save(); return { data, error: null }; }
    return { data: null, error: null }; // the preview records nothing (no visits, no holds)
  },
  channel() { return { on() { return this; }, subscribe() { return this; } }; },
  storage: real.storage,
};

// The shop page redraws when the promo page (another tab) changes something.
if (document.getElementById('toyDialog')) addEventListener('storage', (e) => { if (e.key === KEY) location.reload(); });

export function imageUrl(path) {
  if (!path) return new URL('../assets/img/placeholder.svg', import.meta.url).href;
  return real.storage.from('toys').getPublicUrl(path).data.publicUrl;
}
export function friendlyError(error) { return error ? error.message || String(error) : ''; }
export function resetPreview() { localStorage.removeItem(KEY); }
