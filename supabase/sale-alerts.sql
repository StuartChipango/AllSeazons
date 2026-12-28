-- =====================================================================
-- Sale alerts: a "cha-ching" notification on staff phones every time a
-- customer places an order on the website.
--
-- Run this once in Supabase > SQL Editor (it is safe to run again).
-- Then deploy the sale-alert edge function (see SETUP.md, "Sale alerts").
--
-- How it works:
--   1. A staff phone taps "Turn on sale alerts" in the staff app (Me page).
--      The phone's push address is saved in push_subscriptions.
--   2. A customer checks out on the website -> place_order() adds a row
--      to orders -> the trigger below asks the sale-alert edge function
--      to send the alert (through pg_net, after the order is saved).
--   3. The edge function sends a push message to every saved phone.
-- Orders that staff type in themselves (WhatsApp orders, shop sales) do
-- not ring: you already know about those.
-- =====================================================================

do $$ begin
  create extension if not exists pg_net;
exception when others then
  raise warning 'Could not turn on pg_net (Database > Extensions > pg_net): %', sqlerrm;
end $$;

-- Each phone (or browser) that wants sale alerts.
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  staff_email text,
  device text,
  created_at timestamptz not null default now(),
  last_sent_at timestamptz
);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_subs_staff_read on public.push_subscriptions;
create policy push_subs_staff_read on public.push_subscriptions
  for select to authenticated using (public.is_staff());
grant select on public.push_subscriptions to authenticated;

