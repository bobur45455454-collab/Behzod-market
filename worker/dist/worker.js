// Behzod Market Worker — bitta faylga yig'ilgan versiya (Cloudflare panelida 'Edit code' ga qo'yish uchun).
// Manba: worker/src/. Qayta yig'ish: npx esbuild src/index.js --bundle --format=esm --outfile=dist/worker.js
// src/lib/http.js
var HttpError = class extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
};
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers }
  });
}
async function readJson(request) {
  try {
    return await request.json() ?? {};
  } catch {
    throw new HttpError(400, "So\u2018rov formati noto\u2018g\u2018ri");
  }
}
function toId(v, name = "id") {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, `${name} noto\u2018g\u2018ri`);
  return n;
}
function toIdList(v, name = "order_ids") {
  if (!Array.isArray(v) || v.length === 0 || v.length > 200) throw new HttpError(400, `${name} ro\u2018yxati noto\u2018g\u2018ri`);
  return [...new Set(v.map((x) => toId(x, name)))];
}
var DB_MESSAGES = {
  FORBIDDEN: [403, "Bu amal uchun ruxsat yo\u2018q"],
  NOT_REGISTERED: [400, "Avval ism va telefon raqamingizni kiriting"],
  EMPTY_CART: [400, "Savatcha bo\u2018sh"],
  CART_TOO_LARGE: [400, "Savatchada juda ko\u2018p mahsulot"],
  LOCATION_REQUIRED: [400, "Joylashuvni belgilang yoki manzilni yozing"],
  BAD_LOCATION: [400, "Joylashuv noto\u2018g\u2018ri"],
  BAD_QTY: [400, "Miqdor noto\u2018g\u2018ri"],
  TOO_MANY_OPEN_ORDERS: [429, "Sizda tasdiqlanmagan buyurtmalar ko\u2018p. Iltimos, kuting"],
  PRODUCT_UNAVAILABLE: [409, "Mahsulot hozir sotuvda yo\u2018q"],
  OUT_OF_STOCK: [409, "Omborda yetarli mahsulot yo\u2018q"],
  BAD_STATE: [409, "Buyurtma holati bu amalga mos emas"],
  ALREADY_TAKEN: [409, "Bu buyurtmani boshqa shogird olib bo\u2018lgan"],
  WORKER_INACTIVE: [409, "Shogird faol emas"],
  INVALID_ORDERS: [409, "Tanlangan buyurtmalarning ba\u2019zilari bu shogirdda emas yoki puli allaqachon qabul qilingan"],
  BELOW_RESERVED: [409, "Qoldiq band qilingan miqdordan kam bo\u2018lib qoladi"],
  NOT_FOUND: [404, "Topilmadi"],
  BAD_NAME: [400, "Ism noto\u2018g\u2018ri"],
  BAD_PHONE: [400, "Telefon raqami noto\u2018g\u2018ri"],
  BAD_TELEGRAM_ID: [400, "Telegram ID noto\u2018g\u2018ri"],
  BAD_KIND: [400, "Amal turi noto\u2018g\u2018ri"],
  EMPTY: [400, "Hech narsa tanlanmagan"]
};
function mapDbError(err) {
  const msg = String(err?.message || "");
  const [code, ...detail] = msg.split(":");
  const known = DB_MESSAGES[code];
  if (known) {
    const extra = { code };
    if (code === "OUT_OF_STOCK") Object.assign(extra, { product_id: Number(detail[0]), available_qty: Number(detail[1]) });
    if (code === "PRODUCT_UNAVAILABLE") extra.product_id = Number(detail[0]);
    if (code === "BELOW_RESERVED") extra.reserved_qty = Number(detail[0]);
    if (code === "BAD_STATE" && detail[0]) extra.order_number = Number(detail[0]);
    return new HttpError(known[0], known[1], extra);
  }
  if (err?.code === "23505") return new HttpError(409, "Bu yozuv allaqachon mavjud", { code: "DUPLICATE" });
  return null;
}

// src/lib/telegram.js
var enc = new TextEncoder();
async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, dataBytes));
}
function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function verifyInitData(initData, botToken, maxAgeSec = 86400, nowSec = Math.floor(Date.now() / 1e3)) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const dataCheckString = [...params.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = await hmacSha256(enc.encode("WebAppData"), enc.encode(botToken));
  const signature = toHex(await hmacSha256(secret, enc.encode(dataCheckString)));
  if (!safeEqual(signature, hash.toLowerCase())) return null;
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || nowSec - authDate > maxAgeSec || authDate - nowSec > 300) return null;
  let user;
  try {
    user = JSON.parse(params.get("user") || "null");
  } catch {
    return null;
  }
  if (!user || !Number.isSafeInteger(user.id)) return null;
  return { user, authDate, startParam: params.get("start_param") || null };
}
async function tgApi(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) console.warn(`Telegram ${method} xato:`, data.description || res.status);
  return data;
}
function sendMessage(env, chatId, text, extra = {}) {
  if (!chatId) return Promise.resolve(null);
  return tgApi(env, "sendMessage", { chat_id: chatId, text, parse_mode: "HTML", ...extra });
}
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
}

