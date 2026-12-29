// Database logic tests: run against a local Postgres with the Supabase stub.
//   PGURL=postgres://postgres@localhost:54329/astest node --test tests/db.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';

const url = process.env.PGURL || 'postgres://postgres@%2Ftmp:54329/postgres';
const admin = new pg.Client({ connectionString: url });
let db;
const DBNAME = 'as_dbtest';

async function as(role, email, fn) {
  await db.query('begin');
  try {
    await db.query(`set local role ${role}`);
    await db.query(`select set_config('request.jwt.claims', $1, true)`,
      [JSON.stringify(email ? { email, role } : { role })]);
    const out = await fn();
    await db.query('commit');
    return out;
  } catch (e) {
    await db.query('rollback');
    throw e;
  }
}
const anon = (fn) => as('anon', null, fn);
const staff = (fn) => as('authenticated', 'owner@allseazons.test', fn);
const stranger = (fn) => as('authenticated', 'someone@else.test', fn);

async function addToy(fields = {}) {
  const f = { name: 'Toy', price: 50, status: 'available', image_path: 'x.jpg', ...fields };
  const cols = Object.keys(f);
  const { rows } = await db.query(
    `insert into toys (${cols.join(',')}) values (${cols.map((_, i) => '$' + (i + 1)).join(',')}) returning *`,
    Object.values(f));
  return rows[0];
}
const toy = async (id) => (await db.query('select * from toys where id=$1', [id])).rows[0];
const order = async (code) => (await db.query('select * from orders where code=$1', [code])).rows[0];
const lusakaPickup = { name: 'Jane Banda', phone: '0977 123 456', location: 'lusaka', delivery_method: 'pickup' };
let phoneSeq = 0;
const freshPhone = () => '0971' + String(100000 + ++phoneSeq);
const place = (items, customer = { ...lusakaPickup, phone: freshPhone() }) =>
  anon(async () => (await db.query('select place_order($1,$2) as r', [JSON.stringify(items), JSON.stringify(customer)])).rows[0].r);

before(async () => {
  await admin.connect();
  await admin.query(`drop database if exists ${DBNAME}`);
  await admin.query(`create database ${DBNAME}`);
  db = new pg.Client({ connectionString: url.replace(/\/[^/]*$/, '/' + DBNAME) });
  await db.connect();
  await db.query(readFileSync(new URL('./fixtures/supabase-stub.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/books.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/promos.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/slow-toys.sql', import.meta.url), 'utf8'));
  await db.query(`insert into staff(email, roles) values ('owner@allseazons.test', '{owner}')`);
  await db.query(`update towns set courier='Mazhandu', fee_small=60, fee_medium=90, fee_large=150 where name='Kitwe'`);
});
after(async () => {
  await db?.end();
  await admin.query(`drop database if exists ${DBNAME}`);
  await admin.end();
});

test('the public sees shop toys but not ones waiting for review or hidden', async () => {
  const a = await addToy({ name: 'Visible' });
  const b = await addToy({ name: 'In review', status: 'review' });
  const c = await addToy({ name: 'Hidden', status: 'hidden' });
  const seen = await anon(async () => (await db.query('select id from toys')).rows.map((r) => r.id));
  assert.ok(seen.includes(a.id));
  assert.ok(!seen.includes(b.id));
  assert.ok(!seen.includes(c.id));
  const all = await staff(async () => (await db.query('select id from toys')).rows.map((r) => r.id));
  assert.ok(all.includes(b.id) && all.includes(c.id));
});

test('the public and non-staff accounts cannot change stock or read orders', async () => {
  const t = await addToy();
  await assert.rejects(anon(() => db.query(`update toys set price=1 where id=$1`, [t.id])));
  const changed = await stranger(async () => (await db.query(`update toys set price=1 where id=$1`, [t.id])).rowCount);
  assert.equal(changed, 0);
  await place([{ toy_id: t.id }]);
  assert.equal(await anon(async () => (await db.query('select * from orders')).rowCount), 0);
  assert.equal(await stranger(async () => (await db.query('select * from orders')).rowCount), 0);
  await assert.rejects(stranger(() => db.query(`select approve_toys(array[$1::uuid])`, [t.id])), /Staff only/);
  await assert.rejects(anon(() => db.query(`select _reserve_order(gen_random_uuid())`)), /permission denied/);
});

test('checkout holds the toys and returns the order summary', async () => {
  const a = await addToy({ name: 'Barbie Camper', price: 100, condition: 'used' });
  const b = await addToy({ name: 'Duplo Train', price: 80, sale_price: 60, is_special: true });
  const r = await place([{ toy_id: a.id }, { toy_id: b.id }], { ...lusakaPickup });
  assert.match(r.code, /^ORD-\d+$/);
  assert.equal(r.subtotal, 160);
  assert.equal(r.total, 160);
  assert.equal(r.item_count, 2);
  assert.equal(r.parcel_size, null, 'staff decide the parcel size');
  assert.equal(r.delivery_fee, 0);
  assert.equal(r.phone, '0977123456');
  assert.deepEqual(r.items.map((i) => i.name), ['Barbie Camper', 'Duplo Train']);
  assert.equal((await toy(a.id)).status, 'reserved');
  assert.equal((await toy(a.id)).quantity, 0);
  await assert.rejects(place([{ toy_id: a.id }]), /just sold or went on hold: Barbie Camper/);
});

test('an unavailable toy error names it and lists its id for the cart', async () => {
  const a = await addToy({ name: 'Taken' });
  const b = await addToy({ name: 'Free' });
  await place([{ toy_id: a.id }]);
  try {
    await place([{ toy_id: a.id }, { toy_id: b.id }]);
    assert.fail('should have failed');
  } catch (e) {
    assert.equal(e.hint, 'unavailable');
    assert.equal(e.detail, a.id);
  }
  assert.equal((await toy(b.id)).status, 'available', 'the failed order must not hold other toys');
});

