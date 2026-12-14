// Admin paneli.
import { h, clear, money, dateTime, chip, STATUS, PAY, safeImg, toast, sheet, empty, action, confirmBox, openLink, field, debounce, createNav } from './ui.js';
import { api, get, post, patch, del, qs } from './api.js';
import { stat, zoneLabel } from './worker.js';

let nav;
let refreshTimer;

export function mountAdmin(root) {
  const content = h('div', { class: 'content' });
  clear(root, content, h('nav', { class: 'tabbar' },
    tab('📊', 'Asosiy', () => nav.reset(dashboardView)),
    tab('🧾', 'Buyurtmalar', () => nav.reset(() => ordersView())),
    tab('🛍', 'Mahsulotlar', () => nav.reset(productsView)),
    tab('🧑‍🔧', 'Shogirdlar', () => nav.reset(workersView)),
    tab('☰', 'Yana', () => nav.reset(moreView))));
  nav = createNav(content);
  nav.reset(dashboardView);
  return nav;
}
const tab = (i, l, onclick) => h('button', { class: 'tab', onclick }, h('span', { class: 'tab-ico' }, i), h('span', {}, l));

// ------------------------------------------------------------ bosh sahifa
async function dashboardView(n) {
  const s = await get('/api/admin/stats');
  clearInterval(refreshTimer);
  // Ko‘rsatkichlar avtomatik yangilanadi
  refreshTimer = setInterval(() => {
    if (document.visibilityState === 'visible' && n.depth === 1 && document.querySelector('[data-view="dash"]')) n.refresh();
  }, 30000);
  const go = (status) => () => nav.reset(() => ordersView(status));
  return h('div', { class: 'page', 'data-view': 'dash' },
    h('div', { class: 'title-row' }, h('h2', {}, 'Boshqaruv'), h('button', { class: 'icon-btn', onclick: () => nav.refresh() }, '↻')),
    h('div', { class: 'stats' },
      stat('Bugungi buyurtmalar', s.today_orders),
      stat('Bugungi sotuv', money(s.today_sales), 'accent')),
    h('div', { class: 'stats stats-4' },
      h('button', { class: 'stat', onclick: go('new') }, h('div', { class: 'stat-v' }, String(s.new)), h('div', { class: 'stat-l' }, 'Yangi')),
      h('button', { class: 'stat', onclick: go('confirmed') }, h('div', { class: 'stat-v' }, String(s.confirmed + s.assigned)), h('div', { class: 'stat-l' }, 'Tasdiqlangan')),
      h('button', { class: 'stat', onclick: go('on_route') }, h('div', { class: 'stat-v' }, String(s.on_route)), h('div', { class: 'stat-l' }, 'Yo‘lda')),
      h('button', { class: 'stat', onclick: go('delivered') }, h('div', { class: 'stat-v' }, String(s.delivered_today)), h('div', { class: 'stat-l' }, 'Yetkazildi (bugun)')),
      h('button', { class: 'stat', onclick: go('cancelled') }, h('div', { class: 'stat-v' }, String(s.cancelled_today)), h('div', { class: 'stat-l' }, 'Bekor (bugun)')),
      h('div', { class: 'stat warn-stat' }, h('div', { class: 'stat-v' }, money(s.unhanded_cash)), h('div', { class: 'stat-l' }, 'Topshirilmagan pul'))),
    h('h3', { class: 'sec' }, 'Shogirdlardagi pul'),
    s.unhanded_by_worker.length ? h('div', { class: 'list' }, s.unhanded_by_worker.map((w) => h('button', { class: 'row-card', onclick: () => nav.push(() => workerView(w.worker_id)) },
      h('div', { class: 'grow' }, h('b', {}, w.name), h('div', { class: 'muted small' }, `${w.orders} ta buyurtma`)), h('b', { class: 'red' }, money(w.amount))))) : empty('Hamma pul topshirilgan', '👍'),
    h('h3', { class: 'sec' }, 'Omborda kamayib qolganlar'),
    s.low_stock.length ? h('div', { class: 'list' }, s.low_stock.map((p) => h('button', { class: 'row-card', onclick: () => nav.push(() => stockView(p.id)) },
      h('div', { class: 'grow' }, p.name), h('span', { class: `chip ${p.available_qty <= 0 ? 'st-cancel' : 'st-new'}` }, `${p.available_qty} ta`)))) : empty('Hammasi yetarli', '📦'));
}