// src/lib/supabase.js
var DbError = class extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
};
function cleanSearch(q, max = 60) {
  return String(q ?? "").replace(/[,()*"'\\%:]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
var Supabase = class {
  constructor(env) {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_KEY sozlanmagan");
    this.url = env.SUPABASE_URL.replace(/\/$/, "");
    this.key = env.SUPABASE_SERVICE_KEY;
  }
  headers(extra = {}) {
    const h = { apikey: this.key, "Content-Type": "application/json", ...extra };
    if (this.key.startsWith("eyJ")) h.Authorization = `Bearer ${this.key}`;
    return h;
  }
  async request(path, { method = "GET", body, headers = {} } = {}) {
    const res = await fetch(`${this.url}/rest/v1/${path}`, {
      method,
      headers: this.headers(headers),
      body: body === void 0 ? void 0 : JSON.stringify(body)
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) throw new DbError(data?.message || res.statusText, data?.code, res.status);
    return data;
  }
  select(table, query = "") {
    return this.request(`${table}?${query}`);
  }
  async selectOne(table, query) {
    const rows = await this.request(`${table}?${query}&limit=1`);
    return rows?.[0] ?? null;
  }
  async insert(table, row) {
    const rows = await this.request(table, { method: "POST", body: row, headers: { Prefer: "return=representation" } });
    return Array.isArray(row) ? rows : rows?.[0];
  }
  update(table, filter, patch) {
    return this.request(`${table}?${filter}`, { method: "PATCH", body: patch, headers: { Prefer: "return=representation" } });
  }
  rpc(fn, args = {}) {
    return this.request(`rpc/${fn}`, { method: "POST", body: args });
  }
  async uploadPublic(bucket, path, bytes, contentType) {
    const res = await fetch(`${this.url}/storage/v1/object/${bucket}/${path}`, {
      method: "POST",
      headers: { ...this.headers({ "Content-Type": contentType, "x-upsert": "false" }), "cache-control": "max-age=31536000" },
      body: bytes
    });
    if (!res.ok) {
      const t = await res.text();
      if (!/already exists|Duplicate/i.test(t)) throw new DbError(`Storage: ${t}`, "STORAGE", res.status);
    }
    return `${this.url}/storage/v1/object/public/${bucket}/${path}`;
  }
};

// src/api/customer.js
var PRODUCT_FIELDS = "id,name,image,price,weight,category_id,is_featured,created_at,stock_qty,reserved_qty,is_available";
function publicProduct(p) {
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
    in_stock: !!p.is_available && available > 0
  };
}
var VISIBLE = "deleted_at=is.null&is_hidden=is.false&is_available=is.true";
async function me(ctx) {
  const { user, worker, registered } = ctx.auth;
  return { user, worker, registered, panels: panelsFor(ctx.auth) };
}
function panelsFor(auth) {
  const panels = ["customer"];
  if (auth.worker) panels.push("worker");
  if (auth.user.role === "admin") panels.push("admin");
  return panels;
}
async function register(ctx) {
  const body = await readJson(ctx.request);
  const user = await ctx.db.rpc("register_customer", { p_user: ctx.auth.user.id, p_name: body.name, p_phone: body.phone });
  return { user, registered: true };
}
async function catalog(ctx) {
  const [categories, featured, fresh] = await Promise.all([
    ctx.db.select("categories", "select=id,name,image,sort_order&is_active=is.true&deleted_at=is.null&order=sort_order.asc,name.asc"),
    ctx.db.select("products", `select=${PRODUCT_FIELDS}&${VISIBLE}&is_featured=is.true&order=created_at.desc&limit=20`),
    ctx.db.select("products", `select=${PRODUCT_FIELDS}&${VISIBLE}&order=created_at.desc&limit=20`)
  ]);
  return { categories, featured: featured.map(publicProduct), new: fresh.map(publicProduct) };
}
async function products(ctx) {
  const sp = ctx.url.searchParams;
  const parts = [`select=${PRODUCT_FIELDS}`, VISIBLE, "order=name.asc"];
  const q = cleanSearch(sp.get("q"));
  if (sp.get("category_id")) parts.push(`category_id=eq.${toId(sp.get("category_id"), "category_id")}`);
  if (q) {
    const cats = await ctx.db.select("categories", `select=id&deleted_at=is.null&is_active=is.true&name=ilike.*${encodeURIComponent(q)}*`);
    const catIds = cats.map((c) => c.id);
    const nameFilter = `name.ilike.*${encodeURIComponent(q)}*`;
    parts.push(catIds.length ? `or=(${nameFilter},category_id.in.(${catIds.join(",")}))` : `name=ilike.*${encodeURIComponent(q)}*`);
  }
  const limit = Math.min(Number(sp.get("limit")) || 50, 100);
  const offset = Math.max(Number(sp.get("offset")) || 0, 0);
  parts.push(`limit=${limit}`, `offset=${offset}`);
  const rows = await ctx.db.select("products", parts.join("&"));
  return { products: rows.map(publicProduct) };
}
async function createOrder(ctx) {
  const body = await readJson(ctx.request);
  const items = Array.isArray(body.items) ? body.items.map((i) => ({ product_id: toId(i.product_id, "product_id"), qty: Number(i.qty) })) : null;
  const loc = body.location || {};
  const hasGps = Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng)) && loc.lat !== null && loc.lng !== null;
  const order = await ctx.db.rpc("create_order", {
    p_user: ctx.auth.user.id,
    p_items: items,
    p_lat: hasGps ? Number(loc.lat) : null,
    p_lng: hasGps ? Number(loc.lng) : null,
    p_accuracy: hasGps && Number.isFinite(Number(loc.accuracy)) ? Number(loc.accuracy) : null,
    p_address: typeof body.address === "string" ? body.address.slice(0, 500) : null
  });
  ctx.waitUntil(notifyAdminsNewOrder(ctx, order));
  return { order };
}
async function notifyAdminsNewOrder(ctx, order) {
  try {
    const admins = await ctx.db.select("users", "select=telegram_id&role=eq.admin&is_blocked=is.false");
    const u = ctx.auth.user;
    const text = `\u{1F195} Yangi buyurtma <b>#${order.order_number}</b>
${escapeHtml(u.name)} \xB7 ${escapeHtml(u.phone)}
Summa: <b>${Number(order.total_price).toLocaleString("ru-RU")} so\u2018m</b>`;
    await Promise.all(admins.map((a) => sendMessage(ctx.env, a.telegram_id, text)));
  } catch (e) {
    console.warn("Admin bildirishnomasi yuborilmadi", e);
  }
}
async function myOrders(ctx) {
  const rows = await ctx.db.select(
    "orders",
    `select=id,order_number,created_at,status,total_price,address_text,map_url,order_items(product_id,product_name,unit_price,qty,line_total)&user_id=eq.${ctx.auth.user.id}&order=created_at.desc&limit=50`
  );
  return { orders: rows };
}
async function myOrder(ctx) {
  const id = toId(ctx.params.id);
  const order = await ctx.db.selectOne(
    "orders",
    `select=id,order_number,created_at,status,total_price,address_text,map_url,order_items(product_id,product_name,unit_price,qty,line_total),order_status_history(field,to_value,created_at)&id=eq.${id}&user_id=eq.${ctx.auth.user.id}`
  );
  if (!order) throw new HttpError(404, "Buyurtma topilmadi");
  order.order_status_history = (order.order_status_history || []).filter((h) => h.field === "status");
  return { order };
}

// src/lib/route.js
var R = 6371;
function haversineKm(a, b) {
  const toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function pathLength(start, pts) {
  let d = 0;
  let prev = start;
  for (const p of pts) {
    if (prev) d += haversineKm(prev, p);
    prev = p;
  }
  return d;
}
function nearestNeighbor(start, pts) {
  const left = pts.slice();
  const out = [];
  let cur = start;
  if (!cur) {
    out.push(left.shift());
    cur = out[0];
  }
  while (left.length) {
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < left.length; i++) {
      const d = haversineKm(cur, left[i]);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    cur = left.splice(bi, 1)[0];
    out.push(cur);
  }
  return out;
}
function twoOpt(start, pts) {
  let best = pts.slice();
  let bestLen = pathLength(start, best);
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const cand = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        const len = pathLength(start, cand);
        if (len + 1e-9 < bestLen) {
          best = cand;
          bestLen = len;
          improved = true;
        }
      }
    }
  }
  return best;
}
function optimizeRoute(points, start = null) {
  if (points.length <= 1) return { ordered: points.slice(), distanceKm: pathLength(start, points) };
  let best = null;
  const starts = start ? [null] : points.map((_, i) => i);
  for (const si of starts) {
    const pts = si === null ? points : [points[si], ...points.filter((_, i) => i !== si)];
    let ordered = nearestNeighbor(start, pts);
    if (!start) ordered = [ordered[0], ...twoOpt(ordered[0], ordered.slice(1))];
    else ordered = twoOpt(start, ordered);
    const len = pathLength(start, ordered);
    if (!best || len < best.distanceKm) best = { ordered, distanceKm: len };
  }
  return best;
}
var fmt = (p) => `${Number(p.lat).toFixed(6)},${Number(p.lng).toFixed(6)}`;
function buildMapsLinks(ordered, start = null, maxStops = 10) {
  const stops = Math.max(1, Math.min(10, maxStops));
  const links = [];
  let origin = start;
  for (let i = 0; i < ordered.length; i += stops) {
    const chunk = ordered.slice(i, i + stops);
    const dest = chunk[chunk.length - 1];
    const waypoints = chunk.slice(0, -1);
    const qs = new URLSearchParams({ api: "1", destination: fmt(dest), travelmode: "driving" });
    if (origin) qs.set("origin", fmt(origin));
    if (waypoints.length) qs.set("waypoints", waypoints.map(fmt).join("|"));
    links.push({ index: links.length, url: `https://www.google.com/maps/dir/?${qs.toString()}`, order_ids: chunk.map((p) => p.id) });
    origin = dest;
  }
  return links;
}

