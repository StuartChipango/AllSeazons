// "Make a post" page: social media posts for holidays, deals, questions
// and news. The maker itself lives in ../studio/ so it can be previewed
// without signing in.
import { supabase, imageUrl } from '../db.js';
import { shared } from './app.js';

let editor = null;

async function loadToys() {
  const { data, error } = await supabase.from('toys')
    .select('id, code, name, price, sale_price, category, thumb_path, photo_path, image_path, raw_path')
    .in('status', ['available', 'reserved'])
    .order('approved_at', { ascending: false, nullsFirst: false })
    .limit(400);
  if (error) throw error;
  return (data || []).map((t) => ({ ...t, thumb: imageUrl(t.thumb_path || t.photo_path || t.image_path) }));
}

// The original photo when there is one (sharpest, nothing added at the
// edges), otherwise the shop photo.
async function toyImage(toy) {
  if (toy.raw_path) {
    const { data, error } = await supabase.storage.from('raw').download(toy.raw_path);
    if (!error && data) return data;
  }
  const res = await fetch(imageUrl(toy.photo_path || toy.image_path));
  if (!res.ok) throw new Error(`photo ${res.status}`);
  return res.blob();
}

// Toys by id whatever their status (a saved post may show a toy that has
// since sold), for opening saved posts again.
async function loadToysById(ids) {
  if (!ids.length) return [];
  const { data, error } = await supabase.from('toys')
    .select('id, code, name, price, sale_price, category, thumb_path, photo_path, image_path, raw_path')
    .in('id', ids);
  if (error) throw error;
  return (data || []).map((t) => ({ ...t, thumb: imageUrl(t.thumb_path || t.photo_path || t.image_path) }));
}

// "My posts": every saved or shared post, kept in the private "posts"
// storage folder with its design (see supabase/posts-library.sql).
const POST_COLS = 'id, created_at, updated_at, made_by, family, theme, title, images, thumb_path, page_count';
const BUCKET = 'posts';
const library = {
  async list() {
    const { data, error } = await supabase.from('posts').select(POST_COLS).order('created_at', { ascending: false }).limit(600);
    if (error) throw error;
    const paths = (data || []).map((p) => p.thumb_path || p.images?.[0]).filter(Boolean);
    const urls = new Map();
    for (let i = 0; i < paths.length; i += 100) {
      const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrls(paths.slice(i, i + 100), 6 * 3600);
      (signed || []).forEach((s) => s.signedUrl && urls.set(s.path, s.signedUrl));
    }
    return (data || []).map((p) => ({ ...p, thumb: urls.get(p.thumb_path || p.images?.[0]) || '' }));
  },
  async get(id) {
    const { data, error } = await supabase.from('posts').select('*').eq('id', id).single();
    if (error) throw error;
    return data;
  },
  async file(path) {
    const { data, error } = await supabase.storage.from(BUCKET).download(path);
    if (error) throw error;
    return data;
  },
  async url(path) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
    return data?.signedUrl || '';
  },
  // rec: { id?, family, theme, title, design, sources, toy_ids, quality }
  // files: finished pictures; thumb: small picture; uploads: [{ key, blob, ext }] phone photos not stored yet.
  async save(rec, { files, thumb, uploads = [], oldImages = [] }) {
    const id = rec.id || crypto.randomUUID();
    const put = async (path, blob) => {
      const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { upsert: true, contentType: blob.type || 'image/jpeg', cacheControl: '3600' });
      if (error) throw error;
      return path;
    };
    const sources = { ...(rec.sources || {}) };
    for (const u of uploads) sources[u.key] = await put(`${id}/src/${u.key.replace(/[^a-z0-9_-]/gi, '_')}.${u.ext}`, u.blob);
    const images = [];
    for (const [i, f] of files.entries()) images.push(await put(`${id}/page-${String(i + 1).padStart(2, '0')}.${f.type === 'image/png' ? 'png' : 'jpg'}`, f));
    const thumb_path = thumb ? await put(`${id}/thumb.jpg`, thumb) : null;
    const row = {
      family: rec.family, theme: rec.theme, title: rec.title || '', design: rec.design, sources,
      images, thumb_path, page_count: files.length, toy_ids: rec.toy_ids || [], quality: rec.quality || null,
      updated_at: new Date().toISOString(),
    };
    const { error } = rec.id
      ? await supabase.from('posts').update(row).eq('id', id)
      : await supabase.from('posts').insert({ id, ...row });
    if (error) throw error;
    const gone = oldImages.filter((p) => !images.includes(p));
    if (gone.length) await supabase.storage.from(BUCKET).remove(gone);
    return { id, sources, images };
  },
  async remove(rec) {
    const full = await library.get(rec.id);
    const paths = [...(full.images || []), full.thumb_path, ...Object.values(full.sources || {})].filter(Boolean);
    const { error } = await supabase.from('posts').delete().eq('id', rec.id);
    if (error) throw error;
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
  },
};

export async function show(main) {
  let mod = await import('../studio/editor.js');
  // If the phone handed back an old or wrong copy, fetch a fresh one.
  if (typeof mod.mount !== 'function') mod = await import(`../studio/editor.js?fresh=${Date.now()}`);
  editor = mod;
  await editor.mount(main, { loadToys, loadToysById, toyImage, library, settings: shared.settings || {} });
}

export function leave() {
  if (typeof editor?.unmount === 'function') editor.unmount();
}
