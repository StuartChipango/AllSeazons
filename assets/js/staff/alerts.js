// Sale alerts: "Cha-ching! New order" on this phone whenever a customer
// orders on the website, even when the staff app is closed.
//
// The phone registers staff/sw.js (the service worker that shows the
// notification), asks permission, and saves its push address in the
// database. The sale-alert edge function does the sending.
import { esc } from '../lib.js';
import { supabase, friendlyError } from '../db.js';
import { $, $$, toast, busy } from './ui.js';
// No import of app.js here: app.js imports this file, and a loop between
// the two broke other pages on iPhones ("editor.mount is not a function").
// The Me page hands in what is needed instead.

export const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// What kind of device this is, so the steps fit it.
//   ios-tab   iPhone/iPad in Safari: alerts only work once the app is on the Home Screen
//   ios-app   iPhone/iPad, opened from the Home Screen icon
//   android   Android phone or tablet
//   computer  Windows, Mac, Linux
export function platform(ua = navigator.userAgent, standalone = isStandalone(), touchMac = navigator.maxTouchPoints > 1) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchMac);
  if (ios) return standalone ? 'ios-app' : 'ios-tab';
  if (/Android/.test(ua)) return 'android';
  return 'computer';
}
function isStandalone() {
  try { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch { return false; }
}
const here = () => (platform() === 'computer' ? 'this computer' : 'this phone');

const SOUND = new URL('../../sounds/cha-ching.wav', import.meta.url).href;
let audio = null;

// The cha-ching itself (only while the app is open; when it is closed the
// phone plays its own notification sound).
export function playChaChing() {
  try {
    audio = audio || new Audio(SOUND);
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } catch { /* no sound on this device */ }
}

let reg = null;
export async function startWorker() {
  if (!supported) return null;
  try {
    reg = await navigator.serviceWorker.register(new URL('../../../staff/sw.js', import.meta.url), {
      scope: new URL('../../../staff/', import.meta.url).pathname,
    });
  } catch (e) {
    console.warn('service worker', e);
    return null;
  }
  // If alerts are on, make sure the database still has this phone.
  try { await heal(reg); } catch { /* try again next time */ }
  return reg;
}

// Remembered on this device: alerts turned off on purpose, and which alerts
// it had ticked, so a fresh sign-up keeps the same choices.
const OFF_KEY = 'as_alerts_off';
const KINDS_KEY = 'as_alert_kinds';
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } },
};
function rememberKinds(kinds) { if (Array.isArray(kinds)) store.set(KINDS_KEY, JSON.stringify(kinds)); }
function rememberedKinds() {
  try { const k = JSON.parse(store.get(KINDS_KEY) || 'null'); return Array.isArray(k) ? k : null; } catch { return null; }
}

// Is this push address still in the shop's list? When a push service says an
// address is dead, the sale-alert function removes it from the list.
// Unsure (no connection): say yes, so nothing changes.
async function listed(endpoint) {
  const { data, error } = await supabase.from('push_subscriptions').select('endpoint').eq('endpoint', endpoint).maybeSingle();
  return error ? true : !!data;
}

// Each time the app opens: if this device has alerts allowed but lost its
// place in the list (the push service dropped its address, or the phone
// lost it), sign it up again with a fresh address and the same choices.
// It never undoes "Turn off".
export async function heal(r) {
  if (!r || Notification.permission !== 'granted' || store.get(OFF_KEY) === '1') return 'skipped';
  let sub = await r.pushManager.getSubscription();
  if (sub && await listed(sub.endpoint)) { await save(sub); return 'kept'; }
  const key = await serverKey();
  if (sub) await sub.unsubscribe().catch(() => {});
  sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  await save(sub);
  const kinds = rememberedKinds();
  if (kinds) await supabase.rpc('push_set_alerts', { p_endpoint: sub.endpoint, p_alerts: kinds });
  return 'renewed';
}

async function ready() {
  return reg || (await startWorker()) || Promise.reject(new Error('This phone cannot get alerts from the app.'));
}

export function deviceName(ua = navigator.userAgent, standalone = isStandalone()) {
  const model = ua.match(/Android [\d.]+; ([^;)]+)/)?.[1];
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : 'Safari';
  const what = model && model !== 'K' ? model.replace(/ Build.*/, '')
    : /Android/.test(ua) ? 'Android phone'
    : /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone'
    : /Windows/.test(ua) ? `Windows PC, ${browser}`
    : /Macintosh/.test(ua) ? `Mac, ${browser}` : `Computer, ${browser}`;
  return what + (standalone ? ' (app)' : '');
}

async function save(sub) {
  const { error } = await supabase.rpc('push_subscribe', { p_sub: sub.toJSON(), p_device: deviceName() });
  if (error) throw error;
}

