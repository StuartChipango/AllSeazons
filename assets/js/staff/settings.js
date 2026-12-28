import { esc, kwacha, kwachaExact, momoTable, PAYMENTS } from '../lib.js';
import { supabase, friendlyError } from '../db.js';
import { shared, can, ROLE_LABELS, PERMS, OWNER_ONLY } from './app.js';
import { $, $$, toast, confirmBox, busy, seg } from './ui.js';
import { prefs, setPref } from './prefs.js';
import { alertsHtml, wireAlerts } from './alerts.js';

let root = null;

export async function show(main) {
  root = main;
  if (!can('owner')) {
    root.innerHTML = `${meTop()}<div class="page-head"><h1>My account</h1></div>${accountHtml()}`;
    wireAccount();
    return;
  }
  await shared.refresh();
  const [towns, staff, activity] = await Promise.all([
    supabase.from('towns').select('*').order('name'),
    supabase.from('staff').select('*').order('created_at'),
    supabase.from('activity').select('*').order('at', { ascending: false }).limit(60),
  ]);
  render(towns.data || [], staff.data || [], activity.data || []);
}
export function leave() { root = null; }

const signIn = (m) => m.login || m.email;

// The four season friends on the Me page. Small pictures, loaded last.
function meTop() {
  const me = shared.me || {};
  const name = me.name || me.login || me.email || '';
  const pals = [['spri', 34], ['sammy', 51], ['auty', 68], ['winnie', 84]];
  return `
    <div class="me-top" aria-hidden="true">${pals.map(([m, left]) =>
      `<img class="mascot" src="../assets/img/mascots/${m}.webp" alt="" width="64" height="78" loading="lazy" decoding="async" style="left:${left}%">`).join('')}</div>
    <div class="me-id">
      <div class="me-av" aria-hidden="true">${esc(name.trim()[0]?.toUpperCase() || '?')}</div>
      <div><div class="display" style="font-size:24px;font-weight:700">${esc(name.split('@')[0])}</div>
        <small>${esc(accessSummary(me.roles || []))}</small></div>
    </div>`;
}
const isOwner = (roles) => roles.includes('owner');
const workerTicks = (roles) => PERMS.filter((p) => roles.includes(p.key));
function accessSummary(roles) {
  if (isOwner(roles)) return 'Owner: full access';
  const n = workerTicks(roles).length;
  return `Can use ${n} of ${PERMS.length}`;
}

// Ready-made sets of ticks for the usual kinds of worker.
const PRESETS = [
  ['Cashier', ['till']],
  ['Shop assistant', ['till', 'orders', 'upload', 'receipts']],
  ['Stock helper', ['upload', 'review', 'inventory', 'catalog']],
  ['Shop manager', PERMS.map((p) => p.key)],
];

// The tick boxes for one person: what they can use, in groups. Ticks are
// shown but locked while the Owner box is on, because an owner has it all.
function accessBoxes(roles = [], prefix = '') {
  const owner = isOwner(roles);
  const groups = [...new Set(PERMS.map((p) => p.group))];
  return `
    <div class="access" data-access${prefix}>
      <div class="presets"><span>Quick pick:</span>${PRESETS.map(([label], i) => `<button type="button" class="btn small ghost" data-preset="${i}" ${owner ? 'disabled' : ''}>${label}</button>`).join('')}</div>
      ${groups.map((g) => `
        <fieldset class="access-group"><legend>${g}</legend>
          <div class="role-list">${PERMS.filter((p) => p.group === g).map((p) => `
            <label class="role-pick"><input type="checkbox" value="${p.key}" data-role${prefix} ${roles.includes(p.key) ? 'checked' : ''} ${owner ? 'disabled' : ''}>
              <span><b>${p.label}</b><small>${p.help}</small></span></label>`).join('')}</div>
        </fieldset>`).join('')}
      <label class="role-pick owner-pick"><input type="checkbox" value="owner" data-role${prefix} data-owner ${owner ? 'checked' : ''}>
        <span><b>Owner: full access</b><small>Everything above plus the owner-only parts. Only for you or a partner you trust.</small></span></label>
    </div>`;
}

function ownerOnlyHtml() {
  return `
    <div class="owner-only">
      <b>🔒 Owner only. Never given to workers:</b>
      <ul>${OWNER_ONLY.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    </div>`;
}

