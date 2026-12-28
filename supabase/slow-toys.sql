-- =====================================================================
-- Slow toys (paste into Supabase > SQL Editor > Run). Safe to run more
-- than once. Run after promos.sql and sale-alerts.sql. Nothing in the shop changes.
--
-- A toy on the website for 30 days or more is "due for a price check".
-- The owner looks at each one in the staff app (Stock > Slow toys) and
-- either keeps the price (it comes back on the list 30 days later) or
-- picks it for a promo, which still only shows on the website once they
-- confirm in Promos. Every Monday from 08:00 the Morning to-do alert says
-- how many toys are due.
-- =====================================================================

-- When someone last chose "Keep the price" for this toy.
alter table public.toys add column if not exists slow_checked_at timestamptz;

-- Live toys due for a price check at p_at.
create or replace function public.slow_due_count(p_at timestamptz default now()) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.toys t
  where t.status = 'available' and t.quantity > 0 and t.promo_id is null
    and (t.sale_price is null or t.sale_price >= t.price)
    and greatest(t.restocked_at, coalesce(t.approved_at, t.created_at)) < p_at - interval '30 days'
    and (t.slow_checked_at is null or t.slow_checked_at < p_at - interval '30 days')
$$;

-- "Keep the price" (p_keep true) or undo it (false). Same tick as Promos.
create or replace function public.slow_keep(p_ids uuid[], p_keep boolean default true) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform public._require_role('inventory');
  update public.toys set slow_checked_at = case when p_keep then now() end
  where id = any(coalesce(p_ids, '{}'));
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke execute on function public.slow_due_count(timestamptz) from public, anon;
grant execute on function public.slow_due_count(timestamptz) to authenticated;
revoke execute on function public.slow_keep(uuid[], boolean) from public, anon;
grant execute on function public.slow_keep(uuid[], boolean) to authenticated;

-- The timed checks, now with the Monday slow toys line (same as sale-alerts.sql).
create or replace function public.alerts_tick(p_at timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_local timestamp := p_at at time zone 'Africa/Lusaka';
  v_day text := to_char(v_local, 'YYYY-MM-DD');
  v_hour int := extract(hour from v_local);
  v_days int := coalesce((select collect_days from public.settings where id = 1), 3);
  v_new int := 0;
  r record;
  n int; m int; k int;
  v_codes text;
begin
  -- Website orders whose hold runs out within 30 minutes.
  for r in select id, code, customer_name, hold_until from public.orders
            where status = 'held' and channel = 'online'
              and hold_until between p_at and p_at + interval '30 minutes' loop
    if public._alert_add('waiting', 'Order ' || r.code || ' is waiting',
         split_part(r.customer_name, ' ', 1) || '''s hold runs out at '
           || to_char(r.hold_until at time zone 'Africa/Lusaka', 'HH24:MI') || '. Confirm it on WhatsApp to keep the toys for them.',
         '#orders', 'wait:' || r.code, 'wait:' || r.id) then
      v_new := v_new + 1;
    end if;
  end loop;

  -- From 10:00, once a day: pickup orders not collected after some days.
  if v_hour >= 10 then
    select count(*), string_agg(code, ', ' order by since) filter (where rn <= 3)
      into n, v_codes
      from (select code, coalesce(packed_at, paid_at, created_at) since,
                   row_number() over (order by coalesce(packed_at, paid_at, created_at)) rn
              from public.orders
             where channel = 'online' and delivery_method = 'pickup'
               and status in ('confirmed', 'paid', 'packed')
               and coalesce(packed_at, paid_at, created_at) < p_at - make_interval(days => v_days)) x;
    if n > 0 and public._alert_add('collect',
         n || ' order' || case when n = 1 then ' has' else 's have' end || ' not been collected',
         'Waiting more than ' || v_days || ' day' || case when v_days = 1 then '' else 's' end || ': '
           || v_codes || case when n > 3 then ' and ' || (n - 3) || ' more' else '' end || '. Send the customer a reminder.',
         '#orders', 'collect', 'collect:' || v_day) then
      v_new := v_new + 1;
    end if;
  end if;

  -- From 08:00, once a day: things waiting for someone to do.
  if v_hour >= 8 then
    select count(*) filter (where status = 'review'),
           count(*) filter (where image_path is null and photo_path is null
                              and quantity > 0 and status not in ('hidden', 'damaged', 'sold'))
      into n, m from public.toys;
    select count(*) into k from public.orders where status = 'held' and channel = 'online';
    if n + m + k > 0 and public._alert_add('reminders', 'Today''s to-do',
         concat_ws(' · ',
           case when n > 0 then n || ' toy' || case when n = 1 then '' else 's' end || ' to review' end,
           case when m > 0 then m || ' toy' || case when m = 1 then '' else 's' end || ' need a photo' end,
           case when k > 0 then k || ' order' || case when k = 1 then '' else 's' end || ' to confirm' end),
         '#home', 'reminders', 'reminders:' || v_day) then
      v_new := v_new + 1;
    end if;
  end if;

  -- Mondays from 08:00, once a week: slow toys due for a price check
  -- (30+ days on the site, no promo, not kept at full price lately).
  -- Nothing changes on the website until someone confirms in Slow toys.
  if extract(isodow from v_local) = 1 and v_hour >= 8 then
    begin
      n := public.slow_due_count(p_at);
    exception when undefined_function then
      n := 0; -- slow-toys.sql not run yet
    end;
    if n > 0 and public._alert_add('reminders',
         n || ' slow toy' || case when n = 1 then ' is' else 's are' end || ' due for a price check',
         'On the site 30 days or more. Keep the price or pick them for a promo. Nothing changes on the website until you confirm.',
         '#slow', 'slow', 'slow:' || v_day) then
      v_new := v_new + 1;
    end if;
  end if;

  -- From 18:00, once a day: today's sales.
  if v_hour >= 18 then
    select count(*) filter (where channel = 'shop'), coalesce(sum(total), 0)::int,
           count(*) filter (where channel = 'online')
      into n, m, k
      from public.orders
     where status in ('paid', 'packed', 'sent', 'delivered')
       and coalesce(paid_at, created_at) >= (date_trunc('day', v_local) at time zone 'Africa/Lusaka');
    if public._alert_add('summary', 'Today: K' || m,
         n || ' till sale' || case when n = 1 then '' else 's' end || ' · '
           || k || ' website order' || case when k = 1 then '' else 's' end || ' paid',
         '#till', 'summary', 'summary:' || v_day) then
      v_new := v_new + 1;
    end if;
  end if;

  if v_new > 0 then
    perform public._alerts_kick();
  end if;
  -- Keep the queue small.
  delete from public.alert_queue where created_at < now() - interval '30 days';
  return v_new;
end;
$$;
revoke all on function public.alerts_tick(timestamptz) from public, anon, authenticated;
