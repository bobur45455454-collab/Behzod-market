// Mijozlar paneli: ro‘yxatdan o‘tish, katalog, savatcha, buyurtma, tarix.
import { h, clear, money, dateTime, chip, STATUS, safeImg, toast, sheet, empty, action, field, debounce, tg, createNav } from './ui.js';
import { get, post, qs } from './api.js';
import { getCurrentLocation } from './geo.js';

// ------------------------------------------------------------ savatcha (faqat id va soni saqlanadi)
const CART_KEY = 'bm_cart_v1';
const cart = new Map(); // product_id -> { product, qty }
function loadCart() {
  try {
    return JSON.parse(localStorage.getItem(CART_KEY) || '[]');
  } catch {
    return [];
  }
}
function saveCart() {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify([...cart.values()].map((i) => ({ id: i.product.id, qty: i.qty, p: i.product }))));
  } catch { /* saqlash ixtiyoriy */ }
  document.querySelectorAll('[data-cart-count]').forEach((el) => {
    const n = cartCount();
    el.textContent = n ? String(n) : '';
    el.hidden = !n;
  });
}
const cartCount = () => [...cart.values()].reduce((s, i) => s + i.qty, 0);
const cartTotal = () => [...cart.values()].reduce((s, i) => s + i.qty * i.product.price, 0);

// Yetkazish qoidalari serverdan (/api/me) keladi. Kelmasa: avvalgidek bepul, chegara yo‘q.
const delivery = () => state.me?.delivery || null;
const minOrder = () => Number(delivery()?.min_order) || 0;
const zoneFee = (id) => Number(delivery()?.zones?.find((z) => z.id === id)?.fee) || 0;
const feeText = (fee) => (fee > 0 ? money(fee) : 'Bepul');
const belowMin = () => cartTotal() < minOrder();
const minWarn = () => h('div', { class: 'warn' },
  `Buyurtma uchun mahsulotlar kamida ${money(minOrder())} bo‘lishi kerak. Yana ${money(minOrder() - cartTotal())} ga mahsulot qo‘shing.`);

function setQty(product, qty) {
  const max = product.available_qty;
  qty = Math.max(0, Math.min(qty, max));
  if (qty === 0) cart.delete(product.id);
  else cart.set(product.id, { product, qty });
  saveCart();
  tg?.HapticFeedback?.selectionChanged();
}

// ------------------------------------------------------------ umumiy holat
let state = { me: null, catalog: null, catName: new Map() };
let nav;

export function mountCustomer(root, me) {
  state.me = me;
  for (const s of loadCart()) if (s.p && s.qty > 0) cart.set(s.id, { product: s.p, qty: s.qty });
  const content = h('div', { class: 'content' });
  const tabs = h('nav', { class: 'tabbar' },
    tabBtn('🏠', 'Bosh sahifa', () => nav.reset(homeView)),
    tabBtn('🛒', 'Savatcha', () => nav.reset(cartView), h('span', { class: 'badge', 'data-cart-count': '' })),
    tabBtn('📦', 'Buyurtmalarim', () => nav.reset(ordersView)));
  clear(root, content, tabs);
  nav = createNav(content);
  saveCart();
  if (!me.registered) nav.reset(registerView);
  else nav.reset(homeView);
  return nav;
}

function tabBtn(icon, label, onclick, extra) {
  return h('button', { class: 'tab', onclick }, h('span', { class: 'tab-ico' }, icon, extra), h('span', {}, label));
}

