// @Behzod_Market_bot webhook: Mini App’ga kirish eshigi.
import { sendMessage, tgApi } from '../lib/telegram.js';
import { HttpError } from '../lib/http.js';

export function adminIds(env) {
  return String(env.ADMIN_TELEGRAM_IDS || '')
    .split(/[\s,]+/)
    .map(Number)
    .filter((n) => Number.isSafeInteger(n) && n > 0);
}

function appUrl(env, panel) {
  const u = new URL(env.WEBAPP_URL);
  if (panel) u.searchParams.set('panel', panel);
  return u.toString();
}

export async function webhook(request, env, db) {
  const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if (!env.TELEGRAM_WEBHOOK_SECRET || secret !== env.TELEGRAM_WEBHOOK_SECRET) throw new HttpError(401, 'unauthorized');

  const update = await request.json().catch(() => ({}));
  const msg = update.message;
  if (!msg || !msg.from || msg.chat?.type !== 'private') return { ok: true };

  // Telefon raqamini ulashish: faqat foydalanuvchining o‘z kontakti qabul qilinadi
  if (msg.contact) {
    if (msg.contact.user_id === msg.from.id) {
      await db.rpc('auth_telegram_user', {
        p_telegram_id: msg.from.id, p_username: msg.from.username ?? null,
        p_first_name: msg.from.first_name ?? null, p_admin_ids: adminIds(env),
      });
      await db.rpc('set_phone_from_telegram', { p_telegram_id: msg.from.id, p_phone: msg.contact.phone_number });
      await sendMessage(env, msg.chat.id, '✅ Telefon raqamingiz saqlandi.', { reply_markup: { remove_keyboard: true } });
    } else {
      await sendMessage(env, msg.chat.id, 'Iltimos, o‘zingizning raqamingizni ulashing.');
    }
    return { ok: true };
  }

  if (typeof msg.text === 'string' && msg.text.startsWith('/start')) {
    const auth = await db.rpc('auth_telegram_user', {
      p_telegram_id: msg.from.id, p_username: msg.from.username ?? null,
      p_first_name: msg.from.first_name ?? null, p_admin_ids: adminIds(env),
    });
    const rows = [[{ text: '🛒 Do‘konni ochish', web_app: { url: appUrl(env) } }]];
    if (auth.worker) rows.push([{ text: '🚚 Shogird paneli', web_app: { url: appUrl(env, 'worker') } }]);
    if (auth.user.role === 'admin') rows.push([{ text: '⚙️ Admin paneli', web_app: { url: appUrl(env, 'admin') } }]);

    await sendMessage(env, msg.chat.id,
      '<b>Behzod Market</b>ga xush kelibsiz!\nMahsulotlarni ko‘rish va buyurtma berish uchun quyidagi tugmani bosing.',
      { reply_markup: { inline_keyboard: rows } });
    if (!auth.user.phone) {
      await sendMessage(env, msg.chat.id, 'Buyurtma berish uchun telefon raqamingizni ulashing:', {
        reply_markup: {
          keyboard: [[{ text: '📱 Raqamni ulashish', request_contact: true }]],
          resize_keyboard: true, one_time_keyboard: true,
        },
      });
    }
  }
  return { ok: true };
}

// Bir martalik sozlash: webhook va menyu tugmasini o‘rnatadi (SETUP_SECRET bilan himoyalangan)
export async function setup(request, env) {
  const url = new URL(request.url);
  if (!env.SETUP_SECRET || request.headers.get('X-Setup-Secret') !== env.SETUP_SECRET) throw new HttpError(401, 'unauthorized');
  const hook = await tgApi(env, 'setWebhook', {
    url: `${url.origin}/telegram/webhook`,
    secret_token: env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ['message'],
    drop_pending_updates: true,
  });
  const menu = await tgApi(env, 'setChatMenuButton', {
    menu_button: { type: 'web_app', text: 'Do‘kon', web_app: { url: env.WEBAPP_URL } },
  });
  return { webhook: hook.ok, menu_button: menu.ok };
}
