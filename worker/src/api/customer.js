// Mijozlar uchun API: profil, katalog, buyurtma berish, buyurtmalar tarixi.
import { HttpError, readJson, toId } from '../lib/http.js';
import { cleanSearch } from '../lib/supabase.js';
import { sendMessage, escapeHtml } from '../lib/telegram.js';

const PRODUCT_FIELDS =
  'id,name,image,price,weight,category_id,is_featured,created_at,stock_qty,reserved_qty,is_available';

// Mijozga ombor raqamlari emas, faqat sotuvga ruxsat etilgan miqdor ko‘rsatiladi
export function publicProduct(p) {
  const available = Math.max(0, (p.stock_qty ?? 0) - (p.reserved_qty ?? 0));
  return {
    id: p.id,
    name: p.name,
    image: p.image,
    price: Number(p.price ?? 0),
    weight: p.weight ?? null,
    category_id: p.category_id,
    is_featured: !!p.is_featured,
    created_at: p.created_at,
    available_qty: p.is_available ? available : 0,
    in_stock: !!p.is_available && available > 0,
  };
}

const VISIBLE = 'deleted_at=is.null&is_hidden=is.false&is_available=is.true';

export async function me(ctx) {
  const { user, worker, registered } = ctx.auth;
  return { user, worker, registered, panels: panelsFor(ctx.auth), delivery: await deliveryRules(ctx) };
}

/** Yetkazish hududlari, narxi va eng kam summa (bazadagi delivery_rules). */
async function deliveryRules(ctx) {
  try {
    return await ctx.db.rpc('delivery_rules', {});
  } catch (e) {
    console.warn('delivery_rules o‘qilmadi', e);
    return null;
  }
}

export function panelsFor(auth) {
  const panels = ['customer'];
  if (auth.worker) panels.push('worker');
  if (auth.user.role === 'admin') panels.push('admin');
  return panels;
}

export async function register(ctx) {
  const body = await readJson(ctx.request);
  const user = await ctx.db.rpc('register_customer', { p_user: ctx.auth.user.id, p_name: body.name, p_phone: body.phone });
  return { user, registered: true };
}

export async function catalog(ctx) {
  const [categories, featured, fresh] = await Promise.all([
    ctx.db.select('categories', 'select=id,name,image,sort_order&is_active=is.true&deleted_at=is.null&order=sort_order.asc,name.asc'),
    ctx.db.select('products', `select=${PRODUCT_FIELDS}&${VISIBLE}&is_featured=is.true&order=created_at.desc&limit=20`),
    ctx.db.select('products', `select=${PRODUCT_FIELDS}&${VISIBLE}&order=created_at.desc&limit=20`),
  ]);
  return { categories, featured: featured.map(publicProduct), new: fresh.map(publicProduct) };
}

export async function products(ctx) {
  const sp = ctx.url.searchParams;
  const parts = [`select=${PRODUCT_FIELDS}`, VISIBLE, 'order=name.asc'];
  const q = cleanSearch(sp.get('q'));
  if (sp.get('category_id')) parts.push(`category_id=eq.${toId(sp.get('category_id'), 'category_id')}`);
  if (q) {
    // Nomi yoki kategoriya nomi bo‘yicha qidirish
    const cats = await ctx.db.select('categories', `select=id&deleted_at=is.null&is_active=is.true&name=ilike.*${encodeURIComponent(q)}*`);
    const catIds = cats.map((c) => c.id);
    const nameFilter = `name.ilike.*${encodeURIComponent(q)}*`;
    parts.push(catIds.length ? `or=(${nameFilter},category_id.in.(${catIds.join(',')}))` : `name=ilike.*${encodeURIComponent(q)}*`);
  }
  const limit = Math.min(Number(sp.get('limit')) || 50, 100);
  const offset = Math.max(Number(sp.get('offset')) || 0, 0);
  parts.push(`limit=${limit}`, `offset=${offset}`);
  const rows = await ctx.db.select('products', parts.join('&'));
  return { products: rows.map(publicProduct) };
}

export async function createOrder(ctx) {
  const body = await readJson(ctx.request);
  const items = Array.isArray(body.items)
    ? body.items.map((i) => ({ product_id: toId(i.product_id, 'product_id'), qty: Number(i.qty) }))
    : null;
  const loc = body.location || {};
  const hasGps = Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng)) && loc.lat !== null && loc.lng !== null;

  const order = await ctx.db.rpc('create_order', {
    p_user: ctx.auth.user.id,
    p_items: items,
    p_lat: hasGps ? Number(loc.lat) : null,
    p_lng: hasGps ? Number(loc.lng) : null,
    p_accuracy: hasGps && Number.isFinite(Number(loc.accuracy)) ? Number(loc.accuracy) : null,
    p_address: typeof body.address === 'string' ? body.address.slice(0, 500) : null,
    // Hudud ko‘rsatilmasa (eski ilova) Ultarma deb olinadi: eng kam summa baribir tekshiriladi.
    p_zone: typeof body.zone === 'string' && body.zone ? body.zone.slice(0, 20) : 'ultarma',
  });

  ctx.waitUntil(notifyAdminsNewOrder(ctx, order));
  return { order };
}

async function notifyAdminsNewOrder(ctx, order) {
  try {
    const admins = await ctx.db.select('users', 'select=telegram_id&role=eq.admin&is_blocked=is.false');
    const u = ctx.auth.user;
    const text =
      `🆕 Yangi buyurtma <b>#${order.order_number}</b>\n` +
      `${escapeHtml(u.name)} · ${escapeHtml(u.phone)}\n` +
      `Hudud: ${order.delivery_zone === 'other' ? 'Boshqa qishloq' : 'Ultarma'}` +
      (Number(order.delivery_fee) > 0 ? ` (yetkazish ${Number(order.delivery_fee).toLocaleString('ru-RU')} so‘m)` : ' (bepul)') + `\n` +
      `Summa: <b>${Number(order.total_price).toLocaleString('ru-RU')} so‘m</b>`;
    await Promise.all(admins.map((a) => sendMessage(ctx.env, a.telegram_id, text)));
  } catch (e) {
    console.warn('Admin bildirishnomasi yuborilmadi', e);
  }
}

export async function myOrders(ctx) {
  const rows = await ctx.db.select(
    'orders',
    `select=id,order_number,created_at,status,total_price,delivery_zone,delivery_fee,address_text,map_url,` +
      `order_items(product_id,product_name,unit_price,qty,line_total)` +
      `&user_id=eq.${ctx.auth.user.id}&order=created_at.desc&limit=50`,
  );
  return { orders: rows };
}

export async function myOrder(ctx) {
  const id = toId(ctx.params.id);
  const order = await ctx.db.selectOne(
    'orders',
    `select=id,order_number,created_at,status,total_price,delivery_zone,delivery_fee,address_text,map_url,` +
      `order_items(product_id,product_name,unit_price,qty,line_total),` +
      `order_status_history(field,to_value,created_at)` +
      `&id=eq.${id}&user_id=eq.${ctx.auth.user.id}`,
  );
  if (!order) throw new HttpError(404, 'Buyurtma topilmadi');
  order.order_status_history = (order.order_status_history || []).filter((h) => h.field === 'status');
  return { order };
}
