// Admin paneli API.
import { HttpError, readJson, toId, toIdList } from '../lib/http.js';
import { cleanSearch } from '../lib/supabase.js';
import { analyzeProductImage, sha256Hex } from '../lib/gemini.js';

function requireAdmin(ctx) {
  if (ctx.auth.user.role !== 'admin') throw new HttpError(403, 'Admin paneliga ruxsat yo‘q');
  return ctx.auth.user.id;
}

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));

// ------------------------------------------------------------------ Bosh sahifa
export async function stats(ctx) {
  return ctx.db.rpc('admin_dashboard', { p_admin: requireAdmin(ctx) });
}

// ------------------------------------------------------------------ Kategoriyalar
export async function listCategories(ctx) {
  requireAdmin(ctx);
  const rows = await ctx.db.select('categories', 'select=*&deleted_at=is.null&order=sort_order.asc,name.asc');
  return { categories: rows };
}

function categoryInput(body, partial) {
  const row = pick(body, ['name', 'image', 'sort_order', 'is_active']);
  if (!partial || row.name !== undefined) {
    row.name = String(row.name ?? '').trim();
    if (row.name.length < 2 || row.name.length > 60) throw new HttpError(400, 'Kategoriya nomi 2–60 belgi bo‘lishi kerak');
  }
  if (row.sort_order !== undefined) row.sort_order = Math.trunc(Number(row.sort_order) || 0);
  if (row.is_active !== undefined) row.is_active = !!row.is_active;
  return row;
}

export async function createCategory(ctx) {
  requireAdmin(ctx);
  return { category: await ctx.db.insert('categories', categoryInput(await readJson(ctx.request), false)) };
}

export async function updateCategory(ctx) {
  requireAdmin(ctx);
  const [row] = await ctx.db.update('categories', `id=eq.${toId(ctx.params.id)}&deleted_at=is.null`,
    categoryInput(await readJson(ctx.request), true));
  if (!row) throw new HttpError(404, 'Kategoriya topilmadi');
  return { category: row };
}

export async function deleteCategory(ctx) {
  requireAdmin(ctx);
  const id = toId(ctx.params.id);
  // Yumshoq o‘chirish: tarix saqlanadi, mahsulotlar kategoriyasiz qoladi
  await ctx.db.update('products', `category_id=eq.${id}`, { category_id: null });
  await ctx.db.update('categories', `id=eq.${id}`, { deleted_at: new Date().toISOString(), is_active: false });
  return { ok: true };
}

export async function reorderCategories(ctx) {
  const admin = requireAdmin(ctx);
  const ids = toIdList((await readJson(ctx.request)).ids, 'ids');
  await ctx.db.rpc('admin_reorder_categories', { p_admin: admin, p_ids: ids });
  return { ok: true };
}

// ------------------------------------------------------------------ Mahsulotlar
export async function listProducts(ctx) {
  requireAdmin(ctx);
  const sp = ctx.url.searchParams;
  const parts = ['select=*,categories(name)', 'deleted_at=is.null', 'order=created_at.desc'];
  const q = cleanSearch(sp.get('q'));
  if (q) parts.push(`name=ilike.*${encodeURIComponent(q)}*`);
  if (sp.get('category_id')) parts.push(`category_id=eq.${toId(sp.get('category_id'))}`);
  if (sp.get('low_stock') === '1') parts.push('order=stock_qty.asc');
  parts.push(`limit=${Math.min(Number(sp.get('limit')) || 100, 200)}`, `offset=${Math.max(Number(sp.get('offset')) || 0, 0)}`);
  const rows = await ctx.db.select('products', parts.join('&'));
  return { products: rows.map((p) => ({ ...p, available_qty: p.stock_qty - p.reserved_qty })) };
}