// src/api/worker.js
var ORDER_FIELDS = "id,order_number,created_at,status,payment_status,total_price,customer_name,customer_phone,lat,lng,address_text,map_url,assigned_at,on_route_at,delivered_at,collected_at,order_items(product_name,qty,unit_price,line_total)";
function requireWorker(ctx) {
  if (!ctx.auth.worker) throw new HttpError(403, "Shogirdlar paneliga ruxsat yo\u2018q");
  return ctx.auth.worker.id;
}
async function openOrders(ctx) {
  requireWorker(ctx);
  const rows = await ctx.db.select(
    "orders",
    `select=${ORDER_FIELDS}&status=eq.confirmed&worker_id=is.null&is_legacy=is.false&order=created_at.asc&limit=100`
  );
  return { orders: rows };
}
async function myOrders2(ctx) {
  const wid = requireWorker(ctx);
  const scope = ctx.url.searchParams.get("scope") || "active";
  const filter = scope === "history" ? "status=in.(delivered,cancelled)&order=delivered_at.desc.nullslast&limit=100" : "or=(status.in.(assigned,on_route),and(status.eq.delivered,payment_status.eq.not_collected))&order=assigned_at.asc";
  const rows = await ctx.db.select("orders", `select=${ORDER_FIELDS}&worker_id=eq.${wid}&${filter}`);
  return { orders: rows };
}
async function claim(ctx) {
  requireWorker(ctx);
  const order = await ctx.db.rpc("worker_claim_order", { p_user: ctx.auth.user.id, p_order: toId(ctx.params.id) });
  return { order };
}
var ON_ROUTE_TEXT = (n) => `\u{1F69A} Buyurtmangiz yo\u2018lga chiqdi!
Buyurtma raqami: <b>#${n}</b>`;
async function onRoute(ctx) {
  requireWorker(ctx);
  let ids;
  if (ctx.params.id) ids = [toId(ctx.params.id)];
  else ids = toIdList((await readJson(ctx.request)).order_ids);
  const changed = await ctx.db.rpc("worker_set_on_route", { p_user: ctx.auth.user.id, p_orders: ids });
  ctx.waitUntil(Promise.all(changed.map((c) => sendMessage(ctx.env, c.telegram_id, ON_ROUTE_TEXT(c.order_number)))));
  return { updated: changed.map((c) => c.order_id) };
}
async function delivered(ctx) {
  requireWorker(ctx);
  const order = await ctx.db.rpc("worker_mark_delivered", { p_user: ctx.auth.user.id, p_order: toId(ctx.params.id) });
  return { order };
}
async function collected(ctx) {
  requireWorker(ctx);
  const order = await ctx.db.rpc("worker_mark_collected", { p_user: ctx.auth.user.id, p_order: toId(ctx.params.id) });
  return { order };
}
async function finance(ctx) {
  const wid = requireWorker(ctx);
  return ctx.db.rpc("worker_finance", { p_user: ctx.auth.user.id, p_worker: wid });
}
async function createRoute(ctx) {
  const wid = requireWorker(ctx);
  const body = await readJson(ctx.request);
  const ids = toIdList(body.order_ids);
  const start = body.start && Number.isFinite(Number(body.start.lat)) && Number.isFinite(Number(body.start.lng)) ? { lat: Number(body.start.lat), lng: Number(body.start.lng) } : null;
  const rows = await ctx.db.select(
    "orders",
    `select=id,order_number,lat,lng,address_text,status,worker_id&id=in.(${ids.join(",")})`
  );
  const bad = rows.filter((o) => o.worker_id !== wid || !["assigned", "on_route"].includes(o.status));
  if (rows.length !== ids.length || bad.length) {
    throw new HttpError(403, "Marshrutga faqat sizga biriktirilgan va yetkazilmagan buyurtmalarni qo\u2018shish mumkin");
  }
  const withGps = rows.filter((o) => o.lat !== null && o.lng !== null);
  const skipped = rows.filter((o) => o.lat === null || o.lng === null).map((o) => ({ id: o.id, order_number: o.order_number, address_text: o.address_text }));
  if (!withGps.length) throw new HttpError(400, "Tanlangan buyurtmalarda GPS joylashuv yo\u2018q");
  const { ordered, distanceKm } = optimizeRoute(withGps.map((o) => ({ id: o.id, lat: o.lat, lng: o.lng })), start);
  const maxStops = Number(ctx.env.MAPS_MAX_STOPS_PER_LINK) || 10;
  const links = buildMapsLinks(ordered, start, maxStops);
  const route2 = await ctx.db.insert("routes", {
    worker_id: wid,
    start_lat: start?.lat ?? null,
    start_lng: start?.lng ?? null,
    total_distance_km: Math.round(distanceKm * 100) / 100,
    links
  });
  const linkOf = new Map(links.flatMap((l) => l.order_ids.map((id) => [id, l.index])));
  await ctx.db.insert(
    "route_orders",
    ordered.map((p, i) => ({ route_id: route2.id, order_id: p.id, seq: i + 1, link_index: linkOf.get(p.id) }))
  );
  const byId = new Map(rows.map((o) => [o.id, o]));
  return {
    route_id: route2.id,
    distance_km: route2.total_distance_km,
    stops: ordered.map((p, i) => ({ seq: i + 1, id: p.id, order_number: byId.get(p.id).order_number })),
    links,
    skipped
  };
}

