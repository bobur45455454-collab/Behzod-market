-- To‘liq jarayon sinovi: ro‘yxatdan o‘tish -> buyurtma -> tasdiq -> olish -> yo‘l -> yetkazish -> pul -> topshirish
\set ON_ERROR_STOP 1
do $$
declare admin jsonb; cust jsonb; wk jsonb; o1 jsonb; o2 jsonb; o3 jsonb; r jsonb; aid bigint; cid bigint; wuid bigint; wid bigint; ok boolean;
begin
  admin := auth_telegram_user(9001, 'boss', 'Behzod', array[9001]::bigint[]);
  assert admin->'user'->>'role' = 'admin', 'admin roli';
  aid := (admin->'user'->>'id')::bigint;

  cust := auth_telegram_user(5001, 'ali', 'Ali', '{}');
  cid := (cust->'user'->>'id')::bigint;
  assert (cust->>'registered')::boolean = false;
  begin perform create_order(cid, '[{"product_id":1,"qty":1}]', 41.3, 69.2); assert false;
  exception when others then assert sqlerrm = 'NOT_REGISTERED', sqlerrm; end;
  perform register_customer(cid, 'Ali Valiyev', '90 123 45 67');
  assert (select phone from users where id = cid) = '+998901234567';

  perform admin_stock_change(aid, 1, 'initial', 5, null);
  perform admin_stock_change(aid, 2, 'initial', 10, null);

  -- qoldiqdan ortiq
  begin perform create_order(cid, '[{"product_id":1,"qty":6}]', 41.3, 69.2); assert false;
  exception when others then assert sqlerrm = 'OUT_OF_STOCK:1:5', sqlerrm; end;
  -- joylashuvsiz
  begin perform create_order(cid, '[{"product_id":1,"qty":1}]', null, null, null, ''); assert false;
  exception when others then assert sqlerrm = 'LOCATION_REQUIRED', sqlerrm; end;

  o1 := create_order(cid, '[{"product_id":1,"qty":2},{"product_id":2,"qty":3},{"product_id":1,"qty":1}]', 41.31, 69.24, 15);
  assert (o1->>'total_price')::numeric = 3*12000 + 3*4000, 'summa ' || (o1->>'total_price');
  assert (select reserved_qty from products where id = 1) = 3;
  o2 := create_order(cid, '[{"product_id":2,"qty":1}]', null, null, null, 'Chilonzor 5-kvartal');
  o3 := create_order(cid, '[{"product_id":1,"qty":2}]', 41.32, 69.25);
  begin perform create_order(cid, '[{"product_id":1,"qty":1}]', 41.3, 69.2); assert false;
  exception when others then assert sqlerrm like 'OUT_OF_STOCK:1:0', sqlerrm; end;

  -- shogird
  wk := admin_add_worker(aid, 7001, 'Shogird Bek', '933334455');
  wid := (wk->>'id')::bigint;
  wuid := ((auth_telegram_user(7001, 'bek', 'Bek', '{}'))->'user'->>'id')::bigint;
  assert (select role from users where id = wuid) = 'worker';

  -- mijoz admin amalini bajara olmaydi
  begin perform admin_confirm_order(cid, (o1->>'id')::bigint); assert false;
  exception when others then assert sqlerrm = 'FORBIDDEN'; end;
  -- tasdiqlanmagan buyurtmani olib bo‘lmaydi
  begin perform worker_claim_order(wuid, (o1->>'id')::bigint); assert false;
  exception when others then assert sqlerrm = 'ALREADY_TAKEN'; end;

  perform admin_confirm_order(aid, (o1->>'id')::bigint);
  perform admin_confirm_order(aid, (o2->>'id')::bigint);
  perform worker_claim_order(wuid, (o1->>'id')::bigint);
  begin perform worker_claim_order(wuid, (o1->>'id')::bigint); assert false;
  exception when others then assert sqlerrm = 'ALREADY_TAKEN'; end;
  perform admin_assign_order(aid, (o2->>'id')::bigint, wid);

  -- yo‘lga chiqmasdan yetkazib bo‘lmaydi
  begin perform worker_mark_delivered(wuid, (o1->>'id')::bigint); assert false;
  exception when others then assert sqlerrm = 'BAD_STATE'; end;
  r := worker_set_on_route(wuid, array[(o1->>'id')::bigint, (o2->>'id')::bigint]);
  assert jsonb_array_length(r) = 2 and (r->0->>'telegram_id')::bigint = 5001;

  perform worker_mark_delivered(wuid, (o1->>'id')::bigint);
  assert (select status from orders where id = (o2->>'id')::bigint) = 'on_route', 'boshqa buyurtma ochiq qoladi';
  assert (select stock_qty from products where id = 1) = 2 and (select reserved_qty from products where id = 1) = 2;
  -- pul olinmaguncha topshirib bo‘lmaydi
  begin perform admin_accept_handover(aid, wid, array[(o1->>'id')::bigint]); assert false;
  exception when others then assert sqlerrm = 'INVALID_ORDERS'; end;
  perform worker_mark_collected(wuid, (o1->>'id')::bigint);
  begin perform worker_mark_collected(wuid, (o1->>'id')::bigint); assert false;
  exception when others then assert sqlerrm = 'BAD_STATE'; end;
  perform worker_mark_delivered(wuid, (o2->>'id')::bigint);
  perform worker_mark_collected(wuid, (o2->>'id')::bigint);

  r := worker_finance(wuid, wid);
  assert (r->>'outstanding_total')::numeric = 52000, r::text;

  -- qisman qabul: faqat 1-buyurtma
  perform admin_accept_handover(aid, wid, array[(o1->>'id')::bigint]);
  begin perform admin_accept_handover(aid, wid, array[(o1->>'id')::bigint]); assert false;
  exception when others then assert sqlerrm = 'INVALID_ORDERS'; end;
  r := worker_finance(wuid, wid);
  assert (r->>'outstanding_total')::numeric = 4000 and (r->>'handed_over_total')::numeric = 48000, r::text;
  assert jsonb_array_length(r->'handovers') = 1;

  -- bekor qilish: band qilingan qaytadi
  perform admin_cancel_order(aid, (o3->>'id')::bigint, 'mijoz so‘radi');
  assert (select reserved_qty from products where id = 1) = 0;
  begin perform admin_cancel_order(aid, (o1->>'id')::bigint); assert false;
  exception when others then assert sqlerrm = 'BAD_STATE'; end;

  r := admin_dashboard(aid);
  assert (r->>'today_orders')::int = 3 and (r->>'delivered_today')::int = 2 and (r->>'cancelled_today')::int = 1, r::text;
  assert (r->>'unhanded_cash')::numeric = 4000;

  r := product_stock_report(aid, 1);
  assert (r->>'initial')::int = 5 and (r->>'sold')::int = 3 and (r->>'released')::int = 2 and (r->>'available_qty')::int = 2, r::text;

  -- deaktivatsiya
  perform admin_set_worker_active(aid, wid, false);
  begin perform worker_mark_collected(wuid, (o2->>'id')::bigint); assert false;
  exception when others then assert sqlerrm = 'FORBIDDEN'; end;

  r := find_similar_products(aid, null, array['olma qizil']);
  raise notice 'similar: %', r;
  raise notice 'HAMMA SINOVLAR O‘TDI';
end $$;

-- Tarix va audit yozilganini tekshirish
select field, from_value, to_value, actor_role from order_status_history where order_id = 2 order by id;
select count(*) as audit_rows from audit_log;