function accountHtml() {
  const me = shared.me;
  return `
    <section class="settings-section card-box">
      <h2>My account</h2>
      <p class="lead" style="margin:0 0 10px">${esc(me.name || me.email)}, signed in as <b>${esc(signIn(me))}</b>.</p>
      ${isOwner(me.roles) ? '<p class="lead" style="margin:0 0 10px">You are an owner: you can use everything.</p>' : `
      <div class="field"><span>What you can use</span>
        <ul class="my-access">${workerTicks(me.roles).map((p) => `<li><b>${esc(p.label)}</b> <small>${esc(p.help)}</small></li>`).join('') || '<li>Nothing yet. Ask the owner.</li>'}</ul></div>`}
      <form id="myPassword" class="row-actions" style="justify-content:flex-start">
        <input type="password" name="pw" minlength="6" autocomplete="new-password" placeholder="New password" required style="max-width:220px">
        <button class="btn small" type="submit">Change my password</button>
      </form>
      <div class="row-actions" style="justify-content:flex-start;margin-top:8px"><button class="btn small ghost" id="signOutHere" type="button">Sign out (switch person)</button></div>
    </section>
    ${alertsHtml()}`;
}

function wireAccount() {
  wireAlerts(root, { shared, can }).then(() => {
    // Home's "Turn them on" link opens #settings?alerts.
    if (location.hash.includes('?alerts')) $('#saleAlerts', root)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#signOutHere', root).onclick = () => document.getElementById('signOut').click();
  $('#myPassword', root).onsubmit = async (e) => {
    e.preventDefault();
    const pw = e.target.pw.value;
    busy(e.submitter, true);
    const { error } = await supabase.auth.updateUser({ password: pw });
    busy(e.submitter, false);
    if (error) return toast(friendlyError(error), true);
    e.target.reset();
    toast('Password changed');
  };
}

function when(at) {
  const d = new Date(at);
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function teamHtml(staff) {
  return `
    <section class="settings-section card-box" id="team">
      <h2>Team and access</h2>
      <p class="lead" style="margin:0 0 12px">Everyone who can use this app. Tick what each worker can use: anything not ticked is hidden in their app and blocked, so they cannot reach it another way. Changes save as you tick. Switch someone off straight away if their phone is lost.</p>
      ${ownerOnlyHtml()}
      <div class="team-list">${staff.map((m) => `
        <article class="team-card ${m.active ? '' : 'is-off'}" data-staff="${esc(m.email)}">
          <div class="team-head">
            <div><b>${esc(m.name || m.email)}</b><small>Signs in as <b>${esc(signIn(m))}</b>${m.active ? '' : ' · switched off'}</small></div>
            <label class="switch"><input type="checkbox" data-active ${m.active ? 'checked' : ''}><span>${m.active ? 'On' : 'Off'}</span></label>
          </div>
          <details class="access-box" ${isOwner(m.roles) ? '' : 'open'}><summary><b>What ${esc((m.name || signIn(m)).split(' ')[0])} can use</b> · <span data-summary>${esc(accessSummary(m.roles))}</span></summary>${accessBoxes(m.roles)}</details>
          <div class="row-actions" style="justify-content:flex-start">
            <input type="password" data-pw minlength="6" autocomplete="new-password" placeholder="New password" style="max-width:180px">
            <button class="btn small ghost" data-act="pw">Set password</button>
            <button class="btn small danger" data-act="remove">Remove</button>
          </div>
        </article>`).join('')}</div>

      <form class="team-card team-add" id="addStaff">
        <h3>Add a person</h3>
        <div class="form-grid">
          <label class="field"><span>Name</span><input type="text" name="name" required placeholder="e.g. Mutale"></label>
          <label class="field"><span>Sign-in name or email</span><input type="text" name="login" required autocapitalize="none" autocomplete="off" placeholder="e.g. mutale"><small>A short name is fine. No email needed.</small></label>
          <label class="field"><span>Password</span><input type="text" name="password" minlength="6" required autocomplete="off" placeholder="At least 6 characters"><small>Tell them this. They can change it later.</small></label>
        </div>
        <p class="lead" style="margin:0">What they can use. Start with a quick pick, then add or take away ticks.</p>
        ${accessBoxes(['till'], '-new')}
        <div class="row-actions"><button class="btn" type="submit">Add person</button></div>
      </form>
    </section>`;
}

function activityHtml(activity, staff) {
  const names = [...new Map(activity.map((a) => [a.actor, a.actor_name || a.actor])).entries()];
  return `
    <section class="settings-section card-box" id="activity">
      <h2>Who did what</h2>
      <div class="row-actions" style="justify-content:flex-start;margin-bottom:8px">
        <select id="actFilter" style="max-width:220px"><option value="">Everyone</option>${names.map(([e, n]) => `<option value="${esc(e)}">${esc(n)}</option>`).join('')}</select>
      </div>
      ${activity.length ? `<ul class="activity">${activity.map((a) => `
        <li data-actor="${esc(a.actor)}"><time>${when(a.at)}</time><b>${esc(a.actor_name || a.actor)}</b><span>${esc(a.summary)}</span></li>`).join('')}</ul>`
        : '<p class="lead" style="margin:0">Nothing yet. Approvals, price changes, sales and order updates appear here.</p>'}
    </section>`;
}

// Camera and social media picture choices (kept on this phone).
function picturesHtml() {
  const p = prefs();
  return `
    <section class="settings-section card-box" id="pictures">
      <h2>Photos and social media pictures</h2>
      <p style="margin:0 0 10px"><a href="photo-guide.pdf" target="_blank" rel="noopener">Toy photo guide (PDF, for training)</a></p>
      <div class="field"><span>Social media pack quality</span>
        ${seg('pack', p.pack, [['best', 'Best (2160 × 2160, sharpest)'], ['standard', 'Standard (1080 × 1080, smaller files)']])}
        <small>Best draws every picture fresh from the original photo at double size. Instagram, Facebook and WhatsApp all take it.</small></div>
      <div class="field"><span>Camera for Snap</span>
        ${seg('camera', p.camera, [['phone', 'Phone camera (natural)'], ['app', 'Quick camera (many in a row)']])}</div>
      <div class="field"><span>Photo look</span>
        ${seg('touchUp', p.touchUp ? 'on' : 'off', [['off', 'Natural (no changes)'], ['on', 'Touch up colours']])}
        <small>Touch up gently brightens dull photos. Leave it on Natural when you control the light yourself.</small></div>
      <p class="lead" style="margin:6px 0 0">These choices are saved on this phone.</p>
    </section>`;
}

function render(towns, staff, activity) {
  const s = shared.settings;
  root.innerHTML = `${meTop()}
    <div class="page-head"><h1>Settings</h1></div>
    ${accountHtml()}
    ${teamHtml(staff)}
    ${activityHtml(activity, staff)}

    <section class="settings-section card-box">
      <h2>Shop</h2>
      <form id="shopForm">
        <div class="form-grid">
          <label class="field"><span>WhatsApp Business number</span><input type="tel" name="whatsapp_number" required value="${esc(s.whatsapp_number)}"><small>Orders are sent here. Example: 0977 123 456</small></label>
          <label class="field"><span>Hold toys for (minutes)</span><input type="number" name="hold_minutes" min="10" max="10080" value="${s.hold_minutes}"><small>After checkout, before the order lapses.</small></label>
          <label class="field"><span>Medium parcel from (items)</span><input type="number" name="medium_from" min="2" value="${s.medium_from}"></label>
          <label class="field"><span>Large parcel from (items)</span><input type="number" name="large_from" min="3" value="${s.large_from}"></label>
          <label class="field"><span>Packing and drop-off at Platinum (K)</span><input type="number" name="packaging_fee" min="0" value="${s.packaging_fee ?? 40}"><small>Charged on every out-of-town order, on its own line: packing and taking the parcel to Platinum.</small></label>
          <label class="field"><span>Weekly sales goal (K)</span><input type="number" name="weekly_goal" min="0" value="${s.weekly_goal}"></label>
        </div>
        ${'hero_title' in s ? `<input type="hidden" name="hero_title" value="${esc(s.hero_title || '')}">` : ''}
        <label class="field"><span>Message strip above the shop (optional)</span><input type="text" name="announcement" value="${esc(s.announcement || '')}" placeholder="New toys every Friday!"></label>
        ${'google_review_url' in s ? `
        <div class="form-grid">
          <label class="field"><span>Google review link</span><input type="url" name="google_review_url" value="${esc(s.google_review_url || '')}" placeholder="https://g.page/r/…/review"><small>Every receipt links to it as allseazons.shop/g</small></label>
          <label class="field"><span>Facebook review link</span><input type="url" name="facebook_review_url" value="${esc(s.facebook_review_url || '')}" placeholder="https://www.facebook.com/…/reviews"><small>Every receipt links to it as allseazons.shop/f</small></label>
        </div>` : ''}
        <input type="hidden" name="pickup_note" value="${esc(s.pickup_note || '')}">
        ${'yango_from' in s ? `
        <div class="form-grid">
          <label class="field"><span>Yango usually from (K)</span><input type="number" name="yango_from" min="0" value="${s.yango_from ?? ''}" placeholder="e.g. 60"></label>
          <label class="field"><span>Yango usually up to (K)</span><input type="number" name="yango_to" min="0" value="${s.yango_to ?? ''}" placeholder="e.g. 150"><small>Shown in the basket as "about K… to K…". Leave both empty to hide it.</small></label>
        </div>` : ''}
        <label class="field"><span>Yango note</span><input type="text" name="yango_note" value="${esc(s.yango_note)}"></label>
        <label class="field"><span>Courier note (out of town)</span><input type="text" name="courier_note" value="${esc(s.courier_note)}"></label>
        <div class="row-actions"><button class="btn" type="submit">Save shop settings</button></div>
      </form>
    </section>

    ${momoFeesHtml(s)}

    ${picturesHtml()}

    <section class="settings-section card-box">
      <h2>Price tiers</h2>
      <p class="lead" style="margin:0 0 10px">The prices you pick when adding toys, and the price filters in the shop.</p>
      <div class="tiers">${shared.tiers.map((p) => `<span class="chip">${kwacha(p)}<button data-del-tier="${p}" aria-label="Remove ${kwacha(p)}">×</button></span>`).join('')}
        <input type="number" id="newTier" min="1" placeholder="Add price" style="width:120px;min-height:36px"><button class="btn small" id="addTier">Add</button></div>
    </section>

    <section class="settings-section card-box">
      <h2>Out-of-town towns and courier fees</h2>
      <p class="lead" style="margin:0 0 10px">Enter Platinum’s own prices. Parents see the smallest one as a guide at checkout, and staff tap a size to set the Platinum fee estimate on an order. The packing and drop-off fee above is its own line.</p>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>Town</th><th>Courier</th><th>Small (K)</th><th>Medium (K)</th><th>Large (K)</th><th>Show</th><th></th></tr></thead>
        <tbody>${towns.map((t) => `
          <tr data-town="${t.id}">
            <td><input type="text" data-k="name" value="${esc(t.name)}"></td>
            <td><input type="text" data-k="courier" value="${esc(t.courier || '')}" placeholder="e.g. Mazhandu"></td>
            <td><input type="number" min="0" data-k="fee_small" value="${t.fee_small ?? ''}" style="width:90px"></td>
            <td><input type="number" min="0" data-k="fee_medium" value="${t.fee_medium ?? ''}" style="width:90px"></td>
            <td><input type="number" min="0" data-k="fee_large" value="${t.fee_large ?? ''}" style="width:90px"></td>
            <td><input type="checkbox" data-k="active" ${t.active ? 'checked' : ''} style="width:20px;height:20px"></td>
            <td><button class="btn small danger" data-del-town="${t.id}">Remove</button></td>
          </tr>`).join('')}</tbody>
      </table></div>
      <div class="row-actions" style="margin-top:10px">
        <input type="text" id="newTown" placeholder="New town" style="max-width:220px"><button class="btn small ghost" id="addTown">Add town</button>
        <button class="btn" id="saveTowns">Save towns</button>
      </div>
    </section>

    <section class="settings-section card-box">
      <h2>Types of toy</h2>
      <div class="tiers">${shared.categories.map((c) => `<span class="chip">${esc(c)}<button data-del-cat="${esc(c)}" aria-label="Remove ${esc(c)}">×</button></span>`).join('')}
        <input type="text" id="newCat" placeholder="Add a type" style="width:180px;min-height:36px"><button class="btn small" id="addCat">Add</button></div>
    </section>`;
  wire();
}

function wire() {
  $$('#pictures [data-seg]', root).forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.seg;
    setPref(k, k === 'touchUp' ? b.dataset.value === 'on' : b.dataset.value);
    $$(`#pictures [data-seg="${k}"]`, root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    toast('Saved on this phone');
  }));
  $('#shopForm', root).onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const rec = {
      whatsapp_number: f.whatsapp_number.trim(), hold_minutes: parseInt(f.hold_minutes, 10),
      medium_from: parseInt(f.medium_from, 10), large_from: parseInt(f.large_from, 10),
      weekly_goal: parseInt(f.weekly_goal, 10) || 0, packaging_fee: Math.max(0, parseInt(f.packaging_fee, 10) || 0), announcement: f.announcement.trim() || null,
      ...('hero_title' in f ? { hero_title: f.hero_title.trim() || null } : {}),
      ...('google_review_url' in f ? { google_review_url: f.google_review_url.trim() || null, facebook_review_url: f.facebook_review_url.trim() || null } : {}),
      ...('yango_from' in f ? { yango_from: parseInt(f.yango_from, 10) >= 0 ? parseInt(f.yango_from, 10) : null, yango_to: parseInt(f.yango_to, 10) >= 0 ? parseInt(f.yango_to, 10) : null } : {}),
      pickup_note: f.pickup_note.trim(), yango_note: f.yango_note.trim(), courier_note: f.courier_note.trim(),
      updated_at: new Date().toISOString(),
    };
    if (rec.yango_from != null && rec.yango_to != null && rec.yango_to < rec.yango_from) return toast('Yango "up to" must be more than "from".', true);
    if (rec.large_from <= rec.medium_from) return toast('Large parcels must start above medium.', true);
    if ([rec.google_review_url, rec.facebook_review_url].some((u) => u && !/^https:\/\//.test(u))) return toast('Review links must start with https://', true);
    busy(e.submitter, true);
    const { error } = await supabase.from('settings').update(rec).eq('id', 1);
    busy(e.submitter, false);
    if (error) return toast(friendlyError(error), true);
    toast('Shop settings saved');
    shared.refresh();
  };

  const run = async (promise, msg) => {
    const { error } = await promise;
    if (error) return toast(friendlyError(error), true);
    if (msg) toast(msg);
    show(root);
  };

  $('#addTier', root).onclick = () => {
    const v = parseInt($('#newTier', root).value, 10);
    if (v > 0) run(supabase.from('price_tiers').insert({ price: v }), `Added ${kwacha(v)}`);
  };
  $$('[data-del-tier]', root).forEach((b) => b.onclick = () => run(supabase.from('price_tiers').delete().eq('price', b.dataset.delTier)));

  $('#addCat', root).onclick = () => {
    const v = $('#newCat', root).value.trim();
    if (v) run(supabase.from('categories').insert({ name: v, sort: shared.categories.length + 1 }), `Added ${v}`);
  };
  $$('[data-del-cat]', root).forEach((b) => b.onclick = () => run(supabase.from('categories').delete().eq('name', b.dataset.delCat)));

  $('#addTown', root).onclick = () => {
    const v = $('#newTown', root).value.trim();
    if (v) run(supabase.from('towns').insert({ name: v }), `Added ${v}`);
  };
  $$('[data-del-town]', root).forEach((b) => b.onclick = async () => {
    if (await confirmBox('Remove this town? Customers will not be able to choose it.', { ok: 'Remove', danger: true })) {
      run(supabase.from('towns').delete().eq('id', b.dataset.delTown));
    }
  });
  $('#saveTowns', root).onclick = async (e) => {
    const rows = $$('[data-town]', root).map((tr) => {
      const v = (k) => tr.querySelector(`[data-k="${k}"]`);
      const fee = (k) => (v(k).value === '' ? null : parseInt(v(k).value, 10));
      return {
        id: Number(tr.dataset.town), name: v('name').value.trim(), courier: v('courier').value.trim() || null,
        fee_small: fee('fee_small'), fee_medium: fee('fee_medium'), fee_large: fee('fee_large'), active: v('active').checked,
      };
    });
    busy(e.target, true);
    const { error } = await supabase.from('towns').upsert(rows);
    busy(e.target, false);
    if (error) return toast(friendlyError(error), true);
    toast('Towns saved');
  };

  wireMomoFees();
  wireAccount();
  wireTeam(run);
}

// Mobile money withdrawal charges: one table per network, "up to K… costs
// K…". The shop and the WhatsApp invoices add the charge to mobile money
// orders. Kept in settings.momo_fees so staff can follow the networks'
// new prices without a code change.
const WALLETS = ['mtn', 'airtel'];
function momoRow(b = { max: '', fee: '' }) {
  return `<tr data-band><td><input type="number" min="1" step="0.01" data-k="max" value="${b.max}" style="width:110px" aria-label="Up to (K)"></td>
    <td><input type="number" min="0" step="0.01" data-k="fee" value="${b.fee}" style="width:90px" aria-label="Charge (K)"></td>
    <td><button type="button" class="btn small ghost" data-del-band aria-label="Remove this band">×</button></td></tr>`;
}
function momoFeesHtml(s) {
  const own = 'momo_fees' in s;
  return `<section class="settings-section card-box" id="momoFees">
      <h2>Mobile money charges</h2>
      <p class="lead" style="margin:0 0 10px">The withdrawal charge each network takes when we cash out. Customers paying by MTN or Airtel Money see it on its own line in the basket and on WhatsApp, and add it to what they send. Cash and bank have no charge. Each band is "up to this amount, this charge".</p>
      <div class="form-grid">${WALLETS.map((w) => `
        <div data-wallet="${w}"><h3 style="margin:0 0 6px">${esc(PAYMENTS[w].label)}</h3>
          <div class="table-wrap"><table class="table"><thead><tr><th>Up to (K)</th><th>Charge (K)</th><th></th></tr></thead>
          <tbody>${momoTable(w, s).map(momoRow).join('')}</tbody></table></div>
          <button type="button" class="btn small ghost" data-add-band="${w}" style="margin-top:6px">Add a band</button>
        </div>`).join('')}
      </div>
      <small>${own ? 'Check these against the networks now and then.' : 'These are the built-in charges. They can be changed here once the shop database has the momo_fees setting.'} Airtel: Airtel Zambia tariff guide, 4 Jan 2026. MTN: not on MTN's website; from fee sites, Dec 2026, please confirm with MTN.</small>
      ${own ? '<div class="row-actions" style="margin-top:10px"><button class="btn" id="saveMomo">Save charges</button></div>' : ''}
    </section>`;
}
function wireMomoFees() {
  const box = $('#momoFees', root);
  if (!box) return;
  box.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add-band]');
    if (add) $(`[data-wallet="${add.dataset.addBand}"] tbody`, box).insertAdjacentHTML('beforeend', momoRow());
    const del = e.target.closest('[data-del-band]');
    if (del) del.closest('tr').remove();
  });
  const save = $('#saveMomo', box);
  if (!save) return;
  save.onclick = async () => {
    const fees = {};
    for (const w of WALLETS) {
      const bands = $$(`[data-wallet="${w}"] [data-band]`, box)
        .filter((tr) => $('[data-k="max"]', tr).value !== '' && $('[data-k="fee"]', tr).value !== '')
        .map((tr) => ({ max: Number($('[data-k="max"]', tr).value), fee: Number($('[data-k="fee"]', tr).value) }))
        .filter((b) => b.max > 0 && b.fee >= 0).sort((a, b) => a.max - b.max);
      if (!bands.length) return toast(`Add at least one band for ${PAYMENTS[w].label}.`, true);
      if (new Set(bands.map((b) => b.max)).size !== bands.length) return toast(`${PAYMENTS[w].label} has two bands with the same "up to".`, true);
      fees[w] = bands;
    }
    busy(save, true);
    const { error } = await supabase.from('settings').update({ momo_fees: fees, updated_at: new Date().toISOString() }).eq('id', 1);
    busy(save, false);
    if (error) return toast(friendlyError(error), true);
    toast(`Mobile money charges saved (top band ${kwachaExact(fees.mtn.at(-1).fee)} MTN, ${kwachaExact(fees.airtel.at(-1).fee)} Airtel)`);
    shared.refresh();
  };
}

