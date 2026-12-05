// Supabase REST (PostgREST), RPC va Storage bilan ishlash. Faqat serverda (Worker) ishlatiladi.

export class DbError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** PostgREST filtri qiymatini xavfsiz qilish (vergul, qavs, yulduzcha va h.k. olib tashlanadi). */
export function cleanSearch(q, max = 60) {
  return String(q ?? '')
    .replace(/[,()*"'\\%:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export class Supabase {
  constructor(env) {
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_KEY sozlanmagan');
    this.url = env.SUPABASE_URL.replace(/\/$/, '');
    this.key = env.SUPABASE_SERVICE_KEY;
  }

  headers(extra = {}) {
    const h = { apikey: this.key, 'Content-Type': 'application/json', ...extra };
    // Eski (JWT) service_role kaliti Authorization sarlavhasida ham yuboriladi.
    if (this.key.startsWith('eyJ')) h.Authorization = `Bearer ${this.key}`;
    return h;
  }

  async request(path, { method = 'GET', body, headers = {} } = {}) {
    const res = await fetch(`${this.url}/rest/v1/${path}`, {
      method,
      headers: this.headers(headers),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) throw new DbError(data?.message || res.statusText, data?.code, res.status);
    return data;
  }

  select(table, query = '') {
    return this.request(`${table}?${query}`);
  }

  async selectOne(table, query) {
    const rows = await this.request(`${table}?${query}&limit=1`);
    return rows?.[0] ?? null;
  }

  async insert(table, row) {
    const rows = await this.request(table, { method: 'POST', body: row, headers: { Prefer: 'return=representation' } });
    return Array.isArray(row) ? rows : rows?.[0];
  }

  update(table, filter, patch) {
    return this.request(`${table}?${filter}`, { method: 'PATCH', body: patch, headers: { Prefer: 'return=representation' } });
  }

  rpc(fn, args = {}) {
    return this.request(`rpc/${fn}`, { method: 'POST', body: args });
  }

  async uploadPublic(bucket, path, bytes, contentType) {
    const res = await fetch(`${this.url}/storage/v1/object/${bucket}/${path}`, {
      method: 'POST',
      headers: { ...this.headers({ 'Content-Type': contentType, 'x-upsert': 'false' }), 'cache-control': 'max-age=31536000' },
      body: bytes,
    });
    if (!res.ok) {
      const t = await res.text();
      // Aynan shu rasm (bir xil hash) oldin yuklangan bo‘lsa, mavjud faylni ishlatamiz
      if (!/already exists|Duplicate/i.test(t)) throw new DbError(`Storage: ${t}`, 'STORAGE', res.status);
    }
    return `${this.url}/storage/v1/object/public/${bucket}/${path}`;
  }
}