-- The shop's own push keys. Made by the edge function the first time it
-- runs. Nobody but the edge function (service role) can read this table.
create table if not exists public.push_keys (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  private_jwk jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.push_keys enable row level security;
revoke all on public.push_keys from anon, authenticated;

-- So each order only rings once.
alter table public.orders add column if not exists alerted_at timestamptz;

-- Staff phone: start or stop getting alerts.
create or replace function public.push_subscribe(p_sub jsonb, p_device text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_endpoint text := p_sub->>'endpoint';
begin
  if not public.is_staff() then
    raise exception 'Staff only.' using errcode = '42501';
  end if;
  if v_endpoint is null or v_endpoint !~ '^https://' or p_sub#>>'{keys,p256dh}' is null or p_sub#>>'{keys,auth}' is null then
    raise exception 'This phone gave an incomplete push address. Try again.';
  end if;
  insert into public.push_subscriptions (endpoint, p256dh, auth, staff_email, device)
  values (v_endpoint, p_sub#>>'{keys,p256dh}', p_sub#>>'{keys,auth}', public._my_email(), left(p_device, 120))
  on conflict (endpoint) do update
    set p256dh = excluded.p256dh, auth = excluded.auth,
        staff_email = excluded.staff_email, device = excluded.device;
end;
$$;

create or replace function public.push_unsubscribe(p_endpoint text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then
    raise exception 'Staff only.' using errcode = '42501';
  end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
end;
$$;

revoke all on function public.push_subscribe(jsonb, text) from public, anon;
revoke all on function public.push_unsubscribe(text) from public, anon;
grant execute on function public.push_subscribe(jsonb, text) to authenticated;
grant execute on function public.push_unsubscribe(text) to authenticated;

-- Where the edge function lives. Change this only if the Supabase project changes.
create or replace function public._sale_alert_url() returns text
language sql immutable as $$
  select 'https://bibeeobkgrrrvvrwebpp.supabase.co/functions/v1/sale-alert'
$$;

-- After a customer's website order is saved, ask the edge function to ring.
-- pg_net sends the request only once the order is committed, so a checkout
-- that fails never rings. Anything going wrong here never stops an order.
create or replace function public._alert_new_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.channel <> 'online' or public.is_staff() then
    return new;
  end if;
  begin
    perform net.http_post(
      url := public._sale_alert_url(),
      body := jsonb_build_object('order_id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 10000
    );
  exception when others then
    raise warning 'sale alert not sent: %', sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists orders_sale_alert on public.orders;
create trigger orders_sale_alert after insert on public.orders
  for each row execute function public._alert_new_order();

-- =====================================================================
-- More alerts, each one switched on or off per phone (Me > Alerts).
--   order     new website order (on by default)
--   sale      every sale at the shop till
--   low_stock a toy with several in stock is down to its last few
--   waiting   a website order's hold runs out in 30 minutes
--   collect   paid or confirmed pickup orders not collected after some days
--   reminders 08:00: toys waiting for review, toys with no photo
--   summary   18:00: the day's sales
-- Instant alerts and timed checks go into alert_queue; the sale-alert edge
-- function sends each one only to phones that have that switch on.
-- A timer (pg_cron) runs the timed checks every 15 minutes.
-- =====================================================================

alter table public.push_subscriptions add column if not exists alerts text[] not null default '{order}';

-- When "low stock" and "not collected" ring (the owner can change these).
alter table public.settings add column if not exists low_stock_at int not null default 1 check (low_stock_at between 0 and 50);
alter table public.settings add column if not exists collect_days int not null default 3 check (collect_days between 1 and 60);

create table if not exists public.alert_queue (
  id bigserial primary key,
  kind text not null check (kind in ('order', 'sale', 'low_stock', 'waiting', 'collect', 'reminders', 'summary')),
  title text not null,
  body text not null default '',
  url text not null default '#home',
  tag text,
  -- Same key twice = the same alert; it is only queued once.
  dedupe text unique,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.alert_queue enable row level security;
revoke all on public.alert_queue from anon, authenticated;

-- This phone's switches. Only the alert kinds above are kept.
create or replace function public.push_set_alerts(p_endpoint text, p_alerts text[]) returns text[]
language plpgsql security definer set search_path = public as $$
declare
  v text[];
begin
  if not public.is_staff() then
    raise exception 'Staff only.' using errcode = '42501';
  end if;
  update public.push_subscriptions
     set alerts = array(select distinct k from unnest(coalesce(p_alerts, '{}')) k
                        where k in ('order', 'sale', 'low_stock', 'waiting', 'collect', 'reminders', 'summary') order by k)
   where endpoint = p_endpoint
  returning alerts into v;
  if v is null then
    raise exception 'Turn alerts on for this phone first.';
  end if;
  return v;
end;
$$;
revoke all on function public.push_set_alerts(text, text[]) from public, anon;
grant execute on function public.push_set_alerts(text, text[]) to authenticated;

-- Ask the edge function to send whatever is queued (after this commits).
create or replace function public._alerts_kick() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := public._sale_alert_url(),
    body := '{"action": "send"}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000
  );
exception when others then
  raise warning 'alerts not sent: %', sqlerrm;
end;
$$;

create or replace function public._alert_add(p_kind text, p_title text, p_body text, p_url text, p_tag text, p_dedupe text default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  -- Nobody wants this kind of alert: don't queue it.
  if not exists (select 1 from public.push_subscriptions where p_kind = any(alerts)) then
    return false;
  end if;
  insert into public.alert_queue (kind, title, body, url, tag, dedupe)
  values (p_kind, p_title, coalesce(p_body, ''), coalesce(p_url, '#home'), p_tag, p_dedupe)
  on conflict (dedupe) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- Edge function only: take the alerts waiting to go out.
create or replace function public.alerts_take() returns setof public.alert_queue
language sql security definer set search_path = public as $$
  update public.alert_queue set sent_at = now()
   where id in (select id from public.alert_queue where sent_at is null
                  and created_at > now() - interval '1 day' order by id limit 20 for update skip locked)
  returning *;
$$;
revoke all on function public.alerts_take() from public, anon, authenticated;

-- A sale at the till.
create or replace function public._alert_till_sale() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.channel = 'shop' and new.status = 'paid' and new.status is distinct from old.status then
    if public._alert_add('sale', 'Till sale K' || new.total,
         new.code || ' · ' || new.item_count || ' toy' || case when new.item_count = 1 then '' else 's' end
           || coalesce(' · ' || nullif(new.sold_by, ''), ''),
         '#till', new.code, 'sale:' || new.id) then
      perform public._alerts_kick();
    end if;
  end if;
  return new;
exception when others then
  raise warning 'till sale alert: %', sqlerrm;
  return new;
end;
$$;
drop trigger if exists orders_till_sale_alert on public.orders;
create trigger orders_till_sale_alert after insert or update of status on public.orders
  for each row execute function public._alert_till_sale();

-- A toy that had several in stock is down to the last few (or sold out).
-- Toys that only ever had one do not ring.
create or replace function public._alert_low_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_at int := coalesce((select low_stock_at from public.settings where id = 1), 1);
begin
  if new.quantity < old.quantity and old.quantity > greatest(v_at, 1) and new.quantity <= v_at
     and new.status not in ('hidden', 'damaged') then
    if public._alert_add('low_stock',
         case when new.quantity = 0 then 'Sold out: ' || new.name else 'Low stock: ' || new.name end,
         case when new.quantity = 0 then new.code || ' · none left' else new.code || ' · only ' || new.quantity || ' left' end,
         '#stock', 'low:' || new.code, 'low:' || new.id || ':' || new.quantity || ':' || to_char(now(), 'YYYYMMDDHH24')) then
      perform public._alerts_kick();
    end if;
  end if;
  return new;
exception when others then
  raise warning 'low stock alert: %', sqlerrm;
  return new;
end;
$$;
drop trigger if exists toys_low_stock_alert on public.toys;
create trigger toys_low_stock_alert after update of quantity on public.toys
  for each row execute function public._alert_low_stock();

-- The timed checks. Safe to run as often as you like: each alert is only
-- queued once. Returns how many new alerts it queued.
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

-- The timer: every 15 minutes.
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('shop-alerts', '*/15 * * * *', 'select public.alerts_tick()');
exception when others then
  raise warning 'Could not start the alerts timer (Database > Extensions > pg_cron): %', sqlerrm;
end $$;
