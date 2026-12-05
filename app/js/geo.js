// Joylashuvni olish: avval Telegram LocationManager, bo‘lmasa brauzer GPS.
import { tg } from './ui.js';

function viaTelegram() {
  const lm = tg?.LocationManager;
  if (!lm || !tg.isVersionAtLeast?.('8.0')) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const run = () => {
      if (!lm.isLocationAvailable) return resolve(undefined);
      lm.getLocation((loc) => {
        if (!loc) return resolve(null); // foydalanuvchi ruxsat bermadi
        resolve({ lat: loc.latitude, lng: loc.longitude, accuracy: loc.horizontal_accuracy ?? null });
      });
    };
    if (lm.isInited) run();
    else lm.init(run);
  });
}

function viaBrowser() {
  if (!navigator.geolocation) return Promise.reject(new Error('GPS mavjud emas'));
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1 ? 'Joylashuvga ruxsat berilmadi' : 'Joylashuvni aniqlab bo‘lmadi')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

/** Har safar YANGI joylashuv olinadi (eski saqlanmaydi). */
export async function getCurrentLocation() {
  const t = await viaTelegram().catch(() => undefined);
  if (t) return t;
  if (t === null) throw new Error('Joylashuvga ruxsat berilmadi');
  return viaBrowser();
}
