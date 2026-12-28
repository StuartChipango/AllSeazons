// Builds a small page for every toy on sale, at /t/<code>/, so a toy link
// shared on WhatsApp or Facebook shows that toy's picture, name and price.
// The page sends people on to the toy in the shop (/#<code>).
//
// Also writes sitemap.xml so Google can find the shop and every toy, and
// assets/data/first.json: the first screen of toys, so a phone shows toys
// before the whole catalogue has loaded (see loadFirst in assets/js/shop.js).
// It also keeps the "from K.." price in index.html at the real lowest price.
//
// Run by .github/workflows/toy-pages.yml every 30 minutes. To run by hand:
//   node tools/toy_pages.mjs
// It reads the database address and public key from assets/js/config.js.

import { readFile, writeFile, mkdir, readdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { esc, kwacha, effectivePrice, toyPromo, CONDITIONS } from '../assets/js/lib.js';

export const SITE = 'https://allseazons.shop';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COLUMNS = 'code,name,brand,condition,age_range,description,price,sale_price,status,image_path,photo_path,approved_at';
// The same columns, in the same order, as the shop's own list (TOY_COLUMNS in
// assets/js/shop.js), so the first screen and the live list draw the same cards.
export const SHOP_COLUMNS = 'id,code,name,audience,condition,category,age_range,brand,description,price,sale_price,is_special,is_featured,quantity,status,image_path,photo_path,thumb_path,media,created_at,approved_at,sold_at,restocked_at,promo_id,promo_face';
// Toys on the first screen: one "page" of the shop's grid.
export const FIRST_COUNT = 24;

// Only letters, digits and dashes, so a code can never step outside /t/.
export const safeCode = (code) => (/^[A-Za-z0-9-]{1,40}$/.test(String(code ?? '')) ? String(code) : null);

const ageWords = (a) => (a === '9+' ? '9 and up' : String(a || '').replace('-', ' to '));

export function storageUrl(supabaseUrl, objectPath) {
  if (!objectPath) return `${SITE}/assets/img/og.png`;
  const clean = String(objectPath).split('/').map(encodeURIComponent).join('/');
  return `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/public/toys/${clean}`;
}

export function toyTitle(toy) {
  const price = effectivePrice(toy);
  return `${toy.name} · ${kwacha(price)}`;
}

export function toyDescription(toy) {
  const bits = [CONDITIONS[toy.condition] || 'Used'];
  if (toy.age_range) bits.push(`age ${ageWords(toy.age_range)}`);
  if (toy.brand) bits.push(toy.brand);
  const was = toy.sale_price !== null && toy.sale_price !== undefined && toy.sale_price < toy.price ? ` (was ${kwacha(toy.price)})` : '';
  // A toy on a promo (such as the Christmas Promo) says so first.
  const promo = toy.promo_label ? `${toy.promo_label}: ` : '';
  return `${promo}${bits.join(', ')}${was}. Tap to see it at All Seazons Play and order on WhatsApp. Pickup or delivery in Lusaka, courier across Zambia.`;
}

export function toyPage(toy, supabaseUrl) {
  const code = safeCode(toy.code);
  if (!code) return null;
  const url = `${SITE}/t/${code}/`;
  const shop = `${SITE}/#${code}`;
  // image_path is the branded, framed picture made for social media.
  const image = storageUrl(supabaseUrl, toy.image_path || toy.photo_path);
  const title = toyTitle(toy);
  const description = toyDescription(toy);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} · All Seazons Play</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${esc(url)}">
  <meta property="og:type" content="product">
  <meta property="og:site_name" content="All Seazons Play">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:image" content="${esc(image)}">
  <meta property="og:image:alt" content="${esc(toy.name)}">
  <meta property="product:price:amount" content="${esc(effectivePrice(toy))}">
  <meta property="product:price:currency" content="ZMW">
  <meta name="twitter:card" content="summary_large_image">
  <meta http-equiv="refresh" content="0; url=${esc(shop)}">
  <link rel="icon" href="/assets/img/icon.svg" type="image/svg+xml">
  <script>location.replace(${JSON.stringify(`/#${code}`)});</script>
</head>
<body style="font-family:system-ui,sans-serif;text-align:center;padding:40px 16px">
  <p><img src="${esc(image)}" alt="${esc(toy.name)}" style="max-width:320px;width:100%;border-radius:16px"></p>
  <h1 style="font-size:22px">${esc(title)}</h1>
  <p>${esc(description)}</p>
  <p><a href="${esc(shop)}">See this toy in the shop</a></p>
</body>
</html>
`;
}

export function sitemap(toys) {
  const rows = [`  <url><loc>${SITE}/</loc><changefreq>daily</changefreq></url>`];
  for (const t of toys) {
    const code = safeCode(t.code);
    if (!code) continue;
    const day = t.approved_at ? `<lastmod>${String(t.approved_at).slice(0, 10)}</lastmod>` : '';
    rows.push(`  <url><loc>${SITE}/t/${code}/</loc>${day}</url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</urlset>\n`;
}

async function readConfig() {
  const text = await readFile(path.join(ROOT, 'assets/js/config.js'), 'utf8');
  const pick = (name) => text.match(new RegExp(`${name}\\s*=\\s*'([^']+)'`))?.[1];
  return { url: pick('SUPABASE_URL'), key: pick('SUPABASE_ANON_KEY') };
}