// ------------------------------------------------------------ ro‘yxatdan o‘tish
function registerView() {
  const name = h('input', { type: 'text', placeholder: 'Ism va familiya', autocomplete: 'name', maxlength: 80,
    value: state.me.user.name || [tg?.initDataUnsafe?.user?.first_name, tg?.initDataUnsafe?.user?.last_name].filter(Boolean).join(' ') });
  const phone = h('input', { type: 'tel', placeholder: '+998 90 123 45 67', autocomplete: 'tel', value: state.me.user.phone || '' });

  const share = h('button', {
    class: 'btn btn-outline', type: 'button',
    onclick: () => {
      if (!tg?.requestContact) return toast('Raqamni qo‘lda kiriting', 'err');
      tg.requestContact((ok, res) => {
        const p = res?.responseUnsafe?.contact?.phone_number;
        if (ok && p) {
          phone.value = p.startsWith('+') ? p : `+${p}`;
          toast('Raqam olindi');
        }
      });
    },
  }, '📱 Telegram raqamimni ulashish');

  const submit = h('button', {
    class: 'btn btn-primary btn-block', type: 'submit',
  }, 'Davom etish');

  return h('form', {
    class: 'page register',
    onsubmit: action(async (e) => {
      e.preventDefault();
      const r = await post('/api/register', { name: name.value, phone: phone.value });
      state.me.user = { ...state.me.user, ...r.user };
      state.me.registered = true;
      toast('Xush kelibsiz!');
      nav.reset(homeView);
    }),
  },
  h('div', { class: 'hero' }, h('img', { src: '../icon-192.png', class: 'logo-lg', alt: '' }), h('h1', {}, 'Behzod Market'),
    h('p', { class: 'muted' }, 'Buyurtma berish uchun bir marta ma’lumotlaringizni kiriting. Parol yoki SMS kerak emas.')),
  field('Ismingiz', name), field('Telefon raqamingiz', phone), share, submit);
}

// ------------------------------------------------------------ mahsulot kartasi
function productCard(p) {
  const wrap = h('div', { class: `pcard ${p.in_stock ? '' : 'out'}` });
  const render = () => {
    const inCart = cart.get(p.id)?.qty || 0;
    const ctrl = !p.in_stock
      ? h('div', { class: 'pc-out' }, 'Tugagan')
      : inCart === 0
        ? h('button', { class: 'btn btn-primary btn-sm btn-block', onclick: () => { setQty(p, 1); render(); } }, 'Savatchaga')
        : stepper(inCart, p.available_qty, (q) => { setQty(p, q); render(); });
    clear(wrap,
      safeImg(p.image, p.name, 'pc-img'),
      h('div', { class: 'pc-body' },
        h('div', { class: 'pc-name' }, p.name),
        h('div', { class: 'pc-cat' }, state.catName.get(p.category_id) || ''),
        h('div', { class: 'pc-price' }, money(p.price)),
        h('div', { class: 'pc-stock' }, p.in_stock ? `Mavjud: ${p.available_qty} ta` : 'Hozircha yo‘q'),
        ctrl));
  };
  render();
  return wrap;
}

function stepper(qty, max, onChange) {
  return h('div', { class: 'stepper' },
    h('button', { onclick: () => onChange(qty - 1), 'aria-label': 'Kamaytirish' }, '−'),
    h('span', {}, String(qty)),
    h('button', { onclick: () => (qty >= max ? toast(`Omborda faqat ${max} ta bor`, 'err') : onChange(qty + 1)), 'aria-label': 'Ko‘paytirish', disabled: qty >= max }, '+'));
}

const grid = (items) => (items.length ? h('div', { class: 'pgrid' }, items.map(productCard)) : empty('Mahsulot topilmadi'));

