-- Promos (Dec 2026): a named sale such as "Christmas Promo". Staff pick
-- toys, set a discount, and each toy's sale price is set from its normal
-- price. The shop shows the promo tag, the old price crossed out and the
-- new price. Orders and the till already charge sale_price, so they charge
-- the promo price too. Ending a promo puts every toy back to its normal
-- price. Run after schema.sql. Safe to run more than once.

create table if not exists public.promos (
  id uuid primary key default gen_random_uuid(),
  label text not null check (length(trim(label)) between 1 and 40),
  -- christmas = the Santa and elf tag; plain = the tag on its own
  theme text not null default 'plain' check (theme in ('christmas', 'plain')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

alter table public.toys add column if not exists promo_id uuid references public.promos(id) on delete set null;
-- Which face the Christmas tag shows on this toy; empty = picked from the
-- kind of toy.
alter table public.toys add column if not exists promo_face text;
alter table public.toys drop constraint if exists toys_promo_face_check;
alter table public.toys add constraint toys_promo_face_check check (promo_face in ('santa', 'elf'));
create index if not exists toys_promo_idx on public.toys (promo_id) where promo_id is not null;

alter table public.promos enable row level security;
drop policy if exists "anyone reads active promos" on public.promos;
create policy "anyone reads active promos" on public.promos for select to anon, authenticated using (active);
drop policy if exists "staff see promos" on public.promos;
create policy "staff see promos" on public.promos for select to authenticated using (public.is_staff());
revoke insert, update, delete, truncate on public.promos from anon;

-- Start a promo. Stock staff (the "Stock list" tick) and owners.
create or replace function public.promo_start(p_label text, p_theme text default 'plain') returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public._require_role('inventory');
  insert into public.promos (label, theme) values (trim(p_label), coalesce(p_theme, 'plain')) returning id into v_id;
  return v_id;
end;
$$;

-- Put toys on a promo at the prices given: [{"id": "...", "price": 150, "face": "santa"}].
-- The page works the prices out from the discount and shows them first.
-- Each new price must be below the toy's normal price. Returns how many
-- toys were put on the promo.
create or replace function public.promo_add_toys(p_promo uuid, p_items jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  perform public._require_role('inventory');
  if not exists (select 1 from public.promos where id = p_promo and active) then
    raise exception 'That promo has ended. Start a new one.';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_items) as x(id uuid, price int)
    join public.toys t on t.id = x.id
    where x.price is null or x.price < 0 or x.price >= t.price
  ) then
    raise exception 'Each promo price must be lower than the toy''s normal price.';
  end if;
  update public.toys t
     set promo_id = p_promo, sale_price = x.price, is_special = false,
         promo_face = case when x.face in ('santa', 'elf') then x.face else t.promo_face end
    from jsonb_to_recordset(p_items) as x(id uuid, price int, face text)
   where t.id = x.id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Take toys off their promo: back to their normal price.
create or replace function public.promo_remove_toys(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  perform public._require_role('inventory');
  update public.toys set promo_id = null, sale_price = null, promo_face = null
   where id = any(p_ids) and promo_id is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- End a promo: every toy on it goes back to its normal price and the tag
-- comes off the website.
create or replace function public.promo_end(p_promo uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  perform public._require_role('inventory');
  update public.toys set promo_id = null, sale_price = null, promo_face = null where promo_id = p_promo;
  get diagnostics v_count = row_count;
  update public.promos set active = false, ended_at = now() where id = p_promo and active;
  return v_count;
end;
$$;

-- Change the face on one toy's Christmas tag (null = picked from the kind of toy).
create or replace function public.promo_set_face(p_id uuid, p_face text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_role('inventory');
  update public.toys set promo_face = case when p_face in ('santa', 'elf') then p_face end where id = p_id;
end;
$$;

revoke execute on function public.promo_start(text, text) from public, anon;
revoke execute on function public.promo_add_toys(uuid, jsonb) from public, anon;
revoke execute on function public.promo_remove_toys(uuid[]) from public, anon;
revoke execute on function public.promo_end(uuid) from public, anon;
revoke execute on function public.promo_set_face(uuid, text) from public, anon;
grant execute on function public.promo_start(text, text) to authenticated;
grant execute on function public.promo_add_toys(uuid, jsonb) to authenticated;
grant execute on function public.promo_remove_toys(uuid[]) to authenticated;
grant execute on function public.promo_end(uuid) to authenticated;
grant execute on function public.promo_set_face(uuid, text) to authenticated;

-- The shop refreshes itself when a promo starts or ends.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'promos') then
    alter publication supabase_realtime add table public.promos;
  end if;
end $$;