// ------------------------------------------------------------ buyurtmalar
const FILTERS = [['', 'Hammasi'], ['new', 'Yangi'], ['confirmed', 'Tasdiqlangan'], ['assigned', 'Biriktirilgan'], ['on_route', 'Yo‘lda'], ['delivered', 'Yetkazilgan'], ['cancelled', 'Bekor']];

async function ordersView(status = '', q = '') {
  const list = h('div', { class: 'list' });
  const load = async () => {
    clear(list, h('div', { class: 'muted' }, 'Yuklanmoqda…'));
    const { orders } = await get('/api/admin/orders' + qs({ status, q }));
    clear(list, orders.length ? orders.map(orderCard) : empty('Buyurtma topilmadi'));
  };
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Raqam, ism yoki telefon', value: q });
  search.addEventListener('input', debounce(() => { q = search.value.trim(); load().catch((e) => toast(e.message, 'err')); }));
  const chips = h('div', { class: 'filter' }, FILTERS.map(([v, l]) => h('button', {
    class: `fchip ${v === status ? 'on' : ''}`,
    onclick: (e) => { status = v; chips.querySelectorAll('.fchip').forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); load(); },
  }, l)));
  await load();
  return h('div', { class: 'page' }, h('h2', {}, 'Buyurtmalar'), search, chips, list);
}

function orderCard(o) {
  return h('button', { class: 'order-card', onclick: () => nav.push(() => orderView(o.id)) },
    h('div', { class: 'oc-top' }, h('b', {}, `#${o.order_number}`), h('div', { class: 'chips' }, chip(STATUS, o.status), o.status === 'delivered' ? chip(PAY, o.payment_status) : null)),
    h('div', {}, o.customer_name, ' · ', o.customer_phone),
    h('div', { class: 'small muted' }, o.order_items.map((i) => `${i.product_name} × ${i.qty}`).join(', ')),
    h('div', { class: 'oc-top' }, h('span', { class: 'small muted' }, dateTime(o.created_at), o.workers ? ` · 🧑‍🔧 ${o.workers.name}` : ''), h('b', {}, money(o.total_price))));
}

async function orderView(id) {
  const { order: o } = await get(`/api/admin/orders/${id}`);
  const open = ['new', 'confirmed', 'assigned', 'on_route'].includes(o.status);
  const actions = h('div', { class: 'actions wrap' },
    o.status === 'new' ? h('button', { class: 'btn btn-primary', onclick: action(async () => { await post(`/api/admin/orders/${id}/confirm`); toast('Tasdiqlandi'); nav.refresh(); }) }, '✓ Tasdiqlash') : null,
    open && o.payment_status === 'not_collected' ? h('button', { class: 'btn btn-outline', onclick: action(() => assignSheet(o)) }, o.worker_id ? 'Boshqa shogirdga o‘tkazish' : 'Shogirdga biriktirish') : null,
    open ? h('button', { class: 'btn btn-danger', onclick: () => cancelSheet(o) }, 'Bekor qilish') : null);

  return h('div', { class: 'page' },
    h('div', { class: 'oc-top' }, h('h2', {}, `#${o.order_number}`), h('div', { class: 'chips' }, chip(STATUS, o.status), chip(PAY, o.payment_status))),
    h('div', { class: 'muted' }, dateTime(o.created_at), o.is_legacy ? ' · eski buyurtma' : ''),
    h('div', { class: 'card' },
      h('div', { class: 'kv' }, h('span', {}, 'Mijoz'), h('b', {}, o.customer_name || '')),
      h('div', { class: 'kv' }, h('span', {}, 'Telefon'), h('a', { class: 'link b', href: `tel:${o.customer_phone}` }, o.customer_phone || '')),
      h('div', { class: 'kv' }, h('span', {}, 'Shogird'), h('b', {}, o.workers?.name || '—')),
      o.cancel_reason ? h('div', { class: 'kv' }, h('span', {}, 'Bekor sababi'), h('b', {}, o.cancel_reason)) : null),
    h('div', { class: 'card' },
      o.order_items.map((i) => h('div', { class: 'kv' }, h('span', {}, `${i.product_name} × ${i.qty}`), h('b', {}, money(i.line_total)))),
      o.delivery_zone ? h('div', { class: 'kv' }, h('span', {}, 'Yetkazish'), h('b', {}, zoneLabel(o))) : null,
      h('div', { class: 'kv grand' }, h('span', {}, 'Jami'), h('b', {}, money(o.total_price)))),
    h('div', { class: 'card' },
      o.lat !== null ? h('div', { class: 'small muted' }, `GPS: ${o.lat.toFixed(5)}, ${o.lng.toFixed(5)}${o.location_accuracy ? ` (±${Math.round(o.location_accuracy)} m)` : ''}`) : null,
      o.address_text ? h('div', {}, '📍 ', o.address_text) : null,
      o.map_url ? h('button', { class: 'btn btn-outline btn-block', onclick: () => openLink(o.map_url) }, '🗺 Xaritada ko‘rish') : null),
    actions,
    h('h3', { class: 'sec' }, 'Tarix'),
    h('ol', { class: 'timeline' }, o.order_status_history.map((s) => h('li', {},
      s.field === 'status' ? chip(STATUS, s.to_value) : s.field === 'payment_status' ? chip(PAY, s.to_value) : h('span', { class: 'chip' }, 'Shogird o‘zgardi'),
      h('span', { class: 'small muted' }, `${dateTime(s.created_at)} · ${s.users?.name || ''} (${roleName(s.actor_role)})`)))));
}