// ------------------------------------------------------------ bosh sahifa
async function homeView() {
  const c = await get('/api/catalog');
  state.catalog = c;
  state.catName = new Map(c.categories.map((x) => [x.id, x.name]));
  refreshCartProducts([...c.featured, ...c.new]);

  const search = h('input', { type: 'search', placeholder: 'Mahsulot yoki kategoriya qidirish…', class: 'search' });
  const results = h('div');
  const main = h('div');
  const doSearch = debounce(async () => {
    const q = search.value.trim();
    if (q.length < 2) {
      results.replaceChildren();
      main.hidden = false;
      return;
    }
    main.hidden = true;
    const r = await get('/api/products' + qs({ q })).catch((e) => (toast(e.message, 'err'), { products: [] }));
    clear(results, h('h3', { class: 'sec' }, `“${q}” bo‘yicha`), grid(r.products));
  });
  search.addEventListener('input', doSearch);

  clear(main,
    c.categories.length ? h('div', { class: 'cats' }, c.categories.map((cat) =>
      h('button', { class: 'cat', onclick: () => nav.push(() => categoryView(cat)) }, safeImg(cat.image, '', 'cat-img'), h('span', {}, cat.name)))) : null,
    c.featured.length ? [h('h3', { class: 'sec' }, '⭐ Tavsiya etilgan'), grid(c.featured)] : null,
    h('h3', { class: 'sec' }, '🆕 Yangi mahsulotlar'), grid(c.new));

  return h('div', { class: 'page' }, search, results, main);
}

async function categoryView(cat) {
  const r = await get('/api/products' + qs({ category_id: cat.id, limit: 100 }));
  refreshCartProducts(r.products);
  return h('div', { class: 'page' }, h('h2', {}, cat.name), grid(r.products));
}

// Savatchadagi mahsulotlar ma’lumotini yangilash (narx/qoldiq o‘zgargan bo‘lsa)
function refreshCartProducts(products) {
  for (const p of products) {
    const it = cart.get(p.id);
    if (it) {
      it.product = p;
      if (!p.in_stock) cart.delete(p.id);
      else if (it.qty > p.available_qty) it.qty = p.available_qty;
    }
  }
  saveCart();
}

// ------------------------------------------------------------ savatcha
function cartView() {
  const items = [...cart.values()];
  if (!items.length) return h('div', { class: 'page' }, h('h2', {}, 'Savatcha'), empty('Savatcha bo‘sh', '🛒'),
    h('button', { class: 'btn btn-primary btn-block', onclick: () => nav.reset(homeView) }, 'Xarid qilish'));

  return h('div', { class: 'page' },
    h('h2', {}, 'Savatcha'),
    h('div', { class: 'list' }, items.map(({ product: p, qty }) => h('div', { class: 'row-card' },
      safeImg(p.image, p.name, 'thumb'),
      h('div', { class: 'grow' },
        h('div', { class: 'b' }, p.name),
        h('div', { class: 'muted' }, `${money(p.price)} × ${qty}`),
        h('div', { class: 'b green' }, money(p.price * qty))),
      stepper(qty, p.available_qty, (q) => { setQty(p, q); nav.refresh(); })))),
    h('div', { class: 'total-box' },
      delivery()
        ? h('div', {}, h('span', {}, 'Yetkazib berish'), h('b', { class: 'small' },
          delivery().zones.map((z) => `${z.name}: ${feeText(Number(z.fee)).toLowerCase()}`).join(' · ')))
        : h('div', {}, h('span', {}, 'Yetkazib berish'), h('b', { class: 'green' }, 'Bepul')),
      h('div', { class: 'grand' }, h('span', {}, delivery() ? 'Mahsulotlar' : 'Jami'), h('b', {}, money(cartTotal())))),
    belowMin() ? minWarn() : null,
    h('button', { class: 'btn btn-primary btn-block btn-lg', disabled: belowMin(), onclick: () => nav.push(checkoutView) }, 'Buyurtma berish'));
}

