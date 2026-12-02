// Behzod Market — Cloudflare Worker (server qismi)
// Har bir /api so‘rovi "Authorization: tma <initData>" sarlavhasi bilan keladi.
// Worker imzoni bot tokeni bilan tekshiradi, foydalanuvchini va rolini bazadan oladi.
import { json, HttpError, mapDbError } from './lib/http.js';
import { verifyInitData } from './lib/telegram.js';
import { Supabase, DbError } from './lib/supabase.js';
import * as customer from './api/customer.js';
import * as worker from './api/worker.js';
import * as admin from './api/admin.js';
import * as bot from './api/bot.js';

const routes = [];
const route = (method, pattern, handler, { auth = true, registered = false } = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$');
  routes.push({ method, re, keys, handler, auth, registered });
};

// Mijoz
route('GET', '/api/me', customer.me);
route('POST', '/api/register', customer.register);
route('GET', '/api/catalog', customer.catalog);
route('GET', '/api/products', customer.products);
route('POST', '/api/orders', customer.createOrder, { registered: true });
route('GET', '/api/orders', customer.myOrders);
route('GET', '/api/orders/:id', customer.myOrder);

// Shogird
route('GET', '/api/worker/orders/open', worker.openOrders);
route('GET', '/api/worker/orders', worker.myOrders);
route('POST', '/api/worker/orders/:id/claim', worker.claim);
route('POST', '/api/worker/orders/:id/on-route', worker.onRoute);
route('POST', '/api/worker/on-route', worker.onRoute);
route('POST', '/api/worker/orders/:id/delivered', worker.delivered);
route('POST', '/api/worker/orders/:id/collected', worker.collected);
route('GET', '/api/worker/finance', worker.finance);
route('POST', '/api/worker/routes', worker.createRoute);

// Admin
route('GET', '/api/admin/stats', admin.stats);
route('GET', '/api/admin/categories', admin.listCategories);
route('POST', '/api/admin/categories', admin.createCategory);
route('POST', '/api/admin/categories/reorder', admin.reorderCategories);
route('PATCH', '/api/admin/categories/:id', admin.updateCategory);
route('DELETE', '/api/admin/categories/:id', admin.deleteCategory);
route('GET', '/api/admin/products', admin.listProducts);
route('POST', '/api/admin/products', admin.createProduct);
route('PATCH', '/api/admin/products/:id', admin.updateProduct);
route('DELETE', '/api/admin/products/:id', admin.deleteProduct);
route('POST', '/api/admin/products/:id/stock', admin.stockChange);
route('GET', '/api/admin/products/:id/stock', admin.stockReport);
route('POST', '/api/admin/images', admin.uploadImage);
route('GET', '/api/admin/orders', admin.listOrders);
route('GET', '/api/admin/orders/:id', admin.getOrder);
route('POST', '/api/admin/orders/:id/confirm', admin.confirmOrder);
route('POST', '/api/admin/orders/:id/cancel', admin.cancelOrder);
route('POST', '/api/admin/orders/:id/assign', admin.assignOrder);
route('GET', '/api/admin/workers', admin.listWorkers);
route('POST', '/api/admin/workers', admin.addWorker);
route('GET', '/api/admin/workers/:id', admin.workerDetail);
route('PATCH', '/api/admin/workers/:id', admin.updateWorker);
route('POST', '/api/admin/workers/:id/handover', admin.acceptHandover);
route('GET', '/api/admin/customers', admin.listCustomers);
route('POST', '/api/admin/customers/:id/block', admin.setCustomerBlocked);

function corsHeaders(env, request) {
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const allow = origin && (allowed.includes(origin) || allowed.includes('*')) ? origin : allowed[0] || '';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

async function authenticate(request, env, db) {
  const header = request.headers.get('Authorization') || '';
  const initData = header.startsWith('tma ') ? header.slice(4) : '';
  const verified = await verifyInitData(initData, env.TELEGRAM_BOT_TOKEN, Number(env.INIT_DATA_MAX_AGE) || 86400);
  if (!verified) throw new HttpError(401, 'Telegram orqali kiring');
  const tg = verified.user;
  const res = await db.rpc('auth_telegram_user', {
    p_telegram_id: tg.id,
    p_username: tg.username ?? null,
    p_first_name: [tg.first_name, tg.last_name].filter(Boolean).join(' ') || null,
    p_admin_ids: bot.adminIds(env),
  });
  if (res.user.is_blocked) throw new HttpError(403, 'Hisobingiz bloklangan');
  return { ...res, telegram: tg };
}

export async function handle(request, env, execCtx) {
  const url = new URL(request.url);
  const cors = corsHeaders(env, request);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  try {
    if (url.pathname === '/health') return json({ ok: true });
    const db = new Supabase(env);

    if (url.pathname === '/telegram/webhook' && request.method === 'POST') return json(await bot.webhook(request, env, db));
    if (url.pathname === '/telegram/setup' && request.method === 'POST') return json(await bot.setup(request, env));

    for (const r of routes) {
      if (r.method !== request.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const auth = r.auth ? await authenticate(request, env, db) : null;
      if (r.registered && !auth.registered) throw new HttpError(400, 'Avval ism va telefon raqamingizni kiriting', { code: 'NOT_REGISTERED' });
      const ctx = { request, env, db, url, params, auth, waitUntil: (p) => execCtx?.waitUntil?.(p) };
      return json(await r.handler(ctx), 200, cors);
    }
    return json({ error: 'Topilmadi' }, 404, cors);
  } catch (err) {
    let e = err instanceof HttpError ? err : null;
    if (!e && err instanceof DbError) e = mapDbError(err);
    if (!e) {
      console.error('Kutilmagan xato:', err?.message, err?.code);
      e = new HttpError(500, 'Serverda xatolik. Keyinroq urinib ko‘ring');
    }
    return json({ error: e.message, ...e.extra }, e.status, cors);
  }
}

export default { fetch: handle };
