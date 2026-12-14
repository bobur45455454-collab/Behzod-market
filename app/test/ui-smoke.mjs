// Interfeys sinovi: Telegram va API soxtalashtiriladi, uchala panel telefon o‘lchamida ochiladi.
// Ishga tushirish: node app/test/ui-smoke.mjs  (Playwright kerak)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT = process.env.SHOT_DIR || '/tmp';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) {
    const idx = path.join(p, 'index.html');
    if (fs.existsSync(idx)) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(fs.readFileSync(idx)); }
    res.writeHead(404); return res.end();
  }
  res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream' });
  res.end(fs.readFileSync(p));
}).listen(0);
const BASE = `http://127.0.0.1:${server.address().port}`;

// ------------------------------------------------------------ soxta backend
const db = {
  categories: [{ id: 1, name: 'Mevalar', image: null, sort_order: 1, is_active: true }, { id: 2, name: 'Ichimliklar', image: null, sort_order: 2, is_active: true }],
  products: [
    { id: 1, name: 'Olma qizil', price: 12000, category_id: 1, available_qty: 5, in_stock: true, is_featured: true, image: null },
    { id: 2, name: 'Banan', price: 25000, category_id: 1, available_qty: 0, in_stock: false, image: null },
    { id: 3, name: 'Coca-Cola 1.5 L', price: 14000, category_id: 2, available_qty: 12, in_stock: true, image: null },
  ],
  orders: [],
};
const order = (o) => ({ id: 10, order_number: 1005, created_at: new Date().toISOString(), status: 'new', payment_status: 'not_collected', total_price: 24000,
  customer_name: 'Ali Valiyev', customer_phone: '+998901234567', lat: 41.31, lng: 69.24, map_url: 'https://www.google.com/maps/search/?api=1&query=41.31,69.24',
  address_text: null, order_items: [{ product_name: 'Olma qizil', qty: 2, unit_price: 12000, line_total: 24000 }], ...o });
const calls = [];

function backend(role, registered) {
  return async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const p = u.pathname;
    const body = req.postData() ? (() => { try { return JSON.parse(req.postData()); } catch { return null; } })() : null;
    calls.push(`${req.method()} ${p}`);
    const ok = (d) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(d), headers: { 'Access-Control-Allow-Origin': '*' } });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    const panels = role === 'admin' ? ['customer', 'admin'] : role === 'worker' ? ['customer', 'worker'] : ['customer'];
    if (p === '/api/me') return ok({ user: { id: 1, name: registered ? 'Ali Valiyev' : null, phone: registered ? '+998901234567' : null, role }, registered, worker: role === 'worker' ? { id: 1 } : null, panels,
      delivery: { min_order: 20000, zones: [{ id: 'ultarma', name: 'Ultarma', fee: 0 }, { id: 'other', name: 'Boshqa qishloq', fee: 15000 }] } });
    if (p === '/api/register') return ok({ user: { name: body.name, phone: '+998901234567' }, registered: true });
    if (p === '/api/catalog') return ok({ categories: db.categories, featured: db.products.filter((x) => x.is_featured), new: db.products });
    if (p === '/api/products') return ok({ products: db.products.filter((x) => !u.searchParams.get('q') || x.name.toLowerCase().includes(u.searchParams.get('q').toLowerCase())) });
    if (p === '/api/orders' && req.method() === 'POST') { db.lastOrder = body; return ok({ order: { id: 10, order_number: 1005, total_price: 24000, status: 'new' } }); }
    if (p === '/api/orders') return ok({ orders: [order({})] });
    if (p === '/api/orders/10') return ok({ order: { ...order({}), order_status_history: [{ field: 'status', to_value: 'new', created_at: new Date().toISOString() }] } });
    if (p === '/api/admin/stats') return ok({ today_orders: 7, today_sales: 1250000, new: 2, confirmed: 1, assigned: 1, on_route: 3, delivered_today: 4, cancelled_today: 1, unhanded_cash: 450000,
      low_stock: [{ id: 1, name: 'Olma qizil', available_qty: 2, threshold: 5 }], unhanded_by_worker: [{ worker_id: 1, name: 'Bek', amount: 450000, orders: 3 }] });
    if (p === '/api/admin/orders') return ok({ orders: [order({}), order({ id: 11, order_number: 1006, status: 'on_route', workers: { name: 'Bek' } })] });
    if (p === '/api/admin/orders/10') return ok({ order: { ...order({}), workers: null, order_status_history: [{ field: 'status', to_value: 'new', created_at: new Date().toISOString(), actor_role: 'customer', users: { name: 'Ali' } }] } });
    if (p === '/api/admin/products') return ok({ products: db.products.map((x) => ({ ...x, stock_qty: x.available_qty, reserved_qty: 0, is_available: x.in_stock, low_stock_threshold: 5, categories: { name: 'Mevalar' } })) });
    if (p === '/api/admin/categories') return ok({ categories: db.categories });
    if (p === '/api/admin/images') return ok({ image: 'https://img.test/cat.png', image_hash: 'abc', duplicates: [], similar: [], warning: null });
    if (p === '/api/admin/categories/1' && req.method() === 'PATCH') { db.catPatch = body; Object.assign(db.categories[0], body); return ok({ category: db.categories[0] }); }
    if (p === '/api/admin/workers') return ok({ workers: [{ id: 1, name: 'Bek', phone: '+998933334455', telegram_id: 7001, is_active: true, user_id: 4, outstanding: 450000 }] });
    if (p === '/api/admin/workers/1') return ok({ worker: { id: 1, name: 'Bek', phone: '+998933334455', telegram_id: 7001, is_active: true },
      finance: { delivered_count: 12, collected_total: 1500000, handed_over_total: 1050000, outstanding_total: 450000, outstanding_count: 3,
        outstanding_orders: [100000, 150000, 200000].map((s, i) => ({ id: 20 + i, order_number: 1010 + i, total_price: s, customer_name: 'Mijoz ' + (i + 1), collected_at: new Date().toISOString() })),
        handovers: [{ id: 1, total_amount: 1050000, order_count: 9, created_at: new Date().toISOString(), accepted_by: 'Behzod' }] }, orders: [] });
    if (p === '/api/admin/workers/1/handover') { db.handover = body; return ok({ handover: { id: 2 } }); }
    if (p === '/api/worker/orders/open') return ok({ orders: [order({ status: 'confirmed' })] });
    if (p === '/api/worker/orders') return ok({ orders: [order({ id: 11, order_number: 1006, status: 'assigned' }), order({ id: 12, order_number: 1007, status: 'on_route', lat: 41.33, lng: 69.27 }), order({ id: 13, order_number: 1008, status: 'delivered' })] });
    if (p === '/api/worker/routes') { db.route = body; return ok({ route_id: 1, distance_km: 4.2, stops: [{ seq: 1, id: 11, order_number: 1006 }, { seq: 2, id: 12, order_number: 1007 }],
      links: [{ index: 0, url: 'https://www.google.com/maps/dir/?api=1&destination=41.33,69.27&waypoints=41.31,69.24', order_ids: [11, 12] }], skipped: [] }); }
    if (p === '/api/worker/finance') return ok({ delivered_count: 12, collected_total: 1500000, handed_over_total: 1050000, outstanding_total: 450000, outstanding_count: 1,
      outstanding_orders: [{ id: 20, order_number: 1010, total_price: 450000, customer_name: 'Mijoz', collected_at: new Date().toISOString() }], handovers: [] });
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no mock"}' });
  };
}