const roleName = (r) => ({ admin: 'admin', worker: 'shogird', customer: 'mijoz' })[r] || r || '';

async function assignSheet(o) {
  const { workers } = await get('/api/admin/workers');
  const active = workers.filter((w) => w.is_active && w.id !== o.worker_id);
  sheet('Shogirdni tanlang', (close) => active.length ? h('div', { class: 'list' }, active.map((w) => h('button', {
    class: 'row-card',
    onclick: action(async () => {
      await post(`/api/admin/orders/${o.id}/assign`, { worker_id: w.id });
      close();
      toast(`${w.name}ga biriktirildi`);
      nav.refresh();
    }),
  }, h('div', { class: 'grow' }, h('b', {}, w.name), h('div', { class: 'muted small' }, w.phone || '')), '→'))) : empty('Faol shogird yo‘q'));
}

function cancelSheet(o) {
  const reason = h('textarea', { rows: 3, placeholder: 'Sabab (ixtiyoriy)', maxlength: 300 });
  sheet(`#${o.order_number} ni bekor qilish`, (close) => h('div', {},
    h('p', { class: 'muted' }, 'Band qilingan mahsulotlar omborga qaytariladi.'), reason,
    h('button', {
      class: 'btn btn-danger btn-block',
      onclick: action(async () => {
        await post(`/api/admin/orders/${o.id}/cancel`, { reason: reason.value.trim() || null });
        close();
        toast('Bekor qilindi');
        nav.refresh();
      }),
    }, 'Bekor qilishni tasdiqlash')));
}

// ------------------------------------------------------------ mahsulotlar
async function productsView() {
  const list = h('div', { class: 'list' });
  let q = '';
  const load = async () => {
    const { products } = await get('/api/admin/products' + qs({ q }));
    clear(list, products.length ? products.map((p) => h('button', { class: 'row-card', onclick: () => nav.push(() => stockView(p.id)) },
      safeImg(p.image, p.name, 'thumb'),
      h('div', { class: 'grow' }, h('b', {}, p.name), h('div', { class: 'muted small' }, `${p.categories?.name || 'Kategoriyasiz'} · ${money(p.price)}`),
        h('div', { class: 'chips' },
          h('span', { class: `chip ${p.available_qty > p.low_stock_threshold ? 'st-done' : p.available_qty > 0 ? 'st-new' : 'st-cancel'}` }, `${p.available_qty} ta`),
          !p.is_available ? h('span', { class: 'chip st-cancel' }, 'Sotuvda emas') : null,
          p.is_hidden ? h('span', { class: 'chip' }, 'Yashirin') : null,
          p.is_featured ? h('span', { class: 'chip st-route' }, '⭐') : null)))) : empty('Mahsulot yo‘q'));
  };
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Mahsulot qidirish' });
  search.addEventListener('input', debounce(() => { q = search.value.trim(); load().catch((e) => toast(e.message, 'err')); }));
  await load();
  return h('div', { class: 'page' },
    h('div', { class: 'title-row' }, h('h2', {}, 'Mahsulotlar'), h('button', { class: 'btn btn-primary btn-sm', onclick: () => nav.push(() => productForm(null)) }, '+ Qo‘shish')),
    search, list);
}

