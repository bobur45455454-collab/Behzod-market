-- =====================================================================
-- Behzod Market — 003: Row Level Security
--
-- Arxitektura:
--   * Brauzer (Mini App) bazaga TO‘G‘RIDAN-TO‘G‘RI ulanmaydi. Barcha so‘rovlar
--     Cloudflare Worker orqali o‘tadi; Worker Telegram initData imzosini
--     tekshiradi, rolni bazadan aniqlaydi va service_role kaliti bilan
--     002 dagi funksiyalarni chaqiradi (funksiyalar rolni qayta tekshiradi).
--   * RLS qo‘shimcha himoya qatlami: anon kaliti hech narsani o‘qiy olmaydi.
--     Agar kelajakda Worker foydalanuvchi uchun JWT chiqarsa (claim:
--     app_user_id), quyidagi o‘qish siyosatlari ishlaydi:
--       mijoz — faqat o‘zini va o‘z buyurtmalarini,
--       shogird — o‘zini, o‘z buyurtmalarini va ochiq buyurtmalarni,
--       admin — hammasini ko‘radi.
--   * Yozish siyosatlari yo‘q: yozish faqat Worker (service_role) orqali.
-- =====================================================================
begin;

create or replace function public.jwt_user_id() returns bigint
language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claims', true), '{}')::jsonb ->> 'app_user_id', '')::bigint
$$;

create or replace function public.jwt_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from users where id = jwt_user_id() and role = 'admin' and not is_blocked)
$$;

create or replace function public.jwt_worker_id() returns bigint
language sql stable security definer set search_path = public as $$
  select w.id from workers w join users u on u.id = w.user_id
   where u.id = jwt_user_id() and w.is_active and not u.is_blocked
$$;

grant execute on function public.jwt_user_id(), public.jwt_is_admin(), public.jwt_worker_id() to authenticated;

-- RLS ni yoqish va anon kirishni yopish
do $$
declare t text;
begin
  foreach t in array array[
    'users', 'categories', 'products', 'orders', 'order_items', 'workers', 'worker_orders',
    'routes', 'route_orders', 'payments', 'cash_handovers', 'inventory_movements', 'order_status_history'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- Eski (avval yaratilgan) siyosatlarni tozalash
do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies
            where schemaname = 'public' and tablename in (
              'users', 'categories', 'products', 'orders', 'order_items', 'workers', 'worker_orders',
              'routes', 'route_orders', 'payments', 'cash_handovers', 'inventory_movements', 'order_status_history')
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- USERS
create policy users_select on public.users for select to authenticated
  using (id = jwt_user_id() or jwt_is_admin());

-- CATEGORIES / PRODUCTS: faol va ko‘rinadiganlar hammaga, qolgani faqat adminga
create policy categories_select on public.categories for select to authenticated
  using ((is_active and deleted_at is null) or jwt_is_admin());

create policy products_select on public.products for select to authenticated
  using ((deleted_at is null and not is_hidden) or jwt_is_admin());

-- ORDERS
create policy orders_select on public.orders for select to authenticated
  using (
    jwt_is_admin()
    or user_id = jwt_user_id()
    or (jwt_worker_id() is not null and (
          worker_id = jwt_worker_id()
          or (status = 'confirmed' and worker_id is null and not is_legacy)))
  );

create policy order_items_select on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));  -- orders siyosati qo‘llanadi

create policy order_status_history_select on public.order_status_history for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));

-- WORKERS va ularning ma’lumotlari: faqat o‘zi yoki admin
create policy workers_select on public.workers for select to authenticated
  using (id = jwt_worker_id() or jwt_is_admin());

create policy worker_orders_select on public.worker_orders for select to authenticated
  using (worker_id = jwt_worker_id() or jwt_is_admin());

create policy routes_select on public.routes for select to authenticated
  using (worker_id = jwt_worker_id() or jwt_is_admin());

create policy route_orders_select on public.route_orders for select to authenticated
  using (exists (select 1 from public.routes r where r.id = route_id));

create policy payments_select on public.payments for select to authenticated
  using (worker_id = jwt_worker_id() or jwt_is_admin());

create policy cash_handovers_select on public.cash_handovers for select to authenticated
  using (worker_id = jwt_worker_id() or jwt_is_admin());

-- OMBOR TARIXI: faqat admin
create policy inventory_movements_select on public.inventory_movements for select to authenticated
  using (jwt_is_admin());

commit;
