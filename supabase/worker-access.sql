-- Worker access tick boxes (Dec 2026). Safe to run more than once.

-- Turns the old jobs (Stock, Sales, Till) into tick boxes per person.

begin;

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

create or replace function public.has_any(p_roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff
    where lower(email) = public._my_email() and active
      and ('owner' = any(roles) or roles && p_roles)
  );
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
        hold_until = now() + make_interval(mins => (select hold_minutes from public.settings where id = 1))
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

create or replace function public._require_till() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_staff();
  if not public.has_role('till') then
    raise exception 'You are not allowed to use the till. Ask the owner to tick it for you in Settings.' using errcode = '42501';
  end if;
end;
$$;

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

create or replace function public._require_sales_or_stock() returns void
language plpgsql stable security definer set search_path = public as $$
begin
perform public._require_staff();
if not public.has_any(array['orders', 'inventory']) then
raise exception 'You are not allowed to do this. Ask the owner to tick it for you in Settings.' using errcode = '42501';
end if;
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

revoke execute on function public._require_any(text[]) from public, anon;
grant execute on function public.has_any(text[]) to authenticated;

drop policy if exists "staff manage boxes" on public.boxes;
create policy "staff manage boxes" on public.boxes for all to authenticated
  using (public.has_role('inventory')) with check (public.has_role('inventory'));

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

drop policy if exists "staff manage orders" on public.orders;
create policy "staff manage orders" on public.orders for all to authenticated
  using (public.has_role('orders')) with check (public.has_role('orders'));

drop policy if exists "staff see orders" on public.orders;
create policy "staff see orders" on public.orders for select to authenticated
  using (public.has_any(array['orders', 'inventory', 'till_all']) or (channel = 'shop' and public.has_role('till')));

drop policy if exists "staff manage order items" on public.order_items;
create policy "staff manage order items" on public.order_items for all to authenticated
  using (public.has_role('orders')) with check (public.has_role('orders'));

drop policy if exists "staff manage toy photos" on storage.objects;
create policy "staff manage toy photos" on storage.objects for all to authenticated
  using (bucket_id in ('toys', 'raw') and public.has_any(array['upload', 'review', 'inventory']))
  with check (bucket_id in ('toys', 'raw') and public.has_any(array['upload', 'review', 'inventory']));

drop policy if exists "staff hand in receipts" on public.book_entries;
create policy "staff hand in receipts" on public.book_entries for insert to authenticated
  with check (public.has_role('receipts'));

drop policy if exists "staff hand in receipt photos" on storage.objects;
create policy "staff hand in receipt photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and public.has_role('receipts'));

drop policy if exists "staff see posts" on public.posts;
create policy "staff see posts" on public.posts for select to authenticated using (public.has_role('posts'));

drop policy if exists "staff add posts" on public.posts;
create policy "staff add posts" on public.posts for insert to authenticated with check (public.has_role('posts'));

drop policy if exists "staff change posts" on public.posts;
create policy "staff change posts" on public.posts for update to authenticated using (public.has_role('posts')) with check (public.has_role('posts'));

drop policy if exists "staff delete posts" on public.posts;
create policy "staff delete posts" on public.posts for delete to authenticated using (public.has_role('posts'));

drop policy if exists "staff manage post pictures" on storage.objects;
create policy "staff manage post pictures" on storage.objects for all to authenticated
using (bucket_id = 'posts' and public.has_role('posts'))
with check (bucket_id = 'posts' and public.has_role('posts'));

commit;