async function productForm(product) {
  const { categories } = await get('/api/admin/categories');
  const p = product || {};
  let img = { image: p.image || null, image_hash: p.image_hash || null, ai_meta: p.ai_meta || null };

  const name = h('input', { type: 'text', value: p.name || '', maxlength: 120, required: true });
  const cat = h('select', {}, h('option', { value: '' }, '— Kategoriya —'), categories.map((c) => h('option', { value: c.id, selected: c.id === p.category_id }, c.name)));
  const price = h('input', { type: 'number', min: 0, step: 100, inputmode: 'numeric', value: p.price ?? '' });
  const weight = h('input', { type: 'text', value: p.weight || '', placeholder: 'masalan: 1 kg, 500 ml' });
  const initial = h('input', { type: 'number', min: 0, step: 1, inputmode: 'numeric', value: '' });
  const threshold = h('input', { type: 'number', min: 0, step: 1, value: p.low_stock_threshold ?? 5 });
  const toggle = (label, checked) => {
    const i = h('input', { type: 'checkbox', checked });
    return [i, h('label', { class: 'switch' }, i, h('span', {}, label))];
  };
  const [avail, availEl] = toggle('Sotuvda', p.is_available ?? true);
  const [hidden, hiddenEl] = toggle('Yashirin (mijozlarga ko‘rinmaydi)', p.is_hidden ?? false);
  const [featured, featuredEl] = toggle('Tavsiya etilgan', p.is_featured ?? false);

  const preview = h('div', { class: 'img-preview' }, safeImg(img.image, '', 'preview'));
  const aiBox = h('div');
  const file = h('input', {
    type: 'file', accept: 'image/jpeg,image/png,image/webp', class: 'hidden-file',
    onchange: action(async () => {
      const f = file.files[0];
      if (!f) return;
      clear(aiBox, h('div', { class: 'ai-box' }, 'Rasm yuklanmoqda…'));
      const form = new FormData();
      form.append('file', await shrink(f));
      const r = await api('/api/admin/images', { method: 'POST', form });
      img = { image: r.image, image_hash: r.image_hash, ai_meta: null };
      clear(preview, safeImg(r.image, '', 'preview'));
      clear(aiBox, aiPanel(r));
    }),
  });

  function aiPanel(r) {
    if (!r.warning && !r.duplicates.length && !r.similar.length) return null;
    return h('div', { class: 'ai-box' },
      r.warning ? h('div', { class: 'warn' }, '⚠️ ', r.warning) : null,
      r.duplicates.length || r.similar.length ? h('div', { class: 'dups' }, [...r.duplicates, ...r.similar].map((d) =>
        h('div', { class: 'dup' }, safeImg(d.image, '', 'thumb'), h('span', { class: 'small' }, d.name)))) : null);
  }

  const save = action(async (e) => {
    e.preventDefault();
    const body = {
      name: name.value.trim(), category_id: cat.value ? Number(cat.value) : null, price: Number(price.value),
      weight: weight.value.trim() || null, is_available: avail.checked, is_hidden: hidden.checked, is_featured: featured.checked,
      low_stock_threshold: Number(threshold.value) || 0, ...img,
    };
    if (!product) body.initial_stock = Number(initial.value) || 0;
    try {
      if (product) await patch(`/api/admin/products/${product.id}`, body);
      else await post('/api/admin/products', body);
    } catch (err) {
      if (err.data?.code !== 'DUPLICATE_IMAGE') throw err;
      if (!(await confirmBox('Bu rasm bilan mahsulot allaqachon bor. Baribir qo‘shilsinmi? (masalan, boshqa rang yoki model)'))) return;
      await post('/api/admin/products', { ...body, force: true });
    }
    toast('Saqlandi');
    nav.back();
  });

  return h('form', { class: 'page', onsubmit: save },
    h('h2', {}, product ? 'Mahsulotni tahrirlash' : 'Yangi mahsulot'),
    h('label', { class: 'upload' }, preview, h('span', { class: 'btn btn-outline btn-sm' }, '📷 Rasm yuklash'), file),
    aiBox,
    field('Nomi', name), field('Kategoriya', cat), field('Narxi (so‘m)', price), field('Og‘irligi / hajmi', weight),
    product ? null : field('Boshlang‘ich qoldiq (dona)', initial),
    field('Kam qoldiq chegarasi', threshold, 'Shundan kam qolsa, bosh sahifada ogohlantiriladi'),
    h('div', { class: 'card' }, availEl, hiddenEl, featuredEl),
    h('button', { class: 'btn btn-primary btn-block btn-lg', type: 'submit' }, 'Saqlash'));
}

