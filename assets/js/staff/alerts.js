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
  try {
    const sub = await reg.pushManager.getSubscription();
    if (sub && Notification.permission === 'granted') await save(sub);
  } catch { /* try again next time */ }
  return reg;
}

async function ready() {
  return reg || (await startWorker()) || Promise.reject(new Error('This phone cannot get alerts from the app.'));
}

function deviceName() {
  const ua = navigator.userAgent;
  const model = ua.match(/Android [\d.]+; ([^;)]+)/)?.[1];
  return (model ? model.replace(/ Build.*/, '') : /Android/.test(ua) ? 'Android phone' : /iPhone|iPad/.test(ua) ? 'iPhone' : 'Computer')
    + (matchMedia('(display-mode: standalone)').matches ? ' (app)' : ' (browser)');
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
  if (!supported) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const r = await ready().catch(() => null);
  const sub = await r?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

export async function turnOn() {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked for this app. Allow them in the phone settings, then try again.');
  const r = await ready();
  const key = await serverKey();
  let sub = await r.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) { await sub.unsubscribe(); sub = null; }
  sub = sub || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
  await save(sub);
}

export async function turnOff() {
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
  if (!data?.sent) throw new Error('The test did not reach this phone. Turn alerts off and on again.');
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
  return data?.alerts || ['order'];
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
      <p class="sub">Cha-ching! This phone rings with new website orders, even when the app is closed. Pick what else should ring below.</p>
      <div id="alertsBody"><p class="sub">Checking…</p></div>
    </section>`;
}

export async function wireAlerts(root, app) {
  const { shared, can } = app;
  const body = $('#alertsBody', root);
  if (!body) return;
  const st = await status();
  const msg = {
    unsupported: 'This browser cannot get alerts. On Android, open the staff app in Chrome and install it (menu ⋮ then "Add to Home screen").',
    blocked: 'Notifications are blocked for this app. Open phone Settings, then Apps, then Chrome (or AS Staff), then Notifications, and allow them. Then come back here.',
    off: 'Alerts are off on this phone.',
    on: '<b>On.</b> This phone gets the alerts ticked below.',
  }[st];
  const endpoint = st === 'on' ? await myEndpoint().catch(() => null) : null;
  const kinds = endpoint ? await loadSwitches(endpoint) : null;
  body.innerHTML = `
    <p class="lead" style="margin:0 0 10px">${st === 'on' ? msg : esc(msg)}</p>
    <div class="row-actions" style="justify-content:flex-start">
      ${st === 'off' ? '<button class="btn small" type="button" data-alert="on">Turn on sale alerts</button>' : ''}
      ${st === 'on' ? '<button class="btn small" type="button" data-alert="test">Send a test</button>' : ''}
      ${st !== 'unsupported' ? '<button class="btn small ghost" type="button" data-alert="sound">Play the cha-ching</button>' : ''}
      ${st === 'on' ? '<button class="btn small ghost" type="button" data-alert="off">Turn off</button>' : ''}
    </div>
    ${kinds ? switchesHtml(kinds) : st === 'on' ? '<p class="sub" style="margin:8px 0 0">More alerts (till sales, low stock, orders not collected...) appear here once the owner runs the latest <b>sale-alerts.sql</b>.</p>' : ''}
    ${limitsHtml(shared.settings, can('owner'))}
    ${st === 'on' ? '<p class="sub" style="margin:8px 0 0">When the app is closed the phone plays its normal notification sound. To make that a cha-ching too, see "Change the alert sound" in SETUP.md.</p>' : ''}`;
  const box = $('#alertKinds', body);
  if (box) box.onchange = async () => {
    const want = $$('input:checked', box).map((i) => i.value);
    const { error } = await supabase.rpc('push_set_alerts', { p_endpoint: endpoint, p_alerts: want });
    if (error) { toast(friendlyError(error), true); return wireAlerts(root, app); }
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
      if (what === 'on') { await turnOn(); playChaChing(); toast('Alerts are on'); }
      if (what === 'off') { await turnOff(); toast('Alerts are off on this phone'); }
      if (what === 'test') { await sendTest(); toast('Test sent. Look at the top of the screen.'); }
    } catch (err) {
      toast(friendlyError(err), true);
    }
    busy(b, false);
    if (what !== 'test') wireAlerts(root, app);
  };
}
