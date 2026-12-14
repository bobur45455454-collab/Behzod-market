-- Yetkazish hududi, narxi va eng kam summa sinovi (007). 01_flow.sql dan keyin ishga tushiriladi.
\set ON_ERROR_STOP 1
do $$
declare admin jsonb; cust jsonb; o jsonb; aid bigint; cid bigint;
begin
  admin := auth_telegram_user(9001, 'boss', 'Behzod', array[9001]::bigint[]);
  aid := (admin->'user'->>'id')::bigint;
  cust := auth_telegram_user(5002, 'vali', 'Vali', '{}');
  cid := (cust->'user'->>'id')::bigint;
  perform register_customer(cid, 'Vali Aliyev', '90 765 43 21');
  perform admin_stock_change(aid, 1, 'in', 20, null);   -- Olma 12 000
  perform admin_stock_change(aid, 2, 'in', 20, null);   -- Non 4 000

  -- noma’lum hudud
  begin perform create_order(cid, '[{"product_id":1,"qty":2}]', 41.3, 69.2, null, null, 'toshkent'); assert false;
  exception when others then assert sqlerrm = 'BAD_ZONE', sqlerrm; end;

  -- 20 000 dan kam (12 000 + 4 000 = 16 000)
  begin perform create_order(cid, '[{"product_id":1,"qty":1},{"product_id":2,"qty":1}]', 41.3, 69.2, null, null, 'ultarma'); assert false;
  exception when others then assert sqlerrm = 'MIN_ORDER:20000:16000', sqlerrm; end;
  -- yetkazish narxi chegaraga kirmaydi
  begin perform create_order(cid, '[{"product_id":1,"qty":1},{"product_id":2,"qty":1}]', 41.3, 69.2, null, null, 'other'); assert false;
  exception when others then assert sqlerrm = 'MIN_ORDER:20000:16000', sqlerrm; end;

  -- Ultarma: bepul, aynan 20 000
  o := create_order(cid, '[{"product_id":2,"qty":5}]', 41.3, 69.2, null, null, 'ultarma');
  assert (o->>'total_price')::numeric = 20000, 'ultarma summa ' || (o->>'total_price');
  assert (o->>'delivery_fee')::numeric = 0;
  assert (select delivery_zone from orders where id = (o->>'id')::bigint) = 'ultarma';

  -- Boshqa qishloq: + 15 000
  o := create_order(cid, '[{"product_id":1,"qty":2}]', null, null, null, 'Qishloq, 5-uy', 'other');
  assert (o->>'total_price')::numeric = 24000 + 15000, 'other summa ' || (o->>'total_price');
  assert (o->>'delivery_fee')::numeric = 15000;

  -- eski Worker (hududsiz): avvalgidek, chegara yo‘q
  o := create_order(cid, '[{"product_id":2,"qty":1}]', 41.3, 69.2);
  assert (o->>'total_price')::numeric = 4000;

  assert (delivery_rules()->>'min_order')::int = 20000;
  raise notice 'YETKAZISH SINOVLARI O‘TDI';
end $$;