// src/lib/gemini.js
function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}
async function sha256Hex(bytes) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function analyzeProductImage(env, bytes, mimeType, categoryNames = []) {
  if (!env.GEMINI_API_KEY) return { available: false, reason: "GEMINI_API_KEY sozlanmagan" };
  const model = env.GEMINI_MODEL || "gemini-2.5-flash";
  const prompt = [
    "Sen O\u2018zbekistondagi do\u2018kon uchun mahsulot katalogi yordamchisisan.",
    "Rasmdagi mahsulotni tahlil qil va FAQAT JSON qaytar:",
    '{"name": "qisqa mahsulot nomi (o\u2018zbekcha, lotin)", "type": "mahsulot turi",',
    ' "brand": "brend yoki null", "suggested_category": "quyidagi ro\u2018yxatdan eng mosi yoki yangi nom",',
    ' "keywords": ["qidiruv uchun 3-6 ta so\u2018z"], "attributes": {"rang": "...", "hajm_yoki_ogirlik": "..."},',
    ' "confidence": 0.0-1.0}',
    `Mavjud kategoriyalar: ${categoryNames.length ? categoryNames.join(", ") : "(hali yo\u2018q)"}`
  ].join("\n");
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ parts: [{ inline_data: { mime_type: mimeType, data: bytesToBase64(bytes) } }, { text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
    })
  });
  if (!res.ok) {
    console.warn("Gemini xato", res.status, await res.text().catch(() => ""));
    return { available: false, reason: `Gemini javob bermadi (${res.status})` };
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  try {
    const parsed = JSON.parse(text);
    return {
      available: true,
      name: String(parsed.name || "").slice(0, 120),
      type: parsed.type ?? null,
      brand: parsed.brand ?? null,
      suggested_category: parsed.suggested_category ?? null,
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords.map(String).slice(0, 8) : [],
      attributes: parsed.attributes && typeof parsed.attributes === "object" ? parsed.attributes : {},
      confidence: Number(parsed.confidence) || null
    };
  } catch {
    return { available: false, reason: "AI javobini o\u2018qib bo\u2018lmadi" };
  }
}

