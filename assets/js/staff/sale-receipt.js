// Receipts for every sale: a till sale, or a website or WhatsApp order.
// The same receipt can be printed, sent as a picture (JPEG) to the
// customer's WhatsApp, sent as a WhatsApp message, or saved as a picture.
// (receipt.js is something else: staff handing in receipts for the Books.)
import { esc, kwacha, waLink, waChatLink } from '../lib.js';
import { receiptMoney, receiptWhen, receiptText, receiptCaption } from '../till-lib.js';
import { shared } from './app.js';
import { $, openPanel, toast } from './ui.js';

const LOGO = new URL('../../img/logo.png', import.meta.url).href;
export const shopName = () => shared.settings?.shop_name || 'All Seazons Play';
const caption = (sale) => receiptCaption(sale, shopName(), shared.settings || {});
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

// ------------------------------------------------------------------ picture
const loadImg = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });

// Break text into lines that fit the width.
function wrap(ctx, text, width) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > width && line) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

// The receipt as a JPEG picture (a Blob), drawn on white like a till slip.
export async function receiptJpeg(sale, items) {
  const m = receiptMoney(sale, items);
  try { await Promise.all(['500 24px Fredoka', '600 28px Fredoka', '700 40px Fredoka'].map((f) => document.fonts.load(f))); } catch { /* the plain font will do */ }
  const font = (w, px) => `${w} ${px}px Fredoka, "Segoe UI", Roboto, Arial, sans-serif`;
  const W = 720; const PAD = 48; const inner = W - PAD * 2;
  const logo = await loadImg(LOGO);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  // Drawn twice: once to measure the height, then for real.
  const draw = (paint) => {
    let y = PAD;
    const text = (s, px, w, color = '#1d1d1f') => {
      ctx.font = font(w, px);
      for (const ln of wrap(ctx, s, inner)) {
        y += px * 1.3;
        if (paint) { ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.fillText(ln, W / 2, y); }
      }
    };
    const row = (left, right, px, w, color = '#1d1d1f', sub = '') => {
      ctx.font = font(w, px);
      const rw = ctx.measureText(right).width;
      wrap(ctx, left, inner - rw - 24).forEach((ln, i) => {
        y += px * 1.35;
        if (!paint) return;
        ctx.fillStyle = color; ctx.textAlign = 'left'; ctx.fillText(ln, PAD, y);
        if (i === 0) { ctx.textAlign = 'right'; ctx.fillText(right, W - PAD, y); }
      });
      if (sub) { ctx.font = font(500, 20); y += 26; if (paint) { ctx.fillStyle = '#86868b'; ctx.textAlign = 'left'; ctx.fillText(sub, PAD, y); } }
    };
    const rule = (gap = 18) => {
      y += gap;
      if (paint) { ctx.strokeStyle = '#c7c7cc'; ctx.setLineDash([6, 6]); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke(); ctx.setLineDash([]); }
      y += 4;
    };
    if (logo) {
      const lw = 220; const lh = Math.round((lw * (logo.naturalHeight || 63)) / (logo.naturalWidth || 120));
      if (paint) ctx.drawImage(logo, (W - lw) / 2, y, lw, lh);
      y += lh + 6;
    }
    text(shopName(), 34, 700);
    text(`Receipt ${sale.code}`, 24, 500, '#515154');
    text(receiptWhen(sale), 24, 500, '#515154');
    if (named(sale)) text(named(sale), 24, 500, '#515154');
    rule(22);
    for (const it of items) row(`${it.qty > 1 ? `${it.qty} × ` : ''}${it.name}`, kwacha(it.price * it.qty), 26, 500, '#1d1d1f', it.toy_code || '');
    rule();
    for (const [label, n] of m.rows) row(label, signed(n), 26, 500, n < 0 ? '#1f7a3a' : '#1d1d1f');
    row('Total', kwacha(m.total), 40, 700);
    if (m.paid) text(m.paid, 24, 500, '#515154');
    if (m.change) text(m.change, 24, 500, '#515154');
    rule(22);
    text('Thank you for shopping with us!', 28, 600);
    return y + PAD;
  };
  canvas.width = W; canvas.height = 10;
  const H = Math.ceil(draw(false));
  canvas.width = W; canvas.height = H;
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
  draw(true);
  return new Promise((ok) => canvas.toBlob((b) => ok(b), 'image/jpeg', 0.92));
}