const tgStub = `window.Telegram = { WebApp: {
  initData: 'query_id=x&user=%7B%22id%22%3A1%7D&auth_date=1&hash=abc', initDataUnsafe: { user: { id: 1, first_name: 'Ali' } },
  ready(){}, expand(){}, setHeaderColor(){}, setBackgroundColor(){}, isVersionAtLeast(){ return true; },
  BackButton: { show(){}, hide(){}, onClick(f){ window.__back = f; } }, HapticFeedback: { notificationOccurred(){}, selectionChanged(){} },
  showConfirm(t, cb){ cb(true); }, openLink(u){ window.__opened = u; },
  LocationManager: { isInited: true, isLocationAvailable: true, getLocation(cb){ cb({ latitude: 41.311, longitude: 69.279, horizontal_accuracy: 12 }); } },
  requestContact(cb){ cb(true, { responseUnsafe: { contact: { phone_number: '998901234567' } } }); },
} };`;

const errors = [];
const browser = await chromium.launch();
async function open(role, registered, panel) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(tgStub);
  await ctx.route(/workers\.dev/, backend(role, registered));
  await ctx.route(/img\.test/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: fs.readFileSync(path.join(ROOT, 'icon-192.png')) }));
  await ctx.route(/telegram\.org/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${role}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${role} console: ${m.text()}`));
  await page.goto(`${BASE}/app/${panel ? `?panel=${panel}` : ''}`);
  return page;
}
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); };

// 1. Ro‘yxatdan o‘tish va buyurtma
let page = await open('customer', false);
await page.waitForTimeout(1500);
if (process.env.DEBUG) { console.log(errors, calls, (await page.content()).slice(0, 1500)); }
await page.getByText('Davom etish').waitFor();
await page.getByText('Telegram raqamimni ulashish').click();
assert((await page.locator('input[type=tel]').inputValue()) === '+998901234567', 'telefon ulashildi');
await shot(page, '01-register');
await page.getByText('Davom etish').click();
await page.getByText('Yangi mahsulotlar').waitFor();
await shot(page, '02-home');
assert(await page.getByText('Tugagan').count() >= 1, 'tugagan mahsulot belgisi');
await page.locator('.pcard', { hasText: 'Olma qizil' }).first().getByText('Savatchaga').click();
await page.getByText('Savatcha', { exact: true }).click();
await page.getByText('Mahsulotlar', { exact: true }).waitFor();
assert(await page.getByText(/kamida 20/).count() === 1, '20 000 dan kam savatchada ogohlantirish');
assert(await page.getByRole('button', { name: 'Buyurtma berish' }).isDisabled(), '20 000 dan kam bo‘lsa tugma o‘chiq');
await page.getByLabel('Ko‘paytirish').first().click();
await page.getByText('Mahsulotlar', { exact: true }).waitFor();
assert(await page.getByText(/kamida 20/).count() === 0, '24 000 da ogohlantirish yo‘q');
await shot(page, '03-cart');
await page.getByText('Buyurtma berish').click();
await page.getByText('Joriy joylashuvimni belgilash').click();
await page.getByText('Joylashuv belgilandi').waitFor();
assert(/24\s000/.test(await page.getByText(/^Tasdiqlash/).textContent()), 'Ultarma: yetkazish bepul');
await page.getByRole('button', { name: /Boshqa qishloq/ }).click();
assert(/39\s000/.test(await page.getByText(/^Tasdiqlash/).textContent()), 'boshqa qishloq: +15 000');
await shot(page, '04-checkout');
await page.getByText(/^Tasdiqlash/).click();
await page.getByText('Buyurtma qabul qilindi').waitFor();
assert(db.lastOrder.items[0].qty === 2 && db.lastOrder.location.lat === 41.311 && db.lastOrder.zone === 'other', 'buyurtma tanasi: ' + JSON.stringify(db.lastOrder));
await page.getByText('Buyurtmalarim', { exact: true }).last().click();
await page.getByText('#1005').first().waitFor();
await shot(page, '05-orders');
await page.close();

// 2. Admin
page = await open('admin', true);
await page.getByText('Bugungi buyurtmalar').waitFor();
await shot(page, '06-admin-dashboard');
await page.getByText('Buyurtmalar', { exact: true }).click();
await page.getByText('#1006').waitFor();
await shot(page, '07-admin-orders');
await page.getByText('#1005').click();
await page.getByText('Tasdiqlash').waitFor();
await shot(page, '08-admin-order');
await page.getByText('Shogirdlar', { exact: true }).click();
await page.getByText('Bek').click();
await page.getByText('Pulni qabul qilish').waitFor();
await page.locator('label.row-card input.cb').nth(2).uncheck();
await shot(page, '09-admin-worker');
await page.getByText(/ta buyurtma pulini qabul qilish/).click();
await page.waitForTimeout(300);
assert(JSON.stringify(db.handover.order_ids) === '[20,21]', 'qisman topshirish: ' + JSON.stringify(db.handover));
await page.getByText('Mahsulotlar', { exact: true }).click();
await page.getByText('+ Qo‘shish').click();
await page.getByText('Yangi mahsulot').waitFor();
await shot(page, '10-admin-product-form');
await page.getByText('Yana', { exact: true }).click();
await page.getByText('🗂 Kategoriyalar').click();
await page.locator('.row-card', { hasText: 'Mevalar' }).getByLabel('Tahrirlash').click();
await page.locator('.sheet input[type=file]').setInputFiles({ name: 'cat.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT, 'icon-192.png')) });
await page.locator('.sheet img.preview').waitFor();
await shot(page, '15-admin-category-image');
await page.locator('.sheet').getByText('Saqlash').click();
await page.waitForTimeout(300);
assert(db.catPatch?.image === 'https://img.test/cat.png', 'kategoriya rasmi: ' + JSON.stringify(db.catPatch));
await page.locator('.row-card', { hasText: 'Mevalar' }).locator('img.thumb').waitFor();
await shot(page, '16-admin-categories');
await page.close();
page = await open('customer', true);
await page.locator('.cat', { hasText: 'Mevalar' }).locator('img.cat-img').waitFor();
assert(!(await page.locator('header.brand').count()), 'do‘kon sarlavhasi olib tashlangan');
await shot(page, '17-home-search-top');
await page.close();

// 3. Shogird
page = await open('worker', true, 'worker');
await page.getByText('Mening buyurtmalarim').waitFor();
await shot(page, '11-worker-mine');
await page.locator('.order-card', { hasText: '#1006' }).locator('input.cb').check();
await page.locator('.order-card', { hasText: '#1007' }).locator('input.cb').check();
await shot(page, '12-worker-selected');
await page.getByText('Marshrutni birlashtirish').click();
await page.getByText('Marshrut tayyor').waitFor();
assert(JSON.stringify(db.route.order_ids) === '[11,12]' && db.route.start.lat === 41.311, 'marshrut so‘rovi');
await shot(page, '13-worker-route');
await page.locator('.sheet').getByText('Google Maps').click();
assert((await page.evaluate(() => window.__opened)).startsWith('https://www.google.com/maps/dir/'), 'maps ochildi');
await page.locator('.sheet .icon-btn').click();
await page.getByText('Ochiq', { exact: true }).click();
await page.getByText('Buyurtmani olish').waitFor();
await page.getByText('Hisobim').click();
await page.getByText('Joriy qarzdorlik').waitFor();
await shot(page, '14-worker-finance');
await page.close();

await browser.close();
server.close();
if (errors.length) { console.error('Sahifa xatolari:\n' + errors.join('\n')); process.exit(1); }
console.log('UI SINOV O‘TDI. Skrinshotlar:', OUT);
