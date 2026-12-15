import { supabase, configured, friendlyError } from '../db.js';
import { $, $$, toast, closePanel } from './ui.js';
import * as uploads from './upload-queue.js';
import { startWorker, playChaChing } from './alerts.js';

// Shared lookups every page uses, loaded once after sign-in.
export const ROLE_LABELS = { owner: 'Owner', stock: 'Stock', sales: 'Sales', till: 'Till' };

// True when the signed-in person may do this job (owners may do everything).
// Several jobs ("sales till" or an array) means any one of them.
export function can(role) {
  const roles = shared.me?.roles || [];
  const want = Array.isArray(role) ? role : String(role).split(' ');
  return roles.includes('owner') || want.some((r) => roles.includes(r));
}

// Till staff who do nothing else start on the till.
export const tillOnly = () => {
  const roles = shared.me?.roles || [];
  return roles.length > 0 && roles.every((r) => r === 'till');
};

export const shared = {
  me: null,
  settings: null,
  tiers: [],
  categories: [],
  boxes: [],
  // Photos picked from the + menu, handed to the Snap page when it opens.
  pendingFiles: null,
  async refresh() {
    const [s, t, c, b] = await Promise.all([
      supabase.from('settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('price_tiers').select('price').order('price'),
      supabase.from('categories').select('name').order('sort'),
      supabase.from('boxes').select('*').order('created_at', { ascending: false }),
    ]);
    this.settings = s.data || {};
    this.tiers = (t.data || []).map((x) => x.price);
    this.categories = (c.data || []).map((x) => x.name);
    this.boxes = b.data || [];
  },
};

const pages = {
  home: () => import('./dashboard.js'),
  upload: () => import('./upload.js'),
  review: () => import('./review.js'),
  orders: () => import('./orders.js'),
  stock: () => import('./inventory.js'),
  boxes: () => import('./boxes.js'),
  settings: () => import('./settings.js'),
  sale: () => import('./sale.js'),
  traffic: () => import('./traffic.js'),
  studio: () => import('./studio.js'),
  books: () => import('./books.js'),
  receipt: () => import('./receipt.js'),
  till: () => import('./till.js'),
};
const PAGE_FILES = { home: 'dashboard', upload: 'upload', review: 'review', orders: 'orders', stock: 'inventory', boxes: 'boxes', settings: 'settings', sale: 'sale', traffic: 'traffic', studio: 'studio', books: 'books', receipt: 'receipt', till: 'till' };

// Right after an update a phone can hand back an empty or old copy of a
// page's file ("mod.show is not a function"). Then fetch a fresh copy, and
// if even that is wrong, reload the app once.
async function loadPage(name) {
  let mod = await pages[name]();
  if (typeof mod?.show === 'function') return mod;
  console.warn(`Page ${name} came back without show(); fetching a fresh copy`);
  mod = await import(`./${PAGE_FILES[name]}.js?fresh=${Date.now()}`);
  if (typeof mod?.show === 'function') return mod;
  let last = 0;
  try { last = Number(sessionStorage.getItem('as_reloaded') || 0); } catch { /* private mode */ }
  if (Date.now() - last > 60000) {
    try { sessionStorage.setItem('as_reloaded', String(Date.now())); } catch { /* private mode */ }
    location.reload();
    return new Promise(() => {});
  }
  throw new Error('This page did not load properly. Close the app fully and open it again.');
}

// Which job each page needs (null = everyone).
const NEEDS = { home: null, upload: 'stock', review: 'stock', stock: 'stock', boxes: 'stock', orders: 'sales', sale: 'sales', settings: null, traffic: 'owner', studio: null, books: 'owner', receipt: null, till: 'sales till' };
// A till-only login sees just the till (Home opens it) and Me, nothing else of the shop.
const TILL_ONLY_PAGES = new Set(['home', 'till', 'settings']);
const allowed = (name) => (tillOnly() ? TILL_ONLY_PAGES.has(name) : !NEEDS[name] || can(NEEDS[name]));

let current = null;

async function route() {
  let name = (location.hash.slice(1).split('?')[0]) || 'home';
  // A shop sale now happens on the till (WhatsApp orders stay on #sale?wa).
  if (name === 'sale' && !location.hash.includes('?wa')) name = 'till';
  if (!pages[name] || !allowed(name)) name = 'home';
  if (name === 'home' && tillOnly()) name = 'till';
  // Snap, Review and Boxes sit under Stock on the phone's bottom tabs.
  const parent = { upload: 'stock', review: 'stock', boxes: 'stock', sale: 'orders', till: tillOnly() ? 'home' : 'orders' }[name];
  $$('#nav a').forEach((a) => {
    if (a.dataset.nav === name || a.dataset.nav === parent) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const main = $('#main');
  // A page that fails to tidy up must never stop the next page opening.
  try { current?.leave?.(); } catch (e) { console.error(e); }
  current = null;
  closePanel();
  main.innerHTML = '<p class="lead">Loading…</p>';
  try {
    const mod = await loadPage(name);
    current = mod;
    await mod.show(main);
  } catch (e) {
    console.error(e);
    main.innerHTML = `<p class="error-text">Something went wrong: ${friendlyError(e)}</p>`;
  }
  main.focus({ preventScroll: true });
  refreshBadges();
}

export async function refreshBadges() {
  if (!shared.me) return;
  const [r, o] = await Promise.all([
    supabase.from('toys').select('id', { count: 'exact', head: true }).eq('status', 'review'),
    supabase.from('orders').select('id', { count: 'exact', head: true }).in('status', ['held', 'confirmed', 'paid']).eq('channel', 'online'),
  ]);
  const set = (id, n) => { const b = $(id); b.textContent = n || ''; b.hidden = !n; };
  set('#reviewBadge', r.count);
  set('#ordersBadge', o.count);
}

async function showApp() {
  let { data: me, error } = await supabase.rpc('my_staff');
  // Until the new database file is run, my_staff() does not exist yet:
  // carry on as before (every staff member can do everything).
  if (error && (await supabase.rpc('is_staff')).data === true) {
    const { data: u } = await supabase.auth.getUser();
    me = { email: u?.user?.email, name: null, roles: ['owner'] };
  }
  if (!me?.email) {
    await supabase.auth.signOut({ scope: 'local' });
    showLogin('This account is not on the team, or it is switched off. Ask the owner.');
    return;
  }
  shared.me = { ...me, roles: me.roles || [] };
  // Staff phones are not counted as shop visitors (the owner can change this
  // on the Website visitors page).
  try { if (localStorage.getItem('as_staff_device') === null) localStorage.setItem('as_staff_device', 'true'); } catch { /* private mode */ }
  $$('#nav a').forEach((a) => { a.hidden = !allowed(a.dataset.nav); });
  $$('#plusSheet [data-need]').forEach((o) => { o.hidden = !can(o.dataset.need); });
  $('#plusBtn').hidden = tillOnly();
  const who = $('#whoAmI');
  if (who) who.textContent = `${me.name || me.login || me.email} · ${shared.me.roles.map((r) => ROLE_LABELS[r]).join(', ')}`;
  await shared.refresh();
  $('#login').hidden = true;
  $('#app').hidden = false;
  supabase.rpc('release_expired_holds').then(() => {}, () => {});
  route().finally(hideSplash);
  startWorker();
  // Toy photos saved on this phone carry on uploading, whatever page is open.
  uploads.start();
}

// When a toy finishes uploading, update the Review count.
let uploadsDone = 0;
uploads.events.addEventListener('change', () => {
  const n = uploads.counts().done;
  if (n !== uploadsDone) { uploadsDone = n; refreshBadges(); }
});

// A sale alert arrived while the app is open: cha-ching, and refresh.
const seenAlerts = new Set();
navigator.serviceWorker?.addEventListener('message', (e) => {
  const m = e.data || {};
  if (m.type === 'open') {
    const hash = new URL(m.url).hash;
    if (hash && location.hash !== hash) location.hash = hash; else if (shared.me) route();
    return;
  }
  if (m.type !== 'sale-alert' || !shared.me) return;
  if (m.tag && m.tag !== 'test') {
    if (seenAlerts.has(m.tag)) return;
    seenAlerts.add(m.tag);
  }
  // Money alerts cha-ching; reminders and stock alerts only show.
  if (document.visibilityState === 'visible' && (!m.kind || m.kind === 'order' || m.kind === 'sale')) playChaChing();
  toast(m.title || 'New order');
  const page = location.hash.slice(1).split('?')[0] || 'home';
  if (page === 'orders' || page === 'home') route(); else refreshBadges();
});

// The opening screen: the logo fades in, then the app fades in under it.
const splashFrom = performance.now();
function hideSplash() {
  const s = $('#splash');
  if (!s || s.classList.contains('done')) return;
  setTimeout(() => {
    s.classList.add('done');
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#fff8ee');
    setTimeout(() => s.remove(), 600);
  }, Math.max(0, 900 - (performance.now() - splashFrom)));
}
setTimeout(hideSplash, 8000);

function showLogin(message = '') {
  hideSplash();
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#loginError').textContent = message;
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  // Staff without an email sign in with a short name (see staff_add).
  const login = String(f.get('email')).trim().toLowerCase();
  const email = login.includes('@') ? login : `${login.replace(/[^a-z0-9._-]/g, '')}@staff.allseazons.shop`;
  const { error } = await supabase.auth.signInWithPassword({ email, password: String(f.get('password')) });
  btn.disabled = false;
  if (error) return showLogin(error.message === 'Invalid login credentials' ? 'That sign-in name and password do not match.' : friendlyError(error));
  showApp();
});

$('#signOut').addEventListener('click', async () => {
  shared.me = null;
  // Only this phone or computer: other devices stay signed in.
  await supabase.auth.signOut({ scope: 'local' });
  location.hash = '';
  showLogin();
});

// The + button opens a sheet; picking photos there goes straight to Snap.
const plus = $('#plusSheet');
$('#plusBtn').addEventListener('click', () => {
  // Clear last time's picks here, never while their photos are still being read.
  $('#plusGallery').value = '';
  plus.showModal();
});
plus.addEventListener('click', (e) => {
  if (e.target === plus || e.target.closest('[data-close-plus]') || e.target.closest('a.opt')) plus.close();
});
for (const id of ['#plusGallery']) {
  $(id).addEventListener('change', async (e) => {
    if (!e.target.files.length) return;
    shared.pendingFiles = [...e.target.files];
    plus.close();
    if (location.hash === '#upload') route(); else location.hash = '#upload';
  });
}

window.addEventListener('hashchange', () => { if (!$('#app').hidden) route(); });

// The sign-in can end by itself (for example after signing out on another
// device). Show the sign-in screen instead of letting every save fail.
supabase.auth.onAuthStateChange((event) => {
  if (event !== 'SIGNED_OUT' || !shared.me) return;
  shared.me = null;
  showLogin('You were signed out. Sign in again to carry on. Photos waiting to upload are kept on this phone.');
});
window.addEventListener('unhandledrejection', (e) => toast(friendlyError(e.reason), true));

if (!configured) {
  showLogin('The app is not connected to Supabase yet. Fill in assets/js/config.js (see SETUP.md).');
} else {
  // No top-level await here: iPhones mishandle pages that load while this
  // file is still waiting.
  supabase.auth.getSession().then(({ data }) => {
    if (data.session) showApp();
    else showLogin();
  }, () => showLogin('No connection. Check your internet and try again.'));
}
