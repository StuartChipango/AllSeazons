// Catalogs: pick toys (tick them on the Stock page, or filter to a type such
// as Learning Toys) and get a link that opens the shop on just those toys
// under a title, ready to send to customers, plus a catalog picture for
// WhatsApp status and Facebook. The link itself holds the list (see
// shopLink in lib.js), so nothing is saved and nothing needs setting up.
import { esc, kwacha, effectivePrice, shopLink, CATALOG_MAX, CONDITIONS } from '../lib.js';
import { imageUrl, friendlyError } from '../db.js';
import { $, $$, toast, openPanel, busy } from './ui.js';
import { loadBitmap, loadFrameFonts, drawLogo, canvasBlob } from '../frame.js';

const SHOP = new URL('../', location.href).href;
const IN_SHOP = ['available', 'reserved'];

// Ready-made titles for the catalogs the shop runs through the year.
const PRESETS = [
  { label: 'Back to school', title: 'Back to school: learning toys', note: 'Toys that teach, for the new school term. Tap a toy to order.' },
  { label: 'Christmas', title: 'Christmas gift ideas', note: 'Gifts they will love, at thrift prices. Tap a toy to order.' },
  { label: 'Summer', title: 'Summer fun', note: 'Toys for the holidays, indoors and out. Tap a toy to order.' },
  { label: 'Specials', title: 'This week\'s specials', note: 'Reduced while they last. Tap a toy to order.' },
];

function suggestTitle(toys) {
  const cats = new Set(toys.map((t) => t.category).filter(Boolean));
  if (cats.size === 1) {
    const [cat] = cats;
    return /learn|educat|book|puzzle/i.test(cat) ? `${cat} for the new school term` : cat;
  }
  return 'Our pick of toys';
}

