// Receipts for every sale: a till sale, or a website or WhatsApp order.
// The same receipt can be printed, or sent as a WhatsApp text message
// (text, not a picture, so receipts and toys can be searched in the chat).
// (receipt.js is something else: staff handing in receipts for the Books.)
import { esc, kwacha, waChatLink } from '../lib.js';
import { receiptMoney, receiptWhen, receiptText } from '../till-lib.js';
import { shared } from './app.js';
import { supabase } from '../db.js';
import { $, openPanel, toast } from './ui.js';

const LOGO = new URL('../../img/logo.png', import.meta.url).href;
export const shopName = () => shared.settings?.shop_name || 'All Seazons Play';
const named = (sale) => (sale.customer_name && sale.customer_name !== 'Walk-in customer' ? sale.customer_name : '');
const signed = (n) => `${n < 0 ? '−' : ''}${kwacha(Math.abs(n))}`;

// ------------------------------------------------------------------ on paper
export function receiptHtml(sale, items) {
  const m = receiptMoney(sale, items);
  return `
    <div class="receipt">
      <img src="${LOGO}" alt="" width="120" height="63">
      <p class="rc-shop">${esc(shopName())}</p>
      <p class="rc-meta">Receipt ${esc(sale.code)}<br>${esc(receiptWhen(sale))}${named(sale) ? `<br>${esc(named(sale))}` : ''}</p>
      <table>${items.map((it) => `<tr><td>${it.qty > 1 ? `${it.qty} × ` : ''}${esc(it.name)}<small>${esc(it.toy_code || '')}</small></td><td>${kwacha(it.price * it.qty)}</td></tr>`).join('')}</table>
      ${m.rows.map(([label, n]) => `<p class="rc-row${n < 0 ? ' off' : ''}"><span>${esc(label)}</span><span>${signed(n)}</span></p>`).join('')}
      <p class="rc-total"><span>Total</span><b>${kwacha(m.total)}</b></p>
      ${m.paid || m.change ? `<p class="rc-meta">${esc(m.paid)}${m.paid && m.change ? '<br>' : ''}${esc(m.change)}</p>` : ''}
      <p class="rc-thanks">Thank you for shopping with us!</p>
    </div>`;
}

export function printReceipt(html) {
  let area = document.getElementById('printArea');
  if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.append(area); }
  area.innerHTML = html;
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); area.innerHTML = ''; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  // Wait for the logo before printing.
  const img = area.querySelector('img');
  const go = () => setTimeout(() => window.print(), 50);
  if (img && !img.complete) { img.onload = go; img.onerror = go; } else go();
}

// ------------------------------------------------------------------ WhatsApp
// Opens the customer's own WhatsApp chat with the receipt typed in
// (WhatsApp Business first on Android, no app picker). Returns false when
// the phone blocked it, so the panel's button is there to tap instead.
export function sendReceipt(phone, sale, items) {
  const text = receiptText(sale, items, shopName(), shared.settings || {});
  const android = /Android/i.test(navigator.userAgent);
  const link = waChatLink(phone, text, { android });
  if (android) { location.href = link; return true; }
  return !!window.open(link, '_blank', 'noopener');
}

// ------------------------------------------------------------------ the panel
// Shown after a sale, after an order is marked paid, and from any Receipt button.
// opts: { title, lead (html), phone, done (button label), onClose, send, keepPhone }
// keepPhone: a number typed here is saved on a shop sale that has none.
// send: true opens WhatsApp straight away when there is a number.
export function receiptPanel(sale, items, opts = {}) {
  const body = openPanel(`
    <h2>${esc(opts.title || `Receipt ${sale.code}`)}</h2>
    ${opts.lead || ''}
    ${receiptHtml(sale, items)}
    <label class="field" style="margin-top:14px"><span>Customer's WhatsApp number</span>
      <input type="tel" inputmode="tel" id="rcPhone" value="${esc(opts.phone || sale.phone || '')}" placeholder="e.g. 097 123 4567" autocomplete="off"></label>
    <button type="button" class="btn wa block" id="rcText">Send receipt on WhatsApp</button>
    <p class="sub" id="rcHint" role="status" style="margin:6px 0 0">Opens this customer's WhatsApp chat (WhatsApp Business if the phone has it) with the receipt typed in. Tap Send there.</p>
    <div class="row-actions" style="margin-top:10px">
      <button type="button" class="btn ghost" id="rcPrint">Print</button>
    </div>
    <button type="button" class="btn go block" style="margin-top:14px" data-close-panel>${esc(opts.done || 'Done')}</button>`);
  const phone = () => $('#rcPhone', body).value.trim();
  // A shop sale made without a number: a number typed here is kept on the
  // sale too (once), so the customer list grows.
  let kept = false;
  const keep = () => {
    const v = phone();
    if (kept || !opts.keepPhone || sale.phone || sale.channel !== 'shop' || v.replace(/\D/g, '').length < 9) return;
    kept = true;
    supabase.rpc('sale_add_phone', { p_order: sale.id, p_phone: v }).then(({ error }) => { if (error) kept = false; });
  };
  $('#rcPrint', body).onclick = () => printReceipt(receiptHtml(sale, items));
  $('#rcText', body).onclick = () => {
    if (!phone()) { $('#rcPhone', body).focus(); return toast('Type their WhatsApp number first', true); }
    keep();
    sendReceipt(phone(), sale, items);
  };
  if (opts.send && phone()) {
    const opened = sendReceipt(phone(), sale, items);
    $('#rcHint', body).textContent = opened
      ? 'WhatsApp opened with the receipt. If it did not, tap the green button.'
      : 'Tap the green button to send the receipt on WhatsApp.';
  }
  body.closest('dialog').addEventListener('close', keep);
  if (opts.onClose) body.closest('dialog').addEventListener('close', opts.onClose);
  return body;
}
