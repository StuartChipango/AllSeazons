import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cartAdd, cartStep, cartCount, cartTotal, changeDue, quickCash, findByCode, receiptText, payLabel } from '../assets/js/till-lib.js';

const car = { id: 'a', code: 'AS-0012', name: 'Red Car', price: 80, sale_price: null, quantity: 1 };
const tea = { id: 'b', code: 'AS-0450', name: 'Tea set', price: 120, sale_price: 100, quantity: 2 };

test('the cart adds toys up to what is in stock', () => {
  let r = cartAdd([], tea);
  assert.ok(r.ok);
  r = cartAdd(r.cart, tea);
  assert.ok(r.ok);
  assert.equal(r.cart[0].qty, 2);
  const full = cartAdd(r.cart, tea);
  assert.equal(full.ok, false);
  assert.match(full.reason, /Only 2/);
  const c = cartAdd(full.cart, car).cart;
  assert.equal(cartCount(c), 3);
  assert.equal(cartTotal(c), 2 * 100 + 80, 'specials use the special price');
  assert.equal(cartAdd([], { ...car, quantity: 0 }).ok, false);
});

test('stepping a line down to zero takes it out', () => {
  let c = cartAdd(cartAdd([], tea).cart, car).cart;
  c = cartStep(c, 'b', +1);
  assert.equal(c[0].qty, 2);
  c = cartStep(c, 'b', +1);
  assert.equal(c[0].qty, 2, 'never more than in stock');
  c = cartStep(cartStep(c, 'b', -1), 'b', -1);
  assert.deepEqual(c.map((l) => l.toy.id), ['a']);
});

test('change and quick cash buttons', () => {
  assert.equal(changeDue(270, 300), 30);
  assert.equal(changeDue(270, 270), 0);
  assert.equal(changeDue(270, 200), null);
  assert.equal(changeDue(270, ''), null);
  assert.deepEqual(quickCash(270), [270, 300, 400, 500]);
  assert.deepEqual(quickCash(500), [500, 600]);
  assert.deepEqual(quickCash(0), []);
});

test('a scanned or typed tag code finds the toy', () => {
  const toys = [car, tea];
  assert.equal(findByCode(toys, 'AS-0450'), tea);
  assert.equal(findByCode(toys, ' as-0450 '), tea);
  assert.equal(findByCode(toys, '12'), car);
  assert.equal(findByCode(toys, 'as12'), car);
  assert.equal(findByCode(toys, 'tea'), null);
  assert.equal(findByCode(toys, ''), null);
});

test('the receipt has the toys, total, payment and change, and no tax', () => {
  const sale = { code: 'ORD-1200', paid_at: '2026-12-13T10:05:00Z', total: 280, payment_method: 'cash', cash_given: 300 };
  const text = receiptText(sale, [{ name: 'Tea set', qty: 2, price: 100 }, { name: 'Red Car', qty: 1, price: 80 }]);
  assert.match(text, /ORD-1200/);
  assert.match(text, /2 x Tea set · K200/);
  assert.match(text, /Red Car · K80/);
  assert.match(text, /\*TOTAL PAID: K280\*/);
  assert.match(text, /\nPaid with Cash\n/);
  assert.match(text, /change K20/);
  assert.doesNotMatch(text, /tax|VAT/i);
  assert.equal(payLabel('mtn'), 'MTN Money');
  assert.equal(payLabel(null), 'Not recorded');
});

test('a toy that is not on the system goes in the cart as a new line', async () => {
  const { newToyLine, saleItems, cartTotal } = await import('../assets/js/till-lib.js');
  assert.deepEqual(newToyLine({ name: '  ', price: 50 }), { error: 'Type the name of the toy.' });
  assert.deepEqual(newToyLine({ name: 'Kite', price: 0 }), { error: 'Type the price.' });
  const { line } = newToyLine({ name: ' Big   kite ', price: '85', category: 'Outdoor & Sports', qty: 2, extra: 3 });
  assert.equal(line.toy.name, 'Big kite');
  assert.equal(line.qty, 2);
  assert.equal(cartTotal([line]), 170);
  const shelf = { toy: { id: 'abc', name: 'Car', price: 100, quantity: 2 }, qty: 1, price: 90 };
  assert.deepEqual(saleItems([shelf, line], false), [
    { toy_id: 'abc', qty: 1 },
    { qty: 2, new: { name: 'Big kite', price: 85, category: 'Outdoor & Sports', extra: 3 } },
  ]);
  assert.deepEqual(saleItems([shelf], true), [{ toy_id: 'abc', qty: 1, price: 90 }]);
});

