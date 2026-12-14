// HTTP yordamchilari: javoblar, xatolar va bazadagi xato kodlarini o‘zbekchaga tarjima qilish.

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

export async function readJson(request) {
  try {
    return (await request.json()) ?? {};
  } catch {
    throw new HttpError(400, 'So‘rov formati noto‘g‘ri');
  }
}

export function toId(v, name = 'id') {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, `${name} noto‘g‘ri`);
  return n;
}

export function toIdList(v, name = 'order_ids') {
  if (!Array.isArray(v) || v.length === 0 || v.length > 200) throw new HttpError(400, `${name} ro‘yxati noto‘g‘ri`);
  return [...new Set(v.map((x) => toId(x, name)))];
}

const DB_MESSAGES = {
  FORBIDDEN: [403, 'Bu amal uchun ruxsat yo‘q'],
  NOT_REGISTERED: [400, 'Avval ism va telefon raqamingizni kiriting'],
  EMPTY_CART: [400, 'Savatcha bo‘sh'],
  CART_TOO_LARGE: [400, 'Savatchada juda ko‘p mahsulot'],
  LOCATION_REQUIRED: [400, 'Joylashuvni belgilang yoki manzilni yozing'],
  BAD_LOCATION: [400, 'Joylashuv noto‘g‘ri'],
  BAD_QTY: [400, 'Miqdor noto‘g‘ri'],
  TOO_MANY_OPEN_ORDERS: [429, 'Sizda tasdiqlanmagan buyurtmalar ko‘p. Iltimos, kuting'],
  PRODUCT_UNAVAILABLE: [409, 'Mahsulot hozir sotuvda yo‘q'],
  OUT_OF_STOCK: [409, 'Omborda yetarli mahsulot yo‘q'],
  BAD_STATE: [409, 'Buyurtma holati bu amalga mos emas'],
  ALREADY_TAKEN: [409, 'Bu buyurtmani boshqa shogird olib bo‘lgan'],
  WORKER_INACTIVE: [409, 'Shogird faol emas'],
  INVALID_ORDERS: [409, 'Tanlangan buyurtmalarning ba’zilari bu shogirdda emas yoki puli allaqachon qabul qilingan'],
  BELOW_RESERVED: [409, 'Qoldiq band qilingan miqdordan kam bo‘lib qoladi'],
  NOT_FOUND: [404, 'Topilmadi'],
  BAD_NAME: [400, 'Ism noto‘g‘ri'],
  BAD_PHONE: [400, 'Telefon raqami noto‘g‘ri'],
  BAD_TELEGRAM_ID: [400, 'Telegram ID noto‘g‘ri'],
  BAD_KIND: [400, 'Amal turi noto‘g‘ri'],
  EMPTY: [400, 'Hech narsa tanlanmagan'],
  BAD_ZONE: [400, 'Yetkazish hududini tanlang'],
  MIN_ORDER: [400, 'Buyurtma summasi juda kam'],
};

/** Bazadan kelgan 'CODE' yoki 'CODE:detal' xabarini HttpError ga aylantiradi. */
export function mapDbError(err) {
  const msg = String(err?.message || '');
  const [code, ...detail] = msg.split(':');
  const known = DB_MESSAGES[code];
  if (known) {
    const extra = { code };
    if (code === 'OUT_OF_STOCK') Object.assign(extra, { product_id: Number(detail[0]), available_qty: Number(detail[1]) });
    if (code === 'PRODUCT_UNAVAILABLE') extra.product_id = Number(detail[0]);
    if (code === 'BELOW_RESERVED') extra.reserved_qty = Number(detail[0]);
    if (code === 'BAD_STATE' && detail[0]) extra.order_number = Number(detail[0]);
    if (code === 'MIN_ORDER') {
      Object.assign(extra, { min_order: Number(detail[0]), items_total: Number(detail[1]) });
      const sum = (n) => Number(n).toLocaleString('ru-RU');
      return new HttpError(known[0], `Mahsulotlar summasi kamida ${sum(extra.min_order)} so‘m bo‘lishi kerak (hozir ${sum(extra.items_total)} so‘m)`, extra);
    }
    return new HttpError(known[0], known[1], extra);
  }
  if (err?.code === '23505') return new HttpError(409, 'Bu yozuv allaqachon mavjud', { code: 'DUPLICATE' });
  return null;
}
