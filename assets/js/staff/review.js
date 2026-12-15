import { esc, kwacha, AGES } from '../lib.js';
import { supabase, imageUrl, friendlyError } from '../db.js';
import { shared, refreshBadges } from './app.js';
import { $, $$, toast, seg, confirmBox, busy } from './ui.js';
import { reframe, refit, replacePhoto, deleteToyFiles, relabel, flipToy } from './photos.js';
import { autoTopLine } from '../frame.js';
import { mediaHtml, wireMedia } from './media.js';
import { openAdjust } from './adjust.js';
import * as dupes from './dupes.js';

let root = null;
let toys = [];

export async function show(main) {
  root = main;
  const { data, error } = await supabase.from('toys').select('*').eq('status', 'review').order('created_at');
  if (error) throw error;
  // Uploads that stopped half way (app closed or the phone lost signal while
  // the photo was going up) go last, so real toys come first.
  toys = data.sort((a, b) => halfMade(a) - halfMade(b));
  render();
  redrawChecked();
  // Possible duplicates among toys that already have a picture fingerprint.
  dupes.check(false);
}

// Claude checks toys waiting here and fixes their details straight in the
// database (ai_labels.claude_check keeps what it changed). The branded picture
// is drawn in the browser, so a toy whose name, top line or group changed is
// redrawn here once, the first time the page is opened after the check.
async function redrawChecked() {
  for (const t of toys.filter((x) => (x.ai_labels?.claude_check?.redraw || x.ai_labels?.refit) && x.raw_path)) {
    if (!root) return;
    const el = root.querySelector(`.rcard[data-id="${t.id}"]`);
    el?.querySelector('.pic')?.insertAdjacentHTML('beforeend', '<div class="working">Redrawing…</div>');
    try {
      const { refit: again, ...labels } = t.ai_labels;
      if (labels.claude_check) labels.claude_check = { ...labels.claude_check, redraw: false };
      // refit: the automatic fit was improved, so the website photo is redone too.
      Object.assign(t, await (again ? refit(t, { ai_labels: labels }) : reframe(t, { ai_labels: labels })));
    } catch (e) {
      toast(`${t.name}: ${friendlyError(e)}`, true);
    }
    if (el && root?.contains(el)) {
      el.outerHTML = card(t);
      wire();
    }
  }
}

// What Claude changed, e.g. "Name was Blue Toy Truck. Price was K30."
function checkNote(t) {
  const c = t.ai_labels?.claude_check;
  if (!c) return '';
  const was = (c.changes || []).map((x) => `${esc(x.label)} was ${esc(String(x.was ?? '—'))}`).join('. ');
  return `<div class="checked"><b>Checked by Claude.</b> ${was ? `${was}.` : 'Nothing needed changing.'}${c.note ? ` <span class="flag">${esc(c.note)}</span>` : ''}</div>`;
}

export function leave() { root = null; dupes.leave(); }

const halfMade = (t) => (t.name === 'New toy' && !t.raw_path && !t.image_path ? 1 : 0);