test('out of town: Platinum only, K40 packing on the total, staff set the Platinum estimate', async () => {
  const kitwe = (await db.query(`select id from towns where name='Kitwe'`)).rows[0].id;
  const toys = [];
  for (let i = 0; i < 5; i++) toys.push(await addToy({ name: 'Bulk ' + i, price: 50 }));
  const c = { name: 'Mwila', phone: '0966000111', location: 'out_of_town', town_id: kitwe, address: 'Kitwe office' };
  const one = await place([{ toy_id: toys[0].id }], c);
  // The Platinum fee waits for staff; the packing fee is on the total now.
  assert.equal(one.parcel_size, null);
  assert.equal(one.delivery_fee, null);
  assert.equal(one.packing_fee, 40);
  // Guide only: the town's lowest Platinum list price, no packing in it.
  assert.equal(one.delivery_estimate, 60);
  assert.equal(one.total, 90, 'toys + K40 packing until the Platinum fee is set');
  assert.equal(one.delivery_method, 'courier');
  assert.equal(one.town, 'Kitwe');
  assert.equal(one.courier, 'Platinum', 'out of town is always Platinum');
  const four = await place(toys.slice(1, 5).map((t) => ({ toy_id: t.id })), { ...c, phone: '0966000222' });
  assert.equal(four.delivery_estimate, 60, 'never the biggest fee just because there are more toys');
  const ndola = (await db.query(`select id from towns where name='Ndola'`)).rows[0].id;
  const t = await addToy();
  const unpriced = await place([{ toy_id: t.id }], { ...c, town_id: ndola, phone: '0966000333' });
  assert.equal(unpriced.delivery_fee, null);
  assert.equal(unpriced.delivery_estimate, null, 'a town without list prices: estimate on WhatsApp');
  assert.equal(unpriced.total, 90);
  // Pickup and Yango orders have no packing fee.
  const p = await place([{ toy_id: (await addToy()).id }]);
  assert.equal(p.packing_fee, null);
  assert.equal(p.delivery_fee, 0);

  // Staff set Platinum's fee once packed; delivery money = packing + Platinum.
  const o = await order(four.code);
  await assert.rejects(anon(() => db.query('select set_platinum_fee($1, 150, $2)', [o.id, 'large'])));
  await assert.rejects(staff(() => db.query('select set_platinum_fee($1, -5)', [o.id])), /Platinum fee/);
  await assert.rejects(staff(() => db.query('select set_platinum_fee($1, 100, $2)', [o.id, 'huge'])), /small, medium or large/);
  const pk = await order(p.code);
  await assert.rejects(staff(() => db.query('select set_platinum_fee($1, 100)', [pk.id])), /Only out-of-town/);
  const set = (await staff(() => db.query('select (set_platinum_fee($1, 90, $2)).*', [o.id, 'medium']))).rows[0];
  assert.equal(set.delivery_fee, 130);
  assert.equal(set.packing_fee, 40);
  assert.equal(set.parcel_size, 'medium');
  assert.equal(set.subtotal, 200);
  assert.equal(set.total, 330, 'customer pays toys + packing + Platinum, all upfront');
  // Changing it again is fine (e.g. it packed bigger than expected).
  const again = (await staff(() => db.query('select (set_platinum_fee($1, 150, $2)).*', [o.id, 'large']))).rows[0];
  assert.equal(again.total, 390);
  // The old combined-fee setter still works for older orders.
  const old = (await staff(() => db.query('select (set_delivery_fee($1, 190, $2)).*', [o.id, 'large']))).rows[0];
  assert.equal(old.total, 390);
});

test('checkout validates the customer details', async () => {
  const t = await addToy();
  const c = () => ({ ...lusakaPickup, phone: freshPhone() });
  await assert.rejects(place([{ toy_id: t.id }], { ...c(), name: '' }), /your name/);
  await assert.rejects(place([{ toy_id: t.id }], { ...c(), phone: '12' }), /WhatsApp number/);
  // The WhatsApp number is optional: the order comes from their own WhatsApp.
  const t2 = await addToy();
  const noPhone = await place([{ toy_id: t2.id }], { ...c(), phone: '' });
  assert.equal(noPhone.phone, null);
  assert.equal((await toy(t2.id)).status, 'reserved');
  await assert.rejects(place([{ toy_id: t.id }], { ...c(), delivery_method: 'yango' }), /address/);
  await assert.rejects(place([{ toy_id: t.id }], { ...c(), location: 'out_of_town' }), /town/);
  await assert.rejects(place([], c()), /cart is empty/);
  assert.equal((await toy(t.id)).status, 'available');
});

test('a customer can only have 3 orders waiting at once', async () => {
  const c = { ...lusakaPickup, phone: '0955555555' };
  for (let i = 0; i < 3; i++) await place([{ toy_id: (await addToy()).id }], c);
  await assert.rejects(place([{ toy_id: (await addToy()).id }], c), /3 orders waiting/);
});

test('expired holds put toys back on sale', async () => {
  const t = await addToy({ name: 'Short hold' });
  const r = await place([{ toy_id: t.id }], { ...lusakaPickup, phone: '0944444444' });
  await db.query(`update orders set hold_until = now() - interval '1 minute' where code=$1`, [r.code]);
  const n = await anon(async () => (await db.query('select release_expired_holds() n')).rows[0].n);
  assert.ok(n >= 1);
  assert.equal((await order(r.code)).status, 'expired');
  assert.equal((await toy(t.id)).status, 'available');
  assert.equal((await toy(t.id)).quantity, 1);
});

test('staff move an order through paid, packed and sent; sold toys stay visible', async () => {
  const t = await addToy({ name: 'Fire Truck', price: 120 });
  const r = await place([{ toy_id: t.id }], { ...lusakaPickup, phone: '0933333333' });
  const o = await order(r.code);
  await assert.rejects(staff(() => db.query('select set_order_status($1,$2)', [o.id, 'packed'])), /paid first/);
  await staff(() => db.query('select set_order_status($1,$2)', [o.id, 'confirmed']));
  assert.equal((await order(r.code)).hold_until, null);
  await staff(() => db.query('select set_order_status($1,$2)', [o.id, 'paid']));
  const sold = await toy(t.id);
  assert.equal(sold.status, 'sold');
  assert.equal(sold.sold_count, 1);
  assert.ok(sold.sold_at);
  await staff(() => db.query('select set_order_status($1,$2)', [o.id, 'packed']));
  await staff(() => db.query('select set_order_status($1,$2)', [o.id, 'sent']));
  assert.equal((await order(r.code)).status, 'sent');
  const publicView = await anon(async () => (await db.query('select status from toys where id=$1', [t.id])).rows[0]);
  assert.equal(publicView.status, 'sold');
});

test('cancelling a paid order puts the toy back and undoes the sale count', async () => {
  const t = await addToy({ name: 'Puzzle' });
  const r = await place([{ toy_id: t.id }], { ...lusakaPickup, phone: '0922222222' });
  const o = await order(r.code);
  await staff(() => db.query('select set_order_status($1,$2)', [o.id, 'paid']));
  await staff(() => db.query('select set_order_status($1,$2)', [o.id, 'cancelled']));
  const back = await toy(t.id);
  assert.equal(back.status, 'available');
  assert.equal(back.quantity, 1);
  assert.equal(back.sold_count, 0);
});

test('an expired order can still be marked paid if its toys are free', async () => {
  const t = await addToy({ name: 'Late payer' });
  const r = await place([{ toy_id: t.id }], { ...lusakaPickup, phone: '0911111111' });
  await db.query(`update orders set hold_until = now() - interval '1 minute' where code=$1`, [r.code]);
  await anon(() => db.query('select release_expired_holds()'));
  const o = await order(r.code);
  await staff(() => db.query('select set_order_status($1,$2)', [o.id, 'paid']));
  assert.equal((await toy(t.id)).status, 'sold');
});

test('new toys with several units stay on sale until the last one goes', async () => {
  const t = await addToy({ name: 'New Ball', condition: 'new', quantity: 2 });
  const r1 = await place([{ toy_id: t.id }], { ...lusakaPickup, phone: '0900000001' });
  assert.equal((await toy(t.id)).status, 'available');
  const r2 = await place([{ toy_id: t.id }], { ...lusakaPickup, phone: '0900000002' });
  assert.equal((await toy(t.id)).status, 'reserved');
  await staff(async () => db.query('select set_order_status($1,$2)', [(await order(r1.code)).id, 'paid']));
  assert.equal((await toy(t.id)).status, 'reserved', 'still held by the second order');
  await staff(async () => db.query('select set_order_status($1,$2)', [(await order(r2.code)).id, 'paid']));
  const done = await toy(t.id);
  assert.equal(done.status, 'sold');
  assert.equal(done.sold_count, 2);
});

test('a shop sale records a paid walk-in order', async () => {
  const t = await addToy({ name: 'Counter sale', price: 75 });
  const o = await staff(async () =>
    (await db.query('select * from shop_sale($1)', [JSON.stringify([{ toy_id: t.id }])])).rows[0]);
  assert.equal(o.status, 'paid');
  assert.equal(o.channel, 'shop');
  assert.equal(o.total, 75);
  assert.equal((await toy(t.id)).status, 'sold');
});

