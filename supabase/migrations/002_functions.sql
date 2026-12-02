-- =====================================================================
-- Behzod Market — 002: biznes-funksiyalar (atomar operatsiyalar)
-- Barcha muhim amallar shu funksiyalar orqali bajariladi. Ular faqat
-- Cloudflare Worker (service_role) tomonidan chaqiriladi va har biri
-- bajaruvchining rolini bazadagi haqiqiy ma’lumot bo‘yicha qayta tekshiradi.
-- Xato kodlari: 'CODE' yoki 'CODE:detal' ko‘rinishida (Worker tarjima qiladi).
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- Yordamchi funksiyalar
-- ---------------------------------------------------------------------
create or replace function public._require_admin(p_user bigint) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from users where id = p_user and role = 'admin' and not is_blocked) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end $$;

-- Faol shogirdning workers.id sini qaytaradi
create or replace function public._require_worker(p_user bigint) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare v bigint;
begin
  select w.id into v
    from workers w join users u on u.id = w.user_id
   where u.id = p_user and w.is_active and u.role in ('worker', 'admin') and not u.is_blocked;
  if v is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  return v;
end $$;

create or replace function public._log_order(
  p_order bigint, p_field text, p_from text, p_to text, p_by bigint, p_note text default null
) returns void
language sql security definer set search_path = public as $$
  insert into order_status_history (order_id, field, from_value, to_value, changed_by, actor_role, note)
  values (p_order, p_field, p_from, p_to, p_by, (select role from users where id = p_by), p_note);
$$;

