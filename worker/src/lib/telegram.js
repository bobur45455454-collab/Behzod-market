// Telegram Mini App initData tekshiruvi va Bot API yordamchilari.
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app

const enc = new TextEncoder();

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, dataBytes));
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * initData imzosini tekshiradi. To‘g‘ri bo‘lsa { user, authDate, startParam } qaytaradi, aks holda null.
 * @param {string} initData  Telegram.WebApp.initData (xom so‘rov qatori)
 * @param {string} botToken
 * @param {number} maxAgeSec  initData amal qilish muddati
 * @param {number} nowSec     test uchun
 */
export async function verifyInitData(initData, botToken, maxAgeSec = 86400, nowSec = Math.floor(Date.now() / 1000)) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secret = await hmacSha256(enc.encode('WebAppData'), enc.encode(botToken));
  const signature = toHex(await hmacSha256(secret, enc.encode(dataCheckString)));
  if (!safeEqual(signature, hash.toLowerCase())) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || nowSec - authDate > maxAgeSec || authDate - nowSec > 300) return null;

  let user;
  try {
    user = JSON.parse(params.get('user') || 'null');
  } catch {
    return null;
  }
  if (!user || !Number.isSafeInteger(user.id)) return null;

  return { user, authDate, startParam: params.get('start_param') || null };
}

/** Test va lokal sinov uchun: imzolangan initData yasaydi. */
export async function signInitData(fields, botToken) {
  const params = new URLSearchParams(fields);
  const dcs = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = await hmacSha256(enc.encode('WebAppData'), enc.encode(botToken));
  params.set('hash', toHex(await hmacSha256(secret, enc.encode(dcs))));
  return params.toString();
}

export async function tgApi(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) console.warn(`Telegram ${method} xato:`, data.description || res.status);
  return data;
}

export function sendMessage(env, chatId, text, extra = {}) {
  if (!chatId) return Promise.resolve(null);
  return tgApi(env, 'sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', ...extra });
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
}