function card(t) {
  const ai = t.ai_labels || {};
  const flag = halfMade(t) ? 'This upload did not finish, so it has no photo. Add a photo or delete it.'
    : ai.error ? `AI could not name this one (${esc(ai.error)}). Please type the name.`
    : t.needs_attention ? `Not sure about this one. Please check the name.${ai.alternatives?.length ? ` It might also be: ${esc(ai.alternatives.join(', '))}.` : ''}`
    : ai.blurry ? 'This photo looks blurry. Retake it if you can: hold the phone still and tap the toy to focus.' : '';
  return `
    <article class="rcard ${t.needs_attention ? 'attn' : ''}" data-id="${t.id}">
      <div class="pic"><img src="${esc(imageUrl(t.image_path))}" alt="${esc(t.name)}" loading="lazy" decoding="async">
        ${t.image_path ? `<div class="pic-tools"><button type="button" class="pic-flip" data-act="adjust" aria-label="Adjust photo: zoom and move it in the frame">✥ Adjust</button>
          <button type="button" class="pic-flip" data-act="flip" aria-label="Flip photo: writing reads backwards">⇋ Flip</button></div>` : ''}</div>
      <div class="body">
        ${t.image_path ? '' : '<label class="btn soft small">Add a photo<input type="file" accept="image/*" data-f="photo" hidden></label>'}
        ${flag ? `<div class="flag">${flag}</div>` : ''}
        ${checkNote(t)}
        ${ai.error && t.raw_path ? '<button class="btn soft small" data-act="ai">Try AI again</button>' : ''}
        <div class="lines">
          <label class="line"><span class="lbl">Top line <small>thin, optional</small></span>
            <span class="line-row"><input type="text" class="tl-input" data-f="tagline" value="${esc(t.tagline || '')}" maxlength="30" placeholder="${t.tagline === '' ? 'None' : 'e.g. Big &amp; Small'}">${t.tagline === '' ? '' : '<button type="button" class="line-clear" data-act="clear-top" aria-label="Remove the top line">✕</button>'}</span></label>
          <label class="line"><span class="lbl">Main line <small>bold</small></span><input type="text" class="nm-input" data-f="name" value="${esc(t.name)}" maxlength="40"></label>
        </div>
        ${seg('audience', t.audience, [['boys', 'Boys'], ['girls', 'Girls'], ['neutral', 'Neutral']])}
        ${seg('condition', t.condition, [['used', 'Used'], ['new', 'New']])}
        <div class="mini">
          <div class="field price-field"><span>Price</span>
            <div class="price-step">
              <button type="button" data-step="-10" aria-label="K10 less">▼ 10</button>
              <label class="price-box"><b>K</b><input type="number" data-f="price" inputmode="numeric" min="0" step="10" value="${t.price}" aria-label="Price in kwacha"></label>
              <button type="button" data-step="10" aria-label="K10 more">▲ 10</button>
            </div></div>
          <label class="field"><span>Type</span><select data-f="category"><option value="">—</option>${shared.categories.map((c) => `<option ${c === t.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
          <label class="field"><span>Age</span><select data-f="age_range"><option value="">—</option>${AGES.map((a) => `<option ${a === t.age_range ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
          <label class="field"><span>How many</span><input type="number" min="1" data-f="quantity" value="${t.quantity}"></label>
        </div>
        <details><summary>More: photos and video</summary>
          ${t.image_path ? mediaHtml(t) : ''}
        </details>
        <div class="acts">
          <button class="act" data-act="delete"><span style="background:#fff">✕</span>Delete</button>
          <button class="act" data-act="approve"><span style="background:var(--green)">✓</span>To the shop</button>
        </div>
      </div>
    </article>`;
}

// A toy with no top line set and a long name: the picture moves the name's
// first words to the top line, so show them there (greyed) to edit or remove.
async function showAutoTopLines() {
  for (const t of toys.filter((x) => x.tagline == null && x.name)) {
    const top = await autoTopLine(t.name).catch(() => '');
    const input = root?.querySelector(`.rcard[data-id="${t.id}"] [data-f="tagline"]`);
    if (input && top) input.placeholder = `${top} (from the name)`;
  }
}

function render() {
  if (!root) return;
  root.innerHTML = `
    <div class="page-head">
      <a class="back" href="#home" aria-label="Back">‹</a>
      <h1>Review</h1>
      ${toys.length > 1 ? `<span class="review-count" id="reviewCount">1 of ${toys.length}</span>` : ''}
      ${unnamed().length ? `<button class="btn soft small" id="aiAll">Try AI again for ${unnamed().length}</button>` : ''}
      ${toys.length ? `<button class="btn small" id="approveAll">Approve all ${toys.length}</button>` : ''}
    </div>
    <div id="dupsArea">${dupes.html()}</div>
    ${toys.length ? `<p class="lead">Fix anything that is wrong, then tap <b>To the shop</b>. Swipe sideways for the next toy.</p>
      <div class="review-grid" id="reviewGrid">${toys.map(card).join('')}</div>`
      : `<div class="card-box review-empty"><img class="mascot" src="../assets/img/mascots/winnie.webp" alt="" width="110" height="164" loading="lazy" decoding="async">
          <h2>All done!</h2><p>Nothing waiting for review.</p><a class="btn" href="#upload">Snap new toys</a></div>`}`;
  wire();
  dupes.wire(root, {
    deleted: (id) => {
      if (!toys.some((t) => t.id === id)) return;
      toys = toys.filter((t) => t.id !== id);
      render();
      refreshBadges();
    },
  });
}

function find(id) { return toys.find((t) => t.id === id); }
const unnamed = () => toys.filter((t) => t.ai_labels?.error && t.raw_path);

// One toy at a time, so the free AI's per-minute limit is not hit.
async function retryAI(t, cardEl) {
  cardEl?.querySelector('.pic')?.insertAdjacentHTML('beforeend', '<div class="working">AI is naming…</div>');
  try {
    Object.assign(t, await relabel(t));
  } catch (e) {
    t.ai_labels = { ...(t.ai_labels || {}), error: e.message };
    toast(`${t.name}: ${e.message}`, true);
  }
}

async function save(t, changes, el) {
  const needsFrame = ['name', 'tagline', 'audience', 'condition'].some((k) => k in changes && changes[k] !== t[k]);
  const cardEl = el.closest('.rcard');
  const pic = cardEl.querySelector('.pic');
  try {
    let updated;
    if (needsFrame) {
      pic.insertAdjacentHTML('beforeend', '<div class="working">Redrawing…</div>');
      updated = await reframe(t, { ...changes, needs_attention: false });
    } else {
      const { data, error } = await supabase.from('toys').update(changes).eq('id', t.id).select().single();
      if (error) throw error;
      updated = data;
    }
    Object.assign(t, updated);
    if (needsFrame) {
      cardEl.outerHTML = card(t);
      wire();
    }
  } catch (e) {
    toast(friendlyError(e), true);
    pic.querySelector('.working')?.remove();
  }
}

function wire() {
  if (!root) return;
  $('#approveAll', root)?.addEventListener('click', async (e) => {
    const attention = toys.filter((t) => t.needs_attention).length;
    if (attention && !(await confirmBox(`${attention} toy${attention > 1 ? 's are' : ' is'} marked for checking. Approve everything anyway?`, { ok: 'Approve all' }))) return;
    busy(e.target, true, 'Approving…');
    const { data, error } = await supabase.rpc('approve_toys', { p_ids: toys.map((t) => t.id) });
    if (error) { busy(e.target, false); return toast(friendlyError(error), true); }
    toast(`${data} toys are now in the shop`);
    show(root);
    refreshBadges();
  });

  $('#aiAll', root)?.addEventListener('click', async (e) => {
    busy(e.target, true, 'AI is naming…');
    for (const t of unnamed()) await retryAI(t, root?.querySelector(`.rcard[data-id="${t.id}"]`));
    render();
  });

  const grid = $('#reviewGrid', root);
  if (grid && !grid.dataset.wired) {
    grid.dataset.wired = '1';
    grid.addEventListener('scroll', () => {
      const n = $('#reviewCount', root);
      if (!n || !grid.firstElementChild) return;
      const i = Math.round(grid.scrollLeft / grid.firstElementChild.offsetWidth);
      n.textContent = `${Math.min(i + 1, toys.length)} of ${toys.length}`;
    }, { passive: true });
  }
  $$('.rcard', root).forEach((el) => {
    if (el.dataset.wired) return;
    el.dataset.wired = '1';
    const t = find(el.dataset.id);
    el.querySelector('[data-f="name"]').addEventListener('change', (e) => {
      const name = e.target.value.trim();
      if (name) save(t, { name }, e.target);
    });
    // An empty top line is saved as '' (no top line), so a long name is not
    // split onto it again.
    el.querySelector('[data-f="tagline"]').addEventListener('change', (e) => {
      save(t, { tagline: e.target.value.trim() }, e.target);
    });
    el.querySelector('[data-act="clear-top"]')?.addEventListener('click', (e) => {
      el.querySelector('[data-f="tagline"]').value = '';
      save(t, { tagline: '' }, e.currentTarget);
    });
    $$('[data-seg]', el).forEach((b) => b.addEventListener('click', () => {
      if (t[b.dataset.seg] === b.dataset.value) return;
      $$(`[data-seg="${b.dataset.seg}"]`, el).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      save(t, { [b.dataset.seg]: b.dataset.value }, b);
    }));
    // Price: the arrows move it K10 at a time (saved once the taps stop), or
    // tap the number and type any price.
    const priceIn = el.querySelector('[data-f="price"]');
    let priceTimer;
    const savePrice = () => {
      clearTimeout(priceTimer);
      const v = parseInt(priceIn.value, 10);
      if (!(v > 0)) { priceIn.value = t.price; return; }
      if (v !== t.price) save(t, { price: v }, priceIn);
    };
    priceIn.addEventListener('focus', () => priceIn.select());
    priceIn.addEventListener('change', savePrice);
    priceIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') priceIn.blur(); });
    $$('[data-step]', el).forEach((b) => b.addEventListener('click', () => {
      const now = parseInt(priceIn.value, 10) || t.price || 0;
      const step = Number(b.dataset.step);
      // From an odd price, the first tap lands on a round K10.
      const next = step > 0 ? Math.floor(now / 10) * 10 + 10 : Math.ceil(now / 10) * 10 - 10;
      priceIn.value = Math.max(10, next);
      clearTimeout(priceTimer);
      priceTimer = setTimeout(savePrice, 700);
    }));
    el.querySelector('[data-f="quantity"]').addEventListener('change', (e) => save(t, { quantity: Math.max(1, parseInt(e.target.value, 10) || 1) }, e.target));
    el.querySelector('[data-f="category"]').addEventListener('change', (e) => save(t, { category: e.target.value || null }, e.target));
    el.querySelector('[data-f="age_range"]').addEventListener('change', (e) => save(t, { age_range: e.target.value || null }, e.target));
    el.querySelector('[data-f="photo"]')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      el.querySelector('.pic').insertAdjacentHTML('beforeend', '<div class="working">Adding photo…</div>');
      try {
        Object.assign(t, await replacePhoto(t, file));
        el.outerHTML = card(t);
        wire();
      } catch (err) {
        toast(friendlyError(err), true);
        el.querySelector('.working')?.remove();
      }
    });
    wireMedia(el, t, (updated) => {
      Object.assign(t, updated);
      el.outerHTML = card(t);
      wire();
    });
    el.querySelector('[data-act="flip"]')?.addEventListener('click', async () => {
      el.querySelector('.pic').insertAdjacentHTML('beforeend', '<div class="working">Flipping…</div>');
      try {
        Object.assign(t, await flipToy(t));
        el.outerHTML = card(t);
        wire();
      } catch (err) {
        toast(friendlyError(err), true);
        el.querySelector('.working')?.remove();
      }
    });
    el.querySelector('[data-act="adjust"]')?.addEventListener('click', () => openAdjust(t, (updated) => {
      Object.assign(t, updated);
      el.outerHTML = card(t);
      wire();
    }));
    el.querySelector('[data-act="ai"]')?.addEventListener('click', async (e) => {
      busy(e.target, true, 'AI is naming…');
      await retryAI(t, el);
      render();
    });
    el.querySelector('[data-act="approve"]').addEventListener('click', async (e) => {
      const b = e.currentTarget; busy(b, true);
      const { data, error } = await supabase.rpc('approve_toys', { p_ids: [t.id] });
      if (error || !data) { busy(b, false); return toast(error ? friendlyError(error) : 'Could not approve this toy.', true); }
      toys = toys.filter((x) => x.id !== t.id);
      toast(`${t.name} is in the shop`);
      render();
      refreshBadges();
    });
    el.querySelector('[data-act="delete"]').addEventListener('click', async () => {
      if (!(await confirmBox(`Delete “${t.name}”? The photo is removed too.`, { ok: 'Delete', danger: true }))) return;
      const { error } = await supabase.from('toys').delete().eq('id', t.id);
      if (error) return toast(friendlyError(error), true);
      deleteToyFiles(t);
      toys = toys.filter((x) => x.id !== t.id);
      render();
      refreshBadges();
    });
  });
  showAutoTopLines();
}