// src/api/admin.js
function requireAdmin(ctx) {
  if (ctx.auth.user.role !== "admin") throw new HttpError(403, "Admin paneliga ruxsat yo\u2018q");
  return ctx.auth.user.id;
}
var pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== void 0).map((k) => [k, obj[k]]));
async function stats(ctx) {
  return ctx.db.rpc("admin_dashboard", { p_admin: requireAdmin(ctx) });
}
async function listCategories(ctx) {
  requireAdmin(ctx);
  const rows = await ctx.db.select("categories", "select=*&deleted_at=is.null&order=sort_order.asc,name.asc");
  return { categories: rows };
}
function categoryInput(body, partial) {
  const row = pick(body, ["name", "image", "sort_order", "is_active"]);
  if (!partial || row.name !== void 0) {
    row.name = String(row.name ?? "").trim();
    if (row.name.length < 2 || row.name.length > 60) throw new HttpError(400, "Kategoriya nomi 2\u201360 belgi bo\u2018lishi kerak");
  }
  if (row.sort_order !== void 0) row.sort_order = Math.trunc(Number(row.sort_order) || 0);
  if (row.is_active !== void 0) row.is_active = !!row.is_active;
  return row;
}
async function createCategory(ctx) {
  requireAdmin(ctx);
  return { category: await ctx.db.insert("categories", categoryInput(await readJson(ctx.request), false)) };
}
async function updateCategory(ctx) {
  requireAdmin(ctx);
  const [row] = await ctx.db.update(
    "categories",
    `id=eq.${toId(ctx.params.id)}&deleted_at=is.null`,
    categoryInput(await readJson(ctx.request), true)
  );
  if (!row) throw new HttpError(404, "Kategoriya topilmadi");
  return { category: row };
}
async function deleteCategory(ctx) {
  requireAdmin(ctx);
  const id = toId(ctx.params.id);
  await ctx.db.update("products", `category_id=eq.${id}`, { category_id: null });
  await ctx.db.update("categories", `id=eq.${id}`, { deleted_at: (/* @__PURE__ */ new Date()).toISOString(), is_active: false });
  return { ok: true };
}
async function reorderCategories(ctx) {
  const admin = requireAdmin(ctx);
  const ids = toIdList((await readJson(ctx.request)).ids, "ids");
  await ctx.db.rpc("admin_reorder_categories", { p_admin: admin, p_ids: ids });
  return { ok: true };
}
async function listProducts(ctx) {
  requireAdmin(ctx);
  const sp = ctx.url.searchParams;
  const parts = ["select=*,categories(name)", "deleted_at=is.null", "order=created_at.desc"];
  const q = cleanSearch(sp.get("q"));
  if (q) parts.push(`name=ilike.*${encodeURIComponent(q)}*`);
  if (sp.get("category_id")) parts.push(`category_id=eq.${toId(sp.get("category_id"))}`);
  if (sp.get("id")) parts.push(`id=eq.${toId(sp.get("id"))}`);
  parts.push(`limit=${Math.min(Number(sp.get("limit")) || 100, 200)}`, `offset=${Math.max(Number(sp.get("offset")) || 0, 0)}`);
  const rows = await ctx.db.select("products", parts.join("&"));
  return { products: rows.map((p) => ({ ...p, available_qty: p.stock_qty - p.reserved_qty })) };
}
function productInput(body, partial) {
  const row = pick(body, [
    "name",
    "image",
    "image_hash",
    "category_id",
    "price",
    "weight",
    "is_available",
    "is_hidden",
    "is_featured",
    "low_stock_threshold",
    "ai_meta"
  ]);
  if (!partial || row.name !== void 0) {
    row.name = String(row.name ?? "").trim();
    if (row.name.length < 2 || row.name.length > 120) throw new HttpError(400, "Mahsulot nomi 2\u2013120 belgi bo\u2018lishi kerak");
  }
  if (!partial || row.price !== void 0) {
    row.price = Number(row.price);
    if (!Number.isFinite(row.price) || row.price < 0) throw new HttpError(400, "Narx noto\u2018g\u2018ri");
  }
  if (row.category_id !== void 0 && row.category_id !== null) row.category_id = toId(row.category_id, "category_id");
  for (const k of ["is_available", "is_hidden", "is_featured"]) if (row[k] !== void 0) row[k] = !!row[k];
  if (row.low_stock_threshold !== void 0) row.low_stock_threshold = Math.max(0, Math.trunc(Number(row.low_stock_threshold) || 0));
  return row;
}
async function createProduct(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const row = productInput(body, false);
  if (row.is_available === void 0) row.is_available = false;
  if (row.image_hash && !body.force) {
    const dup = await ctx.db.select("products", `select=id,name,image&image_hash=eq.${encodeURIComponent(row.image_hash)}&deleted_at=is.null`);
    if (dup.length) throw new HttpError(409, "Bu rasm bilan mahsulot allaqachon bor", { code: "DUPLICATE_IMAGE", duplicates: dup });
  }
  if (row.category_id) {
    const cat = await ctx.db.selectOne("categories", `select=name&id=eq.${row.category_id}`);
    if (cat) row.category = cat.name;
  }
  const product = await ctx.db.insert("products", row);
  const initial = Math.trunc(Number(body.initial_stock) || 0);
  if (initial > 0) {
    await ctx.db.rpc("admin_stock_change", { p_admin: admin, p_product: product.id, p_kind: "initial", p_delta: initial, p_note: "Boshlang\u2018ich qoldiq" });
    product.stock_qty = initial;
  }
  return { product };
}
async function updateProduct(ctx) {
  requireAdmin(ctx);
  const row = productInput(await readJson(ctx.request), true);
  if (row.category_id) {
    const cat = await ctx.db.selectOne("categories", `select=name&id=eq.${row.category_id}`);
    if (cat) row.category = cat.name;
  }
  const [product] = await ctx.db.update("products", `id=eq.${toId(ctx.params.id)}&deleted_at=is.null`, row);
  if (!product) throw new HttpError(404, "Mahsulot topilmadi");
  return { product };
}
async function deleteProduct(ctx) {
  requireAdmin(ctx);
  const [p] = await ctx.db.update(
    "products",
    `id=eq.${toId(ctx.params.id)}&deleted_at=is.null`,
    { deleted_at: (/* @__PURE__ */ new Date()).toISOString(), is_available: false, is_hidden: true }
  );
  if (!p) throw new HttpError(404, "Mahsulot topilmadi");
  return { ok: true };
}
async function stockChange(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const result = await ctx.db.rpc("admin_stock_change", {
    p_admin: admin,
    p_product: toId(ctx.params.id),
    p_kind: body.kind || "in",
    p_delta: Math.trunc(Number(body.qty)),
    p_note: typeof body.note === "string" ? body.note.slice(0, 300) : null
  });
  return { stock: result };
}
async function stockReport(ctx) {
  const admin = requireAdmin(ctx);
  const id = toId(ctx.params.id);
  const [summary, movements] = await Promise.all([
    ctx.db.rpc("product_stock_report", { p_admin: admin, p_product: id }),
    ctx.db.select("inventory_movements", `select=*&product_id=eq.${id}&order=created_at.desc&limit=100`)
  ]);
  return { summary, movements };
}
var MAX_IMAGE = 5 * 1024 * 1024;
var IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
async function uploadImage(ctx) {
  const admin = requireAdmin(ctx);
  const form = await ctx.request.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") throw new HttpError(400, "Rasm fayli yuborilmadi");
  const ext = IMAGE_TYPES[file.type];
  if (!ext) throw new HttpError(400, "Faqat JPG, PNG yoki WEBP rasm");
  if (file.size > MAX_IMAGE) throw new HttpError(400, "Rasm hajmi 5 MB dan oshmasin");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const imageHash = await sha256Hex(bytes);
  const bucket = ctx.env.PRODUCT_IMAGES_BUCKET || "product-images";
  const url = await ctx.db.uploadPublic(bucket, `products/${imageHash}.${ext}`, bytes, file.type);
  const categories = await ctx.db.select("categories", "select=id,name&deleted_at=is.null");
  const ai = await analyzeProductImage(ctx.env, bytes, file.type, categories.map((c) => c.name));
  const terms = ai.available ? [ai.name, ai.type, ...ai.keywords || []].filter(Boolean) : [];
  const matches = await ctx.db.rpc("find_similar_products", { p_admin: admin, p_hash: imageHash, p_terms: terms });
  const suggested = ai.suggested_category ? categories.find((c) => c.name.toLowerCase() === String(ai.suggested_category).toLowerCase()) : null;
  return {
    image: url,
    image_hash: imageHash,
    ai,
    suggested_category_id: suggested?.id ?? null,
    duplicates: matches.exact,
    similar: matches.similar.filter((s) => !matches.exact.some((e) => e.id === s.id)),
    warning: matches.exact.length ? "Aynan shu rasm bilan mahsulot allaqachon bor" : matches.similar.length ? "O\u2018xshash mahsulotlar topildi, tekshirib ko\u2018ring" : null
  };
}
var ADMIN_ORDER_FIELDS = "id,order_number,created_at,status,payment_status,total_price,customer_name,customer_phone,telegram_id,lat,lng,address_text,map_url,worker_id,workers(name,phone),is_legacy,cancel_reason,order_items(product_id,product_name,qty,unit_price,line_total)";
async function listOrders(ctx) {
  requireAdmin(ctx);
  const sp = ctx.url.searchParams;
  const parts = [`select=${ADMIN_ORDER_FIELDS}`, "order=created_at.desc"];
  const status = sp.get("status");
  if (status) {
    const list = status.split(",").filter((s) => /^[a-z_]+$/.test(s));
    if (list.length) parts.push(`status=in.(${list.join(",")})`);
  }
  if (sp.get("payment_status") && /^[a-z_]+$/.test(sp.get("payment_status"))) parts.push(`payment_status=eq.${sp.get("payment_status")}`);
  if (sp.get("worker_id")) parts.push(`worker_id=eq.${toId(sp.get("worker_id"))}`);
  if (sp.get("include_legacy") !== "1") parts.push("is_legacy=is.false");
  const q = cleanSearch(sp.get("q"));
  if (q) {
    const num = q.replace(/^#/, "");
    const digits = q.replace(/\D/g, "");
    const ors = [`customer_name.ilike.*${encodeURIComponent(q)}*`];
    if (digits.length >= 3) ors.push(`customer_phone.ilike.*${digits}*`);
    if (/^\d+$/.test(num)) ors.push(`order_number.eq.${num}`);
    parts.push(`or=(${ors.join(",")})`);
  }
  parts.push(`limit=${Math.min(Number(sp.get("limit")) || 50, 200)}`, `offset=${Math.max(Number(sp.get("offset")) || 0, 0)}`);
  return { orders: await ctx.db.select("orders", parts.join("&")) };
}
async function getOrder(ctx) {
  requireAdmin(ctx);
  const order = await ctx.db.selectOne(
    "orders",
    `select=*,workers(id,name,phone),order_items(*),order_status_history(*,users(name)),worker_orders(*)&id=eq.${toId(ctx.params.id)}`
  );
  if (!order) throw new HttpError(404, "Buyurtma topilmadi");
  return { order };
}
async function confirmOrder(ctx) {
  return { order: await ctx.db.rpc("admin_confirm_order", { p_admin: requireAdmin(ctx), p_order: toId(ctx.params.id) }) };
}
async function cancelOrder(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  return {
    order: await ctx.db.rpc("admin_cancel_order", {
      p_admin: admin,
      p_order: toId(ctx.params.id),
      p_reason: typeof body.reason === "string" ? body.reason.slice(0, 300) : null
    })
  };
}
async function assignOrder(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  return {
    order: await ctx.db.rpc("admin_assign_order", {
      p_admin: admin,
      p_order: toId(ctx.params.id),
      p_worker: toId(body.worker_id, "worker_id")
    })
  };
}
async function listWorkers(ctx) {
  requireAdmin(ctx);
  const [workers, debts] = await Promise.all([
    ctx.db.select("workers", "select=*&order=is_active.desc,name.asc"),
    ctx.db.rpc("admin_dashboard", { p_admin: ctx.auth.user.id }).then((d) => d.unhanded_by_worker)
  ]);
  const debtOf = new Map(debts.map((d) => [d.worker_id, d]));
  return { workers: workers.map((w) => ({ ...w, outstanding: debtOf.get(w.id)?.amount ?? 0 })) };
}
async function addWorker(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  return {
    worker: await ctx.db.rpc("admin_add_worker", {
      p_admin: admin,
      p_telegram_id: toId(body.telegram_id, "telegram_id"),
      p_name: body.name,
      p_phone: body.phone ?? null
    })
  };
}
async function updateWorker(ctx) {
  const admin = requireAdmin(ctx);
  const id = toId(ctx.params.id);
  const body = await readJson(ctx.request);
  let worker = null;
  const patch = pick(body, ["name", "phone", "note"]);
  if (Object.keys(patch).length) [worker] = await ctx.db.update("workers", `id=eq.${id}`, patch);
  if (body.is_active !== void 0) {
    worker = await ctx.db.rpc("admin_set_worker_active", { p_admin: admin, p_worker: id, p_active: !!body.is_active });
  }
  if (!worker) throw new HttpError(404, "Shogird topilmadi");
  return { worker };
}
async function workerDetail(ctx) {
  const admin = requireAdmin(ctx);
  const id = toId(ctx.params.id);
  const [worker, finance2, orders] = await Promise.all([
    ctx.db.selectOne("workers", `select=*&id=eq.${id}`),
    ctx.db.rpc("worker_finance", { p_user: admin, p_worker: id }),
    ctx.db.select("orders", `select=id,order_number,created_at,status,payment_status,total_price,customer_name,delivered_at&worker_id=eq.${id}&order=created_at.desc&limit=100`)
  ]);
  if (!worker) throw new HttpError(404, "Shogird topilmadi");
  return { worker, finance: finance2, orders };
}
async function acceptHandover(ctx) {
  const admin = requireAdmin(ctx);
  const body = await readJson(ctx.request);
  const handover = await ctx.db.rpc("admin_accept_handover", {
    p_admin: admin,
    p_worker: toId(ctx.params.id),
    p_orders: toIdList(body.order_ids),
    p_note: typeof body.note === "string" ? body.note.slice(0, 300) : null
  });
  return { handover };
}
async function listCustomers(ctx) {
  requireAdmin(ctx);
  const q = cleanSearch(ctx.url.searchParams.get("q"));
  const parts = ["select=id,created_at,telegram_id,name,phone,role,is_blocked", "order=created_at.desc", "limit=100"];
  if (q) {
    const digits = q.replace(/\D/g, "");
    const ors = [`name.ilike.*${encodeURIComponent(q)}*`];
    if (digits.length >= 3) ors.push(`phone.ilike.*${digits}*`);
    parts.push(`or=(${ors.join(",")})`);
  }
  return { customers: await ctx.db.select("users", parts.join("&")) };
}
async function setCustomerBlocked(ctx) {
  requireAdmin(ctx);
  const id = toId(ctx.params.id);
  if (id === ctx.auth.user.id) throw new HttpError(400, "O\u2018zingizni bloklay olmaysiz");
  const body = await readJson(ctx.request);
  const [u] = await ctx.db.update("users", `id=eq.${id}&role=neq.admin`, { is_blocked: !!body.is_blocked });
  if (!u) throw new HttpError(404, "Foydalanuvchi topilmadi");
  return { user: u };
}

// src/api/bot.js
function adminIds(env) {
  return String(env.ADMIN_TELEGRAM_IDS || "").split(/[\s,]+/).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
}
function appUrl(env, panel) {
  const u = new URL(env.WEBAPP_URL);
  if (panel) u.searchParams.set("panel", panel);
  return u.toString();
}
async function webhook(request, env, db) {
  const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!env.TELEGRAM_WEBHOOK_SECRET || secret !== env.TELEGRAM_WEBHOOK_SECRET) throw new HttpError(401, "unauthorized");
  const update = await request.json().catch(() => ({}));
  const msg = update.message;
  if (!msg || !msg.from || msg.chat?.type !== "private") return { ok: true };
  if (msg.contact) {
    if (msg.contact.user_id === msg.from.id) {
      await db.rpc("auth_telegram_user", {
        p_telegram_id: msg.from.id,
        p_username: msg.from.username ?? null,
        p_first_name: msg.from.first_name ?? null,
        p_admin_ids: adminIds(env)
      });
      await db.rpc("set_phone_from_telegram", { p_telegram_id: msg.from.id, p_phone: msg.contact.phone_number });
      await sendMessage(env, msg.chat.id, "\u2705 Telefon raqamingiz saqlandi.", { reply_markup: { remove_keyboard: true } });
    } else {
      await sendMessage(env, msg.chat.id, "Iltimos, o\u2018zingizning raqamingizni ulashing.");
    }
    return { ok: true };
  }
  if (typeof msg.text === "string" && msg.text.startsWith("/start")) {
    const auth = await db.rpc("auth_telegram_user", {
      p_telegram_id: msg.from.id,
      p_username: msg.from.username ?? null,
      p_first_name: msg.from.first_name ?? null,
      p_admin_ids: adminIds(env)
    });
    const rows = [[{ text: "\u{1F6D2} Do\u2018konni ochish", web_app: { url: appUrl(env) } }]];
    if (auth.worker) rows.push([{ text: "\u{1F69A} Shogird paneli", web_app: { url: appUrl(env, "worker") } }]);
    if (auth.user.role === "admin") rows.push([{ text: "\u2699\uFE0F Admin paneli", web_app: { url: appUrl(env, "admin") } }]);
    await sendMessage(
      env,
      msg.chat.id,
      "<b>Behzod Market</b>ga xush kelibsiz!\nMahsulotlarni ko\u2018rish va buyurtma berish uchun quyidagi tugmani bosing.",
      { reply_markup: { inline_keyboard: rows } }
    );
    if (!auth.user.phone) {
      await sendMessage(env, msg.chat.id, "Buyurtma berish uchun telefon raqamingizni ulashing:", {
        reply_markup: {
          keyboard: [[{ text: "\u{1F4F1} Raqamni ulashish", request_contact: true }]],
          resize_keyboard: true,
          one_time_keyboard: true
        }
      });
    }
  }
  return { ok: true };
}
async function setup(request, env) {
  const url = new URL(request.url);
  if (!env.SETUP_SECRET || request.headers.get("X-Setup-Secret") !== env.SETUP_SECRET) throw new HttpError(401, "unauthorized");
  const hook = await tgApi(env, "setWebhook", {
    url: `${url.origin}/telegram/webhook`,
    secret_token: env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ["message"],
    drop_pending_updates: true
  });
  const menu = await tgApi(env, "setChatMenuButton", {
    menu_button: { type: "web_app", text: "Do\u2018kon", web_app: { url: env.WEBAPP_URL } }
  });
  return { webhook: hook.ok, menu_button: menu.ok };
}

