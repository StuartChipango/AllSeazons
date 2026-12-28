// Sale alerts: the database side (who rings, who may subscribe) and the
// hand-made Web Push crypto in the sale-alert edge function.
//   needs the same local Postgres as db.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createECDH, randomBytes } from 'node:crypto';
import pg from 'pg';

const push = await import('../supabase/functions/sale-alert/index.ts');

// ---------- crypto ----------
test('a push message decrypts on the phone side (RFC 8291 aes128gcm)', async () => {
  const ece = (await import('http_ece')).default;
  const phone = createECDH('prime256v1');
  phone.generateKeys();
  const auth = randomBytes(16);
  const text = JSON.stringify({ title: 'Cha-ching! New order K350', body: 'ORD-1001 · Jane' });
  const body = await push.encryptPayload(text, push.b64u(phone.getPublicKey()), push.b64u(auth));
  const plain = ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: phone, authSecret: auth });
  assert.equal(plain.toString(), text);
});

test('the VAPID header is a valid ES256 token for the push service', async () => {
  const vapid = await push.makeVapidKeys();
  assert.equal(push.unb64u(vapid.publicKey).length, 65);
  const h = await push.vapidHeader('https://fcm.googleapis.com/fcm/send/abc', vapid, Date.UTC(2026, 10, 22));
  const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert.ok(m, h);
  const claims = JSON.parse(Buffer.from(push.unb64u(m[2])).toString());
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.match(claims.sub, /^https:/);
  assert.equal(m[4], vapid.publicKey);
  const key = await crypto.subtle.importKey('raw', push.unb64u(m[4]), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, push.unb64u(m[3]),
    new TextEncoder().encode(`${m[1]}.${m[2]}`));
  assert.ok(ok);
});

// ---------- database ----------
const url = process.env.PGURL || 'postgres://postgres@%2Ftmp:54329/postgres';
const admin = new pg.Client({ connectionString: url });
const DBNAME = 'as_alerttest';
let db;

async function as(role, email, fn) {
  await db.query('begin');
  try {
    await db.query(`set local role ${role}`);
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(email ? { email, role } : { role })]);
    const out = await fn();
    await db.query('commit');
    return out;
  } catch (e) {
    await db.query('rollback');
    throw e;
  }
}
const calls = async () => (await db.query('select body from net.calls order by id')).rows.map((r) => r.body);
let n = 0;
const customer = () => ({ name: 'Jane Banda', phone: '0971' + String(200000 + ++n), location: 'lusaka', delivery_method: 'pickup' });