function productInput(body, partial) {
  // stock_qty / reserved_qty bu yerda o‘zgartirilmaydi: faqat ombor amallari orqali
  const row = pick(body, ['name', 'image', 'image_hash', 'category_id', 'price', 'weight',
    'is_available', 'is_hidden', 'is_featured', 'low_stock_threshold', 'ai_meta']);
  if (!partial || row.name !== undefined) {
    row.name = String(row.name ?? '').trim();
    if (row.name.length < 2 || row.name.length > 120) throw new HttpError(400, 'Mahsulot nomi 2–120 belgi bo‘lishi kerak');
  }
  if (!partial || row.price !== undefined) {
    row.price = Number(row.price);
    if (!Number.isFinite(row.price) || row.price < 0) throw new HttpError(400, 'Narx noto‘g‘ri');
  }
  if (row.category_id !== undefined && row.category_id !== null) row.category_id = toId(row.category_id, 'category_id');
  for (const k of ['is_available', 'is_hidden', 'is_featured']) if (row[k] !== undefined) row[k] = !!row[k];
  if (row.low_stock_threshold !== undefined) row.low_stock_threshold = Math.max(0, Math.trunc(Number(row.low_stock_threshold) || 0));
  return row;
}

export async function createProduct(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const row = productInput(body, false);
  if (row.is_available === undefined) row.is_available = false; // sotuvga chiqarishni admin alohida tasdiqlaydi

  if (row.image_hash && !body.force) {
    const dup = await ctx.db.select('products', `select=id,name,image&image_hash=eq.${encodeURIComponent(row.image_hash)}&deleted_at=is.null`);
    if (dup.length) throw new HttpError(409, 'Bu rasm bilan mahsulot allaqachon bor', { code: 'DUPLICATE_IMAGE', duplicates: dup });
  }
  if (row.category_id) {
    const cat = await ctx.db.selectOne('categories', `select=name&id=eq.${row.category_id}`);
    if (cat) row.category = cat.name; // eski "category" matn ustuni bilan moslik
  }

  const product = await ctx.db.insert('products', row);
  const initial = Math.trunc(Number(body.initial_stock) || 0);
  if (initial > 0) {
    await ctx.db.rpc('admin_stock_change', { p_admin: admin, p_product: product.id, p_kind: 'initial', p_delta: initial, p_note: 'Boshlang‘ich qoldiq' });
    product.stock_qty = initial;
  }
  return { product };
}

export async function updateProduct(ctx) {
  requireAdmin(ctx);
  const row = productInput(await readJson(ctx.request), true);
  if (row.category_id) {
    const cat = await ctx.db.selectOne('categories', `select=name&id=eq.${row.category_id}`);
    if (cat) row.category = cat.name;
  }
  const [product] = await ctx.db.update('products', `id=eq.${toId(ctx.params.id)}&deleted_at=is.null`, row);
  if (!product) throw new HttpError(404, 'Mahsulot topilmadi');
  return { product };
}

export async function deleteProduct(ctx) {
  requireAdmin(ctx);
  // Yumshoq o‘chirish: eski buyurtmalar tarixi buzilmaydi
  const [p] = await ctx.db.update('products', `id=eq.${toId(ctx.params.id)}&deleted_at=is.null`,
    { deleted_at: new Date().toISOString(), is_available: false, is_hidden: true });
  if (!p) throw new HttpError(404, 'Mahsulot topilmadi');
  return { ok: true };
}

export async function stockChange(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const result = await ctx.db.rpc('admin_stock_change', {
    p_admin: admin,
    p_product: toId(ctx.params.id),
    p_kind: body.kind || 'in',
    p_delta: Math.trunc(Number(body.qty)),
    p_note: typeof body.note === 'string' ? body.note.slice(0, 300) : null,
  });
  return { stock: result };
}

export async function stockReport(ctx) {
  const admin = requireAdmin(ctx);
  const id = toId(ctx.params.id);
  const [summary, movements] = await Promise.all([
    ctx.db.rpc('product_stock_report', { p_admin: admin, p_product: id }),
    ctx.db.select('inventory_movements', `select=*&product_id=eq.${id}&order=created_at.desc&limit=100`),
  ]);
  return { summary, movements };
}