test('approving moves reviewed toys into the shop', async () => {
  const t = await addToy({ status: 'review' });
  const noPic = await addToy({ status: 'review', image_path: null });
  const n = await staff(async () =>
    (await db.query('select approve_toys($1::uuid[]) n', [[t.id, noPic.id]])).rows[0].n);
  assert.equal(n, 1);
  assert.equal((await toy(t.id)).status, 'available');
  assert.equal((await toy(noPic.id)).status, 'review');
});

test('the public order page shows toys and totals but no personal details', async () => {
  const t = await addToy({ name: 'Lego Set', image_path: 'lego.jpg' });
  const r = await place([{ toy_id: t.id }], { ...lusakaPickup, phone: '0988888888', delivery_method: 'yango', address: 'Plot 5, Kabulonga' });
  const pub = await anon(async () =>
    (await db.query('select get_order_public($1,$2) p', [r.code.toLowerCase(), r.link_key])).rows[0].p);
  assert.equal(pub.items[0].name, 'Lego Set');
  assert.equal(pub.items[0].image_path, 'lego.jpg');
  const text = JSON.stringify(pub);
  assert.ok(!text.includes('Jane') && !text.includes('Kabulonga') && !text.includes('0988'));
  const wrongKey = await anon(async () =>
    (await db.query('select get_order_public($1,$2) p', [r.code, 'nope'])).rows[0].p);
  assert.equal(wrongKey, null);
});

// ------------------------------------------------------------------ staff roles
const asEmail = (email) => (fn) => as('authenticated', email, fn);
const call = (who, sql, args = []) => who(async () => (await db.query(sql, args)).rows[0]);

test('the owner adds staff with a sign-in name, password and jobs', async () => {
  const r = await call(staff, `select * from staff_add('Mutale', 'Sales1', 'secret1', '{orders,till}')`);
  assert.equal(r.email, 'sales1@staff.allseazons.shop');
  assert.equal(r.login, 'sales1');
  assert.deepEqual(r.roles, ['orders', 'till']);
  const u = (await db.query(`select * from auth.users where email = $1`, [r.email])).rows[0];
  assert.ok(u, 'a sign-in account was made');
  assert.equal((await db.query(`select crypt('secret1', $1) = $1 as ok`, [u.encrypted_password])).rows[0].ok, true);
  assert.equal(u.confirmation_token, '', 'empty tokens, or Supabase sign-in breaks');
  assert.equal((await db.query(`select count(*)::int n from auth.identities where user_id = $1`, [u.id])).rows[0].n, 1);
  await assert.rejects(call(staff, `select staff_add('Again', 'sales1', 'secret1', '{sales}')`), /already signs in/);
  await assert.rejects(call(staff, `select staff_add('Short', 'x2', '123', '{sales}')`), /at least 6/);
  await assert.rejects(call(staff, `select staff_add('No job', 'x3', 'secret1', '{}')`), /Tick at least one/);
  await assert.rejects(call(staff, `select staff_add('Odd', 'x5', 'secret1', '{everything}')`), /Unknown job/);
  // An app from before the tick boxes still sends the old job names.
  const old = await call(staff, `select * from staff_add('Old app', 'x6', 'secret1', '{sales}')`);
  assert.deepEqual(old.roles, ['orders', 'posts', 'receipts', 'till', 'till_all']);
  await assert.rejects(call(asEmail('sales1@staff.allseazons.shop'), `select staff_add('Sneaky', 'x4', 'secret1', '{owner}')`), /Only the owner/);
});

test('each job can only do its own work', async () => {
  await call(staff, `select staff_add('Bwalya', 'stock1', 'secret1', '{inventory,review}')`);
  await call(staff, `select staff_add('Chanda', 'till1', 'secret1', '{orders,till,till_all}')`);
  const stockP = asEmail('stock1@staff.allseazons.shop');
  const salesP = asEmail('till1@staff.allseazons.shop');
  const t = await addToy({ status: 'review', price: 70 });
  // Sales cannot change prices or approve; Stock can.
  assert.equal(await salesP(async () => (await db.query(`update toys set price=1 where id=$1`, [t.id])).rowCount), 0);
  await assert.rejects(call(salesP, `select approve_toys(array[$1::uuid])`, [t.id]), /Ask the owner to tick/);
  assert.equal(await stockP(async () => (await db.query(`update toys set price=100 where id=$1`, [t.id])).rowCount), 1);
  assert.equal((await call(stockP, `select approve_toys(array[$1::uuid]) n`, [t.id])).n, 1);
  // Stock cannot sell; Sales can. Both can see the stock.
  await assert.rejects(call(stockP, `select shop_sale($1)`, [JSON.stringify([{ toy_id: t.id }])]), /not allowed to use the till/);
  const sale = await call(salesP, `select * from shop_sale($1)`, [JSON.stringify([{ toy_id: t.id }])]);
  assert.equal(sale.status, 'paid');
  assert.ok((await stockP(async () => (await db.query('select id from toys')).rowCount)) > 0);
  // A refund (cancelling a paid order) is for the owner only.
  await assert.rejects(call(salesP, `select set_order_status($1,'cancelled')`, [sale.id]), /Only the owner/);
  await call(staff, `select set_order_status($1,'cancelled')`, [sale.id]);
  // Settings are for the owner only.
  assert.equal(await salesP(async () => (await db.query(`update settings set hold_minutes=30`)).rowCount), 0);
  // The log says who did what; only the owner can read it.
  const log = (await db.query(`select actor, actor_name, action from activity where toy_id = $1 or order_id = $2 order by id`, [t.id, sale.id])).rows;
  assert.ok(log.some((l) => l.action === 'toy_approved' && l.actor_name === 'Bwalya'));
  assert.ok(log.some((l) => l.action === 'toy_price' && l.actor === 'stock1@staff.allseazons.shop'));
  assert.ok(log.some((l) => l.action === 'shop_sale' && l.actor_name === 'Chanda'));
  assert.ok(log.some((l) => l.action === 'order_cancelled' && l.actor === 'owner@allseazons.test'));
  assert.equal(await salesP(async () => (await db.query('select * from activity')).rowCount), 0);
  assert.ok(await staff(async () => (await db.query('select * from activity')).rowCount) > 0);
});

