-- =====================================================================
-- Behzod Market — 007: yetkazish hududi, narxi va eng kam buyurtma summasi
--   * Ultarma ichida yetkazish bepul
--   * Boshqa qishloqlarga yetkazish 15 000 so‘m
--   * Mahsulotlar summasi kamida 20 000 so‘m (yetkazish narxi bunga kirmaydi)
-- Qoidalar bitta joyda: delivery_rules(). Narxni o‘zgartirish uchun shu funksiyani yangilang.
-- Qayta ishga tushirish xavfsiz.
-- =====================================================================
begin;

alter table public.orders add column if not exists delivery_zone text;
alter table public.orders add column if not exists delivery_fee numeric(14, 2) not null default 0;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_delivery_zone_check') then
    alter table public.orders add constraint orders_delivery_zone_check
      check (delivery_zone is null or delivery_zone in ('ultarma', 'other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'orders_delivery_fee_check') then
    alter table public.orders add constraint orders_delivery_fee_check check (delivery_fee >= 0);
  end if;
end $$;

-- Yetkazish qoidalari (ilova ham shu yerdan o‘qiydi)
create or replace function public.delivery_rules()
returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object(
    'min_order', 20000,
    'zones', jsonb_build_array(
      jsonb_build_object('id', 'ultarma', 'name', 'Ultarma', 'fee', 0),
      jsonb_build_object('id', 'other', 'name', 'Boshqa qishloq', 'fee', 15000)
    )
  );
$$;

-- Eski 6 parametrli versiya o‘rniga yangisi (p_zone qo‘shildi).
-- p_zone berilmasa (eski Worker), avvalgidek ishlaydi: yetkazish 0, chegara yo‘q.
drop function if exists public.create_order(bigint, jsonb, double precision, double precision, double precision, text);

create or replace function public.create_order(
  p_user bigint, p_items jsonb,
  p_lat double precision, p_lng double precision,
  p_accuracy double precision default null, p_address text default null,
  p_zone text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user   users%rowtype;
  v_prod   products%rowtype;
  r        record;
  v_total  numeric(14, 2) := 0;
  v_fee    numeric(14, 2) := 0;
  v_min    numeric(14, 2) := 0;
  v_rules  jsonb := delivery_rules();
  v_order  orders%rowtype;
  v_open   integer;
begin
  select * into v_user from users where id = p_user and not is_blocked;
  if not found then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if v_user.name is null or v_user.phone is null then raise exception 'NOT_REGISTERED'; end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'EMPTY_CART';
  end if;
  if jsonb_array_length(p_items) > 100 then raise exception 'CART_TOO_LARGE'; end if;

  if p_zone is not null then
    select (z ->> 'fee')::numeric into v_fee
      from jsonb_array_elements(v_rules -> 'zones') z where z ->> 'id' = p_zone;
    if not found then raise exception 'BAD_ZONE'; end if;
    v_min := (v_rules ->> 'min_order')::numeric;
  end if;

  if p_lat is null or p_lng is null then
    if coalesce(length(trim(p_address)), 0) < 3 then raise exception 'LOCATION_REQUIRED'; end if;
    p_lat := null; p_lng := null;
  elsif p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'BAD_LOCATION';
  end if;

  -- Spamdan himoya: tasdiqlanmagan buyurtmalar soni cheklangan
  select count(*) into v_open from orders where user_id = p_user and status = 'new' and not is_legacy;
  if v_open >= 5 then raise exception 'TOO_MANY_OPEN_ORDERS'; end if;

  -- 1-bosqich: mahsulotlarni id tartibida bloklash va tekshirish
  for r in
    select (e ->> 'product_id')::bigint as pid, sum((e ->> 'qty')::integer)::integer as qty
      from jsonb_array_elements(p_items) e
     group by 1 order by 1
  loop
    if r.pid is null or r.qty is null or r.qty <= 0 or r.qty > 1000 then raise exception 'BAD_QTY'; end if;

    select * into v_prod from products where id = r.pid for update;
    if not found or v_prod.deleted_at is not null or v_prod.is_hidden or not coalesce(v_prod.is_available, false) then
      raise exception 'PRODUCT_UNAVAILABLE:%', r.pid;
    end if;
    if v_prod.stock_qty - v_prod.reserved_qty < r.qty then
      raise exception 'OUT_OF_STOCK:%:%', r.pid, greatest(v_prod.stock_qty - v_prod.reserved_qty, 0);
    end if;
    v_total := v_total + coalesce(v_prod.price, 0)::numeric * r.qty;
  end loop;

  if v_total < v_min then raise exception 'MIN_ORDER:%:%', v_min::bigint, v_total::bigint; end if;

  -- total_price = mahsulotlar + yetkazish (shogird mijozdan shu summani oladi)
  insert into orders (user_id, total_price, delivery_zone, delivery_fee, status, payment_status,
                      customer_name, customer_phone, telegram_id,
                      lat, lng, location_accuracy, address_text, map_url)
  values (p_user, v_total + v_fee, p_zone, v_fee, 'new', 'not_collected',
          v_user.name, v_user.phone, v_user.telegram_id,
          p_lat, p_lng, p_accuracy, nullif(trim(p_address), ''),
          case when p_lat is not null
               then 'https://www.google.com/maps/search/?api=1&query=' || p_lat || ',' || p_lng end)
  returning * into v_order;

  -- 2-bosqich: tarkib va band qilish (qatorlar hali ham bloklangan)
  for r in
    select (e ->> 'product_id')::bigint as pid, sum((e ->> 'qty')::integer)::integer as qty
      from jsonb_array_elements(p_items) e
     group by 1 order by 1
  loop
    select * into v_prod from products where id = r.pid;
    insert into order_items (order_id, product_id, product_name, unit_price, qty, line_total)
    values (v_order.id, r.pid, v_prod.name, coalesce(v_prod.price, 0), r.qty, coalesce(v_prod.price, 0)::numeric * r.qty);
    perform _move_stock(r.pid, 'reserve', r.qty, 0, r.qty, v_order.id, p_user, 'Buyurtma #' || v_order.order_number);
  end loop;

  perform _log_order(v_order.id, 'status', null, 'new', p_user);

  return jsonb_build_object('id', v_order.id, 'order_number', v_order.order_number,
                            'total_price', v_order.total_price, 'status', v_order.status,
                            'delivery_zone', v_order.delivery_zone, 'delivery_fee', v_order.delivery_fee);
end $$;

revoke execute on function public.create_order(bigint, jsonb, double precision, double precision, double precision, text, text)
  from public, anon, authenticated;
revoke execute on function public.delivery_rules() from public, anon, authenticated;
grant execute on function public.create_order(bigint, jsonb, double precision, double precision, double precision, text, text)
  to service_role;
grant execute on function public.delivery_rules() to service_role;

commit;