// Rasm yuklash + AI tahlil + takrorlarni tekshirish
const MAX_IMAGE = 5 * 1024 * 1024;
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function uploadImage(ctx) {
  const admin = requireAdmin(ctx);
  const form = await ctx.request.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string') throw new HttpError(400, 'Rasm fayli yuborilmadi');
  const ext = IMAGE_TYPES[file.type];
  if (!ext) throw new HttpError(400, 'Faqat JPG, PNG yoki WEBP rasm');
  if (file.size > MAX_IMAGE) throw new HttpError(400, 'Rasm hajmi 5 MB dan oshmasin');

  const bytes = new Uint8Array(await file.arrayBuffer());
  const imageHash = await sha256Hex(bytes);
  const bucket = ctx.env.PRODUCT_IMAGES_BUCKET || 'product-images';
  const url = await ctx.db.uploadPublic(bucket, `products/${imageHash}.${ext}`, bytes, file.type);

  const categories = await ctx.db.select('categories', 'select=id,name&deleted_at=is.null');
  const ai = await analyzeProductImage(ctx.env, bytes, file.type, categories.map((c) => c.name));
  const terms = ai.available ? [ai.name, ai.type, ...(ai.keywords || [])].filter(Boolean) : [];
  const matches = await ctx.db.rpc('find_similar_products', { p_admin: admin, p_hash: imageHash, p_terms: terms });

  const suggested = ai.suggested_category
    ? categories.find((c) => c.name.toLowerCase() === String(ai.suggested_category).toLowerCase())
    : null;

  return {
    image: url,
    image_hash: imageHash,
    ai,
    suggested_category_id: suggested?.id ?? null,
    duplicates: matches.exact,
    similar: matches.similar.filter((s) => !matches.exact.some((e) => e.id === s.id)),
    warning: matches.exact.length
      ? 'Aynan shu rasm bilan mahsulot allaqachon bor'
      : matches.similar.length
        ? 'O‘xshash mahsulotlar topildi, tekshirib ko‘ring'
        : null,
  };
}

// ------------------------------------------------------------------ Buyurtmalar
const ADMIN_ORDER_FIELDS =
  'id,order_number,created_at,status,payment_status,total_price,customer_name,customer_phone,telegram_id,' +
  'lat,lng,address_text,map_url,worker_id,workers(name,phone),is_legacy,cancel_reason,' +
  'order_items(product_id,product_name,qty,unit_price,line_total)';

