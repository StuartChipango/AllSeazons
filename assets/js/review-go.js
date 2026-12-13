// The short review links on every receipt: allseazons.shop/g opens the
// shop's Google review page and /f its Facebook reviews. The owner sets
// both on the staff app's Settings page.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const col = document.documentElement.dataset.review === 'facebook' ? 'facebook_review_url' : 'google_review_url';
try {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/settings?select=${col}&id=eq.1`, { headers: { apikey: SUPABASE_ANON_KEY } });
  const url = r.ok ? (await r.json())[0]?.[col] : null;
  location.replace(url && /^https:\/\//.test(url) ? url : '/');
} catch {
  location.replace('/');
}
