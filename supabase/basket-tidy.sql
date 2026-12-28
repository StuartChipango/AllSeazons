-- =====================================================================
-- Basket tidy (fix 10, Dec 2026). Paste into Supabase > SQL Editor > Run.
-- Safe to run more than once. Nothing is deleted.
--
-- 1. The WhatsApp number at checkout is optional: the parent sends the
--    order from their own WhatsApp, so staff see the number there.
--    The "3 waiting orders per number" limit still applies when a number
--    is typed.
-- 2. A rough Yango fee from the shop, set by staff in Settings and shown
--    in the basket as "about K60 to K120". Empty until staff set it.
-- =====================================================================

alter table public.settings add column if not exists yango_from int check (yango_from is null or yango_from >= 0);
alter table public.settings add column if not exists yango_to int check (yango_to is null or yango_to >= 0);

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
          v_town.courier, v_method, v_address, v_note,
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
  -- Courier fees depend on the parcel size, which nobody knows until the
  -- toys are packed. The customer sees a suggestion (the town's lowest
  -- fee plus packaging); staff set the real fee when they confirm.
  if v_method = 'courier' then
    select min(f) into v_estimate
    from (values (v_town.fee_small), (v_town.fee_medium), (v_town.fee_large)) x(f);
    v_estimate := v_estimate + s.packaging_fee;
  end if;

  update public.orders
  set item_count = v_count, subtotal = v_subtotal, parcel_size = null,
      delivery_fee = case when v_method = 'courier' then null else 0 end,
      delivery_estimate = v_estimate, total = v_subtotal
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