function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ------------------------------------------------------------------ the panel
// Shown after a sale, after an order is marked paid, and from any Receipt button.
// opts: { title, lead (html), phone, done (button label), onClose }
export function receiptPanel(sale, items, opts = {}) {
  const body = openPanel(`
    <h2>${esc(opts.title || `Receipt ${sale.code}`)}</h2>
    ${opts.lead || ''}
    ${receiptHtml(sale, items)}
    <label class="field" style="margin-top:14px"><span>Customer's WhatsApp number</span>
      <input type="tel" inputmode="tel" id="rcPhone" value="${esc(opts.phone || sale.phone || '')}" placeholder="e.g. 097 123 4567" autocomplete="off"></label>
    <button type="button" class="btn wa block" id="rcText">Send receipt on WhatsApp</button>
    <p class="sub" style="margin:6px 0 0">Opens this customer's WhatsApp chat (WhatsApp Business if the phone has it) with the receipt typed in. Tap Send there.</p>
    <div class="row-actions" style="margin-top:10px">
      <button type="button" class="btn ghost" id="rcPic">Send picture instead</button>
      <button type="button" class="btn ghost" id="rcPrint">Print</button>
      <button type="button" class="btn ghost" id="rcSave">Save picture</button>
    </div>
    <p class="sub" id="rcHint" role="status"></p>
    <button type="button" class="btn go block" style="margin-top:14px" data-close-panel>${esc(opts.done || 'Done')}</button>`);
  const phone = () => $('#rcPhone', body).value.trim();
  const name = `receipt-${sale.code}.jpg`;
  let jpeg = null;
  const picture = async () => (jpeg ||= await receiptJpeg(sale, items));
  picture(); // ready before the tap, so sharing opens straight away
  $('#rcPrint', body).onclick = () => printReceipt(receiptHtml(sale, items));
  $('#rcSave', body).onclick = async () => { saveBlob(await picture(), name); toast('Receipt picture saved'); };
  $('#rcText', body).onclick = () => {
    if (!phone()) { $('#rcPhone', body).focus(); return toast('Type their WhatsApp number first', true); }
    const text = receiptText(sale, items, shopName(), shared.settings || {});
    const android = /Android/i.test(navigator.userAgent);
    const link = waChatLink(phone(), text, { android });
    if (android) location.href = link; // straight into WhatsApp, no app picker
    else window.open(link, '_blank', 'noopener');
  };
  $('#rcPic', body).onclick = async () => {
    const file = new File([await picture()], name, { type: 'image/jpeg' });
    if (navigator.canShare?.({ files: [file] })) {
      // A phone or tablet: the share sheet opens; pick WhatsApp, then the customer.
      try { await navigator.share({ files: [file], title: `Receipt ${sale.code}`, text: caption(sale) }); } catch (e) { if (e?.name !== 'AbortError') toast('Could not share the picture', true); }
      return;
    }
    // A computer: save the picture and open their chat to attach it.
    saveBlob(file, name);
    $('#rcHint', body).textContent = phone()
      ? 'The picture is saved. Attach it in the WhatsApp chat that just opened.'
      : 'The picture is saved. Type their number above to open their WhatsApp chat.';
    if (phone()) window.open(waLink(phone(), caption(sale)), '_blank', 'noopener');
  };
  if (opts.onClose) body.closest('dialog').addEventListener('close', opts.onClose);
  return body;
}
