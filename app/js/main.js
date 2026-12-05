// Kirish nuqtasi: Telegram foydalanuvchisini aniqlash va mos panelni ochish.
import { h, clear, tg, onBack, spinner } from './ui.js';
import { get } from './api.js';
import { mountCustomer } from './customer.js';
import { mountWorker } from './worker.js';
import { mountAdmin } from './admin.js';

const root = document.getElementById('app');
const PANEL_KEY = 'bm_panel';
let currentNav = null;

function setupTelegram() {
  if (!tg) return;
  tg.ready();
  tg.expand();
  try {
    tg.setHeaderColor('#ffffff');
    tg.setBackgroundColor('#f6f8f6');
    tg.disableVerticalSwipes?.();
  } catch { /* eski versiyalar */ }
  onBack(() => currentNav?.back());
}

const PANEL_NAMES = { customer: 'Do‘kon', worker: 'Shogird', admin: 'Admin' };

function mountPanel(name, me) {
  const shell = h('div', { class: `shell panel-${name}` });
  const switcher = me.panels.length > 1
    ? h('div', { class: 'switcher' }, me.panels.map((p) => h('button', {
      class: p === name ? 'on' : '',
      onclick: () => {
        try { localStorage.setItem(PANEL_KEY, p); } catch { /* ixtiyoriy */ }
        mountPanel(p, me);
      },
    }, PANEL_NAMES[p])))
    : null;
  const body = h('div', { class: 'panel-body' });
  clear(root, switcher, shell);
  shell.append(body);
  document.body.classList.toggle('has-switcher', !!switcher);
  if (name === 'admin') currentNav = mountAdmin(body);
  else if (name === 'worker') currentNav = mountWorker(body);
  else currentNav = mountCustomer(body, me);
}

async function start() {
  setupTelegram();
  if (!tg?.initData) {
    clear(root, h('div', { class: 'page center' }, h('img', { src: '../icon-192.png', class: 'logo-lg', alt: '' }),
      h('h1', {}, 'Behzod Market'), h('p', {}, 'Ilovani Telegram orqali oching:'),
      h('a', { class: 'btn btn-primary', href: 'https://t.me/Behzod_Market_bot' }, '@Behzod_Market_bot')));
    return;
  }
  clear(root, spinner());
  try {
    const me = await get('/api/me');
    const asked = new URLSearchParams(location.search).get('panel');
    let saved = null;
    try { saved = localStorage.getItem(PANEL_KEY); } catch { /* ixtiyoriy */ }
    const pick = [asked, saved].find((p) => p && me.panels.includes(p))
      || (me.panels.includes('admin') ? 'admin' : me.panels.includes('worker') ? 'worker' : 'customer');
    mountPanel(pick, me);
  } catch (e) {
    clear(root, h('div', { class: 'page center error-box' }, h('h2', {}, 'Kirib bo‘lmadi'), h('p', {}, e.message),
      h('button', { class: 'btn btn-primary', onclick: start }, 'Qayta urinish')));
  }
}

start();