// Katta rasmlarni yuklashdan oldin kichraytirish (≤1600px, JPEG)
async function shrink(file) {
  if (file.size < 900 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return new File([blob], 'image.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

async function stockView(id) {
  const [{ products }, rep] = await Promise.all([get('/api/admin/products' + qs({ id })), get(`/api/admin/products/${id}/stock`)]);
  const p = products.find((x) => x.id === id);
  if (!p) return empty('Mahsulot topilmadi');
  const s = rep.summary;
  const KIND = { initial: 'Boshlang‘ich', in: 'Kirim', adjust: 'Tuzatish', reserve: 'Band qilindi', release: 'Qaytdi (bekor)', sale: 'Sotildi' };

  const stockSheet = (kind) => {
    const qty = h('input', { type: 'number', step: 1, inputmode: 'numeric', placeholder: kind === 'in' ? 'Nechta keldi?' : '+ yoki − son' });
    const note = h('input', { type: 'text', placeholder: 'Izoh (ixtiyoriy)', maxlength: 300 });
    sheet(kind === 'in' ? 'Kirim qo‘shish' : 'Qoldiqni tuzatish', (close) => h('div', {}, field('Miqdor', qty), field('Izoh', note),
      h('button', {
        class: 'btn btn-primary btn-block',
        onclick: action(async () => {
          await post(`/api/admin/products/${id}/stock`, { kind, qty: Number(qty.value), note: note.value || null });
          close();
          toast('Ombor yangilandi');
          nav.refresh();
        }),
      }, 'Saqlash')));
  };

  return h('div', { class: 'page' },
    h('div', { class: 'row-card' }, safeImg(p.image, p.name, 'thumb'), h('div', { class: 'grow' }, h('h2', {}, p.name), h('div', { class: 'muted' }, money(p.price)))),
    h('div', { class: 'stats stats-4' },
      stat('Boshlang‘ich', s.initial), stat('Kirim / tuzatish', s.incoming + s.adjusted), stat('Sotilgan', s.sold),
      stat('Band', s.reserved_qty), stat('Bekordan qaytgan', s.released), stat('Joriy (sotish mumkin)', s.available_qty, 'accent')),
    h('div', { class: 'actions wrap' },
      h('button', { class: 'btn btn-primary', onclick: () => stockSheet('in') }, '+ Kirim'),
      h('button', { class: 'btn btn-outline', onclick: () => stockSheet('adjust') }, 'Tuzatish'),
      h('button', { class: 'btn btn-outline', onclick: () => nav.push(() => productForm(p)) }, '✏️ Tahrirlash'),
      h('button', {
        class: 'btn btn-danger',
        onclick: action(async () => {
          if (!(await confirmBox(`“${p.name}” o‘chirilsinmi? Eski buyurtmalar tarixi saqlanadi.`))) return;
          await del(`/api/admin/products/${id}`);
          toast('O‘chirildi');
          nav.back();
        }),
      }, 'O‘chirish')),
    h('h3', { class: 'sec' }, 'Ombor harakatlari'),
    rep.movements.length ? h('div', { class: 'list' }, rep.movements.map((m) => h('div', { class: 'row-card small' },
      h('div', { class: 'grow' }, h('b', {}, KIND[m.kind] || m.kind), h('div', { class: 'muted' }, `${dateTime(m.created_at)}${m.note ? ' · ' + m.note : ''}`)),
      ((neg) => h('b', { class: neg ? 'red' : 'green' }, `${neg ? '−' : '+'}${Math.abs(m.qty)}`))(m.qty < 0 || m.kind === 'sale' || m.kind === 'reserve'),
      h('span', { class: 'muted' }, ` → ${m.stock_after - m.reserved_after}`)))) : empty('Harakat yo‘q'));
}

// ------------------------------------------------------------ shogirdlar
async function workersView() {
  const { workers } = await get('/api/admin/workers');
  return h('div', { class: 'page' },
    h('div', { class: 'title-row' }, h('h2', {}, 'Shogirdlar'), h('button', { class: 'btn btn-primary btn-sm', onclick: addWorkerSheet }, '+ Qo‘shish')),
    workers.length ? h('div', { class: 'list' }, workers.map((w) => h('button', { class: `row-card ${w.is_active ? '' : 'dim'}`, onclick: () => nav.push(() => workerView(w.id)) },
      h('div', { class: 'grow' }, h('b', {}, w.name), h('div', { class: 'muted small' }, `${w.phone || ''} · ID ${w.telegram_id}`),
        !w.is_active ? h('span', { class: 'chip st-cancel' }, 'Faol emas') : !w.user_id ? h('span', { class: 'chip st-new' }, 'Hali botga kirmagan') : null),
      w.outstanding > 0 ? h('b', { class: 'red' }, money(w.outstanding)) : null))) : empty('Shogird qo‘shilmagan'));
}

function addWorkerSheet() {
  const name = h('input', { type: 'text', maxlength: 80 });
  const phone = h('input', { type: 'tel', placeholder: '+998…' });
  const tgid = h('input', { type: 'number', inputmode: 'numeric', placeholder: 'masalan: 123456789' });
  sheet('Yangi shogird', (close) => h('div', {},
    field('Ismi', name), field('Telefon', phone), field('Telegram ID', tgid, 'Shogird @userinfobot ga yozib, o‘z ID sini bilib olishi mumkin'),
    h('button', {
      class: 'btn btn-primary btn-block',
      onclick: action(async () => {
        await post('/api/admin/workers', { name: name.value.trim(), phone: phone.value.trim() || null, telegram_id: Number(tgid.value) });
        close();
        toast('Shogird qo‘shildi');
        nav.refresh();
      }),
    }, 'Qo‘shish')));
}

async function workerView(id) {
  const { worker: w, finance: f, orders } = await get(`/api/admin/workers/${id}`);
  const selected = new Set(f.outstanding_orders.map((o) => o.id));
  const sumEl = h('b');
  const acceptBtn = h('button', { class: 'btn btn-money btn-block' });
  const updateSum = () => {
    const sum = f.outstanding_orders.filter((o) => selected.has(o.id)).reduce((s, o) => s + Number(o.total_price), 0);
    sumEl.textContent = money(sum);
    acceptBtn.textContent = `💵 ${selected.size} ta buyurtma pulini qabul qilish · ${money(sum)}`;
    acceptBtn.disabled = selected.size === 0;
  };
  acceptBtn.addEventListener('click', action(async () => {
    if (!(await confirmBox(`${w.name}dan ${sumEl.textContent} qabul qildingizmi?`))) return;
    await post(`/api/admin/workers/${id}/handover`, { order_ids: [...selected] });
    toast('Pul qabul qilindi');
    nav.refresh();
  }));
  updateSum();

  return h('div', { class: 'page' },
    h('div', { class: 'title-row' }, h('h2', {}, w.name), w.is_active ? h('span', { class: 'chip st-done' }, 'Faol') : h('span', { class: 'chip st-cancel' }, 'Faol emas')),
    h('div', { class: 'muted' }, `${w.phone || ''} · Telegram ID ${w.telegram_id}`),
    h('div', { class: 'stats' },
      stat('Yetkazgan', f.delivered_count), stat('Yig‘gan pul', money(f.collected_total)),
      stat('Topshirgan', money(f.handed_over_total)), stat('Qarzdorlik', money(f.outstanding_total), 'accent')),
    h('h3', { class: 'sec' }, 'Pulni qabul qilish'),
    f.outstanding_orders.length ? [
      h('p', { class: 'muted small' }, 'Shogird topshirgan buyurtmalarni belgilang. Qisman qabul qilish mumkin.'),
      h('div', { class: 'list' }, f.outstanding_orders.map((o) => h('label', { class: 'row-card' },
        h('input', { type: 'checkbox', class: 'cb', checked: true, onchange: (e) => { e.target.checked ? selected.add(o.id) : selected.delete(o.id); updateSum(); } }),
        h('div', { class: 'grow' }, h('b', {}, `#${o.order_number}`), h('div', { class: 'muted small' }, `${o.customer_name || ''} · ${dateTime(o.collected_at)}`)),
        h('b', {}, money(o.total_price))))),
      acceptBtn] : empty('Topshirilmagan pul yo‘q', '👍'),
    h('h3', { class: 'sec' }, 'Topshirish tarixi'),
    f.handovers.length ? h('div', { class: 'list' }, f.handovers.map((x) => h('div', { class: 'row-card' },
      h('div', { class: 'grow' }, h('b', {}, money(x.total_amount)), h('div', { class: 'muted small' }, `${x.order_count} ta · ${dateTime(x.created_at)} · ${x.accepted_by || ''}`))))) : empty('Yo‘q'),
    h('h3', { class: 'sec' }, 'Buyurtmalar tarixi'),
    orders.length ? h('div', { class: 'list' }, orders.map((o) => h('button', { class: 'row-card', onclick: () => nav.push(() => orderView(o.id)) },
      h('div', { class: 'grow' }, h('b', {}, `#${o.order_number}`), h('div', { class: 'muted small' }, `${o.customer_name || ''} · ${dateTime(o.created_at)}`)),
      h('div', { class: 'chips col' }, chip(STATUS, o.status), o.status === 'delivered' ? chip(PAY, o.payment_status) : null)))) : empty('Yo‘q'),
    h('button', {
      class: `btn btn-block ${w.is_active ? 'btn-danger' : 'btn-primary'}`,
      onclick: action(async () => {
        if (w.is_active && !(await confirmBox(`${w.name}ning tizimga kirish huquqi bekor qilinsinmi?`))) return;
        await patch(`/api/admin/workers/${id}`, { is_active: !w.is_active });
        toast('Saqlandi');
        nav.refresh();
      }),
    }, w.is_active ? 'Faolsizlantirish (kirishni bekor qilish)' : 'Qayta faollashtirish'));
}

// ------------------------------------------------------------ yana: kategoriyalar, mijozlar
function moreView() {
  return h('div', { class: 'page' }, h('h2', {}, 'Boshqaruv'),
    h('div', { class: 'list' },
      h('button', { class: 'row-card', onclick: () => nav.push(categoriesView) }, h('div', { class: 'grow b' }, '🗂 Kategoriyalar'), '→'),
      h('button', { class: 'row-card', onclick: () => nav.push(customersView) }, h('div', { class: 'grow b' }, '👥 Mijozlar'), '→'),
      h('button', { class: 'row-card', onclick: () => nav.push(() => ordersView('cancelled')) }, h('div', { class: 'grow b' }, '🧾 Bekor qilingan buyurtmalar'), '→')));
}

async function categoriesView() {
  const { categories } = await get('/api/admin/categories');
  const move = (i, d) => action(async () => {
    const ids = categories.map((c) => c.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await post('/api/admin/categories/reorder', { ids });
    nav.refresh();
  });
  return h('div', { class: 'page' },
    h('div', { class: 'title-row' }, h('h2', {}, 'Kategoriyalar'), h('button', { class: 'btn btn-primary btn-sm', onclick: () => categorySheet(null) }, '+ Qo‘shish')),
    categories.length ? h('div', { class: 'list' }, categories.map((c, i) => h('div', { class: `row-card ${c.is_active ? '' : 'dim'}` },
      safeImg(c.image, '', 'thumb'),
      h('div', { class: 'grow' }, h('b', {}, c.name), !c.is_active ? h('div', { class: 'small muted' }, 'Yashirin') : null),
      h('button', { class: 'icon-btn', onclick: move(i, -1), disabled: i === 0, 'aria-label': 'Yuqoriga' }, '↑'),
      h('button', { class: 'icon-btn', onclick: move(i, 1), disabled: i === categories.length - 1, 'aria-label': 'Pastga' }, '↓'),
      h('button', { class: 'icon-btn', onclick: () => categorySheet(c), 'aria-label': 'Tahrirlash' }, '✏️')))) : empty('Kategoriya yo‘q'));
}

function categorySheet(c) {
  const name = h('input', { type: 'text', value: c?.name || '', maxlength: 60 });
  let image = c?.image || null;
  const preview = h('div', { class: 'img-preview cat-preview' }, safeImg(image, '', 'preview'));
  const removeBtn = h('button', {
    type: 'button', class: 'btn btn-outline btn-sm', hidden: !image,
    onclick: () => {
      image = null;
      clear(preview, safeImg(null, '', 'preview'));
      removeBtn.hidden = true;
    },
  }, '🗑 Rasmni olib tashlash');
  const file = h('input', {
    type: 'file', accept: 'image/jpeg,image/png,image/webp', class: 'hidden-file',
    onchange: action(async () => {
      const f = file.files[0];
      if (!f) return;
      clear(preview, h('div', { class: 'preview img-empty small' }, 'Yuklanmoqda…'));
      try {
        const form = new FormData();
        form.append('file', await shrink(f));
        const r = await api('/api/admin/images', { method: 'POST', form });
        image = r.image;
      } finally {
        clear(preview, safeImg(image, '', 'preview'));
        removeBtn.hidden = !image;
        file.value = '';
      }
    }),
  });
  const active = h('input', { type: 'checkbox', checked: c ? c.is_active : true });
  sheet(c ? 'Kategoriyani tahrirlash' : 'Yangi kategoriya', (close) => h('div', {},
    h('label', { class: 'upload' }, preview, h('span', { class: 'btn btn-outline btn-sm' }, '📷 Rasm qo‘shish'), file),
    removeBtn,
    field('Nomi', name),
    h('label', { class: 'switch' }, active, h('span', {}, 'Mijozlarga ko‘rinadi')),
    h('button', {
      class: 'btn btn-primary btn-block',
      onclick: action(async () => {
        const body = { name: name.value.trim(), image, is_active: active.checked };
        if (c) await patch(`/api/admin/categories/${c.id}`, body);
        else await post('/api/admin/categories', body);
        close();
        toast('Saqlandi');
        nav.refresh();
      }),
    }, 'Saqlash'),
    c ? h('button', {
      class: 'btn btn-danger btn-block',
      onclick: action(async () => {
        if (!(await confirmBox(`“${c.name}” o‘chirilsinmi? Mahsulotlari kategoriyasiz qoladi.`))) return;
        await del(`/api/admin/categories/${c.id}`);
        close();
        toast('O‘chirildi');
        nav.refresh();
      }),
    }, 'O‘chirish') : null));
}

async function customersView() {
  const list = h('div', { class: 'list' });
  let q = '';
  const load = async () => {
    const { customers } = await get('/api/admin/customers' + qs({ q }));
    clear(list, customers.length ? customers.map((u) => h('div', { class: `row-card ${u.is_blocked ? 'dim' : ''}` },
      h('div', { class: 'grow' }, h('b', {}, u.name || '—'), h('div', { class: 'muted small' }, `${u.phone || 'telefon yo‘q'} · ${roleName(u.role)} · ${dateTime(u.created_at)}`)),
      u.role !== 'admin' ? h('button', {
        class: `btn btn-sm ${u.is_blocked ? 'btn-outline' : 'btn-danger'}`,
        onclick: action(async () => {
          await post(`/api/admin/customers/${u.id}/block`, { is_blocked: !u.is_blocked });
          await load();
        }),
      }, u.is_blocked ? 'Blokdan chiqarish' : 'Bloklash') : null)) : empty('Topilmadi'));
  };
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Ism yoki telefon' });
  search.addEventListener('input', debounce(() => { q = search.value.trim(); load().catch((e) => toast(e.message, 'err')); }));
  await load();
  return h('div', { class: 'page' }, h('h2', {}, 'Mijozlar'), search, list);
}
