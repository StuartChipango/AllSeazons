-- Promo stickers and tag colours (Dec 2026). Each promo can have its own
-- sticker (discount, mascots, New Year, Easter, birthday…; the list is in
-- assets/js/promo-sticker-list.js) and its own tag colour, picked on the
-- Promos page. Promos without one keep their old look (Christmas: Santa and
-- the elf on red; others: plain red). Run after promos.sql. Safe to run more
-- than once.

alter table public.promos add column if not exists sticker text;
alter table public.promos add column if not exists colour text;
alter table public.promos drop constraint if exists promos_sticker_check;
alter table public.promos add constraint promos_sticker_check check (sticker is null or sticker ~ '^[a-z0-9-]{1,40}$');
alter table public.promos drop constraint if exists promos_colour_check;
alter table public.promos add constraint promos_colour_check
  check (colour is null or colour in ('red', 'yellow', 'pink', 'blue', 'ink', 'green', 'orange'));

-- Set a promo's sticker and tag colour. Stock staff (the "Stock list" tick)
-- and owners. 'christmas' = Santa and the elf; 'none' = no sticker.
create or replace function public.promo_set_look(p_promo uuid, p_sticker text, p_colour text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_role('inventory');
  update public.promos
     set sticker = nullif(trim(p_sticker), ''),
         colour = nullif(trim(p_colour), ''),
         theme = case when p_sticker = 'christmas' then 'christmas' else 'plain' end
   where id = p_promo;
end;
$$;

revoke execute on function public.promo_set_look(uuid, text, text) from public, anon;
grant execute on function public.promo_set_look(uuid, text, text) to authenticated;
