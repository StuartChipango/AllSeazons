// The Alerts card picks the right steps for each kind of phone or computer.
// Run with: node --experimental-test-module-mocks --test tests/alerts-device.test.mjs
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
globalThis.matchMedia = globalThis.matchMedia || (() => ({ matches: false }));
// The staff app's database and screen helpers are not needed for these checks.
// A pretend database: which push addresses the shop's list holds, and what was saved.
const db = { listed: new Set(), saved: [], kinds: [] };
const supabase = {
  from: () => {
    let ep;
    const q = { select: () => q, eq: (_c, v) => { ep = v; return q; }, maybeSingle: async () => ({ data: db.listed.has(ep) ? { endpoint: ep } : null, error: null }) };
    return q;
  },
  rpc: async (name, args) => {
    if (name === 'push_subscribe') { db.saved.push(args.p_sub.endpoint); db.listed.add(args.p_sub.endpoint); }
    if (name === 'push_set_alerts') db.kinds.push([args.p_endpoint, args.p_alerts]);
    return { error: null };
  },
  functions: { invoke: async () => ({ data: { publicKey: 'BBBB' } }) },
};
mock.module(new URL('../assets/js/db.js', import.meta.url).href, { namedExports: { supabase, friendlyError: (e) => String(e) } });
mock.module(new URL('../assets/js/staff/ui.js', import.meta.url).href, { namedExports: { $: () => null, $$: () => [], toast: () => {}, busy: () => {} } });
const { platform, deviceName, helpSteps, heal } = await import('../assets/js/staff/alerts.js');

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  samsung: 'Mozilla/5.0 (Linux; Android 13; SM-A145F Build/TP1A) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  ipadAsMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
};

test('each device gets the right kind', () => {
  assert.equal(platform(UA.iphone, false), 'ios-tab');
  assert.equal(platform(UA.iphone, true), 'ios-app');
  assert.equal(platform(UA.android, false), 'android');
  assert.equal(platform(UA.windows, false), 'computer');
  assert.equal(platform(UA.ipadAsMac, false, true), 'ios-tab');
  assert.equal(platform(UA.ipadAsMac, false, false), 'computer');
});

test('device names in the list are readable', () => {
  assert.equal(deviceName(UA.iphone, true), 'iPhone (app)');
  assert.equal(deviceName(UA.android, true), 'Android phone (app)');
  assert.equal(deviceName(UA.samsung, false), 'SM-A145F');
  assert.equal(deviceName(UA.windows, false), 'Windows PC, Chrome');
  assert.equal(deviceName(UA.edge, false), 'Windows PC, Edge');
});

test('an iPhone in Safari is told to add the app to the Home Screen first', () => {
  const s = helpSteps('install-ios', 'ios-tab').join(' ');
  assert.match(s, /Add to Home Screen/);
  assert.match(s, /16\.4/);
});

test('blocked notifications get steps for that device', () => {
  assert.match(helpSteps('blocked', 'android').join(' '), /Apps/);
  assert.match(helpSteps('blocked', 'ios-app').join(' '), /Allow Notifications/);
  assert.match(helpSteps('blocked', 'computer').join(' '), /Site settings/);
  assert.match(helpSteps('unsupported', 'computer').join(' '), /Chrome<\/b> or <b>Edge/);
  assert.deepEqual(helpSteps('off', 'android'), []);
});

// ---- A phone that was dropped from the list signs itself back up ----
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
let n = 0;
function fakeReg(endpoint) {
  const reg = { current: endpoint ? sub(endpoint) : null, pushManager: {} };
  function sub(ep) { return { endpoint: ep, toJSON: () => ({ endpoint: ep, keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { reg.current = null; } }; }
  reg.pushManager.getSubscription = async () => reg.current;
  reg.pushManager.subscribe = async () => (reg.current = sub(`https://fcm.googleapis.com/fresh-${++n}`));
  return reg;
}
function reset() { db.listed.clear(); db.saved = []; db.kinds = []; mem.clear(); }

test('a phone still on the list keeps its address', async () => {
  reset(); globalThis.Notification = { permission: 'granted' };
  db.listed.add('https://fcm.googleapis.com/old');
  const r = fakeReg('https://fcm.googleapis.com/old');
  assert.equal(await heal(r), 'kept');
  assert.equal(r.current.endpoint, 'https://fcm.googleapis.com/old');
});

test('a phone the push service dropped gets a fresh address and its old choices', async () => {
  reset(); globalThis.Notification = { permission: 'granted' };
  mem.set('as_alert_kinds', JSON.stringify(['order', 'sale', 'waiting']));
  const r = fakeReg('https://fcm.googleapis.com/dead');
  assert.equal(await heal(r), 'renewed');
  assert.notEqual(r.current.endpoint, 'https://fcm.googleapis.com/dead');
  assert.deepEqual(db.saved, [r.current.endpoint]);
  assert.deepEqual(db.kinds, [[r.current.endpoint, ['order', 'sale', 'waiting']]]);
});

test('a phone that lost its address but still allows alerts signs up again', async () => {
  reset(); globalThis.Notification = { permission: 'granted' };
  const r = fakeReg(null);
  assert.equal(await heal(r), 'renewed');
  assert.equal(db.saved.length, 1);
});

test('Turn off is respected, and nothing happens without permission', async () => {
  reset(); globalThis.Notification = { permission: 'granted' };
  mem.set('as_alerts_off', '1');
  assert.equal(await heal(fakeReg(null)), 'skipped');
  reset(); globalThis.Notification = { permission: 'default' };
  assert.equal(await heal(fakeReg(null)), 'skipped');
  assert.equal(db.saved.length, 0);
});
