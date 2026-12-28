// Slow toys: every toy on the website for 30 days or more, oldest first,
// with a suggested "Last chance" promo. Nothing changes here: the owner
// starts the promo in Promos (#promo?slow), where the slow toys are
// already filtered. Look at it each Monday; the list updates itself.
import { supabase, imageUrl } from '../db.js';
import { slowReport, slowPageHtml } from '../slow-lib.js';

const COLUMNS = 'id,code,name,category,price,sale_price,promo_id,status,quantity,thumb_path,photo_path,image_path,approved_at,restocked_at,created_at';

export async function loadLiveToys(columns = COLUMNS) {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('toys').select(columns).eq('status', 'available')
      .order('id').range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) break;
  }
  return all;
}

let root = null;
export async function show(main) {
  root = main;
  const r = slowReport(await loadLiveToys());
  if (!root) return;
  root.innerHTML = slowPageHtml(r, imageUrl);
}
export function leave() { root = null; }
