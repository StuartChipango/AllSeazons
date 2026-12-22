// PREVIEW ONLY: stands in for the staff app (signed in as the owner).
import { supabase } from './mock-db.js';
export const can = () => true;
export const shared = {
  categories: [],
  async refresh() {
    const { data } = await supabase.from('categories').select('name').order('sort');
    this.categories = (data || []).map((x) => x.name);
  },
};
