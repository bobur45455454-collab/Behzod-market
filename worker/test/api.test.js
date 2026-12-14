// Router va himoya sinovi: Supabase va Telegram so‘rovlari soxtalashtiriladi.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../src/index.js';
import { signInitData } from '../src/lib/telegram.js';

const env = {
  TELEGRAM_BOT_TOKEN: '1:T', SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_KEY: 'sb_secret_x',
  ADMIN_TELEGRAM_IDS: '9001', ALLOWED_ORIGINS: 'https://app.test', TELEGRAM_WEBHOOK_SECRET: 'whs', WEBAPP_URL: 'https://app.test/',
};
const calls = [];
let roleOf = { 5001: 'customer', 9001: 'admin' };
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ url: String(url), body });
  const u = String(url);
  if (u.endsWith('/rpc/auth_telegram_user')) {
    const role = roleOf[body.p_telegram_id] ?? 'customer';
    return new Response(JSON.stringify({ user: { id: body.p_telegram_id, role, name: 'X', phone: '+998', is_blocked: false }, registered: true, worker: null }));
  }
  if (u.endsWith('/rpc/create_order')) {
    if (body.p_items?.[0]?.product_id === 8) return new Response(JSON.stringify({ message: 'MIN_ORDER:20000:16000' }), { status: 400 });
    return new Response(JSON.stringify({ message: 'OUT_OF_STOCK:7:2' }), { status: 400 });
  }
  if (u.endsWith('/rpc/delivery_rules')) return new Response(JSON.stringify({ min_order: 20000, zones: [{ id: 'ultarma', name: 'Ultarma', fee: 0 }, { id: 'other', name: 'Boshqa qishloq', fee: 15000 }] }));
  if (u.endsWith('/rpc/admin_dashboard')) return new Response(JSON.stringify({ today_orders: 3 }));
  if (u.includes('/rest/v1/users')) return new Response('[]');
  return new Response('[]');
};

async function req(path, { method = 'GET', tg, body } = {}) {
  const headers = { Origin: 'https://app.test' };
  if (tg) headers.Authorization = 'tma ' + (await signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: tg, first_name: 'A' }) }, env.TELEGRAM_BOT_TOKEN));
  if (body) headers['Content-Type'] = 'application/json';
  const res = await handle(new Request('https://api.test' + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} });
  return { status: res.status, data: await res.json(), headers: res.headers };
}

test('initData siz 401', async () => {
  assert.equal((await req('/api/me')).status, 401);
});

test('mijoz admin API ga kira olmaydi', async () => {
  const r = await req('/api/admin/stats', { tg: 5001 });
  assert.equal(r.status, 403);
});

test('mijoz shogird API ga kira olmaydi', async () => {
  assert.equal((await req('/api/worker/orders/open', { tg: 5001 })).status, 403);
});

test('admin statistikani ko‘radi', async () => {
  const r = await req('/api/admin/stats', { tg: 9001 });
  assert.equal(r.status, 200);
  assert.equal(r.data.today_orders, 3);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://app.test');
});

test('bazadagi xato o‘zbekcha xabarga aylanadi', async () => {
  const r = await req('/api/orders', { method: 'POST', tg: 5001, body: { items: [{ product_id: 7, qty: 5 }], location: { lat: 41.3, lng: 69.2 } } });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'OUT_OF_STOCK');
  assert.equal(r.data.available_qty, 2);
  const rpc = calls.find((c) => c.url.endsWith('/rpc/create_order'));
  assert.equal(rpc.body.p_user, 5001, 'foydalanuvchi ID si initData dan olinadi, so‘rov tanasidan emas');
});

test('yetkazish qoidalari /api/me da keladi', async () => {
  const r = await req('/api/me', { tg: 5001 });
  assert.equal(r.status, 200);
  assert.equal(r.data.delivery.min_order, 20000);
  assert.equal(r.data.delivery.zones[1].fee, 15000);
});

test('hudud bazaga uzatiladi, bo‘lmasa Ultarma olinadi', async () => {
  calls.length = 0;
  await req('/api/orders', { method: 'POST', tg: 5001, body: { items: [{ product_id: 7, qty: 1 }], address: 'X', zone: 'other' } });
  await req('/api/orders', { method: 'POST', tg: 5001, body: { items: [{ product_id: 7, qty: 1 }], address: 'X' } });
  const zones = calls.filter((c) => c.url.endsWith('/rpc/create_order')).map((c) => c.body.p_zone);
  assert.deepEqual(zones, ['other', 'ultarma']);
});

test('eng kam summa xatosi tushunarli xabarga aylanadi', async () => {
  const r = await req('/api/orders', { method: 'POST', tg: 5001, body: { items: [{ product_id: 8, qty: 1 }], address: 'X', zone: 'ultarma' } });
  assert.equal(r.status, 400);
  assert.equal(r.data.code, 'MIN_ORDER');
  assert.equal(r.data.min_order, 20000);
  assert.match(r.data.error ?? r.data.message, /20\s000/);
});

test('webhook maxfiy kalitsiz rad etiladi', async () => {
  const res = await handle(new Request('https://api.test/telegram/webhook', { method: 'POST', body: '{}' }), env, {});
  assert.equal(res.status, 401);
});
