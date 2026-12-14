// Shogirdlar paneli API: ochiq buyurtmalar, olish, yo‘lga chiqish, yetkazish, pul, marshrut.
import { HttpError, readJson, toId, toIdList } from '../lib/http.js';
import { sendMessage } from '../lib/telegram.js';
import { optimizeRoute, buildMapsLinks } from '../lib/route.js';

const ORDER_FIELDS =
  'id,order_number,created_at,status,payment_status,total_price,delivery_zone,delivery_fee,customer_name,customer_phone,' +
  'lat,lng,address_text,map_url,assigned_at,on_route_at,delivered_at,collected_at,' +
  'order_items(product_name,qty,unit_price,line_total)';

function requireWorker(ctx) {
  if (!ctx.auth.worker) throw new HttpError(403, 'Shogirdlar paneliga ruxsat yo‘q');
  return ctx.auth.worker.id;
}

export async function openOrders(ctx) {
  requireWorker(ctx);
  const rows = await ctx.db.select(
    'orders',
    `select=${ORDER_FIELDS}&status=eq.confirmed&worker_id=is.null&is_legacy=is.false&order=created_at.asc&limit=100`,
  );
  return { orders: rows };
}

export async function myOrders(ctx) {
  const wid = requireWorker(ctx);
  const scope = ctx.url.searchParams.get('scope') || 'active';
  const filter =
    scope === 'history'
      ? 'status=in.(delivered,cancelled)&order=delivered_at.desc.nullslast&limit=100'
      : 'or=(status.in.(assigned,on_route),and(status.eq.delivered,payment_status.eq.not_collected))&order=assigned_at.asc';
  const rows = await ctx.db.select('orders', `select=${ORDER_FIELDS}&worker_id=eq.${wid}&${filter}`);
  return { orders: rows };
}

export async function claim(ctx) {
  requireWorker(ctx);
  const order = await ctx.db.rpc('worker_claim_order', { p_user: ctx.auth.user.id, p_order: toId(ctx.params.id) });
  return { order };
}

const ON_ROUTE_TEXT = (n) => `🚚 Buyurtmangiz yo‘lga chiqdi!\nBuyurtma raqami: <b>#${n}</b>`;

export async function onRoute(ctx) {
  requireWorker(ctx);
  let ids;
  if (ctx.params.id) ids = [toId(ctx.params.id)];
  else ids = toIdList((await readJson(ctx.request)).order_ids);

  const changed = await ctx.db.rpc('worker_set_on_route', { p_user: ctx.auth.user.id, p_orders: ids });
  // Mijozga yagona asosiy bildirishnoma
  ctx.waitUntil(Promise.all(changed.map((c) => sendMessage(ctx.env, c.telegram_id, ON_ROUTE_TEXT(c.order_number)))));
  return { updated: changed.map((c) => c.order_id) };
}

export async function delivered(ctx) {
  requireWorker(ctx);
  const order = await ctx.db.rpc('worker_mark_delivered', { p_user: ctx.auth.user.id, p_order: toId(ctx.params.id) });
  return { order };
}

export async function collected(ctx) {
  requireWorker(ctx);
  const order = await ctx.db.rpc('worker_mark_collected', { p_user: ctx.auth.user.id, p_order: toId(ctx.params.id) });
  return { order };
}

export async function finance(ctx) {
  const wid = requireWorker(ctx);
  return ctx.db.rpc('worker_finance', { p_user: ctx.auth.user.id, p_worker: wid });
}

// "Marshrutni birlashtirish"
export async function createRoute(ctx) {
  const wid = requireWorker(ctx);
  const body = await readJson(ctx.request);
  const ids = toIdList(body.order_ids);
  const start =
    body.start && Number.isFinite(Number(body.start.lat)) && Number.isFinite(Number(body.start.lng))
      ? { lat: Number(body.start.lat), lng: Number(body.start.lng) }
      : null;

  const rows = await ctx.db.select(
    'orders',
    `select=id,order_number,lat,lng,address_text,status,worker_id&id=in.(${ids.join(',')})`,
  );
  // Faqat o‘ziga biriktirilgan, hali yetkazilmagan buyurtmalar
  const bad = rows.filter((o) => o.worker_id !== wid || !['assigned', 'on_route'].includes(o.status));
  if (rows.length !== ids.length || bad.length) {
    throw new HttpError(403, 'Marshrutga faqat sizga biriktirilgan va yetkazilmagan buyurtmalarni qo‘shish mumkin');
  }

  const withGps = rows.filter((o) => o.lat !== null && o.lng !== null);
  const skipped = rows.filter((o) => o.lat === null || o.lng === null)
    .map((o) => ({ id: o.id, order_number: o.order_number, address_text: o.address_text }));
  if (!withGps.length) throw new HttpError(400, 'Tanlangan buyurtmalarda GPS joylashuv yo‘q');

  const { ordered, distanceKm } = optimizeRoute(withGps.map((o) => ({ id: o.id, lat: o.lat, lng: o.lng })), start);
  const maxStops = Number(ctx.env.MAPS_MAX_STOPS_PER_LINK) || 10;
  const links = buildMapsLinks(ordered, start, maxStops);

  const route = await ctx.db.insert('routes', {
    worker_id: wid,
    start_lat: start?.lat ?? null,
    start_lng: start?.lng ?? null,
    total_distance_km: Math.round(distanceKm * 100) / 100,
    links,
  });
  const linkOf = new Map(links.flatMap((l) => l.order_ids.map((id) => [id, l.index])));
  await ctx.db.insert(
    'route_orders',
    ordered.map((p, i) => ({ route_id: route.id, order_id: p.id, seq: i + 1, link_index: linkOf.get(p.id) })),
  );

  const byId = new Map(rows.map((o) => [o.id, o]));
  return {
    route_id: route.id,
    distance_km: route.total_distance_km,
    stops: ordered.map((p, i) => ({ seq: i + 1, id: p.id, order_number: byId.get(p.id).order_number })),
    links,
    skipped,
  };
}
