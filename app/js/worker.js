// Shogirdlar paneli: ochiq buyurtmalar, o‘z buyurtmalari, marshrut, pul hisobi.
import { h, clear, money, dateTime, chip, STATUS, PAY, toast, sheet, empty, action, confirmBox, openLink, createNav } from './ui.js';
import { get, post, qs } from './api.js';
import { getCurrentLocation } from './geo.js';

let nav;

export function mountWorker(root) {
  const content = h('div', { class: 'content' });
  clear(root, content, h('nav', { class: 'tabbar' },
    tab('📋', 'Ochiq', () => nav.reset(openView)),
    tab('🚚', 'Mening', () => nav.reset(mineView)),
    tab('💰', 'Hisobim', () => nav.reset(financeView))));
  nav = createNav(content);
  nav.reset(mineView);
  return nav;
}
const tab = (i, l, onclick) => h('button', { class: 'tab', onclick }, h('span', { class: 'tab-ico' }, i), h('span', {}, l));

/** Yetkazish hududi va narxi, masalan: "Boshqa qishloq · yetkazish 15 000 so‘m". */
export function zoneLabel(o) {
  const fee = Number(o.delivery_fee) || 0;
  return `${o.delivery_zone === 'other' ? 'Boshqa qishloq' : 'Ultarma'} · ${fee > 0 ? `yetkazish ${money(fee)} (summaga kirgan)` : 'yetkazish bepul'}`;
}

function orderInfo(o) {
  return [
    h('div', { class: 'oc-top' }, h('b', {}, `#${o.order_number}`), h('div', { class: 'chips' }, chip(STATUS, o.status),
      o.status === 'delivered' ? chip(PAY, o.payment_status) : null)),
    h('div', { class: 'b' }, o.customer_name, ' · ', h('a', { href: `tel:${o.customer_phone}`, class: 'link' }, o.customer_phone)),
    h('div', { class: 'small' }, o.order_items.map((i) => `${i.product_name} × ${i.qty}`).join(', ')),
    h('div', { class: 'small muted' }, `${o.order_items.reduce((s, i) => s + i.qty, 0)} ta mahsulot · ${dateTime(o.created_at)}`),
    o.address_text ? h('div', { class: 'small' }, '📍 ', o.address_text) : null,
    o.delivery_zone ? h('div', { class: 'small' }, '🚚 ', zoneLabel(o)) : null,
    h('div', { class: 'oc-sum' }, money(o.total_price)),
  ];
}

const mapBtn = (o) => (o.map_url ? h('button', { class: 'btn btn-outline btn-sm', onclick: () => openLink(o.map_url) }, '🗺 Xaritada') : null);

// ------------------------------------------------------------ ochiq buyurtmalar
async function openView() {
  const { orders } = await get('/api/worker/orders/open');
  return h('div', { class: 'page' },
    h('div', { class: 'title-row' }, h('h2', {}, 'Ochiq buyurtmalar'), h('button', { class: 'icon-btn', onclick: () => nav.refresh() }, '↻')),
    orders.length ? h('div', { class: 'list' }, orders.map((o) => h('div', { class: 'order-card' }, orderInfo(o),
      h('div', { class: 'actions' }, mapBtn(o),
        h('button', {
          class: 'btn btn-primary btn-sm',
          onclick: action(async () => {
            try {
              await post(`/api/worker/orders/${o.id}/claim`);
              toast(`#${o.order_number} sizga biriktirildi`);
            } catch (e) {
              toast(e.message, 'err');
            }
            nav.refresh();
          }),
        }, 'Buyurtmani olish'))))) : empty('Hozircha ochiq buyurtma yo‘q', '✅'));
}

// ------------------------------------------------------------ mening buyurtmalarim
async function mineView() {
  const { orders } = await get('/api/worker/orders');
  const selected = new Set();
  const bar = h('div', { class: 'bulk-bar', hidden: true });
  const updateBar = () => {
    bar.hidden = selected.size === 0;
    const routable = orders.filter((o) => selected.has(o.id));
    const assigned = routable.filter((o) => o.status === 'assigned');
    clear(bar,
      h('span', { class: 'b' }, `${selected.size} ta tanlandi`),
      h('button', { class: 'btn btn-primary btn-sm', onclick: action(() => buildRoute([...selected])) }, '🧭 Marshrutni birlashtirish'),
      assigned.length ? h('button', {
        class: 'btn btn-outline btn-sm',
        onclick: action(async () => {
          await post('/api/worker/on-route', { order_ids: assigned.map((o) => o.id) });
          toast('Mijozlarga “yo‘lga chiqdi” xabari yuborildi');
          nav.refresh();
        }),
      }, `Yo‘lga chiqdim (${assigned.length})`) : null);
  };

  const card = (o) => {
    const canRoute = ['assigned', 'on_route'].includes(o.status);
    const cb = canRoute ? h('input', { type: 'checkbox', class: 'cb', onchange: (e) => { e.target.checked ? selected.add(o.id) : selected.delete(o.id); updateBar(); } }) : null;
    let main = null;
    if (o.status === 'assigned') {
      main = h('button', {
        class: 'btn btn-primary btn-sm',
        onclick: action(async () => {
          await post(`/api/worker/orders/${o.id}/on-route`);
          toast('Mijozga xabar yuborildi');
          nav.refresh();
        }),
      }, '🚚 Yo‘lga chiqdim');
    } else if (o.status === 'on_route') {
      main = h('button', {
        class: 'btn btn-primary btn-sm',
        onclick: action(async () => {
          if (!(await confirmBox(`#${o.order_number} yetkazildimi?`))) return;
          await post(`/api/worker/orders/${o.id}/delivered`);
          toast('Yetkazildi deb belgilandi');
          nav.refresh();
        }),
      }, '✅ Yetkazildi');
    } else if (o.status === 'delivered' && o.payment_status === 'not_collected') {
      main = h('button', {
        class: 'btn btn-money btn-sm',
        onclick: action(async () => {
          if (!(await confirmBox(`Mijozdan ${money(o.total_price)} oldingizmi?`))) return;
          await post(`/api/worker/orders/${o.id}/collected`);
          toast('Pul olindi deb belgilandi');
          nav.refresh();
        }),
      }, `💵 Pulni oldim · ${money(o.total_price)}`);
    }
    return h('div', { class: 'order-card' }, h('div', { class: 'with-cb' }, cb, h('div', { class: 'grow' }, orderInfo(o))),
      h('div', { class: 'actions' }, mapBtn(o), main));
  };

  return h('div', { class: 'page' },
    h('div', { class: 'title-row' }, h('h2', {}, 'Mening buyurtmalarim'), h('button', { class: 'icon-btn', onclick: () => nav.refresh() }, '↻')),
    orders.length ? [h('p', { class: 'muted small' }, 'Bir nechta buyurtmani belgilab, bitta marshrutga birlashtirishingiz mumkin. Har bir buyurtma alohida yopiladi.'),
      h('div', { class: 'list' }, orders.map(card))] : empty('Sizda faol buyurtma yo‘q'),
    h('button', { class: 'btn btn-ghost btn-block', onclick: () => nav.push(historyView) }, 'Yetkazilganlar tarixi'),
    bar);
}

