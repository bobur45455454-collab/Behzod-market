// UI yordamchilari: xavfsiz DOM yasash, formatlash, ko‘rinishlar steki, xabarlar.
export const tg = window.Telegram?.WebApp;

/** h('div', {class:'x', onclick}, 'matn', child) — matn har doim textContent sifatida qo‘yiladi (XSS yo‘q). */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

export const money = (n) => `${Math.round(Number(n) || 0).toLocaleString('ru-RU').replace(/,/g, ' ')} so‘m`;

export function dateTime(s) {
  if (!s) return '';
  const d = new Date(s);
  const p = (x) => String(x).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const STATUS = {
  new: ['Yangi', 'st-new'],
  confirmed: ['Tasdiqlangan', 'st-confirmed'],
  assigned: ['Shogirdga biriktirilgan', 'st-assigned'],
  on_route: ['Yo‘lda', 'st-route'],
  delivered: ['Yetkazilgan', 'st-done'],
  cancelled: ['Bekor qilingan', 'st-cancel'],
};
export const PAY = {
  not_collected: ['Pul olinmagan', 'st-new'],
  collected: ['Pul olindi', 'st-route'],
  handed_over: ['Do‘konga topshirildi', 'st-done'],
};
export const chip = (map, key) => h('span', { class: `chip ${map[key]?.[1] || ''}` }, map[key]?.[0] || key);

export function safeImg(url, alt = '', cls = 'img') {
  if (typeof url === 'string' && /^https:\/\//.test(url)) return h('img', { src: url, alt, class: cls, loading: 'lazy' });
  return h('div', { class: `${cls} img-empty` }, '🛍');
}

// ------------------------------------------------------------ xabarlar
let toastTimer;
export function toast(text, kind = 'ok') {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast' });
    document.body.append(el);
  }
  el.className = `show ${kind}`;
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = ''), 2800);
  if (kind === 'err') tg?.HapticFeedback?.notificationOccurred('error');
  else tg?.HapticFeedback?.notificationOccurred('success');
}

export function confirmBox(text) {
  return new Promise((resolve) => {
    if (tg?.showConfirm && tg.isVersionAtLeast?.('6.2')) tg.showConfirm(text, (ok) => resolve(ok));
    else resolve(window.confirm(text));
  });
}

export function openLink(url) {
  if (tg?.openLink) tg.openLink(url);
  else window.open(url, '_blank', 'noopener');
}

/** Pastdan chiqadigan oyna. content(close) — DOM qaytaradi. */
export function sheet(title, content) {
  const close = () => {
    wrap.remove();
    document.body.classList.remove('noscroll');
  };
  const wrap = h('div', { class: 'sheet-wrap', onclick: (e) => e.target === wrap && close() },
    h('div', { class: 'sheet' },
      h('div', { class: 'sheet-head' }, h('b', {}, title), h('button', { class: 'icon-btn', onclick: close, 'aria-label': 'Yopish' }, '✕')),
      h('div', { class: 'sheet-body' }, content(close))));
  document.body.append(wrap);
  document.body.classList.add('noscroll');
  return close;
}

export function spinner() {
  return h('div', { class: 'spinner' }, h('span'));
}

export function empty(text, icon = '📭') {
  return h('div', { class: 'empty' }, h('div', { class: 'empty-ico' }, icon), text);
}

/** Tugma bosilganda bir marta ishlashi va xatoni ko‘rsatishi uchun. */
export function action(fn) {
  return async (e) => {
    const btn = e?.currentTarget;
    if (btn?.disabled) return;
    if (btn) btn.disabled = true;
    try {
      await fn(e);
    } catch (err) {
      toast(err.message || 'Xatolik', 'err');
    } finally {
      if (btn) btn.disabled = false;
    }
  };
}

// ------------------------------------------------------------ ko‘rinishlar steki
// Har bir panel o‘z ichida sahifalarni push/back qiladi; Telegram "Orqaga" tugmasi bilan bog‘langan.
export function createNav(root) {
  const stack = [];
  const nav = {
    root,
    push(view) {
      stack.push(view);
      render();
    },
    replace(view) {
      stack[stack.length - 1] = view;
      render();
    },
    reset(view) {
      stack.length = 0;
      stack.push(view);
      render();
    },
    back() {
      if (stack.length > 1) {
        stack.pop();
        render();
      }
    },
    refresh: () => render(),
    get depth() {
      return stack.length;
    },
  };
  async function render() {
    const view = stack[stack.length - 1];
    const bb = tg?.BackButton;
    if (bb) stack.length > 1 ? bb.show() : bb.hide();
    clear(root, spinner());
    try {
      const out = await view(nav);
      if (stack[stack.length - 1] === view) clear(root, out);
    } catch (err) {
      clear(root, h('div', { class: 'error-box' }, h('b', {}, 'Xatolik'), h('p', {}, err.message || ''),
        h('button', { class: 'btn', onclick: () => render() }, 'Qayta urinish')));
    }
    window.scrollTo(0, 0);
  }
  return nav;
}

export function onBack(fn) {
  tg?.BackButton?.onClick(fn);
}

export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input, hint ? h('small', {}, hint) : null);
}

export function debounce(fn, ms = 350) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}