test('a discount on the whole sale shows on the receipt', async () => {
  const { discountAmount, receiptMoney, receiptText } = await import('../assets/js/till-lib.js');
  assert.equal(discountAmount(300, 'pct', 10), 30);
  assert.equal(discountAmount(305, 'pct', 5), 15);
  assert.equal(discountAmount(300, 'k', 50), 50);
  assert.equal(discountAmount(300, 'k', 500), 300);
  assert.equal(discountAmount(300, 'pct', 150), 300);
  assert.equal(discountAmount(300, 'k', ''), 0);
  assert.equal(discountAmount(300, 'k', -5), 0);
  const items = [{ name: 'Tea set', qty: 1, price: 300 }];
  const sale = { code: 'ORD-1300', total: 270, discount: 30, payment_method: 'mtn' };
  assert.deepEqual(receiptMoney(sale, items).rows, [['Toys', 300], ['Discount', -30]]);
  const text = receiptText(sale, items);
  assert.match(text, /Discount: -K30/);
  assert.match(text, /\*TOTAL PAID: K270\*/);
  // A website order: delivery shows, and no payment line when none was recorded.
  const web = receiptMoney({ total: 350, delivery_fee: 50 }, items);
  assert.deepEqual(web.rows, [['Toys', 300], ['Delivery', 50]]);
  assert.equal(web.paid, '');
});

test('the WhatsApp receipt: date only, plain receipt number and toy codes, review links, shop details', async () => {
  const { receiptText, localPhone } = await import('../assets/js/till-lib.js');
  const sale = { code: 'ORD-1001', total: 100, payment_method: 'cash', cash_given: 100, paid_at: '2026-12-13T21:30:00Z', customer_name: 'Mary Banda' };
  const both = { google_review_url: 'https://g.page/r/x/review', facebook_review_url: 'https://www.facebook.com/x/reviews', whatsapp_number: '260762750240' };
  const text = receiptText(sale, [{ name: 'Ball', toy_code: 'AS-0007', price: 100, qty: 1 }], 'All Seazons Play', both);
  assert.match(text, /^\*ALL SEAZONS PLAY\*\n\*RECEIPT\*/);
  assert.match(text, /\nReceipt no: ORD-1001\n/); // plain, so WhatsApp search finds it
  assert.match(text, /\nDate: 13 Dec 2026\n/); // 23:30 in Lusaka is still the 13th
  assert.doesNotMatch(text, /\d{1,2}:\d{2}/); // no time
  assert.match(text, /\nCustomer: Mary Banda\n/);
  assert.match(text, /\n- Ball \(AS-0007\) · K100\n/);
  assert.match(text, /Thank you for shopping with us!_\n\n⭐ Please leave us a review:\nGoogle: https:\/\/allseazons\.shop\/g\nFacebook: https:\/\/allseazons\.shop\/f/);
  assert.match(text, /Facebook: https:\/\/allseazons\.shop\/f\n\n🌐 allseazons\.shop$/);
  // No emojis above the thank-you line, and no address or phone.
  const top = text.slice(0, text.indexOf('💖'));
  assert.doesNotMatch(top, /\p{Extended_Pictographic}/u);
  assert.doesNotMatch(text, /Lilai|0762/);
  // A walk-in sale: no customer line; no review links when none are set.
  const plain = receiptText({ ...sale, customer_name: 'Walk-in customer' }, [{ name: 'Ball', price: 100, qty: 1 }]);
  assert.doesNotMatch(plain, /Customer|review/);
  // An unpaid website order says TOTAL, not TOTAL PAID.
  assert.match(receiptText({ code: 'ORD-2', total: 50 }, [{ name: 'Kite', price: 50, qty: 1 }]), /\*TOTAL: K50\*/);
  assert.equal(localPhone('260762750240'), '0762 750 240');
  assert.equal(localPhone('0971234567'), '0971 234 567');
});