// src/index.js
var routes = [];
var route = (method, pattern, handler, { auth = true, registered = false } = {}) => {
  const keys = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "/?$");
  routes.push({ method, re, keys, handler, auth, registered });
};
route("GET", "/api/me", me);
route("POST", "/api/register", register);
route("GET", "/api/catalog", catalog);
route("GET", "/api/products", products);
route("POST", "/api/orders", createOrder, { registered: true });
route("GET", "/api/orders", myOrders);
route("GET", "/api/orders/:id", myOrder);
route("GET", "/api/worker/orders/open", openOrders);
route("GET", "/api/worker/orders", myOrders2);
route("POST", "/api/worker/orders/:id/claim", claim);
route("POST", "/api/worker/orders/:id/on-route", onRoute);
route("POST", "/api/worker/on-route", onRoute);
route("POST", "/api/worker/orders/:id/delivered", delivered);
route("POST", "/api/worker/orders/:id/collected", collected);
route("GET", "/api/worker/finance", finance);
route("POST", "/api/worker/routes", createRoute);
route("GET", "/api/admin/stats", stats);
route("GET", "/api/admin/categories", listCategories);
route("POST", "/api/admin/categories", createCategory);
route("POST", "/api/admin/categories/reorder", reorderCategories);
route("PATCH", "/api/admin/categories/:id", updateCategory);
route("DELETE", "/api/admin/categories/:id", deleteCategory);
route("GET", "/api/admin/products", listProducts);
route("POST", "/api/admin/products", createProduct);
route("PATCH", "/api/admin/products/:id", updateProduct);
route("DELETE", "/api/admin/products/:id", deleteProduct);
route("POST", "/api/admin/products/:id/stock", stockChange);
route("GET", "/api/admin/products/:id/stock", stockReport);
route("POST", "/api/admin/images", uploadImage);
route("GET", "/api/admin/orders", listOrders);
route("GET", "/api/admin/orders/:id", getOrder);
route("POST", "/api/admin/orders/:id/confirm", confirmOrder);
route("POST", "/api/admin/orders/:id/cancel", cancelOrder);
route("POST", "/api/admin/orders/:id/assign", assignOrder);
route("GET", "/api/admin/workers", listWorkers);
route("POST", "/api/admin/workers", addWorker);
route("GET", "/api/admin/workers/:id", workerDetail);
route("PATCH", "/api/admin/workers/:id", updateWorker);
route("POST", "/api/admin/workers/:id/handover", acceptHandover);
route("GET", "/api/admin/customers", listCustomers);
route("POST", "/api/admin/customers/:id/block", setCustomerBlocked);
function corsHeaders(env, request) {
  const origin = request.headers.get("Origin");
  const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const allow = origin && (allowed.includes(origin) || allowed.includes("*")) ? origin : allowed[0] || "";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}