before(async () => {
  await admin.connect();
  await admin.query(`drop database if exists ${DBNAME}`);
  await admin.query(`create database ${DBNAME}`);
  db = new pg.Client({ connectionString: url.replace(/\/[^/]*$/, '/' + DBNAME) });
  await db.connect();
  await db.query(readFileSync(new URL('./fixtures/supabase-stub.sql', import.meta.url), 'utf8'));
  // Stand-in for pg_net: remember what would have been sent.
  await db.query(`
    create schema net;
    create table net.calls (id serial primary key, url text, body jsonb);
    create function net.http_post(url text, body jsonb, params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
      returns bigint language sql security definer as $$ insert into net.calls (url, body) values (url, body) returning id::bigint $$;
    grant usage on schema net to anon, authenticated;`);
  await db.query(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  const alerts = readFileSync(new URL('../supabase/sale-alerts.sql', import.meta.url), 'utf8');
  await db.query(alerts);
  await db.query(alerts); // safe to run twice
  await db.query(readFileSync(new URL('../supabase/promos.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/slow-toys.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/slow-toys.sql', import.meta.url), 'utf8')); // safe to run twice
  await db.query(`insert into staff(email, roles) values ('owner@allseazons.test', '{owner}')`);
});
after(async () => {
  await db?.end();
  await admin.query(`drop database if exists ${DBNAME}`);
  await admin.end();
});

test('a customer website order asks the edge function to ring, once', async () => {
  const { rows: [t] } = await db.query(`insert into toys (name, price, status, image_path) values ('Bear', 50, 'available', 'x.jpg') returning id`);
  await db.query('truncate net.calls');
  const r = await as('anon', null, async () => (await db.query('select place_order($1,$2) as r',
    [JSON.stringify([{ toy_id: t.id }]), JSON.stringify(customer())])).rows[0].r);
  const sent = await calls();
  assert.equal(sent.length, 1);
  const { rows: [o] } = await db.query('select id from orders where code=$1', [r.code]);
  assert.equal(sent[0].order_id, o.id);
  const { rows: [u] } = await db.query('select url from net.calls');
  assert.match(u.url, /\/functions\/v1\/sale-alert$/);
});

test('a failed checkout and staff-typed orders do not ring', async () => {
  await db.query('truncate net.calls');
  await assert.rejects(as('anon', null, () => db.query('select place_order($1,$2)',
    [JSON.stringify([{ toy_id: '00000000-0000-0000-0000-000000000000' }]), JSON.stringify(customer())])));
  const { rows: [t] } = await db.query(`insert into toys (name, price, status, image_path) values ('Car', 40, 'available', 'x.jpg') returning id`);
  await as('authenticated', 'owner@allseazons.test', () => db.query('select place_order($1,$2)',
    [JSON.stringify([{ toy_id: t.id }]), JSON.stringify(customer())]));
  await as('authenticated', 'owner@allseazons.test', () => db.query('select shop_sale($1)', [JSON.stringify([{ toy_id: t.id }])]).catch(() => {}));
  assert.deepEqual(await calls(), []);
});

test('only staff can save a phone for alerts, and nobody can read the keys', async () => {
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/x1', keys: { p256dh: 'BPk', auth: 'au' } };
  await assert.rejects(as('anon', null, () => db.query('select push_subscribe($1)', [JSON.stringify(sub)])));
  await assert.rejects(as('authenticated', 'someone@else.test', () => db.query('select push_subscribe($1)', [JSON.stringify(sub)])), /Staff only/);
  await as('authenticated', 'owner@allseazons.test', () => db.query('select push_subscribe($1, $2)', [JSON.stringify(sub), 'Pixel (app)']));
  await as('authenticated', 'owner@allseazons.test', () => db.query('select push_subscribe($1, $2)', [JSON.stringify(sub), 'Pixel (app)']));
  const { rows } = await db.query('select staff_email, device from push_subscriptions');
  assert.deepEqual(rows, [{ staff_email: 'owner@allseazons.test', device: 'Pixel (app)' }]);
  await db.query(`insert into push_keys (public_key, private_jwk) values ('pub', '{}')`);
  await assert.rejects(as('authenticated', 'owner@allseazons.test', () => db.query('select * from push_keys')));
  const peek = await as('anon', null, () => db.query('select * from push_subscriptions').then((r) => r.rows, () => []));
  assert.deepEqual(peek, []);
  await as('authenticated', 'owner@allseazons.test', () => db.query('select push_unsubscribe($1)', [sub.endpoint]));
  assert.equal((await db.query('select count(*)::int c from push_subscriptions')).rows[0].c, 0);
});

// ---------- alert switches ----------
const phone = (id, alerts) => db.query(
  `insert into push_subscriptions (endpoint, p256dh, auth, staff_email, alerts) values ($1, 'k', 'a', 'owner@allseazons.test', $2)
   on conflict (endpoint) do update set alerts = excluded.alerts`, [`https://push.test/${id}`, alerts]);
const queued = async () => (await db.query('select kind, title, body from alert_queue order by id')).rows;
const clean = () => db.query('truncate alert_queue, net.calls, push_subscriptions');

test('a phone picks its own alerts, and only real kinds are kept', async () => {
  await clean();
  await phone('a', '{order}');
  const r = await as('authenticated', 'owner@allseazons.test', () => db.query(
    'select push_set_alerts($1, $2) as v', ['https://push.test/a', ['sale', 'low_stock', 'nonsense', 'sale']]));
  assert.deepEqual(r.rows[0].v, ['low_stock', 'sale']);
  await assert.rejects(as('authenticated', 'someone@else.test', () => db.query('select push_set_alerts($1, $2)', ['https://push.test/a', ['sale']])), /Staff only/);
  await assert.rejects(as('authenticated', 'owner@allseazons.test', () => db.query('select push_set_alerts($1, $2)', ['https://push.test/zzz', ['sale']])), /Turn alerts on/);
  await assert.rejects(as('anon', null, () => db.query('select * from alert_queue')));
  await assert.rejects(as('authenticated', 'owner@allseazons.test', () => db.query('select * from alerts_take()')));
});

test('a till sale rings only when a phone wants till sales', async () => {
  await clean();
  await db.query(`insert into staff(email, roles) values ('till@allseazons.test', '{till}') on conflict do nothing`);
  const { rows: [t] } = await db.query(`insert into toys (name, price, status, image_path, quantity) values ('Kite', 60, 'available', 'x.jpg', 5) returning id`);
  const sell = () => as('authenticated', 'till@allseazons.test', () => db.query('select * from shop_sale($1)', [JSON.stringify([{ toy_id: t.id }])]));
  await sell();
  assert.deepEqual(await queued(), []);
  await phone('a', '{order,sale}');
  await sell();
  const q = await queued();
  assert.equal(q.length, 1);
  assert.equal(q[0].kind, 'sale');
  assert.match(q[0].title, /^Till sale K60$/);
  assert.deepEqual((await calls()).at(-1), { action: 'send' });
  const sent = (await db.query('select * from alerts_take()')).rows;
  assert.equal(sent.length, 1);
  assert.equal((await db.query('select * from alerts_take()')).rows.length, 0, 'each alert goes out once');
});

test('low stock rings when a toy with several drops to its last one, not for one-offs', async () => {
  await clean();
  await phone('a', '{low_stock}');
  const { rows: [many] } = await db.query(`insert into toys (name, price, status, image_path, quantity) values ('Ball', 30, 'available', 'x.jpg', 3) returning id, code`);
  const { rows: [one] } = await db.query(`insert into toys (name, price, status, image_path, quantity) values ('Doll', 30, 'available', 'x.jpg', 1) returning id`);
  await db.query('update toys set quantity = 2 where id = $1', [many.id]);
  assert.deepEqual(await queued(), []);
  await db.query('update toys set quantity = 1 where id = $1', [many.id]);
  await db.query('update toys set quantity = 0 where id = $1', [one.id]);
  await db.query('update toys set quantity = 0 where id = $1', [many.id]);
  const q = await queued();
  assert.equal(q.length, 1);
  assert.equal(q[0].title, 'Low stock: Ball');
  assert.equal(q[0].body, `${many.code} · only 1 left`);
});

test('the timed checks: holds running out, orders not collected, to-do, day summary', async () => {
  await clean();
  await phone('a', '{waiting,collect,reminders,summary}');
  await db.query('update settings set collect_days = 3 where id = 1');
  // 19:00 in Lusaka (17:00 UTC) on a fixed day.
  const at = '2026-12-14T17:00:00Z';
  const { rows: [held] } = await db.query(`insert into orders (customer_name, phone, status, delivery_method, hold_until)
    values ('Mary Phiri', '0977000001', 'held', 'pickup', $1::timestamptz + interval '20 minutes') returning code`, [at]);
  const { rows: [old] } = await db.query(`insert into orders (customer_name, phone, status, delivery_method, paid_at, created_at)
    values ('John Zulu', '0977000002', 'paid', 'pickup', $1::timestamptz - interval '5 days', $1::timestamptz - interval '5 days') returning code`, [at]);
  await db.query(`insert into orders (customer_name, phone, status, delivery_method, paid_at)
    values ('Ann Mwale', '0977000003', 'paid', 'pickup', $1::timestamptz - interval '1 day')`, [at]);
  await db.query(`insert into orders (customer_name, phone, status, delivery_method, paid_at, created_at)
    values ('Yango Person', '0977000004', 'paid', 'yango', $1::timestamptz - interval '9 days', $1::timestamptz - interval '9 days')`, [at]);
  await db.query(`insert into orders (customer_name, channel, status, total, item_count, paid_at, created_at)
    values ('Walk in', 'shop', 'paid', 150, 1, $1::timestamptz - interval '2 hours', $1::timestamptz - interval '2 hours')`, [at]);
  await db.query(`insert into toys (name, price, status) values ('No photo yet', 30, 'review')`);

  assert.equal((await db.query('select alerts_tick($1) as n', [at])).rows[0].n, 4);
  const q = Object.fromEntries((await queued()).map((a) => [a.kind, a]));
  assert.equal(q.waiting.title, `Order ${held.code} is waiting`);
  assert.match(q.waiting.body, /^Mary's hold runs out at 19:20\./);
  assert.equal(q.collect.title, '1 order has not been collected');
  assert.match(q.collect.body, new RegExp(`^Waiting more than 3 days: ${old.code}\\.`));
  assert.match(q.reminders.body, /toys? to review/);
  assert.match(q.reminders.body, /need a photo/);
  assert.equal(q.summary.title, 'Today: K150');
  assert.match(q.summary.body, /^1 till sale · /);
  // Running again the same day adds nothing new.
  assert.equal((await db.query('select alerts_tick($1) as n', [at])).rows[0].n, 0);

  // 07:00 in Lusaka: too early for the to-do, collection and summary.
  await db.query('truncate alert_queue');
  assert.equal((await db.query('select alerts_tick($1) as n', ['2026-12-15T05:00:00Z'])).rows[0].n, 0);
});

test('Mondays: slow toys due for a price check, once a week; kept toys wait 30 days', async () => {
  await clean();
  await phone('a', '{reminders}');
  const mon = '2026-12-21T07:30:00Z'; // Monday 09:30 in Lusaka
  const old = `'2026-11-01T10:00:00Z'`;
  const { rows: [a] } = await db.query(`insert into toys (name, price, status, approved_at) values ('Slow car', 80, 'available', ${old}) returning id`);
  await db.query(`insert into toys (name, price, status, approved_at) values ('Slow doll', 90, 'available', ${old})`);
  await db.query(`insert into toys (name, price, sale_price, status, approved_at) values ('On special', 90, 60, 'available', ${old})`);
  await db.query(`insert into toys (name, price, status, approved_at) values ('Fresh', 90, 'available', '2027-01-05T10:00:00Z')`);
  const due = (at) => db.query('select slow_due_count($1) n', [at]).then((r) => r.rows[0].n);
  const base = await due(mon);
  assert.ok(base >= 2);
  await db.query('truncate alert_queue');
  await db.query('select alerts_tick($1)', [mon]);
  const slow = (await db.query(`select title, url from alert_queue where tag = 'slow'`)).rows;
  assert.equal(slow.length, 1);
  assert.equal(slow[0].title, `${base} slow toys are due for a price check`);
  assert.equal(slow[0].url, '#slow');
  await db.query('select alerts_tick($1)', [mon]);
  assert.equal((await db.query(`select count(*)::int n from alert_queue where tag = 'slow'`)).rows[0].n, 1, 'once that Monday');
  await db.query('truncate alert_queue');
  await db.query('select alerts_tick($1)', ['2026-12-22T07:30:00Z']);
  assert.equal((await db.query(`select count(*)::int n from alert_queue where tag = 'slow'`)).rows[0].n, 0, 'not on Tuesday');
  // Keep the price: off the list for 30 days.
  await db.query(`update toys set slow_checked_at = $2 where id = $1`, [a.id, mon]);
  assert.equal(await due(mon), base - 1);
  assert.equal(await due('2026-01-25T07:30:00Z'.replace('2026', '2027')), base, 'back on the list 30 days later');
});

test('alerts nobody switched on are not queued', async () => {
  await clean();
  await phone('a', '{order}');
  assert.equal((await db.query(`select alerts_tick('2026-12-14T17:00:00Z') as n`)).rows[0].n, 0);
  assert.deepEqual(await queued(), []);
});