test('the till: cashier-only login sells at shelf prices, takes the payment and sees the day', async () => {
  await call(staff, `select staff_add('Mwila', 'cashier1', 'secret1', '{till}')`);
  await call(staff, `select staff_add('Bupe', 'shop9', 'secret1', '{orders,till,till_all}')`);
  const cashier = asEmail('cashier1@staff.allseazons.shop');
  const sales = asEmail('shop9@staff.allseazons.shop');
  const many = await addToy({ name: 'Tea set', price: 120, quantity: 3 });
  const cheap = await addToy({ name: 'Ball', price: 40, sale_price: 30 });
  // The cashier cannot change prices or stock directly.
  assert.equal(await cashier(async () => (await db.query(`update toys set price=1 where id=$1`, [many.id])).rowCount), 0);
  await assert.rejects(call(cashier, `select toy_sold_out($1)`, [many.id]), /Ask the owner to tick/);
  // A typed price is ignored for the cashier: the shelf (or special) price is used.
  const sale = await call(cashier, `select * from shop_sale($1, null, null, 'cash', 500)`,
    [JSON.stringify([{ toy_id: many.id, qty: 2, price: 1 }, { toy_id: cheap.id, price: 1 }])]);
  assert.equal(sale.status, 'paid');
  assert.equal(sale.total, 2 * 120 + 30);
  assert.equal(sale.payment_method, 'cash');
  assert.equal(sale.cash_given, 500);
  assert.equal(sale.sold_by, 'cashier1@staff.allseazons.shop');
  assert.equal((await toy(many.id)).quantity, 1);
  assert.equal((await toy(many.id)).status, 'available');
  assert.equal((await toy(cheap.id)).status, 'sold');
  // Not enough cash, unknown payment, or more than in stock: nothing is sold.
  await assert.rejects(call(cashier, `select shop_sale($1, null, null, 'cash', 50)`, [JSON.stringify([{ toy_id: many.id }])]), /less than the total/);
  await assert.rejects(call(cashier, `select shop_sale($1, null, null, 'cheque')`, [JSON.stringify([{ toy_id: many.id }])]), /Choose how/);
  await assert.rejects(call(cashier, `select shop_sale($1, null, null, 'mtn')`, [JSON.stringify([{ toy_id: many.id, qty: 2 }])]), /just sold/);
  assert.equal((await toy(many.id)).quantity, 1);
  // Owners (Stock) may change a price at the till.
  const owned = await call(staff, `select * from shop_sale($1, 'Ruth', '0977 000 111', 'airtel')`,
    [JSON.stringify([{ toy_id: many.id, price: 100 }])]);
  assert.equal(owned.total, 100);
  assert.equal(owned.phone, '0977000111');
  // The cashier sees only shop sales, never website orders with customer details.
  const web = await addToy({ name: 'Web toy' });
  const r = await place([{ toy_id: web.id }]);
  const seen = await cashier(async () => (await db.query('select code, channel from orders')).rows);
  assert.ok(seen.some((o) => o.code === sale.code));
  assert.ok(!seen.some((o) => o.code === r.code));
  assert.ok(seen.every((o) => o.channel === 'shop'));
  assert.equal(await cashier(async () => (await db.query(
    'select count(*)::int n from order_items oi join orders o on o.id = oi.order_id where o.code = $1', [r.code])).rows[0].n), 0);
  assert.ok(await sales(async () => (await db.query('select 1 from orders where code = $1', [r.code])).rowCount) === 1);
  // The day: the cashier sees their own sales; Sales staff see everyone's.
  const mine = (await call(cashier, `select till_day() d`)).d;
  assert.equal(mine.everyone, false);
  assert.equal(mine.count, 1);
  assert.equal(mine.total, 270);
  assert.equal(mine.by_payment.cash, 270);
  assert.equal(mine.sales[0].cashier, 'Mwila');
  const all = (await call(sales, `select till_day() d`)).d;
  assert.equal(all.everyone, true);
  assert.ok(all.count >= 2);
  assert.equal(all.by_payment.airtel >= 100, true);
  await assert.rejects(call(stranger, `select till_day()`), /Staff only/);
  // Till staff cannot add staff, cancel sales or see the log.
  await assert.rejects(call(cashier, `select set_order_status($1,'cancelled')`, [sale.id]), /Ask the owner to tick/);
  // The sale counts in the books.
  const year = new Date().getFullYear();
  const rep = (await call(staff, `select books_report($1) r`, [year])).r;
  assert.ok(rep.months.reduce((s, m) => s + m.shop_sales, 0) >= 370);
});

test('the till phone box: returning customers are recognised and a late number is kept', async () => {
  await call(staff, `select staff_add('Chipo', 'cashier7', 'secret1', '{till}')`);
  const cashier = asEmail('cashier7@staff.allseazons.shop');
  const a = await addToy({ name: 'Puzzle', price: 60 });
  const b = await addToy({ name: 'Blocks', price: 80 });
  const c = await addToy({ name: 'Rattle', price: 30 });
  // A website order and a shop sale from the same mother, typed two ways.
  const web = await place([{ toy_id: a.id }], { ...lusakaPickup, name: 'Grace Phiri', phone: '+260 966 555 444' });
  await call(staff, `select set_order_status($1,'paid')`, [(await order(web.code)).id]);
  await call(cashier, `select * from shop_sale($1, null, '0966555444', 'cash')`, [JSON.stringify([{ toy_id: b.id }])]);
  const known = (await call(cashier, `select till_customer('096 655 5444') r`)).r;
  assert.equal(known.orders, 2);
  assert.equal(known.name, 'Grace Phiri', 'walk-in sales never hide the name on file');
  assert.equal((await call(cashier, `select till_customer('0977 999 888') r`)).r, null, 'new number');
  assert.equal((await call(cashier, `select till_customer('097') r`)).r, null, 'too short to look up');
  await assert.rejects(call(stranger, `select till_customer('0966555444')`), /Staff only/);
  // A number typed only on the receipt screen is kept on the sale, once.
  const sale = await call(cashier, `select * from shop_sale($1, null, null, 'mtn')`, [JSON.stringify([{ toy_id: c.id }])]);
  assert.equal(sale.phone, null);
  await assert.rejects(call(cashier, `select sale_add_phone($1, '12')`, [sale.id]), /full phone number/);
  assert.equal((await call(cashier, `select sale_add_phone($1, '0955 123 456') r`, [sale.id])).r, true);
  assert.equal((await order(sale.code)).phone, '0955123456');
  assert.equal((await call(cashier, `select sale_add_phone($1, '0955 000 000') r`, [sale.id])).r, false, 'never overwrites');
  assert.equal((await call(cashier, `select sale_add_phone($1, '0955 000 000') r`, [(await order(web.code)).id])).r, false, 'shop sales only');
  await assert.rejects(call(stranger, `select sale_add_phone($1, '0955000000')`, [sale.id]), /Staff only/);
});

test('slow toys: Keep the price needs the Promos tick', async () => {
  await call(staff, `select staff_add('Tamara', 'cash8', 'secret1', '{till}')`);
  const t = await addToy({ name: 'Old kite', approved_at: new Date(Date.now() - 40 * 86400e3).toISOString() });
  const before = (await call(staff, 'select slow_due_count() n')).n;
  assert.equal((await call(staff, 'select slow_keep($1) n', [[t.id]])).n, 1);
  assert.ok((await toy(t.id)).slow_checked_at);
  assert.equal((await call(staff, 'select slow_due_count() n')).n, before - 1);
  await call(staff, 'select slow_keep($1, false)', [[t.id]]);
  assert.equal((await toy(t.id)).slow_checked_at, null);
  await assert.rejects(call(asEmail('cash8@staff.allseazons.shop'), 'select slow_keep($1)', [[t.id]]), /not allowed|Ask the owner/i);
  await assert.rejects(call(anon, 'select slow_keep($1)', [[t.id]]), /permission denied|Staff only/i);
});