-- Ombor harakati: qoldiqni o‘zgartiradi va tarixga yozadi.
-- p_stock_delta: stock_qty o‘zgarishi; p_reserved_delta: reserved_qty o‘zgarishi.
create or replace function public._move_stock(
  p_product bigint, p_kind text, p_qty integer,
  p_stock_delta integer, p_reserved_delta integer,
  p_order bigint, p_by bigint, p_note text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare v_stock integer; v_res integer;
begin
  update products
     set stock_qty = stock_qty + p_stock_delta,
         reserved_qty = reserved_qty + p_reserved_delta
   where id = p_product
  returning stock_qty, reserved_qty into v_stock, v_res;
  if not found then raise exception 'PRODUCT_NOT_FOUND:%', p_product; end if;

  insert into inventory_movements (product_id, kind, qty, stock_after, reserved_after, order_id, created_by, note)
  values (p_product, p_kind, p_qty, v_stock, v_res, p_order, p_by, p_note);
end $$;

create or replace function public._normalize_phone(p text) returns text
language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
begin
  if length(d) = 9 then d := '998' || d; end if;          -- 90 123 45 67
  if length(d) < 9 or length(d) > 15 then return null; end if;
  return '+' || d;
end $$;

-- ---------------------------------------------------------------------
-- Kirish / ro‘yxatdan o‘tish
-- ---------------------------------------------------------------------
-- Har bir so‘rovda Worker tekshirilgan Telegram foydalanuvchisi bilan chaqiradi.
-- Foydalanuvchini yaratadi (agar yo‘q bo‘lsa), adminlarni ADMIN_TELEGRAM_IDS
-- bo‘yicha belgilaydi, admin qo‘shgan shogirdni foydalanuvchiga bog‘laydi.
create or replace function public.auth_telegram_user(
  p_telegram_id bigint, p_username text, p_first_name text, p_admin_ids bigint[] default '{}'
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_user users%rowtype; v_worker workers%rowtype;
begin
  if p_telegram_id is null then raise exception 'BAD_USER'; end if;

  insert into users (telegram_id, name, username, role)
  values (p_telegram_id, nullif(trim(p_first_name), ''), p_username, 'customer')
  on conflict (telegram_id) do update set username = excluded.username
  returning * into v_user;

  if p_telegram_id = any (coalesce(p_admin_ids, '{}')) and v_user.role <> 'admin' then
    update users set role = 'admin' where id = v_user.id returning * into v_user;
  end if;

  -- Admin oldindan qo‘shgan shogirdni bog‘lash
  select * into v_worker from workers where telegram_id = p_telegram_id;
  if found then
    if v_worker.user_id is null then
      update workers set user_id = v_user.id where id = v_worker.id returning * into v_worker;
    end if;
    if v_worker.is_active and v_user.role = 'customer' then
      update users set role = 'worker' where id = v_user.id returning * into v_user;
    elsif not v_worker.is_active and v_user.role = 'worker' then
      update users set role = 'customer' where id = v_user.id returning * into v_user;
    end if;
  end if;

  return jsonb_build_object(
    'user', jsonb_build_object(
      'id', v_user.id, 'telegram_id', v_user.telegram_id, 'name', v_user.name,
      'phone', v_user.phone, 'role', v_user.role, 'is_blocked', v_user.is_blocked),
    'registered', v_user.name is not null and v_user.phone is not null,
    'worker', case when v_worker.id is not null and v_worker.is_active
                   then jsonb_build_object('id', v_worker.id, 'name', v_worker.name, 'phone', v_worker.phone)
              end
  );
end $$;

create or replace function public.register_customer(p_user bigint, p_name text, p_phone text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_phone text := _normalize_phone(p_phone); v_user users%rowtype;
begin
  if coalesce(length(trim(p_name)), 0) < 2 or length(trim(p_name)) > 80 then raise exception 'BAD_NAME'; end if;
  if v_phone is null then raise exception 'BAD_PHONE'; end if;
  update users set name = trim(p_name), phone = v_phone
   where id = p_user and not is_blocked returning * into v_user;
  if not found then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  return jsonb_build_object('id', v_user.id, 'name', v_user.name, 'phone', v_user.phone, 'role', v_user.role);
end $$;

-- Telegram bot orqali "kontaktni ulashish" (tasdiqlangan raqam)
create or replace function public.set_phone_from_telegram(p_telegram_id bigint, p_phone text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_phone text := _normalize_phone(p_phone);
begin
  if v_phone is null then raise exception 'BAD_PHONE'; end if;
  update users set phone = v_phone where telegram_id = p_telegram_id;
end $$;

-- ---------------------------------------------------------------------
-- Buyurtma yaratish (mijoz)
-- p_items: [{"product_id": 1, "qty": 2}, ...]
-- Narx va qoldiq bazadan olinadi; mahsulot qatorlari bloklanadi (FOR UPDATE),
-- shuning uchun bir vaqtda kelgan buyurtmalar qoldiqni buzmaydi.
-- Mahsulot shu zahoti band qilinadi (reserve).
-- ---------------------------------------------------------------------
create or replace function public.create_order(
  p_user bigint, p_items jsonb,
  p_lat double precision, p_lng double precision,
  p_accuracy double precision default null, p_address text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user   users%rowtype;
  v_prod   products%rowtype;
  r        record;
  v_total  numeric(14, 2) := 0;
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

  insert into orders (user_id, total_price, status, payment_status,
                      customer_name, customer_phone, telegram_id,
                      lat, lng, location_accuracy, address_text, map_url)
  values (p_user, v_total, 'new', 'not_collected',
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
                            'total_price', v_order.total_price, 'status', v_order.status);
end $$;

-- ---------------------------------------------------------------------
-- Admin: tasdiqlash / bekor qilish / biriktirish
-- ---------------------------------------------------------------------
create or replace function public.admin_confirm_order(p_admin bigint, p_order bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v orders%rowtype;
begin
  perform _require_admin(p_admin);
  update orders set status = 'confirmed', confirmed_at = now()
   where id = p_order and status = 'new' and not is_legacy
  returning * into v;
  if not found then raise exception 'BAD_STATE'; end if;
  perform _log_order(p_order, 'status', 'new', 'confirmed', p_admin);
  return to_jsonb(v);
end $$;

create or replace function public.admin_cancel_order(p_admin bigint, p_order bigint, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v orders%rowtype; it record; v_old text;
begin
  perform _require_admin(p_admin);
  select * into v from orders where id = p_order for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v.is_legacy or v.status in ('delivered', 'cancelled') then raise exception 'BAD_STATE'; end if;
  v_old := v.status;

  -- Band qilingan mahsulotlarni omborga qaytarish (id tartibida bloklab)
  for it in
    select oi.product_id, sum(oi.qty)::integer as qty
      from order_items oi where oi.order_id = p_order and oi.product_id is not null
     group by 1 order by 1
  loop
    perform 1 from products where id = it.product_id for update;
    perform _move_stock(it.product_id, 'release', it.qty, 0, -it.qty, p_order, p_admin,
                        'Bekor qilindi: #' || v.order_number);
  end loop;

  update worker_orders set released_at = now(), release_reason = 'cancelled'
   where order_id = p_order and released_at is null;

  update orders set status = 'cancelled', cancelled_at = now(), cancel_reason = nullif(trim(p_reason), '')
   where id = p_order returning * into v;

  perform _log_order(p_order, 'status', v_old, 'cancelled', p_admin, p_reason);
  return to_jsonb(v);
end $$;

-- Ichki: buyurtmani shogirdga biriktirish (qulf ichida chaqiriladi)
create or replace function public._assign(
  p_order orders, p_worker bigint, p_by bigint, p_source text
) returns orders
language plpgsql security definer set search_path = public as $$
declare v orders%rowtype; v_old_worker bigint := p_order.worker_id; v_old_status text := p_order.status;
begin
  update worker_orders set released_at = now(), release_reason = 'reassigned'
   where order_id = p_order.id and released_at is null;
  insert into worker_orders (order_id, worker_id, source, assigned_by)
  values (p_order.id, p_worker, p_source, p_by);

  update orders
     set worker_id = p_worker, status = 'assigned', assigned_at = now(),
         confirmed_at = coalesce(confirmed_at, now()), on_route_at = null
   where id = p_order.id
  returning * into v;

  perform _log_order(p_order.id, 'worker', v_old_worker::text, p_worker::text, p_by, p_source);
  if v_old_status <> 'assigned' then
    perform _log_order(p_order.id, 'status', v_old_status, 'assigned', p_by);
  end if;
  return v;
end $$;

-- Admin biriktiradi yoki boshqa shogirdga o‘tkazadi
create or replace function public.admin_assign_order(p_admin bigint, p_order bigint, p_worker bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v orders%rowtype;
begin
  perform _require_admin(p_admin);
  if not exists (select 1 from workers where id = p_worker and is_active) then
    raise exception 'WORKER_INACTIVE';
  end if;
  select * into v from orders where id = p_order for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v.is_legacy or v.status not in ('new', 'confirmed', 'assigned', 'on_route') then
    raise exception 'BAD_STATE';
  end if;
  if v.worker_id = p_worker then return to_jsonb(v); end if;
  v := _assign(v, p_worker, p_admin, 'admin');
  return to_jsonb(v);
end $$;

-- ---------------------------------------------------------------------
-- Shogird amallari
-- ---------------------------------------------------------------------
-- "Buyurtmani olish": atomar. Ikki shogird bir vaqtda bossa, faqat bittasi oladi.
create or replace function public.worker_claim_order(p_user bigint, p_order bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_w bigint := _require_worker(p_user); v orders%rowtype;
begin
  select * into v from orders
   where id = p_order and status = 'confirmed' and worker_id is null and not is_legacy
   for update skip locked;
  if not found then raise exception 'ALREADY_TAKEN'; end if;
  v := _assign(v, v_w, p_user, 'claim');
  return to_jsonb(v);
end $$;

-- "Yo‘lga chiqdim": bir yoki bir nechta o‘z buyurtmasi uchun.
-- Bildirishnoma yuborish uchun mijozlarning telegram_id larini qaytaradi.
create or replace function public.worker_set_on_route(p_user bigint, p_orders bigint[])
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_w bigint := _require_worker(p_user); v_res jsonb := '[]'::jsonb; v orders%rowtype; v_id bigint;
begin
  if p_orders is null or cardinality(p_orders) = 0 then raise exception 'EMPTY'; end if;
  foreach v_id in array (select array_agg(distinct x order by x) from unnest(p_orders) x) loop
    select * into v from orders where id = v_id for update;
    if not found or v.worker_id is distinct from v_w then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    if v.status = 'on_route' then continue; end if;
    if v.status <> 'assigned' then raise exception 'BAD_STATE:%', v.order_number; end if;
    update orders set status = 'on_route', on_route_at = now() where id = v_id;
    perform _log_order(v_id, 'status', 'assigned', 'on_route', p_user);
    v_res := v_res || jsonb_build_object('order_id', v.id, 'order_number', v.order_number, 'telegram_id', v.telegram_id);
  end loop;
  return v_res;
end $$;

-- "Yetkazildi": faqat shu buyurtma yopiladi; mahsulot ombordan sotuv sifatida chiqadi.
create or replace function public.worker_mark_delivered(p_user bigint, p_order bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_w bigint := _require_worker(p_user); v orders%rowtype; it record;
begin
  select * into v from orders where id = p_order for update;
  if not found or v.worker_id is distinct from v_w then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if v.status <> 'on_route' then raise exception 'BAD_STATE'; end if;

  for it in
    select oi.product_id, sum(oi.qty)::integer as qty
      from order_items oi where oi.order_id = p_order and oi.product_id is not null
     group by 1 order by 1
  loop
    perform 1 from products where id = it.product_id for update;
    perform _move_stock(it.product_id, 'sale', it.qty, -it.qty, -it.qty, p_order, p_user,
                        'Yetkazildi: #' || v.order_number);
  end loop;

  update orders set status = 'delivered', delivered_at = now() where id = p_order returning * into v;
  perform _log_order(p_order, 'status', 'on_route', 'delivered', p_user);
  return to_jsonb(v);
end $$;

-- "Pulni oldim": summa buyurtmadan olinadi, shogird kiritmaydi.
create or replace function public.worker_mark_collected(p_user bigint, p_order bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_w bigint := _require_worker(p_user); v orders%rowtype;
begin
  select * into v from orders where id = p_order for update;
  if not found or v.worker_id is distinct from v_w then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if v.status <> 'delivered' or v.payment_status <> 'not_collected' then raise exception 'BAD_STATE'; end if;

  insert into payments (order_id, worker_id, kind, amount, recorded_by)
  values (p_order, v_w, 'collected', v.total_price, p_user);

  update orders set payment_status = 'collected', collected_at = now() where id = p_order returning * into v;
  perform _log_order(p_order, 'payment_status', 'not_collected', 'collected', p_user);
  return to_jsonb(v);
end $$;

-- ---------------------------------------------------------------------
-- Admin: shogirddan pulni qabul qilish (buyurtmalar bo‘yicha, qisman ham mumkin)
-- ---------------------------------------------------------------------
create or replace function public.admin_accept_handover(
  p_admin bigint, p_worker bigint, p_orders bigint[], p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ids bigint[]; v_n integer; v_sum numeric(14, 2); v_h cash_handovers%rowtype;
begin
  perform _require_admin(p_admin);
  select array_agg(distinct x order by x) into v_ids from unnest(p_orders) x where x is not null;
  if v_ids is null then raise exception 'EMPTY'; end if;

  perform 1 from orders where id = any (v_ids) order by id for update;

  select count(*), coalesce(sum(total_price), 0) into v_n, v_sum
    from orders
   where id = any (v_ids) and worker_id = p_worker and payment_status = 'collected';
  -- Hammasi shu shogirdniki va "pul olindi" holatida bo‘lishi shart (ikki marta qabul qilinmaydi)
  if v_n <> cardinality(v_ids) then raise exception 'INVALID_ORDERS'; end if;

  insert into cash_handovers (worker_id, accepted_by, total_amount, order_count, note)
  values (p_worker, p_admin, v_sum, v_n, nullif(trim(p_note), ''))
  returning * into v_h;

  insert into payments (order_id, worker_id, kind, amount, recorded_by, handover_id)
  select id, p_worker, 'handed_over', total_price, p_admin, v_h.id from orders where id = any (v_ids);

  update orders set payment_status = 'handed_over', handed_over_at = now() where id = any (v_ids);

  insert into order_status_history (order_id, field, from_value, to_value, changed_by, actor_role, note)
  select id, 'payment_status', 'collected', 'handed_over', p_admin, 'admin', 'Topshirish #' || v_h.id
    from unnest(v_ids) id;

  return to_jsonb(v_h);
end $$;

-- ---------------------------------------------------------------------
-- Admin: ombor kirimi / tuzatish
-- p_kind: 'initial' | 'in' | 'adjust'; p_delta musbat yoki (adjust uchun) manfiy
-- ---------------------------------------------------------------------
create or replace function public.admin_stock_change(
  p_admin bigint, p_product bigint, p_kind text, p_delta integer, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v products%rowtype;
begin
  perform _require_admin(p_admin);
  if p_kind not in ('initial', 'in', 'adjust') then raise exception 'BAD_KIND'; end if;
  if p_delta is null or p_delta = 0 then raise exception 'BAD_QTY'; end if;
  if p_kind in ('initial', 'in') and p_delta < 0 then raise exception 'BAD_QTY'; end if;

  select * into v from products where id = p_product and deleted_at is null for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v.stock_qty + p_delta < v.reserved_qty then raise exception 'BELOW_RESERVED:%', v.reserved_qty; end if;

  perform _move_stock(p_product, p_kind, p_delta, p_delta, 0, null, p_admin, p_note);
  select * into v from products where id = p_product;
  return jsonb_build_object('id', v.id, 'stock_qty', v.stock_qty, 'reserved_qty', v.reserved_qty,
                            'available_qty', v.stock_qty - v.reserved_qty);
end $$;

-- Mahsulot bo‘yicha ombor hisoboti
create or replace function public.product_stock_report(p_admin bigint, p_product bigint)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v products%rowtype; r jsonb;
begin
  perform _require_admin(p_admin);
  select * into v from products where id = p_product;
  if not found then raise exception 'NOT_FOUND'; end if;
  select jsonb_build_object(
    'initial',  coalesce(sum(qty) filter (where kind = 'initial'), 0),
    'incoming', coalesce(sum(qty) filter (where kind = 'in'), 0),
    'adjusted', coalesce(sum(qty) filter (where kind = 'adjust'), 0),
    'sold',     coalesce(sum(qty) filter (where kind = 'sale'), 0),
    'released', coalesce(sum(qty) filter (where kind = 'release'), 0)
  ) into r from inventory_movements where product_id = p_product;
  return r || jsonb_build_object('stock_qty', v.stock_qty, 'reserved_qty', v.reserved_qty,
                                 'available_qty', v.stock_qty - v.reserved_qty);
end $$;

-- ---------------------------------------------------------------------
-- Admin: shogirdlar
-- ---------------------------------------------------------------------
create or replace function public.admin_add_worker(
  p_admin bigint, p_telegram_id bigint, p_name text, p_phone text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v workers%rowtype; v_uid bigint;
begin
  perform _require_admin(p_admin);
  if p_telegram_id is null then raise exception 'BAD_TELEGRAM_ID'; end if;
  if coalesce(length(trim(p_name)), 0) < 2 then raise exception 'BAD_NAME'; end if;
  select id into v_uid from users where telegram_id = p_telegram_id;

  insert into workers (telegram_id, name, phone, user_id, is_active, deactivated_at)
  values (p_telegram_id, trim(p_name), _normalize_phone(p_phone), v_uid, true, null)
  on conflict (telegram_id) do update
     set name = excluded.name, phone = coalesce(excluded.phone, workers.phone),
         user_id = coalesce(workers.user_id, excluded.user_id), is_active = true, deactivated_at = null
  returning * into v;

  update users set role = 'worker' where id = v_uid and role = 'customer';
  return to_jsonb(v);
end $$;

create or replace function public.admin_set_worker_active(p_admin bigint, p_worker bigint, p_active boolean)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v workers%rowtype;
begin
  perform _require_admin(p_admin);
  update workers set is_active = p_active,
                     deactivated_at = case when p_active then null else now() end
   where id = p_worker returning * into v;
  if not found then raise exception 'NOT_FOUND'; end if;
  update users set role = case when p_active then 'worker' else 'customer' end
   where id = v.user_id and role <> 'admin';
  return to_jsonb(v);
end $$;

-- ---------------------------------------------------------------------
-- Hisobotlar
-- ---------------------------------------------------------------------
-- Admin bosh sahifasi (Toshkent vaqti bo‘yicha "bugun")
create or replace function public.admin_dashboard(p_admin bigint)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_day timestamptz := date_trunc('day', now() at time zone 'Asia/Tashkent') at time zone 'Asia/Tashkent';
        r jsonb;
begin
  perform _require_admin(p_admin);
  select jsonb_build_object(
    'today_orders',     count(*) filter (where created_at >= v_day),
    'today_sales',      coalesce(sum(total_price) filter (where delivered_at >= v_day and status = 'delivered'), 0),
    'new',              count(*) filter (where status = 'new'),
    'confirmed',        count(*) filter (where status = 'confirmed'),
    'assigned',         count(*) filter (where status = 'assigned'),
    'on_route',         count(*) filter (where status = 'on_route'),
    'delivered_today',  count(*) filter (where status = 'delivered' and delivered_at >= v_day),
    'cancelled_today',  count(*) filter (where status = 'cancelled' and cancelled_at >= v_day),
    'unhanded_cash',    coalesce(sum(total_price) filter (where payment_status = 'collected'), 0)
  ) into r
  from orders where not is_legacy;

  r := r || jsonb_build_object(
    'low_stock', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'available_qty', stock_qty - reserved_qty,
                                          'threshold', low_stock_threshold) order by stock_qty - reserved_qty)
        from products
       where deleted_at is null and stock_qty - reserved_qty <= low_stock_threshold), '[]'::jsonb),
    'unhanded_by_worker', coalesce((
      select jsonb_agg(jsonb_build_object('worker_id', w.id, 'name', w.name, 'amount', x.amount, 'orders', x.n)
                       order by x.amount desc)
        from (select worker_id, sum(total_price) as amount, count(*) as n
                from orders where payment_status = 'collected' group by worker_id) x
        join workers w on w.id = x.worker_id), '[]'::jsonb)
  );
  return r;
end $$;

-- Shogirdning moliyaviy paneli (shogirdning o‘zi yoki admin ko‘radi)
create or replace function public.worker_finance(p_user bigint, p_worker bigint)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not exists (select 1 from users where id = p_user and role = 'admin' and not is_blocked) then
    if _require_worker(p_user) <> p_worker then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  end if;

  select jsonb_build_object(
    'delivered_count', count(*) filter (where status = 'delivered'),
    'collected_total', coalesce(sum(total_price) filter (where payment_status in ('collected', 'handed_over')), 0),
    'handed_over_total', coalesce(sum(total_price) filter (where payment_status = 'handed_over'), 0),
    'outstanding_total', coalesce(sum(total_price) filter (where payment_status = 'collected'), 0),
    'outstanding_count', count(*) filter (where payment_status = 'collected'),
    'not_collected_delivered', count(*) filter (where status = 'delivered' and payment_status = 'not_collected')
  ) into r
  from orders where worker_id = p_worker;

  r := r || jsonb_build_object(
    'outstanding_orders', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'order_number', order_number, 'total_price', total_price,
                                          'customer_name', customer_name, 'collected_at', collected_at)
                       order by collected_at)
        from orders where worker_id = p_worker and payment_status = 'collected'), '[]'::jsonb),
    'handovers', coalesce((
      select jsonb_agg(jsonb_build_object('id', h.id, 'created_at', h.created_at, 'total_amount', h.total_amount,
                                          'order_count', h.order_count, 'accepted_by', u.name, 'note', h.note)
                       order by h.created_at desc)
        from (select * from cash_handovers where worker_id = p_worker order by created_at desc limit 100) h
        left join users u on u.id = h.accepted_by), '[]'::jsonb)
  );
  return r;
end $$;

-- AI uchun: aynan bir xil rasm (image_hash) va nomi o‘xshash mahsulotlar
create or replace function public.find_similar_products(p_admin bigint, p_hash text, p_terms text[])
returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare r jsonb;
begin
  perform _require_admin(p_admin);
  select jsonb_build_object(
    'exact', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'image', image))
                         from products where p_hash is not null and image_hash = p_hash and deleted_at is null), '[]'::jsonb),
    'similar', coalesce((
      select jsonb_agg(x order by (x ->> 'score')::real desc) from (
        select jsonb_build_object('id', p.id, 'name', p.name, 'image', p.image,
                                  'score', max(similarity(lower(p.name), lower(t)))) as x
          from products p cross join unnest(coalesce(p_terms, '{}')) t
         where p.deleted_at is null and length(t) >= 3 and similarity(lower(p.name), lower(t)) > 0.3
         group by p.id, p.name, p.image
         order by max(similarity(lower(p.name), lower(t))) desc
         limit 10) s), '[]'::jsonb)
  ) into r;
  return r;
end $$;

create or replace function public.admin_reorder_categories(p_admin bigint, p_ids bigint[])
returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_admin(p_admin);
  update categories c set sort_order = x.ord
    from unnest(p_ids) with ordinality as x(id, ord)
   where c.id = x.id;
end $$;

-- ---------------------------------------------------------------------
-- Ruxsatlar: funksiyalarni faqat service_role (Worker) chaqira oladi
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
grant  execute on all functions in schema public to service_role;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

commit;
