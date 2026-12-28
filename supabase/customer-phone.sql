-- =====================================================================
-- Customer phone at the till (paste into Supabase > SQL Editor > Run).
-- Safe to run more than once. Nothing is deleted or changed in the data.
--
-- The till asks for the customer's phone number (optional). As the
-- cashier types it, the till shows whether this is a returning customer.
-- A number typed only on the receipt screen, after the sale, is now kept
-- on the sale too, so the customer list grows for birthday reminders,
-- the WhatsApp group and repeat buyers.
-- =====================================================================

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

revoke execute on function public._phone_key(text) from public, anon;
grant execute on function public._phone_key(text) to authenticated;
revoke execute on function public.till_customer(text) from public, anon;
grant execute on function public.till_customer(text) to authenticated;
revoke execute on function public.sale_add_phone(uuid, text) from public, anon;
grant execute on function public.sale_add_phone(uuid, text) to authenticated;
