// The Alerts card picks the right steps for each kind of phone or computer.
// Run with: node --experimental-test-module-mocks --test tests/alerts-device.test.mjs
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
globalThis.matchMedia = globalThis.matchMedia || (() => ({ matches: false }));
// The staff app's database and screen helpers are not needed for these checks.
mock.module(new URL('../assets/js/db.js', import.meta.url).href, { namedExports: { supabase: {}, friendlyError: (e) => String(e) } });
mock.module(new URL('../assets/js/staff/ui.js', import.meta.url).href, { namedExports: { $: () => null, $$: () => [], toast: () => {}, busy: () => {} } });
const { platform, deviceName, helpSteps } = await import('../assets/js/staff/alerts.js');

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
