// "My posts": every post the maker has saved or shared, newest first, to
// download again, open and change, or copy into a new design.
//
// show(root, {
//   library,                 deps.library from the staff app (list, get, file, url, remove)
//   onOpen(rec, asCopy),     open a saved post in the maker (asCopy: a new post)
//   onBack(),                back to "Make a post"
// })
import { esc } from '../lib.js';
import { makeZip } from '../unzip.js';
import { toast, openPanel, closePanel, confirmBox, busy } from '../staff/ui.js';
import { FAMILIES } from './templates.js';

const view = { q: '', family: 'all', list: null };

const dayLabel = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Lusaka' });
const monthLabel = (iso) => new Date(iso).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Africa/Lusaka' });
const famLabel = (f) => FAMILIES[f]?.label || 'Post';

function shown(list) {
  const words = view.q.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((p) => (view.family === 'all' || p.family === view.family)
    && words.every((w) => `${p.title} ${famLabel(p.family)} ${dayLabel(p.created_at)} ${monthLabel(p.created_at)}`.toLowerCase().includes(w)));
}

export async function show(root, deps) {
  const { library } = deps;
  root.innerHTML = `
    <div class="st-bar"><button class="back st-back" data-back aria-label="Back to Make a post">‹</button><b class="st-title">My posts</b></div>
    <p class="hint">Loading your posts…</p>`;
  root.querySelector('[data-back]').onclick = deps.onBack;
  try {
    view.list = await library.list();
  } catch (e) {
    root.querySelector('.hint').textContent = `Your posts could not be loaded: ${e.message || e}`;
    return;
  }
  draw(root, deps);
}

function draw(root, deps) {
  const list = view.list || [];
  const kinds = [...new Set(list.map((p) => p.family))];
  const items = shown(list);
  const groups = [];
  for (const p of items) {
    const m = monthLabel(p.created_at);
    if (groups.at(-1)?.m !== m) groups.push({ m, posts: [] });
    groups.at(-1).posts.push(p);
  }
  root.innerHTML = `
    <div class="st-bar"><button class="back st-back" data-back aria-label="Back to Make a post">‹</button><b class="st-title">My posts</b>
      <button class="btn small st-new" data-new>New post</button></div>
    ${list.length ? `
      <input type="search" class="st-search" placeholder="Search words, kind or month" aria-label="Search your posts" value="${esc(view.q)}">
      ${kinds.length > 1 ? `<div class="st-scroll" role="group" aria-label="Kind of post">
        <button type="button" class="chip" data-kind="all" aria-pressed="${view.family === 'all'}">All ${list.length}</button>
        ${kinds.map((k) => `<button type="button" class="chip" data-kind="${esc(k)}" aria-pressed="${view.family === k}">${esc(famLabel(k))} ${list.filter((p) => p.family === k).length}</button>`).join('')}
      </div>` : ''}
      ${groups.map((g) => `<h3 class="mp-month">${esc(g.m)}</h3>
        <div class="mp-grid">${g.posts.map((p) => `
          <button type="button" class="mp-card" data-id="${esc(p.id)}">
            <img src="${esc(p.thumb)}" alt="" loading="lazy" width="240" height="240">
            <b>${esc(p.title || famLabel(p.family))}</b>
            <small>${esc(famLabel(p.family))} · ${esc(dayLabel(p.created_at))}${p.page_count > 1 ? ` · ${p.page_count} pictures` : ''}</small>
          </button>`).join('')}</div>`).join('') || '<p class="hint">No posts match.</p>'}`
    : `<div class="mp-empty"><b>No saved posts yet</b><p>Every post you save or share from Make a post is kept here, so you can download it again, change it or make a copy.</p></div>`}`;
  root.querySelector('[data-back]').onclick = deps.onBack;
  root.querySelector('[data-new]').onclick = deps.onBack;
  const box = root.querySelector('.st-search');
  box?.addEventListener('search', () => { view.q = box.value.trim(); draw(root, deps); });
  box?.addEventListener('change', () => { view.q = box.value.trim(); draw(root, deps); });
  box?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { view.q = box.value.trim(); draw(root, deps); } });
  root.querySelectorAll('[data-kind]').forEach((b) => (b.onclick = () => { view.family = b.dataset.kind; draw(root, deps); }));
  root.querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => openPost(root, deps, list.find((p) => p.id === b.dataset.id))));
}

function saveBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

async function filesOf(library, p) {
  const stamp = String(p.created_at).slice(0, 10);
  return Promise.all((p.images || []).map(async (path, i) => {
    const blob = await library.file(path);
    const ext = path.endsWith('.png') ? 'png' : 'jpg';
    return new File([blob], `allseazons-${p.family}-${stamp}-${String(i + 1).padStart(2, '0')}.${ext}`, { type: ext === 'png' ? 'image/png' : 'image/jpeg' });
  }));
}

async function openPost(root, deps, p) {
  if (!p) return;
  const { library } = deps;
  const n = p.page_count || p.images?.length || 1;
  const body = openPanel(`
    <h2>${esc(p.title || famLabel(p.family))}</h2>
    <p class="hint">${esc(famLabel(p.family))} · saved ${esc(dayLabel(p.updated_at || p.created_at))}${n > 1 ? ` · ${n} pictures` : ''}</p>
    <div class="mp-big">${(p.images || []).length ? '<p class="hint">Loading…</p>' : `<img src="${esc(p.thumb)}" alt="">`}</div>
    <div class="st-save-actions">
      ${navigator.canShare ? '<button class="btn block" data-share>Share to WhatsApp, Facebook…</button>' : ''}
      <button class="btn block ${navigator.canShare ? 'ghost' : ''}" data-dl>Download ${n > 1 ? `all ${n}` : ''}</button>
      <button class="btn block ghost" data-edit>Change this post</button>
      <button class="btn block ghost" data-copy>Make a copy to change</button>
      <button class="btn block danger mp-delete" data-del>Delete</button>
    </div>`, { wide: true });
  // Big previews of each picture.
  Promise.all((p.images || []).map((path) => library.url(path))).then((urls) => {
    const big = body.querySelector('.mp-big');
    if (big) big.innerHTML = urls.filter(Boolean).map((u, i) => `<img src="${esc(u)}" alt="Picture ${i + 1}">`).join('') || `<img src="${esc(p.thumb)}" alt="">`;
  }).catch(() => {});
  const run = async (btn, how) => {
    busy(btn, true, 'Getting pictures…');
    try {
      const files = await filesOf(library, p);
      if (how === 'share' && navigator.canShare({ files })) {
        await navigator.share({ files });
        return;
      }
      const touch = window.matchMedia('(pointer: coarse)').matches;
      if (files.length > 1 && !touch) {
        saveBlob(`allseazons-posts-${String(p.created_at).slice(0, 10)}.zip`, makeZip(await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })))));
      } else {
        for (const f of files) { saveBlob(f.name, f); await new Promise((r) => setTimeout(r, 400)); }
      }
      toast(files.length > 1 ? `${files.length} pictures downloaded` : 'Picture downloaded');
    } catch (e) {
      if (e?.name !== 'AbortError') toast(e.message || String(e), true);
    } finally {
      busy(btn, false);
    }
  };
  body.querySelector('[data-share]')?.addEventListener('click', (e) => run(e.currentTarget, 'share'));
  body.querySelector('[data-dl]').onclick = (e) => run(e.currentTarget, 'save');
  body.querySelector('[data-edit]').onclick = () => { closePanel(); deps.onOpen(p, false); };
  body.querySelector('[data-copy]').onclick = () => { closePanel(); deps.onOpen(p, true); };
  body.querySelector('[data-del]').onclick = async () => {
    const ok = await confirmBox(`Delete "${p.title || famLabel(p.family)}" from My posts? Its ${n > 1 ? `${n} pictures are` : 'picture is'} removed for good.`, { ok: 'Delete', danger: true });
    if (!ok) return;
    try {
      await library.remove(p);
      view.list = view.list.filter((x) => x.id !== p.id);
      toast('Post deleted');
      draw(root, deps);
    } catch (e) {
      toast(e.message || String(e), true);
    }
  };
}
