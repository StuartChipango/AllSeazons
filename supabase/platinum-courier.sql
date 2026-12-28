-- =====================================================================
-- All Seazons Play: Platinum Courier for orders outside Lusaka (Dec 2026).
-- Paste all of this into Supabase SQL Editor and press Run. Safe to run
-- again.
--
-- Stuart's rule: out of town we only use Platinum. We charge a flat fee
-- for packing and taking the parcel to Platinum (settings.packaging_fee,
-- K40), on its own line. Staff give the parent an estimated Platinum fee
-- once the toys are packed, and the parent pays everything upfront, so we
-- never chase a payment after paying Platinum.
--
--   orders.packing_fee   the packing and drop-off fee taken at checkout
--   orders.delivery_fee  all delivery money: packing_fee + Platinum's fee
--                        (null until staff set the Platinum estimate)
--   orders.total         subtotal + packing_fee, then subtotal +
--                        delivery_fee once the Platinum fee is set
-- Sales stay toys only (subtotal), as before.
-- =====================================================================

alter table public.orders add column if not exists packing_fee int check (packing_fee is null or packing_fee >= 0);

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
  v_code public.discount_codes;
  v_discount int := 0;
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

  -- A discount link: a percentage off the toys, rounded down to the kwacha.
  -- An ended or unknown code is ignored; the order still goes through.
  v_code := public._live_discount_code(p_customer->>'discount_code');
  if v_code.code is not null then
    select floor(coalesce(sum(oi.price * oi.qty), 0) * v_code.percent / 100.0)::int into v_discount
    from public.order_items oi join public.toys t on t.id = oi.toy_id
    where oi.order_id = v_order.id and (not v_code.full_price_only or oi.price >= t.price);
  end if;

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
  set item_count = v_count, subtotal = v_subtotal - v_discount, parcel_size = null,
      discount = v_discount, discount_code = case when v_discount > 0 then v_code.code end,
      delivery_fee = case when v_method = 'courier' then null else 0 end,
      delivery_estimate = v_estimate, packing_fee = v_packing,
      total = v_subtotal - v_discount + coalesce(v_packing, 0)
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
    'discount', v_order.discount,
    'discount_code', v_order.discount_code,
    'discount_percent', case when v_order.discount > 0 then v_code.percent end,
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
revoke execute on function public.set_platinum_fee(uuid, int, text) from public, anon;
grant execute on function public.set_platinum_fee(uuid, int, text) to authenticated;

-- The basket's note under the town: the packing fee is now its own line.
update public.settings
set courier_note = 'You collect the parcel from the Platinum office in your town.'
where id = 1 and courier_note = 'Sent with Platinum Courier. You collect the parcel from the Platinum office in your town. The fee includes K40 for packaging and drop-off.';