test('tick boxes: each worker only gets the parts the owner ticked', async () => {
  const add = (login, roles) => call(staff, `select staff_add($1, $1, 'secret1', $2)`, [login, roles]);
  await add('snap1', '{upload}');
  await add('rev1', '{review}');
  await add('cash1', '{till}');
  await add('cash2', '{till,prices}');
  await add('mkt1', '{posts,catalog}');
  const who = (l) => asEmail(`${l}@staff.allseazons.shop`);
  const rows = (w, sql, args = []) => w(async () => (await db.query(sql, args)).rowCount);
  const live = await addToy({ name: 'Shelf doll', price: 90 });
  // Snap and upload: adds new toys to Review and changes them there, nothing else.
  const fresh = await who('snap1')(async () => (await db.query(`insert into toys (name, price, status) values ('New one', 50, 'review') returning id`)).rows[0]);
  assert.ok(fresh.id);
  await assert.rejects(who('snap1')(() => db.query(`insert into toys (name, price, status) values ('Sneaky', 50, 'available')`)), /row-level security/);
  assert.equal(await rows(who('snap1'), `update toys set name = 'Named' where id = $1`, [fresh.id]), 1);
  assert.equal(await rows(who('snap1'), `update toys set price = 1 where id = $1`, [live.id]), 0);
  await assert.rejects(who('snap1')(() => db.query(`update toys set status = 'available' where id = $1`, [fresh.id])), /row-level security/);
  await assert.rejects(call(who('snap1'), `select approve_toys(array[$1::uuid])`, [fresh.id]), /Ask the owner to tick/);
  // Review: approves new toys, cannot touch the shop's toys or sell.
  await db.query(`update toys set image_path = 'x.jpg' where id = $1`, [fresh.id]);
  assert.equal((await call(who('rev1'), `select approve_toys(array[$1::uuid]) n`, [fresh.id])).n, 1);
  assert.equal(await rows(who('rev1'), `update toys set price = 1 where id = $1`, [live.id]), 0);
  assert.equal(await rows(who('rev1'), `delete from toys where id = $1`, [live.id]), 0);
  await assert.rejects(call(who('rev1'), `select shop_sale($1)`, [JSON.stringify([{ toy_id: live.id }])]), /not allowed to use the till/);
  // Till without prices: the shelf price is kept. With prices: the typed price is used.
  const plain = await call(who('cash1'), `select * from shop_sale($1, null, null, 'cash', 500)`, [JSON.stringify([{ toy_id: live.id, price: 10 }])]);
  assert.equal(plain.total, 90);
  const other = await addToy({ name: 'Shelf bear', price: 90 });
  const priced = await call(who('cash2'), `select * from shop_sale($1, null, null, 'mtn')`, [JSON.stringify([{ toy_id: other.id, price: 60 }])]);
  assert.equal(priced.total, 60);
  // Cashiers see their own day only, and no website orders, orders actions or toys changes.
  assert.equal((await call(who('cash1'), `select till_day() d`)).d.everyone, false);
  await assert.rejects(call(who('cash1'), `select set_delivery_fee($1, 10)`, [plain.id]), /Ask the owner to tick/);
  assert.equal(await rows(who('cash1'), `update toys set price = 1 where id = $1`, [other.id]), 0);
  // Posts and catalogs: no toys changes, no till, no orders, no books; posts work.
  assert.equal(await rows(who('mkt1'), `update toys set price = 1 where id = $1`, [other.id]), 0);
  assert.equal(await rows(who('mkt1'), `select * from orders`), 0);
  await assert.rejects(call(who('mkt1'), `select shop_sale($1)`, [JSON.stringify([{ toy_id: other.id }])]), /not allowed/);
  // Handing in receipts is a tick of its own.
  await assert.rejects(who('cash1')(() => db.query(`insert into book_entries (category, amount) values ('stock', 10)`)), /row-level security/);
  // Owner-only parts stay owner-only whatever is ticked.
  for (const l of ['snap1', 'rev1', 'cash2', 'mkt1']) {
    await assert.rejects(call(who(l), `select staff_add('X', 'x9', 'secret1', '{till}')`), /Only the owner/);
    await assert.rejects(call(who(l), 'select traffic_report(7)'), /Only the owner/);
    await assert.rejects(call(who(l), `select books_report(2026)`), /Only the owner/);
    assert.equal(await rows(who(l), `update settings set hold_minutes = 30`), 0);
    assert.equal(await rows(who(l), 'select * from activity'), 0);
  }
});

test('switching someone off locks them out, and there is always an owner', async () => {
  await call(staff, `select staff_add('Lost Phone', 'lost1', 'secret1', '{stock,sales}')`);
  const lost = asEmail('lost1@staff.allseazons.shop');
  assert.equal((await call(lost, `select is_staff() ok`)).ok, true);
  await call(staff, `select staff_update('lost1@staff.allseazons.shop', p_active => false)`);
  assert.equal((await call(lost, `select is_staff() ok`)).ok, false);
  assert.ok((await db.query(`select banned_until from auth.users where email='lost1@staff.allseazons.shop'`)).rows[0].banned_until);
  await call(staff, `select staff_update('lost1@staff.allseazons.shop', p_active => true)`);
  assert.equal((await db.query(`select banned_until from auth.users where email='lost1@staff.allseazons.shop'`)).rows[0].banned_until, null);
  await assert.rejects(call(staff, `select staff_update('owner@allseazons.test', p_roles => '{sales}')`), /always be at least one owner/);
  await assert.rejects(call(staff, `select staff_remove('owner@allseazons.test')`), /always be at least one owner/);
  await call(staff, `select staff_set_password('lost1@staff.allseazons.shop', 'newpass1')`);
  const pw = (await db.query(`select crypt('newpass1', encrypted_password) = encrypted_password ok from auth.users where email='lost1@staff.allseazons.shop'`)).rows[0];
  assert.equal(pw.ok, true);
  await call(staff, `select staff_remove('lost1@staff.allseazons.shop')`);
  assert.equal((await call(lost, `select is_staff() ok`)).ok, false);
});

