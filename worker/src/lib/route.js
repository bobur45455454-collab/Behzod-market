// Bir nechta buyurtmani bitta marshrutga birlashtirish va Google Maps havolalarini yasash.
// Algoritm: eng yaqin qo‘shni + 2-opt (to‘g‘ri chiziq masofasi bo‘yicha). Kichik
// miqdordagi nuqtalar (bir shogirdning buyurtmalari) uchun tez va yetarlicha yaxshi.

const R = 6371; // km

export function haversineKm(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function pathLength(start, pts) {
  let d = 0;
  let prev = start;
  for (const p of pts) {
    if (prev) d += haversineKm(prev, p);
    prev = p;
  }
  return d;
}

function nearestNeighbor(start, pts) {
  const left = pts.slice();
  const out = [];
  let cur = start;
  if (!cur) {
    out.push(left.shift());
    cur = out[0];
  }
  while (left.length) {
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < left.length; i++) {
      const d = haversineKm(cur, left[i]);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    cur = left.splice(bi, 1)[0];
    out.push(cur);
  }
  return out;
}

// Ochiq yo‘l uchun 2-opt (boshlanish nuqtasi qo‘zg‘almaydi, oxiri erkin)
function twoOpt(start, pts) {
  let best = pts.slice();
  let bestLen = pathLength(start, best);
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 200) {
    improved = false;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const cand = best.slice(0, i).concat(best.slice(i, k + 1).reverse(), best.slice(k + 1));
        const len = pathLength(start, cand);
        if (len + 1e-9 < bestLen) {
          best = cand;
          bestLen = len;
          improved = true;
        }
      }
    }
  }
  return best;
}

/**
 * @param {{id:any, lat:number, lng:number}[]} points
 * @param {{lat:number, lng:number}|null} start  shogirdning joriy joylashuvi
 */
export function optimizeRoute(points, start = null) {
  if (points.length <= 1) return { ordered: points.slice(), distanceKm: pathLength(start, points) };
  let best = null;
  // Boshlanish nuqtasi bo‘lmasa, har bir nuqtadan boshlab ko‘rib eng qisqasini tanlaymiz
  const starts = start ? [null] : points.map((_, i) => i);
  for (const si of starts) {
    const pts = si === null ? points : [points[si], ...points.filter((_, i) => i !== si)];
    let ordered = nearestNeighbor(start, pts);
    if (!start) ordered = [ordered[0], ...twoOpt(ordered[0], ordered.slice(1))];
    else ordered = twoOpt(start, ordered);
    const len = pathLength(start, ordered);
    if (!best || len < best.distanceKm) best = { ordered, distanceKm: len };
  }
  return best;
}

const fmt = (p) => `${Number(p.lat).toFixed(6)},${Number(p.lng).toFixed(6)}`;

/**
 * Google Maps havolalari. Bitta havolada ko‘pi bilan `maxStops` ta to‘xtash
 * (oraliq nuqtalar + manzil). Google Maps URL’da oraliq nuqtalar soni cheklangan
 * (9 ta), shuning uchun ko‘p buyurtma bir nechta havolaga bo‘linadi; keyingi
 * havola oldingisining oxirgi nuqtasidan boshlanadi.
 * Boshlanish nuqtasi berilmasa, Google Maps telefonning joriy joylashuvidan boshlaydi.
 */
export function buildMapsLinks(ordered, start = null, maxStops = 10) {
  const stops = Math.max(1, Math.min(10, maxStops));
  const links = [];
  let origin = start;
  for (let i = 0; i < ordered.length; i += stops) {
    const chunk = ordered.slice(i, i + stops);
    const dest = chunk[chunk.length - 1];
    const waypoints = chunk.slice(0, -1);
    const qs = new URLSearchParams({ api: '1', destination: fmt(dest), travelmode: 'driving' });
    if (origin) qs.set('origin', fmt(origin));
    if (waypoints.length) qs.set('waypoints', waypoints.map(fmt).join('|'));
    links.push({ index: links.length, url: `https://www.google.com/maps/dir/?${qs.toString()}`, order_ids: chunk.map((p) => p.id) });
    origin = dest;
  }
  return links;
}
