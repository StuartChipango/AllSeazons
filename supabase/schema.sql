-- =====================================================================
-- All Seazons Play: database for the online shop and staff app.
--
-- Paste this whole file into Supabase > SQL Editor and press Run.
-- It is safe to run again later: it only adds what is missing and
-- refreshes the functions and security rules.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Staff: only people listed here can use the staff app.
-- ---------------------------------------------------------------------
create table if not exists public.staff (
  email text primary key,
  name text,
  created_at timestamptz not null default now()
);
-- What each person may do: the owner ticks it per person in Settings, Team.
--   owner     = everything, including the owner-only parts (team, shop
--               settings, books, visitors, who did what, refunds)
--   till      = sell at the till at the set prices, see own sales today
--   till_all  = see everyone's till sales and the day's cash-up
--   prices    = change a price when selling or relisting a toy
--   orders    = online and WhatsApp orders, delivery fees
--   upload    = snap and upload toy photos (new toys wait in Review)
--   review    = fix and approve new toys for the website
--   inventory = the stock list (edit any toy, import, export) and boxes
--   catalog   = catalog links and pictures, social media packs
--   posts     = the post maker
--   receipts  = hand in receipts for the books
-- Staff who were here before roles existed become owners.
alter table public.staff add column if not exists roles text[];
update public.staff set roles = '{owner}' where roles is null;
alter table public.staff alter column roles set default '{}';
alter table public.staff alter column roles set not null;
alter table public.staff drop constraint if exists staff_roles_check;
-- The old broad jobs (Stock, Sales) become the tick boxes they covered,
-- so nobody loses anything. Runs once: the old names are gone afterwards.
update public.staff set roles = array(select distinct r from unnest(
    array_remove(array_remove(roles, 'stock'), 'sales')
    || case when 'stock' = any(roles) then array['upload', 'review', 'inventory', 'catalog', 'prices', 'posts', 'receipts'] else '{}'::text[] end
    || case when 'sales' = any(roles) then array['orders', 'till', 'till_all', 'posts', 'receipts'] else '{}'::text[] end) r order by r)
where roles && array['stock', 'sales'];
alter table public.staff add constraint staff_roles_check
  check (roles <@ array['owner', 'till', 'till_all', 'prices', 'orders', 'upload', 'review', 'inventory', 'catalog', 'posts', 'receipts']::text[]);
-- Switched off = cannot sign in or do anything (e.g. a lost phone).
alter table public.staff add column if not exists active boolean not null default true;
-- The sign-in name for staff without an email address ("sales1").
alter table public.staff add column if not exists login text;

create or replace function public._my_email() returns text
language sql stable as $$
  select lower(coalesce(auth.jwt()->>'email', ''));
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff
    where lower(email) = public._my_email() and active
  );
$$;

-- True when the signed-in person has this role (owners have every role).
create or replace function public.has_role(p_role text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff
    where lower(email) = public._my_email() and active
      and ('owner' = any(roles) or p_role = any(roles))
  );
$$;

-- True when the signed-in person has any one of these ticks (owners have all).
create or replace function public.has_any(p_roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff
    where lower(email) = public._my_email() and active
      and ('owner' = any(roles) or roles && p_roles)
  );
$$;

-- The signed-in person's own staff record (name and roles), for the app.
create or replace function public.my_staff() returns public.staff
language sql stable security definer set search_path = public as $$
  select * from public.staff where lower(email) = public._my_email() and active;
$$;

-- ---------------------------------------------------------------------
-- Shop settings (one row).
-- ---------------------------------------------------------------------
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  shop_name text not null default 'All Seazons Play',
  whatsapp_number text not null default '260970000000',
  hold_minutes int not null default 120 check (hold_minutes between 10 and 10080),
  medium_from int not null default 2 check (medium_from >= 2),
  large_from int not null default 5 check (large_from >= 3),
  pickup_note text not null default 'We will send you the pickup location on WhatsApp.',
  yango_note text not null default 'The Yango delivery fee is paid to the driver.',
  courier_note text not null default 'You collect the parcel from the courier office in your town.',
  announcement text,
  weekly_goal int not null default 2000,
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;
-- Added to every courier fee: packaging, and a rider to the courier office.
alter table public.settings add column if not exists packaging_fee int not null default 40 check (packaging_fee >= 0);
-- Big banner at the top of the shop: its headline (the toys in it are toys.is_featured).
alter table public.settings add column if not exists hero_title text;
-- Review pages for the short links on every receipt (allseazons.shop/g and /f).
alter table public.settings add column if not exists google_review_url text check (google_review_url ~ '^https://');
alter table public.settings add column if not exists facebook_review_url text check (facebook_review_url ~ '^https://');
update public.settings set facebook_review_url = 'https://www.facebook.com/allseazons.play.store/reviews' where id = 1 and facebook_review_url is null;
-- A rough Yango fee from the shop, shown in the basket ("about K60 to K120").
-- Empty until staff set it in Settings, so the shop never shows a made-up price.
alter table public.settings add column if not exists yango_from int check (yango_from is null or yango_from >= 0);
alter table public.settings add column if not exists yango_to int check (yango_to is null or yango_to >= 0);

-- Shop hours: holds on website orders count only open time (see shop-hours.sql).
alter table public.settings add column if not exists open_days int[] not null default '{1,2,3,4,5,6}';
alter table public.settings add column if not exists open_from time not null default '08:00';
alter table public.settings add column if not exists open_to time not null default '18:00';

-- Mobile money withdrawal charges (Dec 2026). A parent who pays by MTN or
-- Airtel Money adds the network's withdrawal charge, shown on its own line
-- in the basket and on WhatsApp. Staff keep the bands in Settings.
-- Each band: up to `max` kwacha costs `fee`. The shop's code falls back to
-- the same tables (lib.js MOMO_FEES) if this column is missing.
-- Airtel: Airtel Zambia tariff guide, effective 4 Jan 2026.
-- MTN: no table on MTN Zambia's site; bands from two fee sites, Dec 2026.
alter table public.settings add column if not exists momo_fees jsonb not null default '{
  "airtel": [{"max":150,"fee":2.5},{"max":300,"fee":5},{"max":500,"fee":10},{"max":1000,"fee":20},{"max":3000,"fee":35},{"max":5000,"fee":55},{"max":10000,"fee":60}],
  "mtn": [{"max":150,"fee":2.5},{"max":300,"fee":5},{"max":500,"fee":10},{"max":1000,"fee":20},{"max":2000,"fee":30},{"max":3000,"fee":40},{"max":5000,"fee":55},{"max":10000,"fee":60}]
}'::jsonb;
alter table public.settings drop constraint if exists settings_momo_fees_check;
alter table public.settings add constraint settings_momo_fees_check
  check (jsonb_typeof(momo_fees) = 'object'
         and jsonb_typeof(momo_fees->'mtn') = 'array' and jsonb_array_length(momo_fees->'mtn') > 0
         and jsonb_typeof(momo_fees->'airtel') = 'array' and jsonb_array_length(momo_fees->'airtel') > 0);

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


create table if not exists public.price_tiers (
  price int primary key check (price > 0)
);
insert into public.price_tiers (price)
values (30), (50), (70), (100), (120), (150), (180), (200), (250), (300), (350), (400)
on conflict do nothing;

create table if not exists public.categories (
  name text primary key,
  sort int not null default 0
);
insert into public.categories (name, sort) values
  ('Dolls & Accessories', 1), ('Cars & Vehicles', 2), ('Building & Blocks', 3),
  ('Soft Toys', 4), ('Baby & Toddler', 5), ('Puzzles & Games', 6),
  ('Action Figures', 7), ('Pretend Play', 8), ('Learning Toys', 9),
  ('Outdoor & Sports', 10), ('Books', 11), ('Other', 99)
on conflict do nothing;

-- Out-of-town courier destinations. A blank fee means "confirmed on WhatsApp".
create table if not exists public.towns (
  id serial primary key,
  name text not null unique,
  courier text,
  fee_small int check (fee_small >= 0),
  fee_medium int check (fee_medium >= 0),
  fee_large int check (fee_large >= 0),
  active boolean not null default true
);
insert into public.towns (name) values
  ('Kitwe'), ('Ndola'), ('Kabwe'), ('Livingstone'), ('Chipata'), ('Solwezi'),
  ('Chingola'), ('Mufulira'), ('Kasama'), ('Mansa'), ('Choma'), ('Mongu')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Boxes: each bulk purchase, so we know the cost per toy.