test('website traffic: the shop records visits, only the owner reads the report', async () => {
  const track = (p) => call(anon, `select track($1)`, [JSON.stringify(p)]);
  const base = { visitor: 'v1', session: 's1', source: 'facebook', via: 'fb', campaign: 'Xmas', device: 'phone' };
  await track({ ...base, kind: 'visit' });
  await track({ ...base, kind: 'visit', visitor: 'v2', session: 's2', source: 'whatsapp', via: 'wa-status' });
  await track({ ...base, kind: 'toy', toy_code: 'abc1' });
  await track({ ...base, kind: 'whatsapp' });
  // Buy taps, "My order" opens and searches (what was typed, and how many toys it found).
  await track({ ...base, kind: 'buy', toy_code: 'abc1' });
  await track({ ...base, kind: 'buy', toy_code: 'abc2' });
  await track({ ...base, kind: 'basket' });
  await track({ ...base, kind: 'search', term: '  Paw PATROL  ', found: 0 });
  await track({ ...base, kind: 'search', term: 'paw patrol', found: 3 });
  await track({ ...base, kind: 'search', term: 'scooter', found: 0, visitor: 'v2' });
  // A phone number typed in the search box is never kept.
  await track({ ...base, kind: 'search', term: 'call me 0977 123 456', found: 5 });
  await track({ ...base, kind: 'search', term: '0977123456' });
  await track({ ...base, kind: 'search', term: '   ' });
  // Rubbish is ignored, not stored.
  await track({ kind: 'hack', visitor: 'v1', session: 's1' });
  await track({ kind: 'visit', session: 's9' });
  // Orders count only when real, once, and with the order's own total.
  const t = await addToy({ price: 80 });
  const o = await place([{ toy_id: t.id }]);
  await track({ ...base, kind: 'order', order_code: o.code, amount: 999999 });
  await track({ ...base, kind: 'order', order_code: o.code });
  await track({ ...base, kind: 'order', order_code: 'ORD-0' });
  // The website cannot read or change the rows.
  assert.equal(await anon(async () => (await db.query('select * from visits')).rowCount), 0);
  await assert.rejects(anon(() => db.query(`insert into visits(kind, visitor, session) values ('visit','x','y')`)));
  await assert.rejects(call(anon, 'select traffic_report(7)'), /permission denied/);
  await call(staff, `select staff_add('Mutale', 'stock9', 'secret1', '{stock}')`);
  await assert.rejects(call(asEmail('stock9@staff.allseazons.shop'), 'select traffic_report(7)'), /Only the owner/);

  const r = (await call(staff, 'select traffic_report(7) r')).r;
  assert.deepEqual(r.totals, {
    visits: 2, visitors: 2, toy_views: 1, buys: 2, buyers: 1, baskets: 1, basket_people: 1,
    searches: 4, searches_none: 2, whatsapp: 1, orders: 1, sales: o.total, phones: 2, computers: 0,
  });
  const fb = r.sources.find((x) => x.source === 'facebook');
  assert.deepEqual({ ...fb }, { source: 'facebook', visits: 1, visitors: 1, toy_views: 1, buys: 2, baskets: 1, whatsapp: 1, orders: 1, sales: o.total });
  assert.deepEqual(r.terms.map((x) => [x.term, x.times, x.last_found]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])), [['paw patrol', 2, 3], ['call me', 1, 5], ['scooter', 1, 0]].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
  assert.deepEqual(r.terms_none.map((x) => x.term), ['scooter']);
  assert.equal((await db.query(`select count(*)::int n from visits where term ~ '[0-9]{4}'`)).rows[0].n, 0);
  assert.equal(r.sources.find((x) => x.source === 'whatsapp').visits, 1);
  assert.equal(r.campaigns[0].campaign, 'xmas');
  assert.equal(r.toys[0].code, 'ABC1');
  assert.equal(r.days.length, 7);
  assert.equal(r.days.at(-1).visits, 2);
  assert.equal((await call(staff, 'select traffic_report(1) r')).r.days.length, 1);
});

test('books: owners only, staff hand in receipts, report adds up each month', async () => {
  const year = Number((await db.query(`select extract(year from now() at time zone 'Africa/Lusaka')::int y`)).rows[0].y);
  const month = Number((await db.query(`select extract(month from now() at time zone 'Africa/Lusaka')::int m`)).rows[0].m);
  const toyA = await addToy({ name: 'Books toy', price: 80 });
  const r = await place([{ id: toyA.id, qty: 1 }]);
  const o = await order(r.code);
  await staff(() => db.query('select set_order_status($1,$2)', [o.id, 'paid']));
  const before = (await call(staff, `select books_report(${year}) r`)).r.months[month - 1];

  // A courier order: the K150 delivery fee is passed on, so sales and tax ignore it.
  const kitwe = (await db.query(`select id from towns where name='Kitwe'`)).rows[0].id;
  const toyB = await addToy({ name: 'Courier toy', price: 120 });
  const rc = await place([{ toy_id: toyB.id }], { name: 'Chanda', phone: freshPhone(), location: 'out_of_town', town_id: kitwe });
  const oc = await order(rc.code);
  await staff(() => db.query('select set_delivery_fee($1, 150, $2)', [oc.id, 'large']));
  await staff(() => db.query('select set_order_status($1,$2)', [oc.id, 'paid']));
  const withCourier = (await call(staff, `select books_report(${year}) r`)).r.months[month - 1];
  assert.equal(withCourier.sales - before.sales, 120);
  assert.equal(withCourier.delivery - before.delivery, 150);
  assert.equal(withCourier.turnover - before.turnover, 120);

  // Staff without the owner job: can hand in a receipt, cannot read the books.
  await call(staff, `select staff_add('Bwalya', 'sales7', 'secret1', '{sales}')`);
  const clerk = asEmail('sales7@staff.allseazons.shop');
  await clerk(() => db.query(`insert into book_entries (category, amount, supplier, status) values ('packaging', 35, 'Shoprite', 'ok')`));
  assert.equal(await clerk(async () => (await db.query('select * from book_entries')).rowCount), 0);
  await assert.rejects(call(clerk, `select books_report(${year})`), /Only the owner/);
  await assert.rejects(call(anon, `select books_report(${year})`), /permission denied/);
  await assert.rejects(stranger(() => db.query(`insert into book_entries (amount) values (1)`)));
  const handed = (await db.query(`select * from book_entries where supplier='Shoprite'`)).rows[0];
  assert.equal(handed.status, 'check');
  assert.equal(handed.added_by, 'sales7@staff.allseazons.shop');

  // Owner entries, a backdated one, a box with and without a book entry.
  const today = (await db.query(`select (now() at time zone 'Africa/Lusaka')::date d`)).rows[0].d;
  await staff(() => db.query(`insert into boxes (id, purchased_on, cost, delivery, expected_count) values ('BX-BOOKS', $1, 900, 100, 40)`, [today]));
  await staff(() => db.query(`insert into boxes (id, purchased_on, cost) values ('BX-LINKED', $1, 5000)`, [today]));
  await staff(() => db.query(`insert into book_entries (category, amount, items, box_id) values ('stock', 1500, 30, 'BX-LINKED')`));
  await staff(() => db.query(`insert into book_entries (category, amount) values ('rent', 2000), ('setup', 700)`));
  await staff(() => db.query(`insert into book_entries (kind, category, amount) values ('income', 'sales', 300)`));
  await staff(() => db.query(`insert into book_entries (category, amount, spent_on) values ('transport', 50, make_date($1, 1, 15))`, [year - 1]));

  const rep = (await call(staff, `select books_report(${year}) r`)).r;
  assert.equal(rep.months.length, 12);
  assert.equal(Number(rep.rate), 5);
  const m = rep.months[month - 1];
  assert.equal(m.sales - withCourier.sales, 0, 'sale counted before');
  assert.ok(m.sales >= 80);
  assert.equal(m.stock - before.stock, 1000 + 1500, 'unlinked box + stock entry, linked box not twice');
  assert.equal(m.stock_items - before.stock_items, 70);
  assert.equal(m.expenses - before.expenses, 2035);
  assert.equal(m.setup - before.setup, 700);
  assert.equal(m.income - before.income, 300);
  assert.equal(m.to_check - before.to_check, 1);
  assert.equal(Number(m.turnover), Number(m.sales) + Number(m.income), 'delivery fees are passed on, not money in');
  assert.equal(Number(m.tax_due), Math.round(Number(m.turnover) * 5) / 100);
  assert.equal(Number(m.by_category.rent), 2000);
  const last = (await call(staff, `select books_report(${year - 1}) r`)).r.months[0];
  assert.equal(Number(last.expenses), 50);

  // Months: tax paid and closed.
  await staff(() => db.query(`insert into book_months (month, closed, tax_paid) values (make_date($1, $2, 1), true, 123.5)`, [year, month]));
  const m2 = (await call(staff, `select books_report(${year}) r`)).r.months[month - 1];
  assert.equal(m2.closed, true);
  assert.equal(Number(m2.tax_paid), 123.5);
  await assert.rejects(staff(() => db.query(`insert into book_months (month) values ('2026-01-15')`)));

  // Receipt photos are private to owners.
  await clerk(() => db.query(`insert into storage.objects (bucket_id, name) values ('receipts', 'r1.jpg')`));
  assert.equal(await clerk(async () => (await db.query(`select * from storage.objects where bucket_id='receipts'`)).rowCount), 0);
  assert.equal(await staff(async () => (await db.query(`select * from storage.objects where bucket_id='receipts'`)).rowCount), 1);
  assert.equal(await anon(async () => (await db.query(`select * from storage.objects where bucket_id='receipts'`)).rowCount), 0);
});

