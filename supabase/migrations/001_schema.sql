-- =====================================================================
-- Behzod Market — 001: jadvallar
-- Mavjud users / products / orders jadvallari O‘CHIRILMAYDI, kengaytiriladi.
-- Supabase SQL Editor’da bir marta ishga tushiriladi (qayta ishga tushirish xavfsiz).
-- =====================================================================
begin;

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------
-- 0. Mavjud jadvallarning id turlarini tekshirish
-- ---------------------------------------------------------------------
do $$
declare t text; tbl text;
begin
  foreach tbl in array array['users','products','orders'] loop
    select data_type into t from information_schema.columns
     where table_schema = 'public' and table_name = tbl and column_name = 'id';
    if t is null then
      raise exception 'public.% jadvali topilmadi', tbl;
    end if;
    if t <> 'bigint' then
      raise exception 'public.%.id turi bigint emas (%). Migratsiyani moslashtirish kerak.', tbl, t;
    end if;
  end loop;

  -- telegram_id matn bo‘lsa, bigint ga o‘tkazamiz
  select data_type into t from information_schema.columns
   where table_schema = 'public' and table_name = 'users' and column_name = 'telegram_id';
  if t in ('text', 'character varying') then
    execute 'alter table public.users alter column telegram_id type bigint using nullif(trim(telegram_id), '''')::bigint';
  end if;
end $$;

-- updated_at ni avtomatik yangilash
create or replace function public.tg_set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 1. USERS (mijoz, shogird, admin)
-- ---------------------------------------------------------------------
alter table public.users
  add column if not exists username   text,
  add column if not exists is_blocked boolean not null default false,
  add column if not exists updated_at timestamptz not null default now();

update public.users set role = 'customer'
 where role is null or role not in ('customer', 'worker', 'admin');
alter table public.users alter column role set default 'customer';
alter table public.users alter column role set not null;

do $$ begin
  alter table public.users add constraint users_role_check
    check (role in ('customer', 'worker', 'admin'));
exception when duplicate_object then null; end $$;

create unique index if not exists users_telegram_id_key on public.users (telegram_id);

drop trigger if exists users_updated_at on public.users;
create trigger users_updated_at before update on public.users
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- 2. CATEGORIES
-- ---------------------------------------------------------------------
create table if not exists public.categories (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  name        text not null check (length(trim(name)) > 0),
  image       text,
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  deleted_at  timestamptz
);
create unique index if not exists categories_name_uq
  on public.categories (lower(name)) where deleted_at is null;

drop trigger if exists categories_updated_at on public.categories;
create trigger categories_updated_at before update on public.categories
  for each row execute function public.tg_set_updated_at();

-- products.category (matn) dagi mavjud kategoriyalarni ko‘chirish
insert into public.categories (name, sort_order)
select c.name, row_number() over (order by c.name)
  from (select distinct trim(category) as name from public.products
         where category is not null and trim(category) <> '') c
 where not exists (select 1 from public.categories k
                    where lower(k.name) = lower(c.name) and k.deleted_at is null);

-- ---------------------------------------------------------------------
-- 3. PRODUCTS
-- ---------------------------------------------------------------------
alter table public.products
  add column if not exists category_id         bigint references public.categories (id) on delete set null,
  add column if not exists stock_qty           integer not null default 0,
  add column if not exists reserved_qty        integer not null default 0,
  add column if not exists image_hash          text,
  add column if not exists is_hidden           boolean not null default false,
  add column if not exists is_featured         boolean not null default false,
  add column if not exists low_stock_threshold integer not null default 5,
  add column if not exists ai_meta             jsonb,
  add column if not exists updated_at          timestamptz not null default now(),
  add column if not exists deleted_at          timestamptz;

do $$ begin
  alter table public.products add constraint products_stock_nonneg check (stock_qty >= 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.products add constraint products_reserved_valid
    check (reserved_qty >= 0 and reserved_qty <= stock_qty);
exception when duplicate_object then null; end $$;

update public.products p set category_id = c.id
  from public.categories c
 where p.category_id is null and p.category is not null
   and lower(c.name) = lower(trim(p.category)) and c.deleted_at is null;

create index if not exists products_image_hash_idx on public.products (image_hash);
create index if not exists products_category_idx   on public.products (category_id);
create index if not exists products_name_trgm_idx
  on public.products using gin (name extensions.gin_trgm_ops);

drop trigger if exists products_updated_at on public.products;
create trigger products_updated_at before update on public.products
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- 4. WORKERS (shogirdlar)
-- ---------------------------------------------------------------------
create table if not exists public.workers (
  id              bigint generated always as identity primary key,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  user_id         bigint unique references public.users (id) on delete set null,
  telegram_id     bigint not null unique,
  name            text not null,
  phone           text,
  is_active       boolean not null default true,
  deactivated_at  timestamptz,
  note            text
);

drop trigger if exists workers_updated_at on public.workers;
create trigger workers_updated_at before update on public.workers
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- 5. ORDERS
-- ---------------------------------------------------------------------
create sequence if not exists public.order_number_seq start 1001;

alter table public.orders
  add column if not exists order_number      bigint default nextval('public.order_number_seq'),
  add column if not exists status            text not null default 'new',
  add column if not exists payment_status    text not null default 'not_collected',
  add column if not exists customer_name     text,
  add column if not exists customer_phone    text,
  add column if not exists telegram_id       bigint,
  add column if not exists lat               double precision,
  add column if not exists lng               double precision,
  add column if not exists location_accuracy double precision,
  add column if not exists address_text      text,
  add column if not exists map_url           text,
  add column if not exists worker_id         bigint references public.workers (id),
  add column if not exists confirmed_at      timestamptz,
  add column if not exists assigned_at       timestamptz,
  add column if not exists on_route_at       timestamptz,
  add column if not exists delivered_at      timestamptz,
  add column if not exists cancelled_at      timestamptz,
  add column if not exists cancel_reason     text,
  add column if not exists collected_at      timestamptz,
  add column if not exists handed_over_at    timestamptz,
  add column if not exists is_legacy         boolean not null default false,
  add column if not exists updated_at        timestamptz not null default now();

-- Eski (bitta mahsulotli) buyurtmalar: product_id/quantity endi majburiy emas
alter table public.orders alter column product_id drop not null;
alter table public.orders alter column quantity   drop not null;

update public.orders set order_number = nextval('public.order_number_seq') where order_number is null;
alter table public.orders alter column order_number set not null;
create unique index if not exists orders_order_number_key on public.orders (order_number);

do $$ begin
  alter table public.orders add constraint orders_status_check
    check (status in ('new', 'confirmed', 'assigned', 'on_route', 'delivered', 'cancelled'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.orders add constraint orders_payment_status_check
    check (payment_status in ('not_collected', 'collected', 'handed_over'));
exception when duplicate_object then null; end $$;
-- Pul faqat yetkazilgan buyurtma uchun olinadi
do $$ begin
  alter table public.orders add constraint orders_payment_requires_delivery
    check (payment_status = 'not_collected' or status = 'delivered');
exception when duplicate_object then null; end $$;

create index if not exists orders_status_idx     on public.orders (status) where not is_legacy;
create index if not exists orders_user_idx       on public.orders (user_id, created_at desc);
create index if not exists orders_worker_idx     on public.orders (worker_id, status);
create index if not exists orders_payment_idx    on public.orders (worker_id, payment_status);
create index if not exists orders_created_idx    on public.orders (created_at desc);

drop trigger if exists orders_updated_at on public.orders;
create trigger orders_updated_at before update on public.orders
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------
-- 6. ORDER_ITEMS
-- ---------------------------------------------------------------------
create table if not exists public.order_items (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  order_id      bigint not null references public.orders (id) on delete cascade,
  product_id    bigint references public.products (id) on delete restrict,
  product_name  text not null,
  unit_price    numeric(14, 2) not null check (unit_price >= 0),
  qty           integer not null check (qty > 0),
  line_total    numeric(14, 2) not null check (line_total >= 0)
);
create index if not exists order_items_order_idx   on public.order_items (order_id);
create index if not exists order_items_product_idx on public.order_items (product_id);

-- Mavjud buyurtmalarni ko‘chirish (faqat bir marta): ular "legacy" deb belgilanadi
-- va boshqaruv ko‘rsatkichlariga qo‘shilmaydi.
do $$
begin
  if not exists (select 1 from public.order_items) then
    update public.orders set is_legacy = true;

    insert into public.order_items (order_id, product_id, product_name, unit_price, qty, line_total)
    select o.id, o.product_id, coalesce(p.name, 'Mahsulot #' || o.product_id),
           coalesce(p.price, 0)::numeric,
           greatest(coalesce(o.quantity, 1), 1),
           coalesce(o.total_price, coalesce(p.price, 0) * greatest(coalesce(o.quantity, 1), 1))::numeric
      from public.orders o
      left join public.products p on p.id = o.product_id
     where o.product_id is not null;

    update public.orders o set customer_name = u.name, customer_phone = u.phone, telegram_id = u.telegram_id
      from public.users u where u.id = o.user_id;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 7. WORKER_ORDERS (biriktirish tarixi)
-- ---------------------------------------------------------------------
create table if not exists public.worker_orders (
  id              bigint generated always as identity primary key,
  order_id        bigint not null references public.orders (id) on delete cascade,
  worker_id       bigint not null references public.workers (id),
  source          text not null check (source in ('claim', 'admin')),
  assigned_by     bigint references public.users (id),
  assigned_at     timestamptz not null default now(),
  released_at     timestamptz,
  release_reason  text
);
-- Bitta buyurtma bir vaqtda faqat bitta shogirdda bo‘ladi
create unique index if not exists worker_orders_active_uq
  on public.worker_orders (order_id) where released_at is null;
create index if not exists worker_orders_worker_idx on public.worker_orders (worker_id, assigned_at desc);

-- ---------------------------------------------------------------------
-- 8. ROUTES / ROUTE_ORDERS
-- ---------------------------------------------------------------------
create table if not exists public.routes (
  id                 bigint generated always as identity primary key,
  created_at         timestamptz not null default now(),
  worker_id          bigint not null references public.workers (id),
  start_lat          double precision,
  start_lng          double precision,
  total_distance_km  numeric(10, 2),
  links              jsonb not null default '[]'::jsonb,
  status             text not null default 'active' check (status in ('active', 'completed', 'cancelled'))
);
create index if not exists routes_worker_idx on public.routes (worker_id, created_at desc);

create table if not exists public.route_orders (
  route_id    bigint not null references public.routes (id) on delete cascade,
  order_id    bigint not null references public.orders (id) on delete cascade,
  seq         integer not null,
  link_index  integer not null default 0,
  primary key (route_id, order_id)
);

-- ---------------------------------------------------------------------
-- 9. PAYMENTS va CASH_HANDOVERS (pul hisobi)
-- ---------------------------------------------------------------------
create table if not exists public.cash_handovers (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  worker_id     bigint not null references public.workers (id),
  accepted_by   bigint not null references public.users (id),
  total_amount  numeric(14, 2) not null,
  order_count   integer not null,
  note          text
);
create index if not exists cash_handovers_worker_idx on public.cash_handovers (worker_id, created_at desc);

create table if not exists public.payments (
  id           bigint generated always as identity primary key,
  created_at   timestamptz not null default now(),
  order_id     bigint not null references public.orders (id) on delete restrict,
  worker_id    bigint not null references public.workers (id),
  kind         text not null check (kind in ('collected', 'handed_over')),
  amount       numeric(14, 2) not null check (amount >= 0),
  recorded_by  bigint references public.users (id),
  handover_id  bigint references public.cash_handovers (id),
  -- Bir buyurtmaning puli ikki marta hisobga olinmaydi
  unique (order_id, kind)
);
create index if not exists payments_worker_idx on public.payments (worker_id, kind);

-- ---------------------------------------------------------------------
-- 10. INVENTORY_MOVEMENTS (ombor kirim-chiqimi)
-- ---------------------------------------------------------------------
create table if not exists public.inventory_movements (
  id              bigint generated always as identity primary key,
  created_at      timestamptz not null default now(),
  product_id      bigint not null references public.products (id) on delete restrict,
  -- initial: boshlang‘ich qoldiq, in: kirim, adjust: tuzatish,
  -- reserve: buyurtma uchun band, release: bekor qilingandan qaytgan, sale: sotuv
  kind            text not null check (kind in ('initial', 'in', 'adjust', 'reserve', 'release', 'sale')),
  qty             integer not null,
  stock_after     integer not null,
  reserved_after  integer not null,
  order_id        bigint references public.orders (id),
  created_by      bigint references public.users (id),
  note            text
);
create index if not exists inventory_movements_product_idx on public.inventory_movements (product_id, created_at desc);

-- ---------------------------------------------------------------------
-- 11. ORDER_STATUS_HISTORY
-- ---------------------------------------------------------------------
create table if not exists public.order_status_history (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  order_id    bigint not null references public.orders (id) on delete cascade,
  field       text not null check (field in ('status', 'payment_status', 'worker')),
  from_value  text,
  to_value    text,
  changed_by  bigint references public.users (id),
  actor_role  text,
  note        text
);
create index if not exists order_status_history_order_idx on public.order_status_history (order_id, created_at);

commit;