async function serverKey() {
  const { data, error } = await supabase.functions.invoke('sale-alert', { body: { action: 'key' } });
  if (error || !data?.publicKey) {
    throw new Error('Sale alerts are not set up on the server yet. The owner needs to do the 2 steps in SETUP.md under "Sale alerts".');
  }
  return data.publicKey;
}

function keyBytes(b64) {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const sameKey = (sub, key) => {
  const k = sub?.options?.applicationServerKey;
  if (!k) return true;
  const a = new Uint8Array(k), b = keyBytes(key);
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

export async function status() {
  if (platform() === 'ios-tab') return 'install-ios';
  if (!supported) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const r = await ready().catch(() => null);
  const sub = await r?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

export async function turnOn() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(`Notifications are blocked on ${here()}. Follow the steps on this card to allow them, then try again.`);
  const r = await ready();
  const key = await serverKey();
  let sub = await r.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) { await sub.unsubscribe(); sub = null; }
  sub = sub || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  await save(sub);
  store.set(OFF_KEY, null);
}

export async function turnOff() {
  store.set(OFF_KEY, '1');
  const r = await ready();
  const sub = await r.pushManager.getSubscription();
  if (!sub) return;
  await supabase.rpc('push_unsubscribe', { p_endpoint: sub.endpoint });
  await sub.unsubscribe();
}

export async function sendTest() {
  const r = await ready();
  const sub = await r.pushManager.getSubscription();
  const { data, error } = await supabase.functions.invoke('sale-alert', { body: { action: 'test', endpoint: sub?.endpoint } });
  if (error) throw new Error('The test could not be sent. Check the sale-alert function is deployed.');
  if (!data?.sent) throw new Error(`The test did not reach ${here()}. Turn alerts off and on again.`);
}

// Ring every phone and computer that has alerts on (the test goes to all
// when no endpoint is given). Returns how many it reached.
export async function ringAll() {
  const { data, error } = await supabase.functions.invoke('sale-alert', { body: { action: 'test' } });
  if (error) throw new Error('The test could not be sent. Check the sale-alert function is deployed.');
  return { sent: data?.sent || 0, devices: data?.phones || 0 };
}

// Every phone and computer that gets alerts (staff can read the list).
export async function devices() {
  const { data, error } = await supabase.from('push_subscriptions')
    .select('endpoint, device, staff_email, created_at, last_sent_at, alerts').order('created_at');
  return error ? null : data || [];
}

// The alerts each phone can switch on or off (push_subscriptions.alerts).
export const ALERT_KINDS = [
  ['order', 'New website order', 'Cha-ching when a customer orders on the website.'],
  ['sale', 'Every till sale', 'Each sale at the shop till.'],
  ['low_stock', 'Low stock', 'A toy you had several of is down to its last one, or sold out.'],
  ['waiting', 'Order about to lose its hold', 'A website order nobody confirmed, 30 minutes before its toys go back on sale.'],
  ['collect', 'Orders not collected', 'Once a day from 10:00: pickup orders still not collected after a few days.'],
  ['reminders', 'Morning to-do', 'At 08:00: toys to review, toys with no photo, orders to confirm.'],
  ['summary', 'Day summary', 'At 18:00: what the shop sold today.'],
];

async function myEndpoint() {
  const r = await ready();
  return (await r.pushManager.getSubscription())?.endpoint || null;
}

// This phone's switches, or null if the database has no switches yet.
async function loadSwitches(endpoint) {
  const { data, error } = await supabase.from('push_subscriptions').select('alerts').eq('endpoint', endpoint).maybeSingle();
  if (error) return null;
  const kinds = data?.alerts || ['order'];
  rememberKinds(kinds);
  return kinds;
}

function switchesHtml(on) {
  const me = new Set(on);
  return `
    <h3 style="margin:14px 0 6px">What rings on this phone</h3>
    <div class="role-list" id="alertKinds">
      ${ALERT_KINDS.map(([k, label, help]) => `
        <label class="role-pick"><input type="checkbox" value="${k}" ${me.has(k) ? 'checked' : ''}>
          <span><b>${esc(label)}</b><small>${esc(help)}</small></span></label>`).join('')}
    </div>`;
}

function limitsHtml(s, isOwner) {
  if (!isOwner || s?.low_stock_at === undefined) return '';
  return `
    <form id="alertLimits" class="row-actions" style="justify-content:flex-start;margin-top:10px;align-items:flex-end">
      <label class="sub" style="margin:0">Low stock at<br><input type="number" name="low" min="0" max="50" value="${Number(s.low_stock_at)}" style="width:80px"> left</label>
      <label class="sub" style="margin:0">Not collected after<br><input type="number" name="days" min="1" max="60" value="${Number(s.collect_days)}" style="width:80px"> days</label>
      <button class="btn small ghost" type="submit">Save</button>
      <p class="sub" style="margin:4px 0 0;flex-basis:100%">These two are for the whole shop, every phone.</p>
    </form>`;
}

// ---- The "Sale alerts" card on the Me page ----
export function alertsHtml() {
  return `
    <section class="settings-section card-box" id="saleAlerts">
      <h2>Alerts</h2>
      <p class="sub">Cha-ching! Each phone and computer with alerts on rings for new website orders, even when the app is closed. Pick what else should ring below.</p>
      <div id="alertsBody"><p class="sub">Checking…</p></div>
    </section>`;
}

// Plain steps for each kind of device, shown when alerts can't go on yet.
export function helpSteps(st, kind = platform()) {
  if (st === 'install-ios') return [
    'iPhone and iPad only ring for apps on the Home Screen. In Safari, tap the Share button (square with an arrow).',
    'Tap <b>Add to Home Screen</b>, then <b>Add</b>.',
    'Close Safari. Open <b>AS Staff</b> from your Home Screen and sign in.',
    'Go to <b>Me</b>, then <b>Alerts</b>, then <b>Turn on order alerts</b> and tap <b>Allow</b>.',
    'Needs iPhone software 16.4 or newer (Settings, General, About).',
  ];
  if (st === 'unsupported') return kind === 'computer'
    ? ['This browser cannot get alerts. Open <b>allseazons.shop/staff</b> in <b>Chrome</b> or <b>Edge</b> and turn them on there.']
    : ['This browser cannot get alerts. Open <b>allseazons.shop/staff</b> in <b>Chrome</b>, then menu ⋮ and <b>Add to Home screen</b> (or <b>Install app</b>).'];
  if (st === 'blocked') return {
    android: ['Notifications are blocked here. Open phone <b>Settings</b>, then <b>Apps</b>, then <b>AS Staff</b> (or <b>Chrome</b>), then <b>Notifications</b>, and switch them on.', 'Come back to this page and tap <b>Turn on order alerts</b>.'],
    'ios-app': ['Notifications are blocked here. Open iPhone <b>Settings</b>, then <b>Notifications</b>, then <b>AS Staff</b>, and switch on <b>Allow Notifications</b>.', 'Come back to this page and tap <b>Turn on order alerts</b>.'],
    computer: ['Notifications are blocked here. Click the icon just left of the web address, then <b>Site settings</b> (or <b>Permissions</b>), and set <b>Notifications</b> to <b>Allow</b>.', 'Reload this page and tap <b>Turn on order alerts</b>.'],
  }[kind === 'ios-tab' ? 'ios-app' : kind];
  return [];
}

function keepRinging(kind = platform()) {
  return {
    android: 'To ring even when the app is closed: phone Settings, Apps, Chrome, Battery, set to <b>Unrestricted</b>. Keep Do Not Disturb off in shop hours.',
    'ios-app': 'Keep Focus and Do Not Disturb off in shop hours, or add AS Staff to the allowed apps.',
    computer: 'This computer rings while Chrome or Edge is running, even with the staff app closed. On Windows, check Settings, System, Notifications: Chrome (or Edge) is on and Do not disturb is off. On a Mac: System Settings, Notifications, Chrome.',
  }[kind] || '';
}

const ago = (t) => {
  if (!t) return 'not rung yet';
  const m = Math.round((Date.now() - new Date(t)) / 60000);
  return m < 60 ? `rang ${m} min ago` : m < 48 * 60 ? `rang ${Math.round(m / 60)} h ago` : `rang ${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
};

function devicesHtml(list, mine, isOwner) {
  if (!list) return '';
  const rows = list.map((d) => `
      <li><b>${esc(d.device || 'Device')}</b>${d.endpoint === mine ? ' <span class="pill">this one</span>' : ''}
        <small>${esc((d.staff_email || '').split('@')[0])} · ${esc(ago(d.last_sent_at))}${(d.alerts || []).includes('order') ? '' : ' · new orders switched off'}</small></li>`).join('');
  return `
    <h3 style="margin:14px 0 6px">Phones and computers that ring</h3>
    ${list.length ? `<ul class="my-access">${rows}</ul>` : `<p class="lead" style="margin:0 0 8px"><b>None yet.</b> No phone or computer gets order alerts, so nothing rings when a customer orders.</p>`}
    ${list.length && isOwner ? '<div class="row-actions" style="justify-content:flex-start"><button class="btn small ghost" type="button" data-alert="all">Ring them all now</button></div>' : ''}
    <p class="sub" style="margin:6px 0 0">Turn alerts on once on each phone and computer, on this same page.</p>`;
}

export async function wireAlerts(root, app) {
  const { shared, can } = app;
  const body = $('#alertsBody', root);
  if (!body) return;
  const st = await status();
  const msg = {
    'install-ios': 'Alerts are not on yet. Put the app on your Home Screen first:',
    unsupported: 'Alerts are not available in this browser.',
    blocked: `Alerts are blocked on ${here()}.`,
    off: `Alerts are off on ${here()}.`,
    on: `<b>On.</b> ${here()[0].toUpperCase() + here().slice(1)} rings for the alerts ticked below.`,
  }[st];
  const steps = helpSteps(st);
  const endpoint = st === 'on' ? await myEndpoint().catch(() => null) : null;
  const kinds = endpoint ? await loadSwitches(endpoint) : null;
  const list = await devices();
  body.innerHTML = `
    <p class="lead" style="margin:0 0 10px">${msg}</p>
    ${steps.length ? `<ol class="alert-steps">${steps.map((x) => `<li>${x}</li>`).join('')}</ol>` : ''}
    <div class="row-actions" style="justify-content:flex-start">
      ${st === 'off' || st === 'blocked' ? '<button class="btn small" type="button" data-alert="on">Turn on order alerts</button>' : ''}
      ${st === 'on' ? '<button class="btn small" type="button" data-alert="test">Send a test here</button>' : ''}
      ${st !== 'unsupported' && st !== 'install-ios' ? '<button class="btn small ghost" type="button" data-alert="sound">Play the cha-ching</button>' : ''}
      ${st === 'on' ? '<button class="btn small ghost" type="button" data-alert="off">Turn off</button>' : ''}
    </div>
    ${st === 'on' ? `<p class="sub" style="margin:8px 0 0">${keepRinging()}</p>` : ''}
    ${kinds ? switchesHtml(kinds) : st === 'on' ? '<p class="sub" style="margin:8px 0 0">More alerts (till sales, low stock, orders not collected...) appear here once the owner runs the latest <b>sale-alerts.sql</b>.</p>' : ''}
    ${devicesHtml(list, endpoint, can('owner'))}
    ${limitsHtml(shared.settings, can('owner'))}`;
  const box = $('#alertKinds', body);
  if (box) box.onchange = async () => {
    const want = $$('input:checked', box).map((i) => i.value);
    const { error } = await supabase.rpc('push_set_alerts', { p_endpoint: endpoint, p_alerts: want });
    if (error) { toast(friendlyError(error), true); return wireAlerts(root, app); }
    rememberKinds(want);
    toast(want.length ? 'Saved for this phone' : 'Nothing will ring on this phone');
  };
  const limits = $('#alertLimits', body);
  if (limits) limits.onsubmit = async (e) => {
    e.preventDefault();
    const btn = limits.querySelector('button');
    busy(btn, true);
    const { error } = await supabase.from('settings')
      .update({ low_stock_at: Number(limits.low.value), collect_days: Number(limits.days.value) }).eq('id', 1);
    busy(btn, false);
    if (error) return toast(friendlyError(error), true);
    await shared.refresh();
    toast('Saved for the whole shop');
  };
  body.onclick = async (e) => {
    const b = e.target.closest('[data-alert]');
    if (!b) return;
    const what = b.dataset.alert;
    if (what === 'sound') return playChaChing();
    busy(b, true);
    try {
      if (what === 'on') {
        await turnOn();
        playChaChing();
        // Ring straight away, so you know it works here.
        await sendTest().then(() => toast('Alerts are on. A test alert is on its way.'), () => toast('Alerts are on'));
      }
      if (what === 'off') { await turnOff(); toast(`Alerts are off on ${here()}`); }
      if (what === 'test') { await sendTest(); toast('Test sent. Look at the top of the screen.'); }
      if (what === 'all') {
        const r = await ringAll();
        toast(r.sent ? `Test sent to ${r.sent} of ${r.devices} phones and computers` : 'The test reached no phone or computer');
      }
    } catch (err) {
      toast(friendlyError(err), true);
    }
    busy(b, false);
    if (what !== 'test' && what !== 'all') wireAlerts(root, app);
  };
}

// ---- The reminder on Home while this device does not ring ----
// Shows until alerts are on here. The owner also sees it when no device at
// all gets order alerts.
export async function alertNudge(el, isOwner, wantsOrders = true) {
  if (!el || (!isOwner && !wantsOrders)) return;
  const st = await status().catch(() => 'off');
  let text = '';
  if (st !== 'on') {
    text = {
      'install-ios': 'Order alerts are off on this iPhone. Put the app on your Home Screen to get them',
      unsupported: 'This browser cannot ring for new orders',
      blocked: `Order alerts are blocked on ${here()}`,
      off: `Order alerts are off on ${here()}`,
    }[st] || '';
  } else if (isOwner) {
    const list = await devices();
    if (list && !list.some((d) => (d.alerts || []).includes('order'))) text = 'No phone or computer rings for new website orders';
  }
  el.innerHTML = text ? `<a class="alert-nudge" href="#settings?alerts"><b>${esc(text)}.</b><span>Turn them on ›</span></a>` : '';
}