// ------------------------------------------------------------ buyurtma berish
function checkoutView() {
  // Joylashuv faqat shu buyurtma uchun olinadi va saqlanmaydi
  let location = null;
  const zones = delivery()?.zones || [];
  let zone = zones.some((z) => z.id === state.zone) ? state.zone : zones[0]?.id || null;
  const feeEl = h('b', {});
  const totalEl = h('b', {});
  const zoneBtns = zones.map((z) => h('button', { type: 'button', class: 'btn', onclick: () => { zone = z.id; state.zone = z.id; paint(); } },
    h('span', {}, z.name), h('span', { class: 'small' }, feeText(Number(z.fee)))));
  const zonePick = zones.length
    ? h('div', { class: 'card' }, h('div', { class: 'b' }, 'Qayerga yetkazamiz?'), h('div', { class: 'zone-pick' }, zoneBtns))
    : null;
  const status = h('div', { class: 'loc-status muted' }, 'Joylashuv hali belgilanmagan');
  const address = h('textarea', { rows: 3, placeholder: 'Masalan: Chilonzor 9-kvartal, 12-uy, 3-podyezd, mo‘ljal: maktab yonida', maxlength: 500 });
  const manual = h('div', { class: 'manual', hidden: true }, field('Manzilni yozing', address, 'GPS ishlamasa yoki ruxsat bermasangiz'));
  const showManual = h('button', { class: 'link-btn', type: 'button', onclick: () => { manual.hidden = false; showManual.hidden = true; } }, 'Manzilni qo‘lda yozish');

  const locBtn = h('button', {
    class: 'btn btn-loc btn-block',
    onclick: action(async () => {
      status.textContent = 'Joylashuv aniqlanmoqda…';
      try {
        location = await getCurrentLocation();
        status.className = 'loc-status ok';
        status.textContent = `✅ Joylashuv belgilandi${location.accuracy ? ` (aniqlik ~${Math.round(location.accuracy)} m)` : ''}`;
        locBtn.textContent = '📍 Joylashuvni qayta belgilash';
      } catch (e) {
        location = null;
        status.className = 'loc-status err';
        status.textContent = `${e.message}. Manzilni qo‘lda yozing.`;
        manual.hidden = false;
        showManual.hidden = true;
      }
    }),
  }, '📍 Joriy joylashuvimni belgilash');

  const submit = h('button', {
    class: 'btn btn-primary btn-block btn-lg',
    onclick: action(async () => {
      if (zones.length && !zone) return toast('Yetkazish hududini tanlang', 'err');
      if (belowMin()) return toast(`Mahsulotlar kamida ${money(minOrder())} bo‘lishi kerak`, 'err');
      if (!location && address.value.trim().length < 3) return toast('Joylashuvni belgilang yoki manzilni yozing', 'err');
      try {
        const r = await post('/api/orders', {
          items: [...cart.values()].map((i) => ({ product_id: i.product.id, qty: i.qty })),
          location,
          address: address.value.trim() || null,
          zone,
        });
        cart.clear();
        saveCart();
        sheet('Buyurtma qabul qilindi', (close) => h('div', { class: 'center' },
          h('div', { class: 'big-ico' }, '✅'),
          h('h2', {}, `#${r.order.order_number}`),
          h('p', {}, `Summa: ${money(r.order.total_price)}`),
          h('p', { class: 'muted' }, 'Buyurtmangiz yo‘lga chiqqanda Telegram orqali xabar beramiz.'),
          h('button', { class: 'btn btn-primary btn-block', onclick: () => { close(); nav.reset(ordersView); } }, 'Buyurtmalarim')));
      } catch (e) {
        if (e.data?.code === 'OUT_OF_STOCK' || e.data?.code === 'PRODUCT_UNAVAILABLE') {
          const it = cart.get(e.data.product_id);
          if (it) {
            it.product.available_qty = e.data.available_qty ?? 0;
            it.product.in_stock = (e.data.available_qty ?? 0) > 0;
            if (!it.product.in_stock) cart.delete(e.data.product_id);
            else it.qty = Math.min(it.qty, it.product.available_qty);
            saveCart();
          }
          toast(`${it?.product.name || 'Mahsulot'}: ${e.message}. Savatcha yangilandi`, 'err');
          nav.reset(cartView);
          return;
        }
        if (e.data?.code === 'MIN_ORDER') { toast(e.message, 'err'); nav.reset(cartView); return; }
        throw e;
      }
    }),
  });

  function paint() {
    const fee = zone ? zoneFee(zone) : 0;
    zoneBtns.forEach((b, i) => b.classList.toggle('btn-primary', zones[i].id === zone));
    feeEl.className = fee > 0 ? '' : 'green';
    feeEl.textContent = feeText(fee);
    totalEl.textContent = money(cartTotal() + fee);
    submit.textContent = `Tasdiqlash · ${money(cartTotal() + fee)}`;
  }
  paint();

  const u = state.me.user;
  return h('div', { class: 'page' },
    h('h2', {}, 'Buyurtmani tasdiqlash'),
    h('div', { class: 'card' },
      h('div', { class: 'kv' }, h('span', {}, 'Qabul qiluvchi'), h('b', {}, u.name)),
      h('div', { class: 'kv' }, h('span', {}, 'Telefon'), h('b', {}, u.phone)),
      h('div', { class: 'kv' }, h('span', {}, 'Mahsulotlar'), h('b', {}, `${cartCount()} ta`)),
      h('div', { class: 'kv' }, h('span', {}, 'Mahsulotlar summasi'), h('b', {}, money(cartTotal()))),
      h('div', { class: 'kv' }, h('span', {}, 'Yetkazib berish'), feeEl),
      h('div', { class: 'kv grand' }, h('span', {}, 'Jami'), totalEl)),
    zonePick,
    h('div', { class: 'card' }, locBtn, status, showManual, manual),
    h('p', { class: 'muted small' }, 'To‘lov buyurtma yetkazilganda amalga oshiriladi.'),
    submit);
}

