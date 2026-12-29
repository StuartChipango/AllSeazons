// Slow toys: every toy on the website for 30 days or more at full price,
// oldest first. For each one the owner chooses "Keep price" (it leaves the
// list for 30 days) or "Discount" (it goes to Promos with a suggested
// price). Nothing shows on the website until they confirm in Promos.
// A reminder comes every Monday with the Morning to-do alert
// (supabase/slow-toys.sql).
import { supabase, imageUrl, friendlyError } from '../db.js';
import { $, $$, toast, confirmBox, busy } from './ui.js';
import { slowReport, slowPageHtml, slowBarHtml, choiceCounts } from '../slow-lib.js';
import { newFilter, filterToys, filterBarHtml, wireFilterBar, filterCount } from './toy-filters.js';

const COLUMNS = 'id,code,name,category,audience,condition,price,sale_price,promo_id,status,quantity,thumb_path,photo_path,image_path,approved_at,restocked_at,created_at';
export const PICKS_KEY = 'as-slow-picks';

// Live toys, with "Keep the price" dates when the database has them.
export async function loadLiveToys(columns = COLUMNS) {
  const page = async (cols) => {
    const all = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from('toys').select(cols).eq('status', 'available')
        .order('id').range(from, from + 999);
      if (error) throw error;
      all.push(...data);
      if (data.length < 1000) break;
    }
    return all;
  };
  try { return await page(columns + ',slow_checked_at'); } catch { return page(columns); }
}

let root = null;
let report = null;
let choices = {};
let live = [];
// Type, price, boys/girls and used/new, the same as on Stock. The list
// keeps its own order (longest on the site first), so no sort here.
const sf = newFilter();

export async function show(main) {
  root = main;
  choices = {};
  live = await loadLiveToys();
  report = slowReport(filterToys(live, sf));
  render();
}
export function leave() { root = null; }

function render() {
  if (!root) return;
  root.innerHTML = slowPageHtml(report, imageUrl, choices);
  const bar = document.createElement('div');
  bar.className = 'toolbar';
  bar.id = 'slowFilters';
  bar.innerHTML = filterBarHtml(sf, live, { sort: false })
    + (filterCount(sf) ? `<span class="sub">Showing the slow toys that match these filters.</span>` : '');
  $('.page-head', root).after(bar);
  wireFilterBar(bar, sf, () => {
    report = slowReport(filterToys(live, sf));
    render();
  });
  root.onclick = click;
}

const rows = () => report.bands.flatMap((b) => b.rows);

function drawBar() {
  $('#slowBar', root).innerHTML = slowBarHtml(choices);
}

function click(e) {
  const c = e.target.closest('[data-choose]');
  if (c) {
    const id = c.dataset.id;
    choices[id] = choices[id] === c.dataset.choose ? undefined : c.dataset.choose;
    if (!choices[id]) delete choices[id];
    const row = c.closest('[data-row]');
    row.classList.toggle('is-keep', choices[id] === 'keep');
    row.classList.toggle('is-promo', choices[id] === 'promo');
    $$('[data-choose]', row).forEach((b) => b.setAttribute('aria-pressed', String(choices[id] === b.dataset.choose)));
    return drawBar();
  }
  const all = e.target.closest('[data-all]');
  if (all) {
    const band = report.bands.find((b) => String(b.from) === all.dataset.band);
    for (const r of band.rows) if (all.dataset.all === 'keep' || r.newPrice != null) choices[r.toy.id] = all.dataset.all;
    return render();
  }
  if (e.target.closest('#slowClear')) { choices = {}; return render(); }
  const save = e.target.closest('#slowSave');
  if (save) return saveChoices(save);
}

async function saveChoices(btn) {
  const n = choiceCounts(choices);
  const msg = [
    n.keep && `${n.keep} toy${n.keep === 1 ? ' keeps its' : 's keep their'} price and leave${n.keep === 1 ? 's' : ''} this list for 30 days.`,
    n.promo && `${n.promo} toy${n.promo === 1 ? ' goes' : 's go'} to Promos with the suggested price. You check the prices and confirm there.`,
    'Nothing changes on the website yet.',
  ].filter(Boolean).join(' ');
  if (!await confirmBox(msg, { ok: 'Save my choices' })) return;
  busy(btn, true, 'Saving…');
  const keep = Object.keys(choices).filter((id) => choices[id] === 'keep');
  if (keep.length) {
    const { error } = await supabase.rpc('slow_keep', { p_ids: keep });
    if (error) { busy(btn, false); return toast(friendlyError(error), true); }
  }
  const picks = Object.fromEntries(rows().filter((r) => choices[r.toy.id] === 'promo' && r.newPrice != null).map((r) => [r.toy.id, r.newPrice]));
  if (Object.keys(picks).length) {
    try { sessionStorage.setItem(PICKS_KEY, JSON.stringify(picks)); } catch { /* private mode */ }
    location.hash = '#promo?slow';
    return;
  }
  toast(`${keep.length} toy${keep.length === 1 ? '' : 's'} kept at full price.`);
  await show(root);
}