export function openCatalog(list) {
  const all = list.filter((t) => IN_SHOP.includes(t.status));
  const left = list.length - all.length;
  if (!all.length) return toast('None of these toys is in the shop right now, so a catalog would be empty.', true);
  const toys = all.slice(0, CATALOG_MAX);
  const state = { title: suggestTitle(toys), note: '' };
  const link = () => shopLink(SHOP, { catalog: { codes: toys.map((t) => t.code), title: state.title, note: state.note } });
  const body = openPanel(`
    <h2>Catalog</h2>
    <p class="lead">${toys.length} ${toys.length === 1 ? 'toy' : 'toys'} in the shop. The link opens the shop on just these toys, under your title.</p>
    ${all.length > CATALOG_MAX ? `<p class="notice">A catalog holds up to ${CATALOG_MAX} toys, so it has the first ${CATALOG_MAX}. Tick toys to choose.</p>` : ''}
    ${left ? `<p class="notice">${left} ${left === 1 ? 'toy is' : 'toys are'} not in the shop (sold, hidden or waiting for review) and ${left === 1 ? 'was' : 'were'} left out.</p>` : ''}
    <div class="chips" style="flex-wrap:wrap;gap:6px;margin:8px 0">${PRESETS.map((p, i) => `<button type="button" class="btn ghost small" data-preset="${i}">${esc(p.label)}</button>`).join('')}</div>
    <label class="field"><span>Title</span><input type="text" id="catTitle" maxlength="60" value="${esc(state.title)}"></label>
    <label class="field"><span>A line for customers (optional)</span><input type="text" id="catNote" maxlength="160" placeholder="e.g. Toys that teach, for the new school term"></label>
    <div class="cat-thumbs" style="display:flex;gap:6px;overflow-x:auto;margin:10px 0">${toys.map((t) => `
      <img src="${esc(imageUrl(t.thumb_path || t.photo_path || t.image_path))}" alt="${esc(t.name)}" title="${esc(t.name)}" width="64" height="64" style="border-radius:10px;object-fit:cover;flex:none" loading="lazy">`).join('')}</div>
    <label class="field"><span>Link</span><input type="text" id="catLink" readonly></label>
    <div class="row-actions" style="flex-wrap:wrap">
      <button class="btn" id="catShare">Share link</button>
      <button class="btn ghost" id="catCopy">Copy link</button>
      <a class="btn ghost" id="catOpen" target="_blank" rel="noopener">Open in shop</a>
      <button class="btn ghost" id="catPicture">Catalog picture</button>
    </div>
    <p class="sub" style="margin-top:8px">The picture shows the first ${Math.min(toys.length, GRID)} toys with their prices, for WhatsApp status or Facebook. Post it with the link.</p>`, { wide: true });
  const refresh = () => {
    state.title = $('#catTitle', body).value.trim() || suggestTitle(toys);
    state.note = $('#catNote', body).value.trim();
    $('#catLink', body).value = link();
    $('#catOpen', body).href = link();
  };
  $('#catTitle', body).oninput = refresh;
  $('#catNote', body).oninput = refresh;
  $$('[data-preset]', body).forEach((b) => b.onclick = () => {
    const p = PRESETS[Number(b.dataset.preset)];
    $('#catTitle', body).value = p.title;
    $('#catNote', body).value = p.note;
    refresh();
  });
  refresh();
  $('#catShare', body).onclick = async () => {
    const url = link();
    const text = `${state.title} at All Seazons Play${state.note ? `. ${state.note}` : ''}`;
    if (navigator.share) {
      try { await navigator.share({ title: state.title, text, url }); } catch { /* closed the menu */ }
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`, '_blank', 'noopener');
    }
  };
  $('#catCopy', body).onclick = async () => {
    try {
      await navigator.clipboard.writeText(link());
      toast('Link copied');
    } catch {
      $('#catLink', body).select();
      toast('Press and hold the link to copy it');
    }
  };
  $('#catPicture', body).onclick = async (e) => {
    const button = e.currentTarget;
    busy(button, true, 'Making picture…');
    try {
      const shown = toys.slice(0, GRID);
      const images = await Promise.all(shown.map(async (t) => {
        const res = await fetch(imageUrl(t.photo_path || t.image_path));
        if (!res.ok) return null;
        return loadBitmap(await res.blob()).catch(() => null);
      }));
      const fonts = await loadFrameFonts();
      const canvas = await drawCatalog({ title: state.title, note: state.note, toys: shown, images, more: toys.length - shown.length, fonts });
      const blob = await canvasBlob(canvas, 0.93);
      const name = `catalog-${state.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'toys'}.jpg`;
      const file = new File([blob], name, { type: 'image/jpeg' });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: state.title, text: link() }); return; } catch { /* fall back to saving */ }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast('Catalog picture saved');
    } catch (err) {
      toast(friendlyError(err), true);
    } finally {
      busy(button, false);
    }
  };
}

// ---- The catalog picture: 1080 x 1350 (the 4:5 shape Facebook and
// WhatsApp show biggest), the logo and title on top, up to 9 toys with
// their prices, and where to order at the bottom.
export const GRID = 9;
const W = 1080;
const H = 1350;
const INK = '#1a1424';
const BLUE = '#7eb2ca';
const PINK = '#f2d3e3';
const CREAM = '#fff8ef';

function fitText(ctx, text, maxWidth, start, min, weight, family) {
  let size = start;
  for (; size > min; size -= 2) {
    ctx.font = `${weight} ${size}px "${family}", "Fredoka", "Trebuchet MS", sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) return { text, size };
  }
  ctx.font = `${weight} ${min}px "${family}", "Fredoka", "Trebuchet MS", sans-serif`;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return { text: t === text ? t : t.trimEnd() + '…', size: min };
}

function round(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// The photo cropped to a square from its middle, like the shop's cards.
function drawCover(ctx, img, x, y, s) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const side = Math.min(iw, ih);
  ctx.drawImage(img, (iw - side) / 2, (ih - side) / 2, side, side, x, y, s, s);
}