// The shop's own order: newest approved first, pinned toys on top, toys on
// hold after the ones you can buy (as sorted() in assets/js/shop.js).
export function shopOrder(toys) {
  const list = [...toys].sort((a, b) => String(b.approved_at || '').localeCompare(String(a.approved_at || '')) || 0);
  list.sort((a, b) => Boolean(b.is_featured) - Boolean(a.is_featured));
  list.sort((a, b) => (a.status === 'reserved') - (b.status === 'reserved'));
  return list;
}

// The lowest price a parent can pay today (sale prices count).
export function lowestPrice(toys) {
  const prices = toys.filter((t) => t.status === 'available').map(effectivePrice).filter((p) => p > 0);
  return prices.length ? Math.min(...prices) : null;
}

export function firstScreen({ toys, categories = [], promos = [], settings = {}, sold = 0 }) {
  const cats = {};
  for (const t of toys) if (t.category) cats[t.category] = (cats[t.category] || 0) + 1;
  return {
    count: toys.length,
    lowest: lowestPrice(toys),
    sold,
    cats,
    categories,
    promos: promos.map(({ id, label, theme, active }) => ({ id, label, theme, active })),
    whatsapp_number: settings.whatsapp_number || '',
    announcement: settings.announcement || '',
    // promo_label is only for the toy pages; the shop works it out itself.
    toys: shopOrder(toys).slice(0, FIRST_COUNT).map(({ promo_label: _, ...t }) => t),
  };
}

// "from K30" in the page's description and first screen -> the real lowest price.
export function withFromPrice(html, lowest) {
  if (!lowest) return html;
  return html.replace(/from K\d+/g, `from K${lowest}`);
}

async function fetchJson({ url, key }, pathAndQuery) {
  const res = await fetch(`${url}/rest/v1/${pathAndQuery}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  return res.ok ? res.json() : null;
}

async function soldCount({ url, key }) {
  const res = await fetch(`${url}/rest/v1/toys?select=id&status=eq.sold&image_path=not.is.null`, {
    method: 'HEAD', headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: 'count=exact', Range: '0-0' },
  });
  return Number(res.headers.get('content-range')?.split('/')[1]) || 0;
}

async function fetchToys({ url, key }, columns = SHOP_COLUMNS) {
  const q = `select=${columns}&status=in.(available,reserved)&order=approved_at.desc.nullslast&limit=2000`;
  const res = await fetch(`${url}/rest/v1/toys?${q}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  // Before the promos update is in the database there is no promo_id yet.
  if (res.status === 400 && columns === SHOP_COLUMNS) return fetchToys({ url, key }, `${COLUMNS},promo_id`);
  if (res.status === 400 && columns !== COLUMNS) return fetchToys({ url, key }, COLUMNS);
  if (!res.ok) throw new Error(`Could not read toys: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

// Promos running now; none when the promos table is not there yet.
async function fetchPromos({ url, key }) {
  const res = await fetch(`${url}/rest/v1/promos?select=id,label,theme,active&active=eq.true`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  return res.ok ? res.json() : [];
}

export async function main() {
  const cfg = await readConfig();
  if (!cfg.url || !cfg.key || cfg.url.includes('YOUR-PROJECT-ID')) throw new Error('assets/js/config.js has no database address');
  const [toys, promos] = await Promise.all([fetchToys(cfg), fetchPromos(cfg)]);
  for (const toy of toys) toy.promo_label = toyPromo(toy, promos)?.label || null;
  const dir = path.join(ROOT, 't');
  await mkdir(dir, { recursive: true });
  const keep = new Set();
  for (const toy of toys) {
    const html = toyPage(toy, cfg.url);
    if (!html) continue;
    keep.add(toy.code);
    await mkdir(path.join(dir, toy.code), { recursive: true });
    await writeFile(path.join(dir, toy.code, 'index.html'), html);
  }
  // Toys no longer on sale lose their page; 404.html still sends old links to the shop.
  for (const name of await readdir(dir)) if (!keep.has(name)) await rm(path.join(dir, name), { recursive: true, force: true });
  await writeFile(path.join(ROOT, 'sitemap.xml'), sitemap(toys.filter((t) => keep.has(t.code))));
  // The first screen needs the shop's own columns; an older database skips it.
  if (toys.length && 'thumb_path' in toys[0]) {
    const [settings, cats, sold] = await Promise.all([
      fetchJson(cfg, 'settings?select=whatsapp_number,announcement&id=eq.1'),
      fetchJson(cfg, 'categories?select=name&order=sort'),
      soldCount(cfg),
    ]);
    const first = firstScreen({ toys, promos, sold, settings: settings?.[0] || {}, categories: (cats || []).map((c) => c.name) });
    await mkdir(path.join(ROOT, 'assets/data'), { recursive: true });
    await writeFile(path.join(ROOT, 'assets/data/first.json'), JSON.stringify(first));
    const index = path.join(ROOT, 'index.html');
    const html = await readFile(index, 'utf8');
    const next = withFromPrice(html, first.lowest);
    if (next !== html) await writeFile(index, next);
    console.log(`Wrote first.json (${first.toys.length} toys, from K${first.lowest})`);
  }
  console.log(`Wrote ${keep.size} toy pages and sitemap.xml`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
