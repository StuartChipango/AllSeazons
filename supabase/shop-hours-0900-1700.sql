-- =====================================================================
-- New shop hours, Dec 2026: Monday to Saturday 09:00 to 17:00, Sunday
-- closed (paste into Supabase > SQL Editor > Run). Safe to run more than
-- once. Website order holds (public.hold_end) and the opening hours shown
-- on the site both read these settings, so nothing else needs changing.
-- =====================================================================

update public.settings
   set open_days = '{1,2,3,4,5,6}', open_from = '09:00', open_to = '17:00'
 where id = 1;

alter table public.settings alter column open_from set default '09:00';
alter table public.settings alter column open_to set default '17:00';
