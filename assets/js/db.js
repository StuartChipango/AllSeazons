import { createClient } from '../vendor/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const configured = !SUPABASE_URL.includes('YOUR-PROJECT-ID');

// On a weak phone connection a request can stall: it never finishes and
// never fails, and whatever waits on it waits forever. Every request gets a
// time limit, so it fails instead and the app can try it again.
const LIMITS = { storage: 3 * 60 * 1000, functions: 2 * 60 * 1000, other: 45 * 1000, ...globalThis.AS_FETCH_LIMITS };
function limitedFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input?.url || String(input);
  const ms = url.includes('/storage/v1/') ? LIMITS.storage : url.includes('/functions/v1/') ? LIMITS.functions : LIMITS.other;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('The connection is too slow: no answer in time.')), ms);
  const outer = init.signal;
  if (outer) {
    if (outer.aborted) ctrl.abort(outer.reason);
    else outer.addEventListener('abort', () => ctrl.abort(outer.reason), { once: true });
  }
  return fetch(input, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
  global: { fetch: limitedFetch },
});

export function imageUrl(path) {
  if (!path) return new URL('../img/placeholder.svg', import.meta.url).href;
  return supabase.storage.from('toys').getPublicUrl(path).data.publicUrl;
}

// Turn a database error into a sentence people can act on.
export function friendlyError(error) {
  if (!error) return '';
  if (error.message?.includes('Failed to fetch')) return 'No connection. Check your internet and try again.';
  if (error.name === 'AbortError' || /aborted|too slow/i.test(error.message || '')) return 'The connection is too slow: no answer in time.';
  return error.message || String(error);
}