async function authenticate(request, env, db) {
  const header = request.headers.get("Authorization") || "";
  const initData = header.startsWith("tma ") ? header.slice(4) : "";
  const verified = await verifyInitData(initData, env.TELEGRAM_BOT_TOKEN, Number(env.INIT_DATA_MAX_AGE) || 86400);
  if (!verified) throw new HttpError(401, "Telegram orqali kiring");
  const tg = verified.user;
  const res = await db.rpc("auth_telegram_user", {
    p_telegram_id: tg.id,
    p_username: tg.username ?? null,
    p_first_name: [tg.first_name, tg.last_name].filter(Boolean).join(" ") || null,
    p_admin_ids: adminIds(env)
  });
  if (res.user.is_blocked) throw new HttpError(403, "Hisobingiz bloklangan");
  return { ...res, telegram: tg };
}
async function handle(request, env, execCtx) {
  const url = new URL(request.url);
  const cors = corsHeaders(env, request);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  try {
    if (url.pathname === "/health") return json({ ok: true });
    const db = new Supabase(env);
    if (url.pathname === "/telegram/webhook" && request.method === "POST") return json(await webhook(request, env, db));
    if (url.pathname === "/telegram/setup" && request.method === "POST") return json(await setup(request, env));
    for (const r of routes) {
      if (r.method !== request.method) continue;
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      const auth = r.auth ? await authenticate(request, env, db) : null;
      if (r.registered && !auth.registered) throw new HttpError(400, "Avval ism va telefon raqamingizni kiriting", { code: "NOT_REGISTERED" });
      const ctx = { request, env, db, url, params, auth, waitUntil: (p) => execCtx?.waitUntil?.(p) };
      return json(await r.handler(ctx), 200, cors);
    }
    return json({ error: "Topilmadi" }, 404, cors);
  } catch (err) {
    let e = err instanceof HttpError ? err : null;
    if (!e && err instanceof DbError) e = mapDbError(err);
    if (!e) {
      console.error("Kutilmagan xato:", err?.message, err?.code);
      e = new HttpError(500, "Serverda xatolik. Keyinroq urinib ko\u2018ring");
    }
    return json({ error: e.message, ...e.extra }, e.status, cors);
  }
}
var src_default = { fetch: handle };
export {
  src_default as default,
  handle
};
