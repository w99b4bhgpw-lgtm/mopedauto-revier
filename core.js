// Reine Rechenlogik ohne Browser: Geometrie, Routenverfolgung, Eroberungsregeln.
export const HEX_RES = 10;            // Sechsecke mit rund 130 m Durchmesser
const R = 6371008.8, rad = Math.PI / 180;

/** Abstand zweier Punkte [lng, lat] in Metern. */
export function dist(a, b) {
  const dLat = (b[1] - a[1]) * rad, dLng = (b[0] - a[0]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Fahrtrichtung von a nach b in Grad (0 = Norden). */
export function bearing(a, b) {
  const dl = (b[0] - a[0]) * rad, y = Math.sin(dl) * Math.cos(b[1] * rad);
  const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) - Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos(dl);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Valhalla liefert Linien als "polyline6". Ergebnis: [[lng, lat], ...] */
export function decodePolyline6(str) {
  const out = []; let i = 0, lat = 0, lng = 0;
  const next = () => {
    let shift = 0, res = 0, b;
    do { b = str.charCodeAt(i++) - 63; res |= (b & 31) << shift; shift += 5; } while (b >= 32);
    return res & 1 ? ~(res >> 1) : res >> 1;
  };
  while (i < str.length) { lat += next(); lng += next(); out.push([lng / 1e6, lat / 1e6]); }
  return out;
}

/** Zurückgelegte Meter an jedem Punkt der Linie. */
export function cumulative(line) {
  const c = [0];
  for (let i = 1; i < line.length; i++) c.push(c[i - 1] + dist(line[i - 1], line[i]));
  return c;
}

/** Punkt und Richtung nach m Metern auf der Linie. */
export function pointAt(line, cum, m) {
  let i = 1;
  while (i < cum.length - 1 && cum[i] < m) i++;
  const len = cum[i] - cum[i - 1];
  const t = len ? Math.max(0, Math.min(1, (m - cum[i - 1]) / len)) : 0;
  return { p: lerp(line[i - 1], line[i], t), bearing: bearing(line[i - 1], line[i]) };
}

function nearest(line, cum, p, from, to) {
  const kx = Math.cos(p[1] * rad) * rad * R, ky = rad * R;
  let best = { off: Infinity, along: 0, seg: 0, p: line[0] };
  for (let i = from; i < to; i++) {
    const ax = (line[i][0] - p[0]) * kx, ay = (line[i][1] - p[1]) * ky;
    const dx = (line[i + 1][0] - line[i][0]) * kx, dy = (line[i + 1][1] - line[i][1]) * ky;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off) best = { off, along: cum[i] + t * (cum[i + 1] - cum[i]), seg: i, p: lerp(line[i], line[i + 1], t) };
  }
  return best;
}

/** Position auf der Route. Sucht erst in Fahrtnähe, damit Schleifen nicht zum Springen führen. */
export function locate(line, cum, p, seg = 0) {
  const last = line.length - 1;
  let to = seg; while (to < last && cum[to] < cum[seg] + 600) to++;
  const near = nearest(line, cum, p, Math.max(0, seg - 3), Math.max(to, Math.min(last, seg + 1)));
  return near.off <= 40 ? near : nearest(line, cum, p, 0, last);
}

/** Zählt diese Messung? Zu ungenau, zu Fuß oder zu schnell (Zug, Autobahn) zählt nicht. */
export const counts = (acc, kmh) => acc <= 40 && kmh >= 7 && kmh <= 65;

/** Lücke zwischen zwei Messungen nur füllen, wenn sie klein und plausibel ist. */
export function bridgeable(a, b) {
  const d = dist(a.p, b.p), s = (b.t - a.t) / 1000;
  return d <= 400 && s > 0 && d / s * 3.6 <= 90;
}

/** Alle Sechsecke zwischen a und b. */
export function cellsBetween(h3, a, b) {
  const n = Math.max(1, Math.ceil(dist(a, b) / 15)), out = new Set();
  for (let i = 0; i <= n; i++) { const q = lerp(a, b, i / n); out.add(h3.latLngToCell(q[1], q[0], HEX_RES)); }
  return out;
}

const de = (n, d) => n.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmtDist = m => m < 950 ? `${Math.max(0, Math.round(m / (m < 100 ? 10 : 50)) * (m < 100 ? 10 : 50))} m` : `${de(m / 1000, m < 9950 ? 1 : 0)} km`;
export const fmtArea = k => de(k, k < 10 ? 2 : k < 100 ? 1 : 0);
export const fmtKm = k => de(k, k < 100 ? 1 : 0);
export function fmtDur(s) {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

/** Vergleichsflächen in km². */
export const PLACES = [['die Vatikanstadt', .49], ['Monaco', 2.1], ['Gibraltar', 6.8], ['San Marino', 61], ['Sylt', 99],
  ['Liechtenstein', 160], ['München', 311], ['Berlin', 891], ['das Saarland', 2570], ['Mallorca', 3640], ['Schleswig-Holstein', 15800], ['Bayern', 70550]];
export function milestone(km2) {
  const i = PLACES.findIndex(p => p[1] > km2);
  if (i < 0) return { beaten: PLACES.at(-1), next: null, part: 1 };
  return { beaten: PLACES[i - 1] || null, next: PLACES[i], part: km2 / PLACES[i][1] };
}

/** Wertet trace_attributes aus: Kilometer auf Wegen, die für ein Mopedauto heikel sind. */
export function auditEdges(edges) {
  const r = { motorway: 0, narrow: 0, track: 0 };
  for (const e of edges) {
    if (e.road_class === 'motorway') r.motorway += e.length;
    else if (['cycleway', 'path', 'footway', 'mountain_bike', 'pedestrian', 'bridleway', 'sidewalk'].includes(e.use)) r.narrow += e.length;
    else if (e.use === 'track') r.track += e.length;
  }
  return r;
}
