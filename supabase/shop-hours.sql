-- =====================================================================
-- Shop hours for order holds (paste into Supabase > SQL Editor > Run).
-- Safe to run more than once.
--
-- A website order holds its toys for settings.hold_minutes (2 hours) of
-- OPEN shop time, not clock time. An order at 23:00 on Friday is held
-- until 11:00 on Saturday, two hours after the shop opens, so the hold
-- no longer runs out while nobody is at the shop to confirm it.
--
-- Shop hours: open_days (1 = Monday ... 7 = Sunday), open_from, open_to,
-- all in Lusaka time.
-- =====================================================================

alter table public.settings add column if not exists open_days int[] not null default '{1,2,3,4,5,6}';
alter table public.settings add column if not exists open_from time not null default '09:00';
alter table public.settings add column if not exists open_to time not null default '17:00';

-- When a hold that starts at p_from ends, counting only open shop time.
create or replace function public.hold_end(p_from timestamptz default now(), p_minutes int default null)
returns timestamptz
language plpgsql stable security definer set search_path = public as $$
declare
  s public.settings;
  v_mins int;
  v_left interval;
  v_local timestamp := p_from at time zone 'Africa/Lusaka';
  v_day date := (p_from at time zone 'Africa/Lusaka')::date;
  v_start timestamp;
  v_end timestamp;
begin
  select * into s from public.settings where id = 1;
  v_mins := coalesce(p_minutes, s.hold_minutes, 120);
  v_left := make_interval(mins => v_mins);
  -- No usable hours: fall back to plain clock time.
  if coalesce(cardinality(s.open_days), 0) = 0 or s.open_from is null or s.open_to is null
     or s.open_to <= s.open_from then
    return p_from + v_left;
  end if;
  for i in 0..21 loop
    if extract(isodow from v_day)::int = any(s.open_days) then
      v_start := greatest(v_local, v_day + s.open_from);
      v_end := v_day + s.open_to;
      if v_start < v_end then
        if v_start + v_left <= v_end then
          return (v_start + v_left) at time zone 'Africa/Lusaka';
        end if;
        v_left := v_left - (v_end - v_start);
      end if;
    end if;
    v_day := v_day + 1;
  end loop;
  return p_from + make_interval(mins => v_mins);
end;
$$;
grant execute on function public.hold_end(timestamptz, int) to anon, authenticated;

-- Use it wherever a hold starts: a new website order, and staff reopening
-- an order. Patches the live functions in place, so nothing else in them
-- changes.
do $$
declare
  v_def text;
  v_fn regprocedure;
  v_old text;
  v_new text;
begin
  foreach v_fn in array array['public.place_order(jsonb,jsonb)'::regprocedure,
                               'public.set_order_status(uuid,text)'::regprocedure] loop
    v_def := pg_get_functiondef(v_fn);
    if position('public.hold_end(' in v_def) > 0 then
      continue;  -- already done
    end if;
    v_old := v_def;
    v_new := replace(v_def, 'now() + make_interval(mins => s.hold_minutes)', 'public.hold_end(now(), s.hold_minutes)');
    v_new := replace(v_new, 'now() + make_interval(mins => (select hold_minutes from public.settings where id = 1))',
                     'public.hold_end(now())');
    if v_new = v_old then
      raise exception 'Could not find the hold line in %', v_fn;
    end if;
    execute v_new;
  end loop;
end $$;
