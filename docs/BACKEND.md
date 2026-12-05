# Behzod Market — server qismi (1-bosqich)

Bu papkalar mavjud PWA katalog ilovasiga (`index.html`) tegmaydi.

- `supabase/migrations/` — ma’lumotlar bazasi: mavjud `users`, `products`, `orders` jadvallarini kengaytirish, yangi jadvallar, atomar funksiyalar, RLS, o‘zgarishlar tarixi.
- `worker/` — Cloudflare Worker: Telegram tekshiruvi, rollar, buyurtma, ombor, shogirdlar, pul hisobi, Gemini, marshrut, bot.

## Asosiy qarorlar

| Mavzu | Qaror |
|---|---|
| Kirish | Mini App har so‘rovda `Authorization: tma <initData>` yuboradi. Worker imzoni bot tokeni bilan tekshiradi. Parol, SMS, email yo‘q. |
| Rollar | `users.role`: `customer`, `worker`, `admin`. Admin `ADMIN_TELEGRAM_IDS` orqali belgilanadi. Shogirdni admin Telegram ID bo‘yicha qo‘shadi. |
| Xavfsizlik | Brauzer bazaga to‘g‘ridan-to‘g‘ri ulanmaydi. Barcha muhim amallar `security definer` SQL funksiyalari orqali bajariladi va har biri rolni bazadan qayta tekshiradi. RLS yoqilgan, `anon` kaliti hech narsani o‘qiy olmaydi. |
| Ombor | Buyurtma berilganda mahsulot **band qilinadi** (qatorlar bloklanadi, ortiqcha sotuv bo‘lmaydi). Yetkazilganda ombordan chiqadi. Admin bekor qilsa, band qilingan miqdor qaytadi. Har harakat `inventory_movements` ga yoziladi. |
| Buyurtma holati | `new → confirmed → assigned → on_route → delivered`, yoki admin tomonidan `cancelled`. Har o‘zgarish kim va qachon qilgani bilan `order_status_history` da. |
| Pul holati | Alohida ustun: `not_collected → collected` (shogird) `→ handed_over` (admin, buyurtmalar bo‘yicha, qisman ham). Bir buyurtma puli ikki marta hisoblanmaydi (`payments` da `unique(order_id, kind)`). |
| Buyurtmani olish | Atomar: ikki shogird bir vaqtda bossa, faqat bittasi oladi. |
| Marshrut | Eng yaqin qo‘shni + 2-opt. Google Maps havolasida ko‘pi bilan 10 ta to‘xtash; ko‘prog‘i bir nechta havolaga bo‘linadi. GPS’siz (qo‘lda yozilgan manzil) buyurtmalar alohida ko‘rsatiladi. |
| AI | Rasm yuklanganda SHA-256 `image_hash` bilan aynan bir xil rasm, Gemini bilan nom/tur/kategoriya taklifi va o‘xshash mahsulotlar topiladi. Yangi mahsulot sotuvga avtomatik chiqmaydi (`is_available = false`), admin tasdiqlaydi. |
| Eski buyurtmalar | Migratsiyagacha bo‘lgan `orders` qatorlari `order_items` ga ko‘chiriladi va `is_legacy = true` bo‘ladi (statistikaga qo‘shilmaydi). |
| Tarix | `audit_log`: asosiy jadvallardagi har o‘zgarish eski va yangi qiymati bilan. Tahrirlab yoki o‘chirib bo‘lmaydi. Mahsulot va kategoriya yumshoq o‘chiriladi. |

## O‘rnatish

### 1. Supabase
1. Supabase → **SQL Editor**: `supabase/ALL_IN_ONE.sql` ni to‘liq qo‘yib, Run bosing (yoki `migrations/000…005` ni tartib bilan). Yangi bo‘sh loyihada ham, mavjud jadvallar bilan ham ishlaydi. Qayta ishga tushirish xavfsiz.
2. Agar 001 “id turi bigint emas” desa, to‘xtang va jadval tuzilishini yuboring.

### 2. Cloudflare Worker
```bash
cd worker
npm install
npx wrangler login
npx wrangler secret put TELEGRAM_BOT_TOKEN       # BotFather’dan
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET  # o‘zingiz o‘ylab topgan uzun tasodifiy matn
npx wrangler secret put SUPABASE_URL             # https://xxxx.supabase.co
npx wrangler secret put SUPABASE_SERVICE_KEY     # Supabase → Settings → API → service_role / secret key
npx wrangler secret put GEMINI_API_KEY

npx wrangler secret put SETUP_SECRET             # yana bir uzun tasodifiy matn
npx wrangler deploy
```
Kalitlarni hech qachon kodga, chatga yoki GitHub’ga yozmang.

### 3. Bot
```bash
curl -X POST https://<worker-manzili>/telegram/setup -H "X-Setup-Secret: <SETUP_SECRET>"
```
Bu webhook’ni va bot menyusidagi “Do‘kon” tugmasini o‘rnatadi.

### Sinovlar
```bash
cd worker && npm test                       # Worker: initData, marshrut, ruxsatlar
# Baza (lokal Postgres 15+):
psql -d test -f supabase/tests/00_fake_supabase.sql
for f in supabase/migrations/00[1-4]*.sql; do psql -d test -f $f; done
psql -d test -f supabase/tests/01_flow.sql  # "HAMMA SINOVLAR O‘TDI"
```

## API qisqacha

Mijoz: `GET /api/me`, `POST /api/register`, `GET /api/catalog`, `GET /api/products?q=&category_id=`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:id`

Shogird: `GET /api/worker/orders/open`, `GET /api/worker/orders?scope=active|history`, `POST /api/worker/orders/:id/claim|on-route|delivered|collected`, `POST /api/worker/on-route`, `POST /api/worker/routes`, `GET /api/worker/finance`

Admin: `GET /api/admin/stats`, kategoriyalar (`GET/POST/PATCH/DELETE /api/admin/categories`, `POST …/reorder`), mahsulotlar (`GET/POST/PATCH/DELETE /api/admin/products`, `GET/POST …/:id/stock`), `POST /api/admin/images` (rasm + AI), buyurtmalar (`GET /api/admin/orders?q=&status=`, `GET …/:id`, `POST …/:id/confirm|cancel|assign`), shogirdlar (`GET/POST /api/admin/workers`, `GET/PATCH …/:id`, `POST …/:id/handover`), mijozlar (`GET /api/admin/customers`, `POST …/:id/block`)

## Mini App interfeysi (`app/`)

- Oddiy HTML/JS, yig‘ish (build) shart emas. GitHub Pages’da `https://bobur45455454-collab.github.io/Behzod-market/app/` manzilida ishlaydi (PR `main` ga qo‘shilgach).
- Worker deploy qilingach, `app/config.js` dagi `API_URL` ga Worker manzilini yozing.
- Bitta ilova: foydalanuvchi roliga qarab mijoz, shogird yoki admin paneli ochiladi. Bir nechta roli bo‘lsa, tepada almashtirgich chiqadi.
- Interfeys sinovi: `NODE_PATH=$(npm root -g) node app/test/ui-smoke.mjs` (Playwright bilan, API soxtalashtirilgan).
