// The same toy filters on every staff page that lists toys with prices
// (Promos "Add toys", Slow toys): type, price (ranges, one price, or from
// and to), boys/girls/neutral, used/new, and the order. Works like the
// Stock page's filters, with the same price ranges (lib.js).
import { esc, kwacha, AUDIENCES, CONDITIONS, priceRange, inPriceRange, stockPriceOptions, sortByPrice } from '../lib.js';
import { shared } from './app.js';

export const newFilter = (extra = {}) => ({ category: '', price: '', min: '', max: '', audience: '', condition: '', sort: 'new', ...extra });
export const pickedRange = (f) => priceRange(f.price, f);
export const filterCount = (f) => ['category', 'price', 'audience', 'condition'].filter((k) => f[k]).length;

// The toys that pass the filters (price as the parent pays it), in the
// chosen order. anyPrice leaves the price filter out (for the menu counts).
export function filterToys(list, f, { anyPrice = false } = {}) {
  const range = anyPrice ? null : pickedRange(f);
  const out = list.filter((t) => (!f.category || t.category === f.category)
    && (!f.audience || t.audience === f.audience)
    && (!f.condition || t.condition === f.condition)
    && inPriceRange(t, range));
  return sortByPrice(out, f.sort);
}

function priceOptions(f, pool) {
  const { ranges, prices } = stockPriceOptions(filterToys(pool, f, { anyPrice: true }));
  const opt = (o) => `<option value="${o.value}" ${f.price === o.value ? 'selected' : ''}>${esc(o.label)} (${o.count})</option>`;
  const lost = f.price.startsWith('p:') && !prices.some((o) => o.value === f.price)
    ? opt({ value: f.price, label: kwacha(f.price.slice(2)), count: 0 }) : '';
  return `<option value="">Any price</option>
    <optgroup label="Price range">${ranges.map(opt).join('')}</optgroup>
    <optgroup label="One price">${lost}${prices.map(opt).join('')}</optgroup>
    <option value="custom" ${f.price === 'custom' ? 'selected' : ''}>Choose from and to…</option>`;
}

// The selects, ready to go inside a .toolbar. pool: the toys the counts in
// the price menu are worked out from.
export function filterBarHtml(f, pool, { sort = true } = {}) {
  return `
      <select data-tf="category" aria-label="Type"><option value="">All types</option>${shared.categories.map((c) => `<option ${f.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <select data-tf="price" aria-label="Price">${priceOptions(f, pool)}</select>
      <span class="price-custom" data-tf-custom ${f.price === 'custom' ? '' : 'hidden'}>
        <label>From K<input type="number" inputmode="numeric" min="0" data-tf="min" value="${esc(f.min)}" placeholder="0"></label>
        <label>to K<input type="number" inputmode="numeric" min="0" data-tf="max" value="${esc(f.max)}" placeholder="any"></label>
      </span>
      <select data-tf="audience" aria-label="Boys, girls or neutral"><option value="">Boys, girls, neutral</option>${Object.entries(AUDIENCES).map(([v, a]) => `<option value="${v}" ${f.audience === v ? 'selected' : ''}>${a.label}</option>`).join('')}</select>
      <select data-tf="condition" aria-label="Used or new"><option value="">Used and new</option>${Object.entries(CONDITIONS).map(([v, l]) => `<option value="${v}" ${f.condition === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${sort ? `<select data-tf="sort" aria-label="Order">
        <option value="new" ${f.sort === 'new' ? 'selected' : ''}>Newest first</option>
        <option value="low" ${f.sort === 'low' ? 'selected' : ''}>Cheapest first</option>
        <option value="high" ${f.sort === 'high' ? 'selected' : ''}>Priciest first</option>
      </select>` : ''}
      <button type="button" class="linkish tf-clear" data-tf-clear ${filterCount(f) ? '' : 'hidden'}>Clear filters</button>`;
}

// Redraws the price menu's counts after another filter changes.
export function refreshPriceMenu(box, f, pool) {
  const sel = box.querySelector('[data-tf=price]');
  if (sel) sel.innerHTML = priceOptions(f, pool);
}

// onChange(f) runs after any change. From and to run when the box is left
// or Enter is pressed, not on every key.
export function wireFilterBar(box, f, onChange) {
  const clear = box.querySelector('[data-tf-clear]');
  const changed = () => { if (clear) clear.hidden = !filterCount(f); onChange(f); };
  box.querySelectorAll('select[data-tf]').forEach((s) => s.onchange = () => {
    f[s.dataset.tf] = s.value;
    if (s.dataset.tf === 'price') {
      const custom = box.querySelector('[data-tf-custom]');
      custom.hidden = f.price !== 'custom';
      if (f.price === 'custom') custom.querySelector('input').focus();
    }
    changed();
  });
  box.querySelectorAll('input[data-tf]').forEach((i) => i.onchange = () => { f[i.dataset.tf] = i.value; changed(); });
  if (clear) clear.onclick = () => { Object.assign(f, newFilter({ sort: f.sort })); onChange(f, { redraw: true }); };
}