function wireTeam(run) {
  const picked = (el, attr) => $$(`[${attr}]`, el).filter((x) => x.checked).map((x) => x.value);
  // Owner on: the worker ticks are kept but locked (an owner has it all).
  const lockTicks = (el, attr) => {
    const owner = $(`[${attr}][data-owner]`, el)?.checked;
    $$(`[${attr}]:not([data-owner])`, el).forEach((x) => { x.disabled = owner; });
    $$('[data-preset]', el).forEach((b) => { b.disabled = owner; });
  };
  const usePreset = (el, attr, i) => {
    const want = new Set(PRESETS[i][1]);
    $$(`[${attr}]:not([data-owner])`, el).forEach((x) => { x.checked = want.has(x.value); });
  };
  const addForm = $('#addStaff', root);
  $$('[data-role-new]', addForm).forEach((b) => b.addEventListener('change', () => lockTicks(addForm, 'data-role-new')));
  $$('[data-preset]', addForm).forEach((b) => b.onclick = () => usePreset(addForm, 'data-role-new', Number(b.dataset.preset)));

  $('#addStaff', root).onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const roles = picked(e.target, 'data-role-new');
    if (!roles.length) return toast('Tick at least one thing they can use.', true);
    if (roles.includes('owner') && !(await confirmBox(`Make ${f.name} an owner? Owners can use everything: the team, settings, the books and refunds.`, { ok: 'Make owner', danger: true }))) return;
    busy(e.submitter, true);
    const { data, error } = await supabase.rpc('staff_add', { p_name: f.name, p_login: f.login, p_password: f.password, p_roles: roles });
    busy(e.submitter, false);
    if (error) return toast(friendlyError(error), true);
    toast(`${data.name} can now sign in as ${data.login || data.email}`);
    show(root);
  };

  $$('[data-staff]', root).forEach((card) => {
    const email = card.dataset.staff;
    const name = $('b', card).textContent;
    // Each tick saves straight away; the page is not redrawn, so the list
    // stays where it is while several boxes are ticked.
    const save = async (undo, what) => {
      const roles = picked(card, 'data-role');
      if (!roles.length) { undo(); return toast('Everyone needs at least one tick.', true); }
      const { error } = await supabase.rpc('staff_update', { p_email: email, p_roles: roles });
      if (error) { undo(); lockTicks(card, 'data-role'); return toast(friendlyError(error), true); }
      $('[data-summary]', card).textContent = accessSummary(roles);
      toast(`${name}: ${what}`);
    };
    $$('[data-role]', card).forEach((b) => b.onchange = async () => {
      const on = b.checked;
      if (b.dataset.owner !== undefined && on && !(await confirmBox(`Make ${name} an owner? Owners can use everything: the team, settings, the books and refunds.`, { ok: 'Make owner', danger: true }))) {
        b.checked = false;
        return;
      }
      lockTicks(card, 'data-role');
      save(() => { b.checked = !on; }, `${on ? 'can now use' : 'can no longer use'} ${ROLE_LABELS[b.value] || b.value}`);
    });
    $$('[data-preset]', card).forEach((p) => p.onclick = () => {
      const before = $$('[data-role]', card).map((x) => x.checked);
      usePreset(card, 'data-role', Number(p.dataset.preset));
      save(() => $$('[data-role]', card).forEach((x, i) => { x.checked = before[i]; }), `set to ${PRESETS[p.dataset.preset][0]}`);
    });
    $('[data-active]', card).onchange = async (e) => {
      const on = e.target.checked;
      if (!on && !(await confirmBox(`Switch off ${name}? They are signed out on every phone straight away.`, { ok: 'Switch off', danger: true }))) {
        e.target.checked = true;
        return;
      }
      run(supabase.rpc('staff_update', { p_email: email, p_active: on }), on ? `${name} is switched on` : `${name} is switched off`);
    };
    $('[data-act="pw"]', card).onclick = () => {
      const pw = $('[data-pw]', card).value;
      if (pw.length < 6) return toast('The password needs at least 6 characters.', true);
      run(supabase.rpc('staff_set_password', { p_email: email, p_password: pw }), `New password set for ${name}`);
    };
    $('[data-act="remove"]', card).onclick = async () => {
      if (await confirmBox(`Remove ${name} from the team? They can no longer sign in.`, { ok: 'Remove', danger: true })) {
        run(supabase.rpc('staff_remove', { p_email: email }), `${name} removed`);
      }
    };
  });

  $('#actFilter', root).onchange = (e) => {
    $$('.activity li', root).forEach((li) => { li.hidden = !!e.target.value && li.dataset.actor !== e.target.value; });
  };
}