test('running the database file again keeps staff and their jobs', async () => {
  await db.query(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/books.sql', import.meta.url), 'utf8'));
  const r = (await db.query(`select roles from staff where email='owner@allseazons.test'`)).rows[0];
  assert.deepEqual(r.roles, ['owner']);
});

test('in the shop, staff mark a toy sold out and relist it as new stock', async () => {
  await call(staff, `select staff_add('Mutale', 'till9', 'secret1', '{orders,till}')`);
  const salesP = asEmail('till9@staff.allseazons.shop');
  const t = await addToy({ name: 'Red Car', price: 80 });
  // The public and strangers cannot.
  await assert.rejects(anon(() => db.query('select toy_sold_out($1)', [t.id])));
  await assert.rejects(call(stranger, 'select toy_sold_out($1)', [t.id]), /Staff only|Ask the owner/);
  const out = await call(salesP, 'select * from toy_sold_out($1)', [t.id]);
  assert.equal(out.status, 'sold');
  assert.equal(out.quantity, 0);
  await assert.rejects(call(salesP, 'select toy_sold_out($1)', [t.id]), /not in the shop/);
  // Orders staff may relist but not change the price without the prices tick.
  await assert.rejects(call(salesP, 'select toy_relist($1, 2, 120)', [t.id]), /not allowed to change prices/);
  await assert.rejects(call(salesP, 'select toy_relist($1, 0)', [t.id]), /At least 1/);
  const back = await call(salesP, 'select * from toy_relist($1, 3)', [t.id]);
  assert.equal(back.status, 'available');
  assert.equal(back.quantity, 3);
  assert.equal(back.price, 80);
  assert.ok(back.restocked_at);
  await assert.rejects(call(salesP, 'select toy_relist($1)', [t.id]), /already in the shop/);
  // A toy on hold for an order cannot be marked sold out.
  const h = await addToy({ name: 'Held Doll' });
  await place([{ toy_id: h.id, qty: 1 }]);
  await assert.rejects(call(salesP, 'select toy_sold_out($1)', [h.id]), /on hold/);
  // The website can read restocked_at for the tag.
  const seen = await anon(async () => (await db.query('select restocked_at from toys where id=$1', [t.id])).rows[0]);
  assert.ok(seen.restocked_at);
});

test('the delivery fees paste file runs again and takes courier fees out of past website sales', async () => {
  const t = await addToy({ price: 70 });
  const o = await place([{ toy_id: t.id }]);
  // An old order tracked with the courier fee in it.
  await db.query(`insert into visits (kind, visitor, session, order_code, amount) values ('order', 'old', 'old', $1, 170)`, [o.code]);
  await db.query(readFileSync(new URL('../supabase/delivery-fees.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/delivery-fees.sql', import.meta.url), 'utf8'));
  const v = (await db.query(`select amount from visits where order_code = $1`, [o.code])).rows[0];
  assert.equal(v.amount, 70);
});

test('the till: a toy not on the system is typed in, added to stock and sold in one go', async () => {
  await call(staff, `select staff_add('Chanda', 'cashier2', 'secret1', '{till}')`);
  const cashier = asEmail('cashier2@staff.allseazons.shop');
  const shelf = await addToy({ name: 'Yo-yo', price: 25 });
  const sale = await call(cashier, `select * from shop_sale($1, null, null, 'mtn')`, [JSON.stringify([
    { toy_id: shelf.id },
    { qty: 2, new: { name: '  Blue kite ', price: 85, category: 'Outdoor & Sports', extra: 3 } },
    { new: { name: 'Bubble gun', price: 60, category: 'Not a real type' } },
  ])]);
  assert.equal(sale.total, 25 + 2 * 85 + 60);
  const items = (await db.query('select name, price, qty, toy_id, toy_code from order_items where order_id=$1 order by name', [sale.id])).rows;
  assert.deepEqual(items.map((i) => [i.name, i.price, i.qty]), [['Blue kite', 85, 2], ['Bubble gun', 60, 1], ['Yo-yo', 25, 1]]);
  assert.ok(items.every((i) => /^AS-\d{4,}$/.test(i.toy_code)));
  const kite = await toy(items[0].toy_id);
  assert.equal(kite.status, 'available');
  assert.equal(kite.quantity, 3);
  assert.equal(kite.category, 'Outdoor & Sports');
  assert.equal(kite.till_added_by, 'cashier2@staff.allseazons.shop');
  assert.ok(kite.till_added_at && kite.needs_attention);
  const gun = await toy(items[1].toy_id);
  assert.equal(gun.status, 'sold');
  assert.equal(gun.category, null);
  // Off the website until it has a photo; the till (staff) still sees it.
  assert.equal(await anon(async () => (await db.query('select 1 from toys where id=$1', [kite.id])).rowCount), 0);
  assert.equal(await cashier(async () => (await db.query('select 1 from toys where id=$1', [kite.id])).rowCount), 1);
  await db.query(`update toys set image_path='k.jpg' where id=$1`, [kite.id]);
  assert.equal(await anon(async () => (await db.query('select 1 from toys where id=$1', [kite.id])).rowCount), 1);
  // The rest on the shelf sell like any toy.
  const next = await call(cashier, `select * from shop_sale($1, null, null, 'cash')`, [JSON.stringify([{ toy_id: kite.id, qty: 3 }])]);
  assert.equal(next.total, 3 * 85);
  assert.equal((await toy(kite.id)).status, 'sold');
  // A name and a price are needed, and a failed sale adds nothing.
  const before = (await db.query('select count(*)::int n from toys')).rows[0].n;
  await assert.rejects(call(cashier, `select shop_sale($1, null, null, 'cash')`, [JSON.stringify([{ new: { name: ' ', price: 10 } }])]), /name of the new toy/);
  await assert.rejects(call(cashier, `select shop_sale($1, null, null, 'cash')`, [JSON.stringify([{ new: { name: 'Drum', price: 0 } }])]), /price of Drum/);
  await assert.rejects(call(cashier, `select shop_sale($1, null, null, 'cash', 10)`, [JSON.stringify([{ new: { name: 'Drum', price: 90 } }])]), /less than the total/);
  assert.equal((await db.query('select count(*)::int n from toys')).rows[0].n, before);
});

test('the till: a discount on the whole sale counts in the total, the Books and the cash-up', async () => {
  await call(staff, `select staff_add('Ruth', 'cashier3', 'secret1', '{till}')`);
  const cashier = asEmail('cashier3@staff.allseazons.shop');
  const a = await addToy({ name: 'Puzzle', price: 200 });
  const b = await addToy({ name: 'Drum', price: 100 });
  const sale = await call(cashier, `select * from shop_sale($1, null, '0966 123 456', 'cash', 300, 30)`,
    [JSON.stringify([{ toy_id: a.id }, { toy_id: b.id }])]);
  assert.equal(sale.discount, 30);
  assert.equal(sale.subtotal, 270);
  assert.equal(sale.total, 270);
  assert.equal(sale.cash_given, 300);
  assert.equal(sale.phone, '0966123456');
  const day = await call(cashier, `select till_day() as r`);
  assert.equal(day.r.discounts, 30);
  assert.equal(day.r.sales[0].discount, 30);
  assert.equal(day.r.by_cashier[0].discounts, 30);
  // Never more than the sale, and the cash must cover the total after it.
  const c = await addToy({ name: 'Ball', price: 50 });
  await assert.rejects(call(cashier, `select shop_sale($1, null, null, 'cash', null, 60)`, [JSON.stringify([{ toy_id: c.id }])]), /more than the sale/);
  await assert.rejects(call(cashier, `select shop_sale($1, null, null, 'cash', 30, 10)`, [JSON.stringify([{ toy_id: c.id }])]), /less than the total/);
  assert.equal((await toy(c.id)).status, 'available');
});

test('settings: review links must be https', async () => {
  await call(staff, `update settings set google_review_url = 'https://g.page/r/abc/review', facebook_review_url = 'https://www.facebook.com/allseazons/reviews' where id = 1`);
  await assert.rejects(call(staff, `update settings set google_review_url = 'javascript:alert(1)' where id = 1`), /check/);
  const s = await call(anon, `select google_review_url, facebook_review_url from settings where id = 1`);
  assert.equal(s.facebook_review_url, 'https://www.facebook.com/allseazons/reviews');
});

test('promos: tagged toys get the promo price, the shop sees it, and ending the promo puts prices back', async () => {
  const doll = await addToy({ name: 'Doll', price: 200, category: 'Dolls & Accessories' });
  const car = await addToy({ name: 'Car', price: 100, sale_price: 80, is_special: true });
  const other = await addToy({ name: 'Ball', price: 60 });
  const p = await call(staff, `select promo_start('Christmas Promo', 'christmas') as id`);
  const n = await call(staff, `select promo_add_toys($1, $2) as n`,
    [p.id, JSON.stringify([{ id: doll.id, price: 150 }, { id: car.id, price: 75, face: 'elf' }])]);
  assert.equal(n.n, 2);
  assert.equal((await toy(doll.id)).sale_price, 150);
  const c = await toy(car.id);
  assert.equal(c.sale_price, 75);
  assert.equal(c.is_special, false);
  assert.equal(c.promo_face, 'elf');
  assert.equal((await toy(other.id)).promo_id, null);
  // The website reads the promo and the toy's promo.
  const seen = await call(anon, `select label, theme from promos where id = $1`, [p.id]);
  assert.equal(seen.label, 'Christmas Promo');
  assert.equal((await call(anon, `select promo_id from toys where id = $1`, [doll.id])).promo_id, p.id);
  // An order charges the promo price.
  const placed = await place([{ toy_id: doll.id, qty: 1 }]);
  const items = (await db.query('select price from order_items where toy_id = $1', [doll.id])).rows;
  assert.equal(items[0].price, 150);
  assert.ok(placed);
  // A promo price must be below the normal price.
  await assert.rejects(call(staff, `select promo_add_toys($1, $2)`, [p.id, JSON.stringify([{ id: other.id, price: 60 }])]), /lower than/);
  // Only stock staff and owners can change promos; the website cannot.
  await assert.rejects(call(anon, `select promo_add_toys($1, $2)`, [p.id, JSON.stringify([{ id: other.id, price: 10 }])]));
  await assert.rejects(call(stranger, `select promo_end($1)`, [p.id]));
  // Taking one toy off puts its normal price back.
  await call(staff, `select promo_remove_toys($1)`, [[car.id]]);
  assert.equal((await toy(car.id)).sale_price, null);
  // Ending the promo puts every toy back and hides it from the website.
  const ended = await call(staff, `select promo_end($1) as n`, [p.id]);
  assert.equal(ended.n, 1);
  const d = await toy(doll.id);
  assert.equal(d.sale_price, null);
  assert.equal(d.promo_id, null);
  assert.equal((await anon(async () => (await db.query('select count(*)::int as n from promos where id = $1', [p.id])).rows[0])).n, 0);
  await assert.rejects(call(staff, `select promo_add_toys($1, $2)`, [p.id, JSON.stringify([{ id: other.id, price: 10 }])]), /ended/);
});

test('holds count only open shop time, and a new order uses it', async () => {
  const at = async (iso) => (await db.query(`select hold_end($1::timestamptz, 120) as e`, [iso])).rows[0].e.toISOString();
  assert.equal(await at('2026-12-28T12:10:00Z'), '2026-12-28T14:10:00.000Z'); // Mon 14:10
  assert.equal(await at('2026-11-06T21:17:00Z'), '2026-11-07T09:00:00.000Z'); // Fri 23:17 -> Sat 11:00
  assert.equal(await at('2026-12-28T14:30:00Z'), '2026-12-29T08:30:00.000Z'); // Mon 16:30 -> Tue 10:30
  assert.equal(await at('2026-12-28T15:30:00Z'), '2026-12-29T09:00:00.000Z'); // Mon 17:30 -> Tue 11:00
  assert.equal(await at('2026-12-26T14:30:00Z'), '2026-12-28T08:30:00.000Z'); // Sat 16:30 -> Mon 10:30
  assert.equal(await at('2026-12-27T10:00:00Z'), '2026-12-28T09:00:00.000Z'); // Sun -> Mon 11:00
  // The shell's JS copy agrees with the database on a spread of times.
  const { holdEnd } = await import('../assets/js/lib.js');
  for (let t = Date.parse('2026-12-21T00:07:00Z'); t < Date.parse('2026-12-29T00:00:00Z'); t += 97 * 60_000) {
    const iso = new Date(t).toISOString();
    assert.equal(await at(iso), holdEnd({ hold_minutes: 120 }, t).toISOString(), iso);
  }
  // A website order takes its hold from hold_end.
  const r = await place([{ toy_id: (await addToy({ name: 'Night order' })).id }], { ...lusakaPickup, phone: freshPhone() });
  const o = await order(r.code);
  const want = (await db.query(`select hold_end(created_at) as e from orders where code=$1`, [r.code])).rows[0].e;
  assert.ok(Math.abs(o.hold_until - want) < 5000);
  // Staff reopening an expired order holds it on shop time too.
  await db.query(`update orders set hold_until = now() - interval '1 minute' where code=$1`, [r.code]);
  await anon(() => db.query('select release_expired_holds()'));
  await staff(() => db.query('select set_order_status($1,$2)', [o.id, 'held']));
  const back = await order(r.code);
  const want2 = (await db.query(`select hold_end(now()) as e`)).rows[0].e;
  assert.ok(Math.abs(back.hold_until - want2) < 5000);
});

test('the Platinum paste file runs on the live checkout (with discount codes), twice', async () => {
  await db.query(readFileSync(new URL('../supabase/discount-codes.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/platinum-courier.sql', import.meta.url), 'utf8'));
  await db.query(readFileSync(new URL('../supabase/platinum-courier.sql', import.meta.url), 'utf8'));
  const kitwe = (await db.query(`select id from towns where name='Kitwe'`)).rows[0].id;
  const t = await addToy({ price: 100 });
  const o = await place([{ toy_id: t.id }], { name: 'Mwila', phone: freshPhone(), location: 'out_of_town', town_id: kitwe });
  assert.equal(o.courier, 'Platinum');
  assert.equal(o.packing_fee, 40);
  assert.equal(o.delivery_fee, null);
  assert.equal(o.total, 140);
  const id = (await order(o.code)).id;
  const set = (await staff(() => db.query('select (set_platinum_fee($1, 150)).*', [id]))).rows[0];
  assert.equal(set.total, 290);
  assert.equal(set.delivery_fee, 190);
});