async function buildRoute(ids) {
  let start = null;
  try {
    start = await getCurrentLocation();
  } catch {
    toast('Joylashuvingiz olinmadi: marshrut telefoningizdagi joriy joydan boshlanadi', 'err');
  }
  const r = await post('/api/worker/routes', { order_ids: ids, start: start ? { lat: start.lat, lng: start.lng } : null });
  sheet('Marshrut tayyor', () => h('div', {},
    h('p', { class: 'muted' }, `${r.stops.length} ta manzil · taxminan ${r.distance_km} km (to‘g‘ri chiziq bo‘yicha)`),
    h('ol', { class: 'stops' }, r.stops.map((s) => h('li', {}, `#${s.order_number}`))),
    r.links.map((l) => h('button', { class: 'btn btn-primary btn-block', onclick: () => openLink(l.url) },
      r.links.length > 1 ? `🗺 Google Maps’da ochish (${l.index + 1}/${r.links.length})` : '🗺 Google Maps’da ochish')),
    r.links.length > 1 ? h('p', { class: 'muted small' }, 'Google Maps bitta marshrutda cheklangan manzil qabul qiladi, shuning uchun marshrut qismlarga bo‘lindi. Birinchisini tugatib, keyingisini oching.') : null,
    r.skipped.length ? h('div', { class: 'warn' }, h('b', {}, 'GPS’siz buyurtmalar (marshrutga qo‘shilmadi):'),
      r.skipped.map((s) => h('div', { class: 'small' }, `#${s.order_number}: ${s.address_text || ''}`))) : null));
}

async function historyView() {
  const { orders } = await get('/api/worker/orders' + qs({ scope: 'history' }));
  return h('div', { class: 'page' }, h('h2', {}, 'Tarix'),
    orders.length ? h('div', { class: 'list' }, orders.map((o) => h('div', { class: 'order-card' }, orderInfo(o)))) : empty('Tarix bo‘sh'));
}

// ------------------------------------------------------------ pul hisobi
async function financeView() {
  const f = await get('/api/worker/finance');
  return h('div', { class: 'page' },
    h('h2', {}, 'Mening hisobim'),
    h('div', { class: 'stats' },
      stat('Yetkazilgan', f.delivered_count),
      stat('Mijozlardan olingan', money(f.collected_total)),
      stat('Do‘konga topshirilgan', money(f.handed_over_total)),
      stat('Joriy qarzdorlik', money(f.outstanding_total), 'accent')),
    h('h3', { class: 'sec' }, `Hali topshirilmagan (${f.outstanding_count})`),
    f.outstanding_orders.length ? h('div', { class: 'list' }, f.outstanding_orders.map((o) => h('div', { class: 'row-card' },
      h('div', { class: 'grow' }, h('b', {}, `#${o.order_number}`), h('div', { class: 'muted small' }, `${o.customer_name || ''} · ${dateTime(o.collected_at)}`)),
      h('b', {}, money(o.total_price))))) : empty('Qarzdorlik yo‘q', '👍'),
    h('h3', { class: 'sec' }, 'Topshirish tarixi'),
    f.handovers.length ? h('div', { class: 'list' }, f.handovers.map((x) => h('div', { class: 'row-card' },
      h('div', { class: 'grow' }, h('b', {}, money(x.total_amount)), h('div', { class: 'muted small' }, `${x.order_count} ta buyurtma · ${dateTime(x.created_at)}`)),
      h('span', { class: 'chip st-done' }, 'Qabul qilindi')))) : empty('Hali topshirilmagan'));
}

export const stat = (label, value, cls = '') => h('div', { class: `stat ${cls}` }, h('div', { class: 'stat-v' }, String(value)), h('div', { class: 'stat-l' }, label));
