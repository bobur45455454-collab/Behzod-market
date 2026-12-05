-- =====================================================================
-- Behzod Market — 004: o‘zgarishlar tarixi (audit)
-- Asosiy jadvallardagi har bir INSERT / UPDATE / DELETE eski va yangi
-- qiymati bilan audit_log ga yoziladi. Jurnal faqat qo‘shiladi:
-- tahrirlab yoki o‘chirib bo‘lmaydi. (12-bo‘lim: zaxira nusxasi talablari
-- to‘liq kelgach, alohida migratsiyada kengaytiriladi.)
-- =====================================================================
begin;

create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  changed_at  timestamptz not null default now(),
  table_name  text not null,
  row_id      bigint,
  action      text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data    jsonb,
  new_data    jsonb,
  db_role     text not null default current_user
);
create index if not exists audit_log_row_idx on public.audit_log (table_name, row_id, changed_at desc);

alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;

create or replace function public.tg_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then
    return new;
  end if;
  insert into audit_log (table_name, row_id, action, old_data, new_data)
  values (tg_table_name,
          case when tg_op = 'DELETE' then (to_jsonb(old) ->> 'id')::bigint else (to_jsonb(new) ->> 'id')::bigint end,
          tg_op,
          case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create or replace function public.tg_audit_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_log faqat qo‘shish uchun';
end $$;

drop trigger if exists audit_log_immutable on public.audit_log;
create trigger audit_log_immutable before update or delete on public.audit_log
  for each row execute function public.tg_audit_immutable();

do $$
declare t text;
begin
  foreach t in array array[
    'users', 'categories', 'products', 'orders', 'order_items', 'workers',
    'routes', 'route_orders', 'payments', 'cash_handovers'
  ] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function public.tg_audit()', t || '_audit', t);
  end loop;
end $$;

revoke execute on function public.tg_audit(), public.tg_audit_immutable() from public, anon, authenticated;

commit;