// ------------------------------------------------------------ buyurtmalar tarixi
async function ordersView() {
  const { orders } = await get('/api/orders');
  return h('div', { class: 'page' },
    h('h2', {}, 'Buyurtmalarim'),
    orders.length ? h('div', { class: 'list' }, orders.map((o) => h('button', { class: 'order-card', onclick: () => nav.push(() => orderView(o.id)) },
      h('div', { class: 'oc-top' }, h('b', {}, `#${o.order_number}`), chip(STATUS, o.status)),
      h('div', { class: 'muted small' }, dateTime(o.created_at)),
      h('div', { class: 'small' }, o.order_items.map((i) => `${i.product_name} × ${i.qty}`).join(', ')),
      h('div', { class: 'b' }, money(o.total_price))))) : empty('Hali buyurtma bermagansiz'));
}

async function orderView(id) {
  const { order: o } = await get(`/api/orders/${id}`);
  return h('div', { class: 'page' },
    h('div', { class: 'oc-top' }, h('h2', {}, `#${o.order_number}`), chip(STATUS, o.status)),
    h('div', { class: 'muted' }, dateTime(o.created_at)),
    h('div', { class: 'card' }, o.order_items.map((i) => h('div', { class: 'kv' }, h('span', {}, `${i.product_name} × ${i.qty}`), h('b', {}, money(i.line_total)))),
      o.delivery_zone ? h('div', { class: 'kv' }, h('span', {}, `Yetkazib berish (${o.delivery_zone === 'other' ? 'boshqa qishloq' : 'Ultarma'})`),
        h('b', { class: Number(o.delivery_fee) > 0 ? '' : 'green' }, feeText(Number(o.delivery_fee)))) : null,
      h('div', { class: 'kv grand' }, h('span', {}, 'Jami'), h('b', {}, money(o.total_price)))),
    o.address_text ? h('div', { class: 'card small' }, '📍 ', o.address_text) : null,
    h('h3', { class: 'sec' }, 'Holat tarixi'),
    h('ol', { class: 'timeline' }, o.order_status_history.map((s) => h('li', {}, chip(STATUS, s.to_value), h('span', { class: 'muted small' }, dateTime(s.created_at))))),
    h('p', { class: 'muted small' }, 'Buyurtmani bekor qilish uchun do‘kon bilan bog‘laning.'));
}