export async function drawCatalog({ title, note = '', toys, images = [], more = 0, fonts = { bold: 'Fredoka', thin: 'Fredoka' }, shopHost = 'allseazons.shop' }) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Background: cream with a pink-to-blue band at the top.
  ctx.fillStyle = CREAM;
  ctx.fillRect(0, 0, W, H);
  const band = ctx.createLinearGradient(0, 0, W, 0);
  band.addColorStop(0, PINK);
  band.addColorStop(1, BLUE);
  ctx.fillStyle = band;
  round(ctx, 24, 24, W - 48, 250, 44);
  ctx.fill();
  await drawLogo(ctx, 52, 44, 190, '#ffffff');

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK;
  const t = fitText(ctx, title, W - 320, 84, 44, 700, fonts.bold);
  ctx.font = `700 ${t.size}px "${fonts.bold}", "Fredoka", "Trebuchet MS", sans-serif`;
  ctx.fillText(t.text, W / 2 + 90, note ? 150 : 172);
  if (note) {
    const n = fitText(ctx, note, W - 140, 34, 22, 300, fonts.thin);
    ctx.font = `300 ${n.size}px "${fonts.thin}", "Fredoka", "Trebuchet MS", sans-serif`;
    ctx.fillText(n.text, W / 2, 238);
  }

  // Toys: 3 across, as many rows as needed (up to 3), centred.
  const n = Math.min(toys.length, GRID);
  const cols = n <= 4 ? 2 : 3;
  const rows = Math.ceil(n / cols);
  const gap = 22;
  const cellW = (W - 2 * 48 - (cols - 1) * gap) / cols;
  const pic = cellW - 20;
  const cellH = pic + 108;
  const areaTop = 300;
  const areaH = H - areaTop - 130;
  const scale = Math.min(1, areaH / (rows * cellH + (rows - 1) * gap));
  const cw = cellW * scale;
  const ch = cellH * scale;
  const ps = pic * scale;
  const top = areaTop + (areaH - (rows * ch + (rows - 1) * gap)) / 2;
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / cols);
    const inRow = Math.min(cols, n - r * cols);
    const left = (W - (inRow * cw + (inRow - 1) * gap)) / 2;
    const x = left + (i % cols) * (cw + gap);
    const y = top + r * (ch + gap);
    const toy = toys[i];
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    round(ctx, x, y, cw, ch, 26);
    ctx.fill();
    ctx.stroke();
    const px = x + (cw - ps) / 2;
    const py = y + (cw - ps) / 2;
    ctx.save();
    round(ctx, px, py, ps, ps, 18);
    ctx.clip();
    ctx.fillStyle = PINK;
    ctx.fillRect(px, py, ps, ps);
    if (images[i]) drawCover(ctx, images[i], px, py, ps);
    ctx.restore();
    // Price sticker on the photo.
    const price = kwacha(effectivePrice(toy));
    ctx.font = `700 ${Math.round(34 * scale)}px "${fonts.bold}", "Fredoka", "Trebuchet MS", sans-serif`;
    const pw = ctx.measureText(price).width + 30 * scale;
    const ph = 50 * scale;
    ctx.fillStyle = '#d50808';
    round(ctx, px + ps - pw - 10 * scale, py + ps - ph - 10 * scale, pw, ph, ph / 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(price, px + ps - pw / 2 - 10 * scale, py + ps - 10 * scale - ph * 0.28);
    // Name and condition under the photo.
    ctx.fillStyle = INK;
    const name = fitText(ctx, toy.name || 'Toy', cw - 24, Math.round(34 * scale), Math.round(22 * scale), 700, fonts.bold);
    ctx.font = `700 ${name.size}px "${fonts.bold}", "Fredoka", "Trebuchet MS", sans-serif`;
    ctx.fillText(name.text, x + cw / 2, py + ps + 46 * scale);
    ctx.font = `400 ${Math.round(24 * scale)}px "Fredoka", "Trebuchet MS", sans-serif`;
    ctx.fillStyle = '#5b5466';
    const sub = [CONDITIONS[toy.condition], toy.age_range ? `age ${toy.age_range}` : ''].filter(Boolean).join(' · ');
    ctx.fillText(sub, x + cw / 2, py + ps + 82 * scale);
  }

  // Footer: where to order.
  ctx.fillStyle = INK;
  round(ctx, 24, H - 112, W - 48, 88, 44);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = `700 40px "${fonts.bold}", "Fredoka", "Trebuchet MS", sans-serif`;
  const extra = more > 0 ? ` · ${more} more toys` : '';
  ctx.fillText(`Order at ${shopHost}${extra}`, W / 2, H - 54);
  return c;
}