export async function listOrders(ctx) {
  requireAdmin(ctx);
  const sp = ctx.url.searchParams;
  const parts = [`select=${ADMIN_ORDER_FIELDS}`, 'order=created_at.desc'];
  const status = sp.get('status');
  if (status) {
    const list = status.split(',').filter((s) => /^[a-z_]+$/.test(s));
    if (list.length) parts.push(`status=in.(${list.join(',')})`);
  }
  if (sp.get('payment_status') && /^[a-z_]+$/.test(sp.get('payment_status'))) parts.push(`payment_status=eq.${sp.get('payment_status')}`);
  if (sp.get('worker_id')) parts.push(`worker_id=eq.${toId(sp.get('worker_id'))}`);
  if (sp.get('include_legacy') !== '1') parts.push('is_legacy=is.false');
  const q = cleanSearch(sp.get('q'));
  if (q) {
    const num = q.replace(/^#/, '');
    const digits = q.replace(/\D/g, '');
    const ors = [`customer_name.ilike.*${encodeURIComponent(q)}*`];
    if (digits.length >= 3) ors.push(`customer_phone.ilike.*${digits}*`);
    if (/^\d+$/.test(num)) ors.push(`order_number.eq.${num}`);
    parts.push(`or=(${ors.join(',')})`);
  }
  parts.push(`limit=${Math.min(Number(sp.get('limit')) || 50, 200)}`, `offset=${Math.max(Number(sp.get('offset')) || 0, 0)}`);
  return { orders: await ctx.db.select('orders', parts.join('&')) };
}

export async function getOrder(ctx) {
  requireAdmin(ctx);
  const order = await ctx.db.selectOne('orders',
    `select=*,workers(id,name,phone),order_items(*),order_status_history(*,users(name)),worker_orders(*)&id=eq.${toId(ctx.params.id)}`);
  if (!order) throw new HttpError(404, 'Buyurtma topilmadi');
  return { order };
}

export async function confirmOrder(ctx) {
  return { order: await ctx.db.rpc('admin_confirm_order', { p_admin: requireAdmin(ctx), p_order: toId(ctx.params.id) }) };
}

export async function cancelOrder(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  return {
    order: await ctx.db.rpc('admin_cancel_order', {
      p_admin: admin, p_order: toId(ctx.params.id),
      p_reason: typeof body.reason === 'string' ? body.reason.slice(0, 300) : null,
    }),
  };
}

export async function assignOrder(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  return {
    order: await ctx.db.rpc('admin_assign_order', {
      p_admin: admin, p_order: toId(ctx.params.id), p_worker: toId(body.worker_id, 'worker_id'),
    }),
  };
}

// ------------------------------------------------------------------ Shogirdlar
export async function listWorkers(ctx) {
  requireAdmin(ctx);
  const [workers, debts] = await Promise.all([
    ctx.db.select('workers', 'select=*&order=is_active.desc,name.asc'),
    ctx.db.rpc('admin_dashboard', { p_admin: ctx.auth.user.id }).then((d) => d.unhanded_by_worker),
  ]);
  const debtOf = new Map(debts.map((d) => [d.worker_id, d]));
  return { workers: workers.map((w) => ({ ...w, outstanding: debtOf.get(w.id)?.amount ?? 0 })) };
}

export async function addWorker(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  return {
    worker: await ctx.db.rpc('admin_add_worker', {
      p_admin: admin, p_telegram_id: toId(body.telegram_id, 'telegram_id'), p_name: body.name, p_phone: body.phone ?? null,
    }),
  };
}

export async function updateWorker(ctx) {
  const admin = requireAdmin(ctx);
  const id = toId(ctx.params.id);
  const body = await readJson(ctx.request);
  let worker = null;
  const patch = pick(body, ['name', 'phone', 'note']);
  if (Object.keys(patch).length) [worker] = await ctx.db.update('workers', `id=eq.${id}`, patch);
  if (body.is_active !== undefined) {
    worker = await ctx.db.rpc('admin_set_worker_active', { p_admin: admin, p_worker: id, p_active: !!body.is_active });
  }
  if (!worker) throw new HttpError(404, 'Shogird topilmadi');
  return { worker };
}

export async function workerDetail(ctx) {
  const admin = requireAdmin(ctx);
  const id = toId(ctx.params.id);
  const [worker, finance, orders] = await Promise.all([
    ctx.db.selectOne('workers', `select=*&id=eq.${id}`),
    ctx.db.rpc('worker_finance', { p_user: admin, p_worker: id }),
    ctx.db.select('orders', `select=id,order_number,created_at,status,payment_status,total_price,customer_name,delivered_at&worker_id=eq.${id}&order=created_at.desc&limit=100`),
  ]);
  if (!worker) throw new HttpError(404, 'Shogird topilmadi');
  return { worker, finance, orders };
}

// Pulni qabul qilish: faqat tanlangan buyurtmalar bo‘yicha
export async function acceptHandover(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const handover = await ctx.db.rpc('admin_accept_handover', {
    p_admin: admin, p_worker: toId(ctx.params.id), p_orders: toIdList(body.order_ids),
    p_note: typeof body.note === 'string' ? body.note.slice(0, 300) : null,
  });
  return { handover };
}

// ------------------------------------------------------------------ Mijozlar
export async function listCustomers(ctx) {
  requireAdmin(ctx);
  const q = cleanSearch(ctx.url.searchParams.get('q'));
  const parts = ['select=id,created_at,telegram_id,name,phone,role,is_blocked', 'order=created_at.desc', 'limit=100'];
  if (q) {
    const digits = q.replace(/\D/g, '');
    const ors = [`name.ilike.*${encodeURIComponent(q)}*`];
    if (digits.length >= 3) ors.push(`phone.ilike.*${digits}*`);
    parts.push(`or=(${ors.join(',')})`);
  }
  return { customers: await ctx.db.select('users', parts.join('&')) };
}

export async function setCustomerBlocked(ctx) {
  requireAdmin(ctx);
  const id = toId(ctx.params.id);
  if (id === ctx.auth.user.id) throw new HttpError(400, 'O‘zingizni bloklay olmaysiz');
  const body = await readJson(ctx.request);
  const [u] = await ctx.db.update('users', `id=eq.${id}&role=neq.admin`, { is_blocked: !!body.is_blocked });
  if (!u) throw new HttpError(404, 'Foydalanuvchi topilmadi');
  return { user: u };
}