-- ---------------------------------------------------------------------
create table if not exists public.boxes (
  id text primary key,
  purchased_on date,
  supplier text,
  cost numeric(12,2) not null default 0,
  delivery numeric(12,2) not null default 0,
  other numeric(12,2) not null default 0,
  expected_count int,
  notes text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Toys. Pre-loved toys are usually quantity 1; new toys can have more.
--   review    = uploaded, waiting for your approval (not in the shop)
--   available = in the shop
--   reserved  = held by a customer's order (shown as "on hold")
--   sold      = sold, shown in the shop's Sold section
--   damaged / hidden = kept in inventory, not shown in the shop
-- ---------------------------------------------------------------------
create sequence if not exists public.toy_code_seq start 1;

create table if not exists public.toys (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('AS-' || lpad(nextval('public.toy_code_seq')::text, 4, '0')),
  name text not null default 'New toy',
  audience text not null default 'neutral' check (audience in ('boys', 'girls', 'neutral')),
  condition text not null default 'used' check (condition in ('used', 'new')),
  category text,
  age_range text,
  brand text,
  description text,
  price int not null default 50 check (price >= 0),
  sale_price int check (sale_price >= 0),
  is_special boolean not null default false,
  quantity int not null default 1 check (quantity >= 0),
  status text not null default 'review'
    check (status in ('review', 'available', 'reserved', 'sold', 'damaged', 'hidden')),
  box_id text references public.boxes(id) on update cascade on delete set null,
  raw_path text,
  image_path text,
  ai_labels jsonb,
  needs_attention boolean not null default false,
  legacy_id text,
  sold_count int not null default 0,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  sold_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists toys_status_idx on public.toys (status);
create index if not exists toys_box_idx on public.toys (box_id);
alter table public.toys add column if not exists legacy_id text;
-- Small line above the name on the picture ("Big & Small" over "Barbie Set").
alter table public.toys add column if not exists tagline text;
-- Where the toy is in the photo, [left, top, right, bottom] as fractions,
-- so the frame can fill the window without cutting the toy.
alter table public.toys add column if not exists focus jsonb;
-- The owner's own zoom and position of the photo in the frame ({zoom, cx, cy}); null = automatic.
alter table public.toys add column if not exists framing jsonb;
-- A Claude pack gave a cutout of the toy and a toy-free background (raw
-- bucket: <id>-cut.png, <id>-plate.jpg), so it can pop out of the frame.
alter table public.toys add column if not exists has_cutout boolean not null default false;
-- A toy the till typed in on the spot (it was not on the system yet). It stays
-- off the website until someone adds a photo; the till can still sell it.
alter table public.toys add column if not exists till_added_at timestamptz;
alter table public.toys add column if not exists till_added_by text;
-- The plain photo the website shows (toys bucket). image_path is the
-- branded, framed picture for social media.
alter table public.toys add column if not exists photo_path text;
-- More photos and videos for the toy's shop page: [{"path": ..., "type": "image" | "video"}].
alter table public.toys add column if not exists media jsonb not null default '[]'::jsonb;
-- When a sold-out toy was put back on sale with new stock. The shop shows a
-- small "New stock" tag for 14 days after this.
alter table public.toys add column if not exists restocked_at timestamptz;
-- A small copy of the plain photo (480 px) for the shop's toy cards, so
-- phones load a few KB per toy instead of the full photo.
alter table public.toys add column if not exists thumb_path text;
-- In the big banner at the top of the shop (the toy or toys of the week).
alter table public.toys add column if not exists is_featured boolean not null default false;

-- ---------------------------------------------------------------------
-- Orders.
--   held      = customer tapped Checkout; toys held until hold_until
--   confirmed = you confirmed on WhatsApp; toys held with no time limit
--   paid -> packed -> sent -> delivered
--   cancelled / expired = toys went back on sale
-- ---------------------------------------------------------------------
create sequence if not exists public.order_code_seq start 1001;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('ORD-' || nextval('public.order_code_seq')::text),
  link_key text not null default encode(gen_random_bytes(5), 'hex'),
  channel text not null default 'online' check (channel in ('online', 'shop')),
  status text not null default 'held'
    check (status in ('held', 'confirmed', 'paid', 'packed', 'sent', 'delivered', 'cancelled', 'expired')),
  customer_name text not null,
  phone text,
  location text check (location in ('lusaka', 'out_of_town', 'shop')),
  town text,
  courier text,
  delivery_method text check (delivery_method in ('pickup', 'yango', 'courier', 'walk_in')),
  address text,
  note text,
  parcel_size text check (parcel_size in ('small', 'medium', 'large')),
  item_count int not null default 0,
  subtotal int not null default 0,
  delivery_fee int,
  total int not null default 0,
  staff_note text,
  hold_until timestamptz,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  packed_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  updated_at timestamptz not null default now()
);
-- Out-of-town orders: the suggested courier fee shown at checkout. The
-- real fee (delivery_fee) is set by staff once the parcel is packed,
-- because Platinum charges by parcel size.
alter table public.orders add column if not exists delivery_estimate int;
-- Shop sales at the till: how the customer paid, the cash handed over
-- (so the receipt shows the change) and who was on the till.
alter table public.orders add column if not exists payment_method text;
alter table public.orders drop constraint if exists orders_payment_method_check;
alter table public.orders add constraint orders_payment_method_check
  check (payment_method in ('cash', 'mtn', 'airtel', 'card', 'bank', 'other'));
alter table public.orders add column if not exists cash_given int check (cash_given >= 0);
alter table public.orders add column if not exists sold_by text;
-- A discount the till gave on the whole sale (kwacha). subtotal and total
-- are what the customer paid after it, so the Books count the real money.
alter table public.orders add column if not exists discount int not null default 0 check (discount >= 0);
-- Out of town (Platinum): our packing and drop-off fee taken at checkout.
-- delivery_fee = packing_fee + Platinum's fee once staff set it.
alter table public.orders add column if not exists packing_fee int check (packing_fee is null or packing_fee >= 0);
create index if not exists orders_status_idx on public.orders (status);
create index if not exists orders_shop_day_idx on public.orders (channel, paid_at);
create index if not exists orders_phone_idx on public.orders (phone);

create table if not exists public.order_items (
  id bigserial primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  toy_id uuid references public.toys(id) on delete set null,
  toy_code text,
  name text not null,
  condition text,
  price int not null,
  qty int not null default 1 check (qty > 0),
  image_path text
);
create index if not exists order_items_order_idx on public.order_items (order_id);
create index if not exists order_items_toy_idx on public.order_items (toy_id);

-- Keep updated_at fresh.
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists toys_touch on public.toys;
create trigger toys_touch before update on public.toys
  for each row execute function public.touch_updated_at();
drop trigger if exists orders_touch on public.orders;
create trigger orders_touch before update on public.orders
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- Activity: who did what, written automatically. Only staff actions are
-- recorded (customers placing orders are not).
-- ---------------------------------------------------------------------
create table if not exists public.activity (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor text not null,
  actor_name text,
  action text not null,
  toy_id uuid,
  order_id uuid,
  summary text not null
);
create index if not exists activity_at_idx on public.activity (at desc);
create index if not exists activity_actor_idx on public.activity (actor, at desc);

create or replace function public._log(p_action text, p_summary text, p_toy uuid default null, p_order uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := public._my_email();
begin
  if v_email = '' then return; end if;
  insert into public.activity (actor, actor_name, action, toy_id, order_id, summary)
  values (v_email, (select name from public.staff where lower(email) = v_email), p_action, p_toy, p_order, p_summary);
end;
$$;

create or replace function public._log_toy() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public._log('toy_added', 'Added a toy (' || new.code || ')', new.id);
  elsif tg_op = 'DELETE' then
    perform public._log('toy_deleted', 'Deleted ' || old.name || ' (' || old.code || ')', null);
    return old;
  else
    if new.status is distinct from old.status and not (old.status in ('available', 'reserved') and new.status in ('available', 'reserved')) then
      perform public._log(case when old.status = 'review' and new.status = 'available' then 'toy_approved' else 'toy_status' end,
        case when old.status = 'review' and new.status = 'available' then 'Approved ' || new.name || ' (' || new.code || ') for the shop'
             else new.name || ' (' || new.code || '): ' || old.status || ' to ' || new.status end, new.id);
    end if;
    if new.price is distinct from old.price or new.sale_price is distinct from old.sale_price then
      perform public._log('toy_price', new.name || ' (' || new.code || ') price K' || old.price || ' to K' || new.price
        || case when new.sale_price is not null then ', sale K' || new.sale_price else '' end, new.id);
    end if;
    if new.name is distinct from old.name and old.name <> 'New toy' then
      perform public._log('toy_renamed', old.name || ' renamed to ' || new.name || ' (' || new.code || ')', new.id);
    end if;
    if new.quantity is distinct from old.quantity and new.status = old.status then
      perform public._log('toy_quantity', new.name || ' (' || new.code || ') quantity ' || old.quantity || ' to ' || new.quantity, new.id);
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists toys_log on public.toys;
create trigger toys_log after insert or update or delete on public.toys
  for each row execute function public._log_toy();

create or replace function public._log_order() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.channel = 'shop' then
    perform public._log('shop_sale', 'Shop sale ' || new.code, null, new.id);
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status and not (new.channel = 'shop' and old.status = 'held') then
    perform public._log('order_' || new.status, 'Order ' || new.code || ' (' || new.customer_name || '): ' || old.status || ' to ' || new.status, null, new.id);
  end if;
  return new;
end;
$$;
drop trigger if exists orders_log on public.orders;
create trigger orders_log after insert or update on public.orders
  for each row execute function public._log_order();

-- =====================================================================
-- Stock logic. Internal helpers start with an underscore and cannot be
-- called from the website directly.
-- =====================================================================

create or replace function public.parcel_size(p_count int) returns text
language sql stable set search_path = public as $$
  select case
    when p_count >= s.large_from then 'large'
    when p_count >= s.medium_from then 'medium'
    else 'small'
  end
  from public.settings s where s.id = 1;
$$;

-- Hold the toys in an order. Raises a friendly error naming any toy
-- that is no longer available, so the shop can take it out of the cart.
create or replace function public._reserve_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_missing text[] := '{}';
  v_missing_ids text[] := '{}';
begin
  for r in
    select oi.toy_id, sum(oi.qty)::int as qty, max(oi.name) as name
    from public.order_items oi
    where oi.order_id = p_order
    group by oi.toy_id
    order by oi.toy_id
  loop
    perform 1 from public.toys t
    where t.id = r.toy_id and t.status = 'available' and t.quantity >= r.qty
    for update;
    if not found then
      v_missing := v_missing || r.name;
      v_missing_ids := v_missing_ids || coalesce(r.toy_id::text, '');
    end if;
  end loop;

  if array_length(v_missing, 1) > 0 then
    raise exception 'Sorry, % just sold or went on hold: %',
      case when array_length(v_missing, 1) = 1 then 'this toy' else 'these toys' end,
      array_to_string(v_missing, ', ')
      using errcode = 'P0001', hint = 'unavailable', detail = array_to_string(v_missing_ids, ',');
  end if;

  update public.toys t
  set quantity = t.quantity - x.qty,
      status = case when t.quantity - x.qty = 0 then 'reserved' else t.status end
  from (
    select toy_id, sum(qty)::int as qty from public.order_items
    where order_id = p_order group by toy_id
  ) x
  where t.id = x.toy_id;
end;
$$;

-- Put an order's toys back on sale.
create or replace function public._restock_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.toys t
  set quantity = t.quantity + x.qty,
      status = case when t.status in ('reserved', 'sold') then 'available' else t.status end,
      sold_at = case when t.status = 'sold' then null else t.sold_at end
  from (
    select toy_id, sum(qty)::int as qty from public.order_items
    where order_id = p_order and toy_id is not null group by toy_id
  ) x
  where t.id = x.toy_id;
end;
$$;

-- Count an order's toys as sold. A toy with nothing left becomes "sold"
-- unless another open order is still holding units of it.
create or replace function public._mark_sold(p_order uuid, p_sign int default 1) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.toys t
  set sold_count = greatest(t.sold_count + p_sign * x.qty, 0),
      status = case
        when p_sign > 0 and t.quantity = 0 and t.status in ('reserved', 'available') and not exists (
          select 1 from public.order_items oi join public.orders o on o.id = oi.order_id
          where oi.toy_id = t.id and o.id <> p_order and o.status in ('held', 'confirmed')
        ) then 'sold'
        else t.status
      end,
      sold_at = case when p_sign > 0 then now() else t.sold_at end
  from (
    select toy_id, sum(qty)::int as qty from public.order_items
    where order_id = p_order and toy_id is not null group by toy_id
  ) x
  where t.id = x.toy_id;
end;
$$;

-- Release holds whose time ran out. Anyone may call this; it only ever
-- puts toys back on sale.
create or replace function public.release_expired_holds() returns int
language plpgsql security definer set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select id from public.orders
    where status = 'held' and hold_until < now()
    order by created_at
    for update skip locked
  loop
    perform public._restock_order(r.id);
    update public.orders set status = 'expired' where id = r.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- =====================================================================
-- Customer checkout. Called by the shop when the customer taps
-- "Checkout on WhatsApp". Holds the toys and returns the order summary
-- the shop puts into the WhatsApp message.
-- =====================================================================
create or replace function public.place_order(p_items jsonb, p_customer jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.settings;
  v_town public.towns;
  v_order public.orders;
  v_name text := btrim(coalesce(p_customer->>'name', ''));
  v_phone text := regexp_replace(coalesce(p_customer->>'phone', ''), '[^0-9+]', '', 'g');
  v_location text := p_customer->>'location';
  v_method text := p_customer->>'delivery_method';
  v_address text := nullif(btrim(coalesce(p_customer->>'address', '')), '');
  v_note text := nullif(btrim(coalesce(p_customer->>'note', '')), '');
  v_count int;
  v_subtotal int;
  v_estimate int;
  v_packing int;
begin
  perform public.release_expired_holds();
  select * into s from public.settings where id = 1;

  if length(v_name) < 2 then
    raise exception 'Please enter your name.' using errcode = 'P0001', hint = 'name';
  end if;
  -- The WhatsApp number is optional: the order is sent from the parent's
  -- own WhatsApp, so staff see the number there (basket fix, Dec 2026).
  if v_phone <> '' and length(regexp_replace(v_phone, '\D', '', 'g')) < 9 then
    raise exception 'Please check your WhatsApp number, or leave it empty.' using errcode = 'P0001', hint = 'phone';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Your cart is empty.' using errcode = 'P0001', hint = 'cart';
  end if;
  if jsonb_array_length(p_items) > 40 then
    raise exception 'That is a lot of toys! Please message us on WhatsApp for orders over 40 items.'
      using errcode = 'P0001', hint = 'cart';
  end if;
  if v_phone <> '' and (select count(*) from public.orders where phone = v_phone and status = 'held') >= 3 then
    raise exception 'You already have 3 orders waiting. Please finish those with us on WhatsApp first.'
      using errcode = 'P0001', hint = 'limit';
  end if;

  if v_location = 'lusaka' then
    if v_method is null or v_method not in ('pickup', 'yango') then
      raise exception 'Please choose pickup or Yango delivery.' using errcode = 'P0001', hint = 'delivery_method';
    end if;
    if v_method = 'yango' and v_address is null then
      raise exception 'Please enter your delivery address.' using errcode = 'P0001', hint = 'address';
    end if;
  elsif v_location = 'out_of_town' then
    select * into v_town from public.towns
    where id = nullif(p_customer->>'town_id', '')::int and active;
    if not found then
      raise exception 'Please choose your town.' using errcode = 'P0001', hint = 'town';
    end if;
    v_method := 'courier';
  else
    raise exception 'Please choose Lusaka or out of town.' using errcode = 'P0001', hint = 'location';
  end if;

  insert into public.orders (customer_name, phone, location, town, courier, delivery_method,
                             address, note, hold_until)
  values (v_name, nullif(v_phone, ''), v_location,
          case when v_location = 'lusaka' then 'Lusaka' else v_town.name end,
          case when v_location = 'out_of_town' then 'Platinum' end, v_method, v_address, v_note,
          public.hold_end(now(), s.hold_minutes))
  returning * into v_order;

  insert into public.order_items (order_id, toy_id, toy_code, name, condition, price, qty, image_path)
  select v_order.id, t.id, t.code, t.name, t.condition, coalesce(t.sale_price, t.price), x.qty, coalesce(t.photo_path, t.image_path)
  from (
    select (e->>'toy_id')::uuid as toy_id, sum(greatest(coalesce((e->>'qty')::int, 1), 1))::int as qty
    from jsonb_array_elements(p_items) e
    group by 1
  ) x
  join public.toys t on t.id = x.toy_id;

  if (select count(*) from public.order_items where order_id = v_order.id)
     < (select count(distinct e->>'toy_id') from jsonb_array_elements(p_items) e) then
    raise exception 'Sorry, a toy in your cart is no longer in the shop. Please refresh the page.'
      using errcode = 'P0001', hint = 'unavailable';
  end if;

  perform public._reserve_order(v_order.id);

  select coalesce(sum(qty), 0), coalesce(sum(price * qty), 0) into v_count, v_subtotal
  from public.order_items where order_id = v_order.id;
  -- Out of town (Dec 2026): always Platinum Courier. The parent pays it all
  -- to us upfront: the toys, our flat packing and drop-off fee (settings.
  -- packaging_fee, on its own line) and Platinum's fee, which staff
  -- estimate once the toys are packed (set_platinum_fee). We then pay
  -- Platinum ourselves. delivery_estimate is the town's lowest fee on
  -- Platinum's list, shown as a guide only.
  if v_method = 'courier' then
    select min(f) into v_estimate
    from (values (v_town.fee_small), (v_town.fee_medium), (v_town.fee_large)) x(f);
    v_packing := coalesce(s.packaging_fee, 0);
  end if;

  update public.orders
  set item_count = v_count, subtotal = v_subtotal, parcel_size = null,
      delivery_fee = case when v_method = 'courier' then null else 0 end,
      delivery_estimate = v_estimate, packing_fee = v_packing,
      total = v_subtotal + coalesce(v_packing, 0)
  where id = v_order.id
  returning * into v_order;

  return jsonb_build_object(
    'code', v_order.code,
    'link_key', v_order.link_key,
    'customer_name', v_order.customer_name,
    'phone', v_order.phone,
    'location', v_order.location,
    'town', v_order.town,
    'courier', v_order.courier,
    'delivery_method', v_order.delivery_method,
    'address', v_order.address,
    'note', v_order.note,
    'parcel_size', v_order.parcel_size,
    'item_count', v_order.item_count,
    'subtotal', v_order.subtotal,
    'delivery_fee', v_order.delivery_fee,
    'packing_fee', v_order.packing_fee,
    'delivery_estimate', v_order.delivery_estimate,
    'total', v_order.total,
    'hold_until', v_order.hold_until,
    'items', (
      select jsonb_agg(jsonb_build_object('code', toy_code, 'name', name, 'condition', condition,
                                          'price', price, 'qty', qty) order by id)
      from public.order_items where order_id = v_order.id
    )
  );
end;
$$;

-- The public order page (the link in the WhatsApp message). Shows the
-- toys and totals only, never the customer's name, phone or address.
create or replace function public.get_order_public(p_code text, p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'code', o.code,
    'status', o.status,
    'created_at', o.created_at,
    'delivery_method', o.delivery_method,
    'item_count', o.item_count,
    'subtotal', o.subtotal,
    'delivery_fee', o.delivery_fee,
    'delivery_estimate', o.delivery_estimate,
    'total', o.total,
    'items', (
      select jsonb_agg(jsonb_build_object('code', toy_code, 'name', name, 'condition', condition,
                                          'price', price, 'qty', qty, 'image_path', image_path)
                       order by id)
      from public.order_items where order_id = o.id
    )
  )
  from public.orders o
  where o.code = upper(btrim(p_code)) and o.link_key = lower(btrim(p_key));
$$;

-- =====================================================================
-- Staff actions.
-- =====================================================================
create or replace function public._require_staff() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then
    raise exception 'Staff only.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public._require_role(p_role text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_staff();
  if not public.has_role(p_role) then
    raise exception '%', case p_role
      when 'owner' then 'Only the owner can do this.'
      else 'You are not allowed to do this. Ask the owner to tick it for you in Settings.' end using errcode = '42501';
  end if;
end;
$$;

create or replace function public._require_any(p_roles text[]) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_staff();
  if not public.has_any(p_roles) then
    raise exception 'You are not allowed to do this. Ask the owner to tick it for you in Settings.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.approve_toys(p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform public._require_any(array['review', 'inventory']);
  update public.toys
  set status = 'available', approved_at = now(), needs_attention = false
  where id = any(p_ids) and status = 'review' and image_path is not null and quantity > 0;
  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.set_order_status(p_order uuid, p_status text) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  v_holding boolean;
  v_sold boolean;
  v_was_sold boolean;
begin
  perform public._require_role('orders');
  select * into o from public.orders where id = p_order for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0001';
  end if;
  if o.status = p_status then
    return o;
  end if;

  v_holding := o.status in ('held', 'confirmed');
  v_was_sold := o.status in ('paid', 'packed', 'sent', 'delivered');

  if p_status in ('held', 'confirmed', 'paid') and o.status in ('cancelled', 'expired') then
    -- Bring a lapsed order back: the toys must still be available.
    perform public._reserve_order(o.id);
    v_holding := true;
  end if;

  case p_status
    when 'held' then
      if v_was_sold then raise exception 'A paid order cannot go back to held.' using errcode = 'P0001'; end if;
      update public.orders set status = 'held',
        hold_until = public.hold_end(now())
      where id = o.id returning * into o;
    when 'confirmed' then
      if v_was_sold then raise exception 'This order is already paid.' using errcode = 'P0001'; end if;
      update public.orders set status = 'confirmed', hold_until = null where id = o.id returning * into o;
    when 'paid' then
      if not v_was_sold then
        perform public._mark_sold(o.id, 1);
      end if;
      update public.orders set status = 'paid', hold_until = null, paid_at = coalesce(paid_at, now())
      where id = o.id returning * into o;
    when 'packed', 'sent', 'delivered' then
      if not v_was_sold then
        raise exception 'Mark the order as paid first.' using errcode = 'P0001';
      end if;
      update public.orders set status = p_status,
        packed_at = case when p_status = 'packed' then now() else packed_at end,
        sent_at = case when p_status = 'sent' then now() else sent_at end,
        delivered_at = case when p_status = 'delivered' then now() else delivered_at end
      where id = o.id returning * into o;
    when 'cancelled' then
      if v_was_sold then
        -- Cancelling a paid order is a refund.
        perform public._require_role('owner');
        perform public._mark_sold(o.id, -1);
      end if;
      if v_holding or v_was_sold then
        perform public._restock_order(o.id);
      end if;
      update public.orders set status = 'cancelled', hold_until = null where id = o.id returning * into o;
    else
      raise exception 'Unknown status %.', p_status using errcode = 'P0001';
  end case;
  return o;
end;
$$;

-- Staff set the real courier fee once they know the parcel size. The
-- fee is passed on to the courier and is never counted as a sale: sales
-- are always the toys only (subtotal).
create or replace function public.set_delivery_fee(p_order uuid, p_fee int, p_size text default null)
returns public.orders
language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  perform public._require_role('orders');
  if p_fee is null or p_fee < 0 or p_fee > 100000 then
    raise exception 'Type the delivery fee in kwacha.' using errcode = 'P0001';
  end if;
  if p_size is not null and p_size not in ('small', 'medium', 'large') then
    raise exception 'Pick small, medium or large.' using errcode = 'P0001';
  end if;
  select * into o from public.orders where id = p_order for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0001';
  end if;
  if o.status in ('cancelled', 'expired') then
    raise exception 'This order is closed. Reopen it first.' using errcode = 'P0001';
  end if;
  update public.orders
  set delivery_fee = p_fee, parcel_size = coalesce(p_size, parcel_size), total = subtotal + p_fee
  where id = o.id returning * into o;
  perform public._log('delivery_fee', o.code || ' delivery fee K' || p_fee
    || coalesce(' (' || p_size || ' parcel)', ''), null, o.id);
  return o;
end;
$$;

-- Staff set Platinum's fee (their estimate, from the parcel size and the
-- kind of toys). The order's delivery money becomes packing + Platinum.
create or replace function public.set_platinum_fee(p_order uuid, p_fee int, p_size text default null)
returns public.orders
language plpgsql security definer set search_path = public as $$
declare o public.orders;
begin
  perform public._require_role('orders');
  if p_fee is null or p_fee < 0 or p_fee > 100000 then
    raise exception 'Type the Platinum fee in kwacha.' using errcode = 'P0001';
  end if;
  if p_size is not null and p_size not in ('small', 'medium', 'large') then
    raise exception 'Pick small, medium or large.' using errcode = 'P0001';
  end if;
  select * into o from public.orders where id = p_order for update;
  if not found then
    raise exception 'Order not found.' using errcode = 'P0001';
  end if;
  if o.delivery_method is distinct from 'courier' then
    raise exception 'Only out-of-town orders have a Platinum fee.' using errcode = 'P0001';
  end if;
  if o.status in ('cancelled', 'expired') then
    raise exception 'This order is closed. Reopen it first.' using errcode = 'P0001';
  end if;
  update public.orders
  set delivery_fee = coalesce(packing_fee, 0) + p_fee, parcel_size = coalesce(p_size, parcel_size),
      total = subtotal + coalesce(packing_fee, 0) + p_fee
  where id = o.id returning * into o;
  perform public._log('delivery_fee', o.code || ' Platinum fee K' || p_fee
    || coalesce(' (' || p_size || ' parcel)', '') || ' + packing K' || coalesce(o.packing_fee, 0), null, o.id);
  return o;
end;
$$;

-- (shop_sale gained payment and cash arguments; drop the old version.)
drop function if exists public.shop_sale(jsonb, text, text);
drop function if exists public.shop_sale(jsonb, text, text, text, int);
-- Staff with the till tick may sell in the shop.
create or replace function public._require_till() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_staff();
  if not public.has_role('till') then
    raise exception 'You are not allowed to use the till. Ask the owner to tick it for you in Settings.' using errcode = '42501';
  end if;
end;
$$;

-- A sale made in the physical shop (the till): records it as a paid order
-- and takes the toys out of the stock and the online shop straight away.
-- Prices come from the stock; only staff with the prices or stock tick
-- (and owners) may change a price at the till. Paid sales count in the Books like website sales.
--   p_items   [{toy_id, qty, price?}]
--   p_payment cash, mtn, airtel, card, bank or other (null for old callers)
--   p_cash    cash handed over (cash sales), for the change on the receipt
create or replace function public.shop_sale(p_items jsonb, p_customer_name text default null,
                                            p_phone text default null, p_payment text default null,
                                            p_cash int default null, p_discount int default null) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  o public.orders;
  v_price_ok boolean := public.has_any(array['prices', 'inventory']);
  v_items jsonb := '[]'::jsonb;
  v_e jsonb;
  v_name text;
  v_qty int;
  v_toy uuid;
  v_sub int;
begin
  perform public._require_till();
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Pick at least one toy.' using errcode = 'P0001';
  end if;
  if p_payment is not null and p_payment not in ('cash', 'mtn', 'airtel', 'card', 'bank', 'other') then
    raise exception 'Choose how the customer paid.' using errcode = 'P0001';
  end if;

  insert into public.orders (channel, status, customer_name, phone, location, delivery_method, payment_method, sold_by)
  values ('shop', 'held', coalesce(nullif(btrim(p_customer_name), ''), 'Walk-in customer'),
          nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), ''), 'shop', 'walk_in',
          p_payment, nullif(public._my_email(), ''))
  returning * into o;

  -- Toys not on the system yet: the till types the name and price, and the
  -- toy is added to the stock here (with any more left on the shelf), then sold.
  for v_e in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_e->'new') = 'object' then
      v_name := left(btrim(coalesce(v_e->'new'->>'name', '')), 120);
      v_qty := greatest(coalesce((v_e->>'qty')::int, 1), 1);
      if v_name = '' then
        raise exception 'Type the name of the new toy.' using errcode = 'P0001';
      end if;
      if coalesce((v_e->'new'->>'price')::int, 0) < 1 then
        raise exception 'Type the price of %.', v_name using errcode = 'P0001';
      end if;
      insert into public.toys (name, price, category, quantity, status, approved_at, needs_attention, till_added_at, till_added_by)
      values (v_name, (v_e->'new'->>'price')::int,
              (select c.name from public.categories c where c.name = v_e->'new'->>'category'),
              v_qty + least(greatest(coalesce((v_e->'new'->>'extra')::int, 0), 0), 999),
              'available', now(), true, now(), nullif(public._my_email(), ''))
      returning id into v_toy;
      v_items := v_items || jsonb_build_array(jsonb_build_object('toy_id', v_toy, 'qty', v_qty));
    else
      v_items := v_items || jsonb_build_array(v_e);
    end if;
  end loop;

  insert into public.order_items (order_id, toy_id, toy_code, name, condition, price, qty, image_path)
  select o.id, t.id, t.code, t.name, t.condition,
         case when v_price_ok and x.price is not null and x.price >= 0 then x.price
              else coalesce(t.sale_price, t.price) end,
         x.qty, coalesce(t.photo_path, t.image_path)
  from (
    select (e->>'toy_id')::uuid as toy_id,
           sum(greatest(coalesce((e->>'qty')::int, 1), 1))::int as qty,
           max((e->>'price')::int) as price
    from jsonb_array_elements(v_items) e group by 1
  ) x
  join public.toys t on t.id = x.toy_id;

  perform public._reserve_order(o.id);
  perform public._mark_sold(o.id, 1);

  select coalesce(sum(price * qty), 0)::int into v_sub from public.order_items where order_id = o.id;
  if coalesce(p_discount, 0) < 0 or coalesce(p_discount, 0) > v_sub then
    raise exception 'The discount (K%) is more than the sale (K%).', p_discount, v_sub using errcode = 'P0001';
  end if;

  update public.orders o2
  set status = 'paid', paid_at = now(), delivered_at = now(), discount = coalesce(p_discount, 0),
      item_count = x.cnt, subtotal = v_sub - coalesce(p_discount, 0), total = v_sub - coalesce(p_discount, 0), delivery_fee = 0
  from (select coalesce(sum(qty), 0)::int cnt from public.order_items where order_id = o.id) x
  where o2.id = o.id
  returning o2.* into o;

  if p_payment = 'cash' and p_cash is not null then
    if p_cash < o.total then
      raise exception 'The cash given (K%) is less than the total (K%).', p_cash, o.total using errcode = 'P0001';
    end if;
    update public.orders set cash_given = p_cash where id = o.id returning * into o;
  end if;
  return o;
end;
$$;
-- The till's day: every shop sale that day (Lusaka time), with totals by
-- payment and by person, for the cash-up. Cashiers see their own sales;
-- staff with the "everyone's till sales" tick and owners see everyone's.
create or replace function public.till_day(p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_day date := coalesce(p_day, (now() at time zone 'Africa/Lusaka')::date);
  v_all boolean := public.has_role('till_all');
  v_me text := public._my_email();
  v_out jsonb;
begin
  perform public._require_till();
  with s as (
    select o.id, o.code, o.paid_at, o.total, o.discount, o.item_count, o.customer_name,
           coalesce(o.payment_method, 'unknown') as pay, o.cash_given, o.sold_by,
           coalesce(st.name, st.login, o.sold_by, 'Unknown') as cashier
    from public.orders o
    left join public.staff st on lower(st.email) = lower(o.sold_by)
    where o.channel = 'shop' and o.status in ('paid', 'packed', 'sent', 'delivered')
      and o.paid_at >= (v_day::timestamp at time zone 'Africa/Lusaka')
      and o.paid_at < ((v_day + 1)::timestamp at time zone 'Africa/Lusaka')
      and (v_all or lower(coalesce(o.sold_by, '')) = v_me)
  )
  select jsonb_build_object(
    'day', to_char(v_day, 'YYYY-MM-DD'),
    'everyone', v_all,
    'count', (select count(*) from s),
    'toys', (select coalesce(sum(item_count), 0) from s),
    'total', (select coalesce(sum(total), 0) from s),
    'discounts', (select coalesce(sum(discount), 0) from s),
    'by_payment', (select coalesce(jsonb_object_agg(pay, amt), '{}'::jsonb)
                   from (select pay, sum(total) amt from s group by pay) p),
    'by_cashier', (select coalesce(jsonb_agg(jsonb_build_object('name', cashier, 'count', n, 'total', amt, 'discounts', d) order by amt desc), '[]'::jsonb)
                   from (select cashier, count(*) n, sum(total) amt, sum(discount) d from s group by cashier) c),
    'sales', (select coalesce(jsonb_agg(jsonb_build_object(
                'id', id, 'code', code, 'paid_at', paid_at, 'total', total, 'discount', discount, 'toys', item_count,
                'customer', customer_name, 'payment', pay, 'cashier', cashier) order by paid_at desc), '[]'::jsonb)
              from s)
  ) into v_out;
  return v_out;
end;
$$;

-- Customer phone at the till: returning-customer lookup and a number
-- added on the receipt screen after the sale.
-- The last 9 digits of a number, so 097 123 4567, +260 97 123 4567 and
-- 260971234567 all count as the same customer.
create or replace function public._phone_key(p text) returns text
language sql immutable set search_path = public as $$
  select case when length(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g')) >= 9
              then right(regexp_replace(p, '[^0-9]', '', 'g'), 9) end
$$;

-- Returning customer? Their last name on file, how many paid orders
-- (shop and website) and when they last bought. Null for a new number.
create or replace function public.till_customer(p_phone text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_key text := public._phone_key(p_phone);
  r jsonb;
begin
  perform public._require_till();
  if v_key is null then return null; end if;
  select jsonb_build_object(
           'name', (array_agg(o.customer_name order by o.created_at desc)
                      filter (where o.customer_name is not null and o.customer_name <> 'Walk-in customer'))[1],
           'orders', count(*),
           'last', max(coalesce(o.paid_at, o.created_at)))
    into r
  from public.orders o
  where public._phone_key(o.phone) = v_key
    and o.status in ('paid', 'packed', 'sent', 'delivered');
  if coalesce((r->>'orders')::int, 0) = 0 then return null; end if;
  return r;
end;
$$;

-- A number typed on the receipt screen after a shop sale: keep it on the
-- sale. Only for shop sales from the last day that have no number yet.
create or replace function public.sale_add_phone(p_order uuid, p_phone text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
begin
  perform public._require_till();
  if public._phone_key(v) is null then
    raise exception 'Type the full phone number.' using errcode = 'P0001';
  end if;
  update public.orders set phone = v, updated_at = now()
  where id = p_order and channel = 'shop' and coalesce(phone, '') = ''
    and created_at > now() - interval '1 day';
  return found;
end;
$$;

-- In the shop: mark a toy sold out (none left, off the website's toy list)
-- and later relist it when new stock comes in. Orders or stock staff.
create or replace function public._require_sales_or_stock() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_staff();
  if not public.has_any(array['orders', 'inventory']) then
    raise exception 'You are not allowed to do this. Ask the owner to tick it for you in Settings.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.toy_sold_out(p_toy uuid) returns public.toys
language plpgsql security definer set search_path = public as $$
declare t public.toys;
begin
  perform public._require_sales_or_stock();
  select * into t from public.toys where id = p_toy for update;
  if not found then raise exception 'That toy is not in stock any more.' using errcode = 'P0001'; end if;
  if t.status = 'reserved' then
    raise exception '% is on hold for an order. Cancel or finish the order first.', t.name using errcode = 'P0001';
  end if;
  if t.status <> 'available' then
    raise exception '% is not in the shop.', t.name using errcode = 'P0001';
  end if;
  update public.toys set status = 'sold', quantity = 0, sold_at = now()
  where id = t.id returning * into t;
  return t;
end;
$$;

create or replace function public.toy_relist(p_toy uuid, p_qty int default 1, p_price int default null)
returns public.toys
language plpgsql security definer set search_path = public as $$
declare t public.toys;
begin
  perform public._require_sales_or_stock();
  if coalesce(p_qty, 0) < 1 then raise exception 'How many came in? At least 1.' using errcode = 'P0001'; end if;
  if p_price is not null and p_price < 0 then raise exception 'The price cannot be below zero.' using errcode = 'P0001'; end if;
  select * into t from public.toys where id = p_toy for update;
  if not found then raise exception 'That toy was deleted.' using errcode = 'P0001'; end if;
  if t.status not in ('sold', 'hidden') then
    raise exception '% is already in the shop.', t.name using errcode = 'P0001';
  end if;
  if t.image_path is null then raise exception '% has no picture yet.', t.name using errcode = 'P0001'; end if;
  -- Only staff with the prices or stock tick (or the owner) may change a price.
  if p_price is not null and p_price <> t.price and not public.has_any(array['prices', 'inventory']) then
    raise exception 'You are not allowed to change prices. Ask the owner to tick it for you in Settings.' using errcode = '42501';
  end if;
  update public.toys
  set status = 'available', quantity = p_qty, price = coalesce(p_price, price),
      sold_at = null, restocked_at = now(), approved_at = now()
  where id = t.id returning * into t;
  return t;
end;
$$;

-- =====================================================================
-- Staff accounts (owner only). Staff without an email sign in with a
-- short name; it becomes <name>@staff.allseazons.shop behind the scenes.
-- =====================================================================
create or replace function public._login_email(p_login text) returns text
language sql immutable as $$
  select case when position('@' in btrim(p_login)) > 0 then lower(btrim(p_login))
              else lower(regexp_replace(btrim(p_login), '[^A-Za-z0-9._-]', '', 'g')) || '@staff.allseazons.shop' end;
$$;

create or replace function public._check_roles(p_roles text[]) returns text[]
language plpgsql immutable as $$
begin
  if p_roles is null or cardinality(p_roles) = 0 then
    raise exception 'Tick at least one thing this person can use.' using errcode = 'P0001';
  end if;
  -- (An app from before the tick boxes may still send the old job names.)
  p_roles := array_remove(array_remove(p_roles, 'stock'), 'sales')
    || case when 'stock' = any(p_roles) then array['upload', 'review', 'inventory', 'catalog', 'prices', 'posts', 'receipts'] else '{}'::text[] end
    || case when 'sales' = any(p_roles) then array['orders', 'till', 'till_all', 'posts', 'receipts'] else '{}'::text[] end;
  if not (p_roles <@ array['owner', 'till', 'till_all', 'prices', 'orders', 'upload', 'review', 'inventory', 'catalog', 'posts', 'receipts']::text[]) then
    raise exception 'Unknown job.' using errcode = 'P0001';
  end if;
  return array(select distinct unnest(p_roles) order by 1);
end;
$$;

-- There must always be one owner who can sign in.
create or replace function public._keep_an_owner() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.staff where active and 'owner' = any(roles)) then
    raise exception 'There must always be at least one owner.' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function public.staff_add(p_name text, p_login text, p_password text, p_roles text[])
returns public.staff
language plpgsql security definer set search_path = public, extensions, auth as $$
declare
  v_email text := public._login_email(coalesce(p_login, ''));
  v_roles text[] := public._check_roles(p_roles);
  v_uid uuid;
  r public.staff;
begin
  perform public._require_role('owner');
  if nullif(btrim(coalesce(p_name, '')), '') is null then
    raise exception 'Type the person''s name.' using errcode = 'P0001';
  end if;
  if v_email !~ '^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]+$' or v_email like '@%' then
    raise exception 'Type a sign-in name (letters and numbers) or an email address.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.staff where lower(email) = v_email) then
    raise exception 'Someone already signs in as %.', p_login using errcode = 'P0001';
  end if;

  select id into v_uid from auth.users where lower(email) = v_email;
  if v_uid is null then
    if length(coalesce(p_password, '')) < 6 then
      raise exception 'The password needs at least 6 characters.' using errcode = 'P0001';
    end if;
    v_uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, email_change, email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', v_email,
            crypt(p_password, gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}', jsonb_build_object('name', btrim(p_name)), now(), now(),
            '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_uid, v_uid::text,
            jsonb_build_object('sub', v_uid::text, 'email', v_email, 'email_verified', true),
            'email', now(), now(), now());
  elsif length(coalesce(p_password, '')) > 0 then
    if length(p_password) < 6 then
      raise exception 'The password needs at least 6 characters.' using errcode = 'P0001';
    end if;
    update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), banned_until = null, updated_at = now()
    where id = v_uid;
  end if;

  insert into public.staff (email, name, roles, login, active)
  values (v_email, btrim(p_name), v_roles, case when position('@' in p_login) > 0 then null else split_part(v_email, '@', 1) end, true)
  returning * into r;
  perform public._log('staff_added', 'Added ' || r.name || ' (' || array_to_string(r.roles, ', ') || ')');
  return r;
end;
$$;

create or replace function public.staff_update(p_email text, p_name text default null, p_roles text[] default null,
                                               p_active boolean default null)
returns public.staff
language plpgsql security definer set search_path = public, auth as $$
declare r public.staff; old public.staff;
begin
  perform public._require_role('owner');
  select * into old from public.staff where lower(email) = lower(p_email) for update;
  if not found then raise exception 'That person is not on the staff list.' using errcode = 'P0001'; end if;
  update public.staff set
    name = coalesce(nullif(btrim(p_name), ''), name),
    roles = case when p_roles is null then roles else public._check_roles(p_roles) end,
    active = coalesce(p_active, active)
  where email = old.email returning * into r;
  perform public._keep_an_owner();
  -- Switching someone off also ends their sign-in on every phone.
  if r.active is distinct from old.active then
    update auth.users set banned_until = case when r.active then null else 'infinity'::timestamptz end
    where lower(email) = lower(r.email);
    perform public._log('staff_' || case when r.active then 'on' else 'off' end,
      case when r.active then 'Switched on ' else 'Switched off ' end || r.name);
  end if;
  if r.roles is distinct from old.roles then
    perform public._log('staff_roles', coalesce(r.name, r.email) || ' jobs: ' || array_to_string(r.roles, ', '));
  end if;
  return r;
end;
$$;

create or replace function public.staff_set_password(p_email text, p_password text) returns void
language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  perform public._require_role('owner');
  if not exists (select 1 from public.staff where lower(email) = lower(p_email)) then
    raise exception 'That person is not on the staff list.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_password, '')) < 6 then
    raise exception 'The password needs at least 6 characters.' using errcode = 'P0001';
  end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf')), updated_at = now()
  where lower(email) = lower(p_email);
  perform public._log('staff_password', 'New password for ' || coalesce((select name from public.staff where lower(email) = lower(p_email)), p_email));
end;
$$;

create or replace function public.staff_remove(p_email text) returns void
language plpgsql security definer set search_path = public, auth as $$
declare r public.staff;
begin
  perform public._require_role('owner');
  delete from public.staff where lower(email) = lower(p_email) returning * into r;
  if not found then return; end if;
  perform public._keep_an_owner();
  update auth.users set banned_until = 'infinity'::timestamptz where lower(email) = lower(p_email);
  perform public._log('staff_removed', 'Removed ' || coalesce(r.name, r.email) || ' from staff');
end;
$$;

-- =====================================================================
-- Website traffic: where shop visitors come from (Facebook, WhatsApp,
-- Google...) and what they do next (look at a toy, tap WhatsApp, order).
-- The shop writes rows only through track(); only the owner reads them,
-- through traffic_report(). No names or phone numbers are kept: a visitor
-- is a random id the phone makes up. Rows older than 400 days are removed.
-- =====================================================================
create table if not exists public.visits (
  id bigserial primary key,
  at timestamptz not null default now(),
  -- buy = a Buy tap, basket = "My order" opened, search = a search sent.
  kind text not null check (kind in ('visit', 'toy', 'whatsapp', 'order', 'buy', 'basket', 'search')),
  visitor text not null,
  session text not null,
  source text not null default 'direct',
  via text,
  campaign text,
  referrer text,
  device text,
  toy_code text,
  order_code text,
  amount int
);
-- Older databases: allow the newer kinds and keep what was searched.
alter table public.visits drop constraint if exists visits_kind_check;
alter table public.visits add constraint visits_kind_check
  check (kind in ('visit', 'toy', 'whatsapp', 'order', 'buy', 'basket', 'search'));
-- What a parent typed in the search box (lower case, no long numbers) and
-- how many toys it found, so searches that find nothing show up.
alter table public.visits add column if not exists term text;
alter table public.visits add column if not exists found int;
create index if not exists visits_at_idx on public.visits (at);
create index if not exists visits_session_idx on public.visits (session, at);

create or replace function public._tag(p text, p_len int default 40) returns text
language sql immutable as $$
  select nullif(left(regexp_replace(lower(btrim(coalesce(p, ''))), '[^a-z0-9._-]+', '-', 'g'), p_len), '');
$$;

create or replace function public.track(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_kind text := p->>'kind';
  v_session text := public._tag(p->>'session');
  v_visitor text := public._tag(p->>'visitor');
  v_order public.orders;
  v_amount int;
  v_term text;
  v_found int;
begin
  if v_kind is null or v_kind not in ('visit', 'toy', 'whatsapp', 'order', 'buy', 'basket', 'search') or v_session is null or v_visitor is null then
    return;
  end if;
  -- A busy shopper makes a few dozen rows; this stops anyone filling the table.
  if (select count(*) from public.visits where session = v_session and at > now() - interval '1 day') >= 300 then
    return;
  end if;
  if v_kind = 'order' then
    -- The amount comes from the order itself, never from the website.
    select * into v_order from public.orders
      where code = upper(btrim(coalesce(p->>'order_code', ''))) and created_at > now() - interval '2 hours';
    if not found or exists (select 1 from public.visits where kind = 'order' and order_code = v_order.code) then
      return;
    end if;
    -- Toys only: delivery money goes to the courier, so it is not a sale.
    v_amount := v_order.subtotal;
  end if;
  if v_kind = 'search' then
    -- Keep only the words: lower case, short, and never a phone number.
    v_term := nullif(left(btrim(regexp_replace(regexp_replace(lower(coalesce(p->>'term', '')),
      '[0-9][0-9 +-]{5,}', ' ', 'g'), '\s+', ' ', 'g')), 40), '');
    if v_term is null then
      return;
    end if;
    v_found := least(greatest(coalesce((p->>'found')::int, 0), 0), 9999);
  end if;
  insert into public.visits (kind, visitor, session, source, via, campaign, referrer, device, toy_code, order_code, amount, term, found)
  values (v_kind, v_visitor, v_session,
    coalesce(public._tag(p->>'source', 20), 'direct'), public._tag(p->>'via'), public._tag(p->>'campaign', 60),
    public._tag(p->>'referrer', 80), public._tag(p->>'device', 10),
    case when v_kind in ('toy', 'buy') then nullif(upper(left(btrim(coalesce(p->>'toy_code', '')), 20)), '') end,
    v_order.code, v_amount, v_term, v_found);
  if random() < 0.01 then
    delete from public.visits where at < now() - interval '400 days';
  end if;
end;
$$;

-- Website sales used to include the courier fee. Count toys only, for
-- past orders too. Safe to run again.
update public.visits v set amount = o.subtotal
from public.orders o
where v.kind = 'order' and v.order_code = o.code and v.amount is distinct from o.subtotal;

-- Everything the Traffic page shows, for the last p_days days in Lusaka
-- time (1 = today only).
create or replace function public.traffic_report(p_days int default 7) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := (now() at time zone 'Africa/Lusaka')::date;
  v_first date := v_today - (greatest(1, least(coalesce(p_days, 7), 400)) - 1);
  v_from timestamptz := v_first::timestamp at time zone 'Africa/Lusaka';
  v_out jsonb;
begin
  perform public._require_role('owner');
  with v as (
    select * from public.visits where at >= v_from
  ),
  per_source as (
    select source,
      count(*) filter (where kind = 'visit') as visits,
      count(distinct visitor) filter (where kind = 'visit') as visitors,
      count(*) filter (where kind = 'toy') as toy_views,
      count(*) filter (where kind = 'buy') as buys,
      count(*) filter (where kind = 'basket') as baskets,
      count(*) filter (where kind = 'whatsapp') as whatsapp,
      count(*) filter (where kind = 'order') as orders,
      coalesce(sum(amount) filter (where kind = 'order'), 0) as sales
    from v group by source
  ),
  per_via as (
    select source, coalesce(via, referrer, '') as via,
      count(*) filter (where kind = 'visit') as visits,
      count(*) filter (where kind = 'order') as orders
    from v where coalesce(via, referrer) is not null group by 1, 2
  ),
  per_campaign as (
    select campaign,
      count(*) filter (where kind = 'visit') as visits,
      count(*) filter (where kind = 'order') as orders,
      coalesce(sum(amount) filter (where kind = 'order'), 0) as sales
    from v where campaign is not null group by 1
  ),
  per_day as (
    select d::date as day,
      (select count(*) from v where kind = 'visit' and (at at time zone 'Africa/Lusaka')::date = d::date) as visits,
      (select count(distinct visitor) from v where kind = 'visit' and (at at time zone 'Africa/Lusaka')::date = d::date) as visitors
    from generate_series(v_first, v_today, interval '1 day') d
  ),
  per_toy as (
    select v.toy_code as code, max(t.name) as name, count(*) as views
    from v left join public.toys t on t.code = v.toy_code
    where v.kind = 'toy' and v.toy_code is not null group by v.toy_code
  ),
  -- What parents searched for: how often, and how many toys the last search found.
  per_term as (
    select v.term, count(*) as times, count(distinct visitor) as people,
      (array_agg(v.found order by v.at desc))[1] as last_found
    from v where v.kind = 'search' and v.term is not null group by v.term
  )
  select jsonb_build_object(
    'from', v_first, 'to', v_today,
    'totals', (select jsonb_build_object(
        'visits', count(*) filter (where kind = 'visit'),
        'visitors', count(distinct visitor) filter (where kind = 'visit'),
        'toy_views', count(*) filter (where kind = 'toy'),
        'buys', count(*) filter (where kind = 'buy'),
        'buyers', count(distinct visitor) filter (where kind = 'buy'),
        'baskets', count(*) filter (where kind = 'basket'),
        'basket_people', count(distinct visitor) filter (where kind = 'basket'),
        'searches', count(*) filter (where kind = 'search'),
        'searches_none', count(*) filter (where kind = 'search' and v.found = 0),
        'whatsapp', count(*) filter (where kind = 'whatsapp'),
        'orders', count(*) filter (where kind = 'order'),
        'sales', coalesce(sum(amount) filter (where kind = 'order'), 0),
        'phones', count(distinct visitor) filter (where kind = 'visit' and device = 'phone'),
        'computers', count(distinct visitor) filter (where kind = 'visit' and device = 'computer'))
      from v),
    'sources', coalesce((select jsonb_agg(to_jsonb(s) order by s.visits desc, s.orders desc) from per_source s), '[]'),
    'vias', coalesce((select jsonb_agg(to_jsonb(x) order by x.visits desc) from (select * from per_via order by visits desc, orders desc limit 20) x), '[]'),
    'campaigns', coalesce((select jsonb_agg(to_jsonb(x) order by x.visits desc) from (select * from per_campaign order by visits desc limit 20) x), '[]'),
    'days', coalesce((select jsonb_agg(to_jsonb(x) order by x.day) from per_day x), '[]'),
    'toys', coalesce((select jsonb_agg(to_jsonb(x) order by x.views desc) from (select * from per_toy order by views desc limit 10) x), '[]'),
    'terms', coalesce((select jsonb_agg(to_jsonb(x) order by x.times desc) from (select * from per_term order by times desc, people desc limit 15) x), '[]'),
    'terms_none', coalesce((select jsonb_agg(to_jsonb(x) order by x.times desc) from (select * from per_term where per_term.last_found = 0 order by times desc limit 10) x), '[]')
  ) into v_out;
  return v_out;
end;
$$;

-- =====================================================================
-- Security rules (row level security).
-- The public can read the shop: toys on sale, on hold or sold, plus
-- settings, towns, price tiers and categories. Everything else is staff
-- only. Customers create orders only through place_order().
-- =====================================================================
alter table public.staff enable row level security;
alter table public.settings enable row level security;
alter table public.price_tiers enable row level security;
alter table public.categories enable row level security;
alter table public.towns enable row level security;
alter table public.boxes enable row level security;
alter table public.toys enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

alter table public.activity enable row level security;
alter table public.visits enable row level security;

-- Everyone on staff sees who is on the team; changes go through the
-- staff_* functions (owner only).
drop policy if exists "staff manage staff" on public.staff;
drop policy if exists "staff see staff" on public.staff;
create policy "staff see staff" on public.staff for select to authenticated using (public.is_staff());

drop policy if exists "owner reads activity" on public.activity;
create policy "owner reads activity" on public.activity for select to authenticated using (public.has_role('owner'));
drop policy if exists "owner reads visits" on public.visits;
create policy "owner reads visits" on public.visits for select to authenticated using (public.has_role('owner'));

drop policy if exists "anyone reads settings" on public.settings;
create policy "anyone reads settings" on public.settings for select to anon, authenticated using (true);
drop policy if exists "staff edit settings" on public.settings;
create policy "staff edit settings" on public.settings for update to authenticated
  using (public.has_role('owner')) with check (public.has_role('owner'));

drop policy if exists "anyone reads price tiers" on public.price_tiers;
create policy "anyone reads price tiers" on public.price_tiers for select to anon, authenticated using (true);
drop policy if exists "staff edit price tiers" on public.price_tiers;
create policy "staff edit price tiers" on public.price_tiers for all to authenticated
  using (public.has_role('owner')) with check (public.has_role('owner'));

drop policy if exists "anyone reads categories" on public.categories;
create policy "anyone reads categories" on public.categories for select to anon, authenticated using (true);
drop policy if exists "staff edit categories" on public.categories;
create policy "staff edit categories" on public.categories for all to authenticated
  using (public.has_role('owner')) with check (public.has_role('owner'));

drop policy if exists "anyone reads towns" on public.towns;
create policy "anyone reads towns" on public.towns for select to anon, authenticated using (true);
drop policy if exists "staff edit towns" on public.towns;
create policy "staff edit towns" on public.towns for all to authenticated
  using (public.has_role('owner')) with check (public.has_role('owner'));

drop policy if exists "staff manage boxes" on public.boxes;
create policy "staff manage boxes" on public.boxes for all to authenticated
  using (public.has_role('inventory')) with check (public.has_role('inventory'));
drop policy if exists "staff see boxes" on public.boxes;
create policy "staff see boxes" on public.boxes for select to authenticated using (public.is_staff());

drop policy if exists "anyone reads shop toys" on public.toys;
create policy "anyone reads shop toys" on public.toys for select to anon, authenticated
  using (status in ('available', 'reserved', 'sold') and (till_added_at is null or image_path is not null));
drop policy if exists "staff manage toys" on public.toys;
create policy "staff manage toys" on public.toys for all to authenticated
  using (public.has_role('inventory')) with check (public.has_role('inventory'));
-- Uploading and reviewing only touch new toys that wait in Review; putting
-- them on the website goes through approve_toys.
drop policy if exists "staff add new toys" on public.toys;
create policy "staff add new toys" on public.toys for insert to authenticated
  with check (status = 'review' and public.has_any(array['upload', 'review']));
drop policy if exists "staff change new toys" on public.toys;
create policy "staff change new toys" on public.toys for update to authenticated
  using (status = 'review' and public.has_any(array['upload', 'review']))
  with check (status = 'review' and public.has_any(array['upload', 'review']));
drop policy if exists "staff remove new toys" on public.toys;
create policy "staff remove new toys" on public.toys for delete to authenticated
  using (status = 'review' and public.has_any(array['upload', 'review']));
drop policy if exists "staff see toys" on public.toys;
create policy "staff see toys" on public.toys for select to authenticated using (public.is_staff());

drop policy if exists "staff manage orders" on public.orders;
create policy "staff manage orders" on public.orders for all to authenticated
  using (public.has_role('orders')) with check (public.has_role('orders'));
drop policy if exists "staff see orders" on public.orders;
create policy "staff see orders" on public.orders for select to authenticated
  using (public.has_any(array['orders', 'inventory', 'till_all']) or (channel = 'shop' and public.has_role('till')));

drop policy if exists "staff manage order items" on public.order_items;
create policy "staff manage order items" on public.order_items for all to authenticated
  using (public.has_role('orders')) with check (public.has_role('orders'));
drop policy if exists "staff see order items" on public.order_items;
create policy "staff see order items" on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));

-- The website (anon) may only read; writes go through the functions above.
revoke insert, update, delete, truncate on all tables in schema public from anon;

-- Internal helpers are not callable from the website.
revoke execute on function public._reserve_order(uuid) from public, anon, authenticated;
revoke execute on function public._restock_order(uuid) from public, anon, authenticated;
revoke execute on function public._mark_sold(uuid, int) from public, anon, authenticated;
revoke execute on function public._require_staff() from public, anon;
revoke execute on function public._require_role(text) from public, anon;
revoke execute on function public._require_any(text[]) from public, anon;
revoke execute on function public._log(text, text, uuid, uuid) from public, anon, authenticated;
revoke execute on function public._keep_an_owner() from public, anon, authenticated;
revoke execute on function public.staff_add(text, text, text, text[]) from public, anon;
revoke execute on function public.staff_update(text, text, text[], boolean) from public, anon;
revoke execute on function public.staff_set_password(text, text) from public, anon;
revoke execute on function public.staff_remove(text) from public, anon;
grant execute on function public.staff_add(text, text, text, text[]) to authenticated;
grant execute on function public.staff_update(text, text, text[], boolean) to authenticated;
grant execute on function public.staff_set_password(text, text) to authenticated;
grant execute on function public.staff_remove(text) to authenticated;
grant execute on function public.has_role(text) to authenticated;
grant execute on function public.has_any(text[]) to authenticated;
grant execute on function public.my_staff() to authenticated;
revoke execute on function public.approve_toys(uuid[]) from public, anon;
revoke execute on function public.set_order_status(uuid, text) from public, anon;
revoke execute on function public.shop_sale(jsonb, text, text, text, int, int) from public, anon;
grant execute on function public.shop_sale(jsonb, text, text, text, int, int) to authenticated;
revoke execute on function public._require_till() from public, anon;
revoke execute on function public.till_day(date) from public, anon;
grant execute on function public.till_day(date) to authenticated;
revoke execute on function public._phone_key(text) from public, anon;
grant execute on function public._phone_key(text) to authenticated;
revoke execute on function public.till_customer(text) from public, anon;
grant execute on function public.till_customer(text) to authenticated;
revoke execute on function public.sale_add_phone(uuid, text) from public, anon;
grant execute on function public.sale_add_phone(uuid, text) to authenticated;
revoke execute on function public._require_sales_or_stock() from public, anon;
revoke execute on function public.toy_sold_out(uuid) from public, anon;
revoke execute on function public.toy_relist(uuid, int, int) from public, anon;
grant execute on function public.toy_sold_out(uuid) to authenticated;
grant execute on function public.toy_relist(uuid, int, int) to authenticated;
revoke execute on function public.set_delivery_fee(uuid, int, text) from public, anon;
grant execute on function public.set_delivery_fee(uuid, int, text) to authenticated;
revoke execute on function public.set_platinum_fee(uuid, int, text) from public, anon;
grant execute on function public.set_platinum_fee(uuid, int, text) to authenticated;
grant execute on function public.place_order(jsonb, jsonb) to anon, authenticated;
grant execute on function public.get_order_public(text, text) to anon, authenticated;
grant execute on function public.release_expired_holds() to anon, authenticated;
grant execute on function public.is_staff() to anon, authenticated;
grant execute on function public.parcel_size(int) to anon, authenticated;
revoke execute on function public.traffic_report(int) from public, anon;
grant execute on function public.traffic_report(int) to authenticated;
grant execute on function public.track(jsonb) to anon, authenticated;

-- =====================================================================
-- Photo storage: "toys" holds the plain website photos and the framed
-- social media pictures (public),
-- "raw" holds your original photos (staff only).
-- =====================================================================
insert into storage.buckets (id, name, public) values ('toys', 'toys', true)
on conflict (id) do update set public = true;
insert into storage.buckets (id, name, public) values ('raw', 'raw', false)
on conflict (id) do nothing;

-- Uploading, review and stock staff add and change photos; everyone on
-- staff can look at them.
drop policy if exists "staff manage toy photos" on storage.objects;
create policy "staff manage toy photos" on storage.objects for all to authenticated
  using (bucket_id in ('toys', 'raw') and public.has_any(array['upload', 'review', 'inventory']))
  with check (bucket_id in ('toys', 'raw') and public.has_any(array['upload', 'review', 'inventory']));
drop policy if exists "staff see toy photos" on storage.objects;
create policy "staff see toy photos" on storage.objects for select to authenticated
  using (bucket_id in ('toys', 'raw') and public.is_staff());

-- =====================================================================
-- Live updates: the shop refreshes itself when stock changes.
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'toys') then
    alter publication supabase_realtime add table public.toys;
  end if;
end $$;
