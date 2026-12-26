import * as C from './core.js';
const { maplibregl, h3 } = window;
const $ = id => document.getElementById(id);

/* ---------- Dienste (frei, ohne Schlüssel) ---------- */
const ROUTER = 'https://valhalla1.openstreetmap.de';
const GEOCODER = 'https://photon.komoot.io';
const GEOCODER2 = 'https://nominatim.openstreetmap.org';   // Ersatz, laut Regeln nur auf Knopfdruck, nie beim Tippen
const STYLE = matchMedia('(prefers-color-scheme:dark)').matches
  ? 'https://tiles.openfreemap.org/styles/dark' : 'https://tiles.openfreemap.org/styles/bright';
const EMPTY_STYLE = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#dfe3e6' } }] };
const COLORS = [['Koralle', '#ff5a36'], ['Gelb', '#ffc400'], ['Mint', '#19c99a'], ['Himmelblau', '#35aaf5'], ['Pink', '#ff6fae'], ['Flieder', '#a990ff']];

/* ---------- Speicher ---------- */
const KEY = 'revier.v1';
const blank = { cells: '', km: 0, trips: [], color: COLORS[0][1], vmax: 45, voice: true, recent: [], last: null, open: null };
let S;
try { S = { ...blank, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { S = { ...blank }; }
const mine = new Set(S.cells ? S.cells.split(',') : []);
let saveTimer = 0;
function save() {
  clearTimeout(saveTimer); saveTimer = 0;
  S.cells = [...mine].join(',');
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch { toast('Speichern hat nicht geklappt. Bitte sichere dein Revier als Datei.'); }
}
const saveSoon = () => { saveTimer ||= setTimeout(save, 4000); };
// Fahrt, die beim letzten Mal abrupt endete (App geschlossen), noch eintragen
if (S.open) { closeTrip(S.open); S.open = null; save(); }
function closeTrip(t) { if (t.km >= .1) S.trips = [{ t: t.t, km: t.km, n: t.n, s: t.s }, ...S.trips].slice(0, 200); }

/* ---------- Kleinkram ---------- */
let toastTimer;
function toast(msg, ms = 4500) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms); }
function el(tag, text, cls) { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; }
// Für ältere iPhones ohne AbortSignal.any
AbortSignal.any ??= sigs => { const c = new AbortController(); for (const s of sigs) s.aborted ? c.abort(s.reason) : s.addEventListener('abort', () => c.abort(s.reason), { once: true }); return c.signal; };
async function getJSON(url, opt = {}) {
  const go = () => fetch(url, { signal: AbortSignal.timeout(15000), ...opt });
  // Kurze Funklöcher: einmal neu versuchen
  const r = await go().catch(async e => { if (e.name !== 'TypeError') throw e; await new Promise(ok => setTimeout(ok, 700)); return go(); });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(j?.error || r.status), { code: j?.error_code, status: r.status });
  return j;
}
function speak(text) {
  if (!S.voice || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = 'de-DE';
  const v = speechSynthesis.getVoices().find(v => v.lang.startsWith('de')); if (v) u.voice = v;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

/* ---------- Karte ---------- */
const map = new maplibregl.Map({ container: 'map', style: STYLE, center: S.last || [10.3, 51.1], zoom: S.last ? 14 : 5.2, attributionControl: { compact: true }, maxPitch: 65 });
let fallback = false;
map.on('error', e => {
  if (!map.isStyleLoaded() && !fallback && !map.getLayer('mine-fill')) {
    fallback = true; map.setStyle(EMPTY_STYLE); toast('Karte nicht erreichbar. Prüfe deine Internetverbindung.');
  }
  console.warn(e.error?.message || e);
});
addEventListener('online', () => { if (fallback) { fallback = false; map.setStyle(STYLE); } });

const FC = f => ({ type: 'FeatureCollection', features: f });
const feat = (type, coordinates) => ({ type: 'Feature', properties: {}, geometry: { type, coordinates } });
let baseGeo = FC([]), freshCells = new Set(), route = null, alts = [];
function mergeTerritory() {
  baseGeo = FC(mine.size ? [feat('MultiPolygon', h3.cellsToMultiPolygon([...mine], true))] : []);
  map.getSource('mine')?.setData(baseGeo);
  if (!trip?.demo) { freshCells.clear(); drawFresh(); }
}
const freshGeo = () => FC([...freshCells].map(c => feat('Polygon', [h3.cellToBoundary(c, true)])));
function drawFresh() { map.getSource('fresh')?.setData(freshGeo()); }
function drawRoutes() {
  map.getSource('alt')?.setData(FC(alts.filter(r => r !== route).map(r => feat('LineString', r.line))));
  map.getSource('route')?.setData(FC(route ? [feat('LineString', route.line)] : []));
}
map.on('styleimagemissing', e => { if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) }); });
map.on('style.load', () => {
  // Ortsnamen auf Deutsch statt auf Englisch
  for (const l of map.getStyle().layers) if (JSON.stringify(l.layout?.['text-field'] || '').includes('name'))
    map.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:de'], ['get', 'name:latin'], ['get', 'name']]);
  const before = map.getStyle().layers.find(l => l.type === 'symbol')?.id;
  map.addSource('mine', { type: 'geojson', data: baseGeo });
  map.addSource('fresh', { type: 'geojson', data: freshGeo() });
  for (const s of ['alt', 'route']) map.addSource(s, { type: 'geojson', data: FC([]) });
  const col = S.color, round = { 'line-cap': 'round', 'line-join': 'round' };
  map.addLayer({ id: 'mine-fill', type: 'fill', source: 'mine', paint: { 'fill-color': col, 'fill-opacity': .38 } }, before);
  map.addLayer({ id: 'mine-line', type: 'line', source: 'mine', layout: round, paint: { 'line-color': col, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 2.5, 14, 3] } }, before);
  map.addLayer({ id: 'fresh-fill', type: 'fill', source: 'fresh', paint: { 'fill-color': col, 'fill-opacity': .55 } }, before);
  const w = k => ['interpolate', ['linear'], ['zoom'], 8, 3 * k, 13, 6 * k, 17, 15 * k];
  map.addLayer({ id: 'alt', type: 'line', source: 'alt', layout: round, paint: { 'line-color': '#7c8790', 'line-width': w(.8) } }, before);
  map.addLayer({ id: 'route-case', type: 'line', source: 'route', layout: round, paint: { 'line-color': '#ffffff', 'line-width': w(1.5) } }, before);
  map.addLayer({ id: 'route', type: 'line', source: 'route', layout: round, paint: { 'line-color': '#1f3ae0', 'line-width': w(1) } }, before);
  drawRoutes();
});

const carEl = el('div', null, 'car');
carEl.innerHTML = '<svg viewBox="0 0 34 46"><rect x="1" y="7" width="5" height="9" rx="2" fill="#14181c"/><rect x="28" y="7" width="5" height="9" rx="2" fill="#14181c"/><rect x="1" y="31" width="5" height="9" rx="2" fill="#14181c"/><rect x="28" y="31" width="5" height="9" rx="2" fill="#14181c"/><rect x="3.5" y="1.5" width="27" height="43" rx="8" fill="var(--mine)" stroke="#fff" stroke-width="2.5"/><path d="M8 16q9-5 18 0l-2 5H10z" fill="#14181c"/><path d="M10 37h14l1.5 3h-17z" fill="#14181c"/><circle cx="9.500" cy="6.500" r="2" fill="#fff"/><circle cx="24.500" cy="6.500" r="2" fill="#fff"/></svg>';
const car = new maplibregl.Marker({ element: carEl, rotationAlignment: 'map', pitchAlignment: 'map' });
const pin = new maplibregl.Marker({ color: '#1f3ae0' });
const setPanelVar = () => document.documentElement.style.setProperty('--panel', $('panel').offsetHeight + 'px');
new ResizeObserver(setPanelVar).observe($('panel'));
const wide = () => innerWidth >= 760;
const pad = () => wide() ? { top: 60, left: 440, right: 60, bottom: 40 } : { top: document.body.dataset.view === 'revier' ? 30 : 90, left: 40, right: 40, bottom: Math.min(innerHeight * .6, $('panel').offsetHeight + 20) };

/* ---------- Ansichten ---------- */
function setMode(m) { document.body.dataset.mode = m; $('speed').hidden = m !== 'drive'; $('turn').hidden = !(m === 'drive' && route); }
function setView(v) {
  document.body.dataset.view = v; $('pRevier').scrollTop = 0;
  document.querySelectorAll('#tabs button').forEach(b => b.dataset.view === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  if (v === 'revier') {
    renderRevier(); follow = false;
    if (mine.size) requestAnimationFrame(() => {
      const b = new maplibregl.LngLatBounds();
      for (const c of mine) { const [la, ln] = h3.cellToLatLng(c); b.extend([ln, la]); }
      map.fitBounds(b, { padding: pad(), maxZoom: 14, pitch: 0, bearing: 0 });
    });
  } else if (trip) { follow = true; camera(); }
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => setView(b.dataset.view));

let areaCache = { n: -1, v: 0 };
function area() {
  if (areaCache.n !== mine.size) areaCache = { n: mine.size, v: [...mine].reduce((s, c) => s + h3.cellArea(c, 'km2'), 0) };
  return areaCache.v;
}
function renderRevier() {
  const a = area(), m = C.milestone(a);
  $('area').textContent = C.fmtArea(a);
  $('versus').textContent = !mine.size ? 'Noch gehört dir nichts. Fahr los!' : m.beaten ? `gehören dir. Das ist mehr als ${m.beaten[0]}.` : 'gehören dir.';
  $('bar').firstElementChild.style.width = Math.max(mine.size ? 2 : 0, m.part * 100) + '%';
  $('nextGoal').textContent = m.next ? `Nächstes Ziel: ${m.next[0]} (${m.next[1].toLocaleString('de-DE')} km²)` : 'Du hast alle Ziele geschafft.';
  $('sCells').textContent = mine.size.toLocaleString('de-DE');
  $('sKm').textContent = C.fmtKm(S.km) + ' km';
  $('sSoccer').textContent = Math.round(a / .00714).toLocaleString('de-DE');
  $('trips').replaceChildren(...(S.trips.length ? S.trips.slice(0, 30).map(t => {
    const li = el('li'); li.append(el('b', new Date(t.t).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' })),
      el('span', `${C.fmtKm(t.km)} km, ${t.n} ${t.n === 1 ? 'neues Feld' : 'neue Felder'}`)); return li;
  }) : [el('li', 'Deine Fahrten erscheinen hier.')]));
}
function applyColor() {
  document.documentElement.style.setProperty('--mine', S.color);
  for (const [l, p] of [['mine-fill', 'fill-color'], ['mine-line', 'line-color'], ['fresh-fill', 'fill-color']]) if (map.getLayer(l)) map.setPaintProperty(l, p, S.color);
  $('colors').childNodes.forEach(b => b.setAttribute('aria-checked', b.dataset.c === S.color));
}
$('colors').append(...COLORS.map(([name, c]) => {
  const b = el('button'); b.dataset.c = c; b.style.setProperty('--c', c); b.setAttribute('role', 'radio'); b.setAttribute('aria-label', name);
  b.innerHTML = '<svg viewBox="0 0 24 24"><path d="m5 12.500 4.500 4.500L19 7.500"/></svg>'; b.onclick = () => { S.color = c; applyColor(); save(); }; return b;
}));
const showVmax = () => document.querySelectorAll('#vmax button').forEach(b => b.setAttribute('aria-checked', +b.dataset.v === S.vmax));
document.querySelectorAll('#vmax button').forEach(b => b.onclick = () => { S.vmax = +b.dataset.v; showVmax(); save(); });

/* ---------- Sicherung ---------- */
$('export').onclick = () => {
  save();
  const a = el('a'), d = new Date(), p = n => String(n).padStart(2, '0');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'revier', cells: S.cells, km: S.km, trips: S.trips })], { type: 'application/json' }));
  a.download = `revier-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
$('import').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    const cells = String(j.cells).split(',').filter(c => h3.isValidCell(c) && h3.getResolution(c) === C.HEX_RES);
    if (j.app !== 'revier' || !cells.length) throw 0;
    const before = mine.size; cells.forEach(c => mine.add(c));
    const seen = new Set(S.trips.map(t => t.t));
    const trips = (Array.isArray(j.trips) ? j.trips : []).filter(t => t && [t.t, t.km, t.n].every(Number.isFinite) && !seen.has(t.t));
    S.trips = [...S.trips, ...trips].sort((a, b) => b.t - a.t).slice(0, 200);
    S.km = Math.max(S.km, Number(j.km) || 0);
    save(); mergeTerritory(); renderRevier(); toast(`${mine.size - before} Felder dazugekommen.`);
  } catch { toast('Diese Datei ist keine Revier-Sicherung.'); }
};

/* ---------- Standort ---------- */
let here = null, watch = null, lock = null, follow = true;
const GEO_ERR = { 1: 'Standort ist gesperrt. Erlaube ihn in den Einstellungen deines Browsers.', 2: 'Kein GPS-Empfang.', 3: 'GPS braucht zu lange. Geh ins Freie und versuch es nochmal.' };
const fromGeo = g => ({ p: [g.coords.longitude, g.coords.latitude], acc: g.coords.accuracy, ms: g.coords.speed, hd: g.coords.heading, t: g.timestamp });
function getHere() {
  return new Promise((ok, no) => {
    if (!isSecureContext || !navigator.geolocation) return no(new Error('Der Standort geht nur über eine https-Adresse.'));
    navigator.geolocation.getCurrentPosition(g => { here = fromGeo(g); S.last = here.p; if (!trip) car.setLngLat(here.p).addTo(map); ok(here); },
      e => no(new Error(GEO_ERR[e.code] || 'Standort nicht verfügbar.')), { enableHighAccuracy: true, timeout: 15000, maximumAge: 15000 });
  });
}
$('center').onclick = async () => {
  if (trip) { if (document.body.dataset.view !== 'navi') return setView('navi'); follow = true; return camera(); }
  try { await getHere(); map.easeTo({ center: here.p, zoom: 15, pitch: 0, bearing: 0 }); } catch (e) { toast(e.message); }
};
async function wake() { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* z. B. Energiesparmodus */ } }
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); else if (trip) wake(); });
addEventListener('pagehide', save);

/* ---------- Suche ---------- */
let qTimer, qCtl, dest = null;
const labelOf = p => ({ name: p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || 'Ziel',
  sub: [p.name && p.street ? [p.street, p.housenumber].filter(Boolean).join(' ') : '', [p.postcode, p.city].filter(Boolean).join(' '), p.country !== 'Deutschland' ? p.country : ''].filter(Boolean).join(', ') });
function showResults(list, note) {
  const ref = here?.p || S.last;
  $('results').replaceChildren(...list.map(r => {
    const li = el('li'), b = el('button'); b.type = 'button'; b.append(el('b', r.name), el('small', r.sub)); if (ref) b.append(el('em', C.fmtDist(C.dist(ref, r.p))));
    b.onclick = () => choose(r); li.append(b); return li;
  }), ...(note ? [el('li', note, 'note')] : []));
  $('results').hidden = !list.length && !note;
}
async function searchBackup(q, ctl) {
  const ref = here?.p || S.last, u = new URLSearchParams({ q, format: 'jsonv2', addressdetails: 1, limit: 6, 'accept-language': 'de' });
  if (ref) u.set('viewbox', [ref[0] - .6, ref[1] + .4, ref[0] + .6, ref[1] - .4].map(n => n.toFixed(2)).join(','));
  const j = await getJSON(`${GEOCODER2}/search?${u}`, { signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(12000)]) });
  return j.map(r => { const a = r.address || {}; return { p: [+r.lon, +r.lat], ...labelOf({ name: r.name, street: a.road, housenumber: a.house_number, postcode: a.postcode, city: a.city || a.town || a.village || a.municipality, country: a.country }) }; });
}
let photonDown = 0;
async function search(submitted = false) {
  const q = $('q').value.trim(); qCtl?.abort();
  if (q.length < 3) return showResults(q ? [] : S.recent);
  const ctl = qCtl = new AbortController();
  const ref = here?.p || S.last, u = new URLSearchParams({ q, lang: 'de', limit: 6 });
  if (ref) { u.set('lat', ref[1].toFixed(3)); u.set('lon', ref[0].toFixed(3)); }
  try {
    let list;
    try {
      if (Date.now() < photonDown) throw new Error('Photon macht Pause');
      const j = await getJSON(`${GEOCODER}/api/?${u}`, { signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(6000)]) });
      list = j.features.map(f => ({ ...labelOf(f.properties), p: f.geometry.coordinates }));
    } catch (e) {
      if (ctl.signal.aborted) return;
      photonDown = Math.max(photonDown, Date.now() + 60000);
      if (!submitted) return showResults([], navigator.onLine ? 'Drück auf der Tastatur auf Suchen.' : 'Du bist offline. Die Suche braucht Internet.');
      list = await searchBackup(q, ctl);
    }
    if (ctl !== qCtl) return;
    showResults(list, list.length ? '' : 'Nichts gefunden. Probier Straße und Ort.'); return list;
  } catch (e) { if (!ctl.signal.aborted) showResults([], 'Die Suche ist gerade nicht erreichbar.'); }
}
$('q').oninput = () => { $('clear').hidden = !$('q').value; clearTimeout(qTimer); qTimer = setTimeout(() => search(), 350); };
$('q').onfocus = () => { if (!$('q').value) showResults(S.recent); };
$('search').onsubmit = async e => { e.preventDefault(); clearTimeout(qTimer); const l = await search(true); if (l?.length === 1) choose(l[0]); };
$('clear').onclick = () => { $('q').value = ''; $('clear').hidden = true; showResults(S.recent); $('q').focus(); };
map.on('click', () => { $('results').hidden = true; $('q').blur(); });

// Lange drücken (Handy) oder Rechtsklick setzt ein Ziel
function dropPin(ll) { if (!trip && document.body.dataset.view === 'navi') choose({ name: 'Punkt auf der Karte', sub: '', p: [ll.lng, ll.lat] }, false); }
let press;
map.on('touchstart', e => { clearTimeout(press); if (e.points.length === 1) press = setTimeout(() => dropPin(e.lngLat), 600); });
for (const ev of ['touchend', 'touchcancel', 'touchmove', 'movestart']) map.on(ev, () => clearTimeout(press));
map.on('contextmenu', e => dropPin(e.lngLat));

/* ---------- Route ---------- */
let routeJob = 0;
const costing = () => ({ costing: 'motor_scooter', costing_options: { motor_scooter: { top_speed: S.vmax, use_tracks: 0, use_primary: .5, use_ferry: .3 } } });
async function fetchRoutes(from, to, heading, alternates = 2) {
  const start = { lon: from[0], lat: from[1] };
  if (heading != null) Object.assign(start, { heading: Math.round(heading) % 360, heading_tolerance: 60 });
  const body = { locations: [start, { lon: to[0], lat: to[1] }], ...costing(), language: 'de-DE', units: 'kilometers', alternates };
  const j = await getJSON(`${ROUTER}/route?json=${encodeURIComponent(JSON.stringify(body))}`);
  return [j.trip, ...(j.alternates || []).map(a => a.trip)].map(t => {
    const leg = t.legs[0], line = C.decodePolyline6(leg.shape), cum = C.cumulative(line);
    return { line, cum, shape: leg.shape, len: cum.at(-1), time: t.summary.time, steps: leg.maneuvers.map(m => ({ ...m, at: cum[m.begin_shape_index] })) };
  });
}
function routeError(e) {
  if (e.code === 442) return 'Dorthin führt kein Weg ohne Autobahn oder Kraftfahrstraße.';
  if (e.code === 171) return 'In der Nähe ist keine Straße, die du fahren darfst.';
  if (e.code === 154) return 'Das Ziel ist zu weit weg.';
  return 'Die Route konnte nicht berechnet werden. Prüfe dein Internet und versuch es nochmal.';
}
async function choose(d, remember = true) {
  dest = d; const job = ++routeJob;
  $('q').blur(); $('results').hidden = true; $('q').value = d.name; $('clear').hidden = false;
  if (remember) { S.recent = [d, ...S.recent.filter(r => r.name !== d.name || r.sub !== d.sub)].slice(0, 6); save(); }
  route = null; alts = []; drawRoutes(); pin.setLngLat(d.p).addTo(map);
  $('destName').textContent = d.name; $('audit').textContent = ''; $('start').disabled = $('demo').disabled = true;
  $('routes').replaceChildren(el('p', 'Route wird gesucht …')); setMode('route');
  map.easeTo({ center: d.p, zoom: Math.max(map.getZoom(), 12), pitch: 0, bearing: 0 });
  try {
    await getHere(); if (job !== routeJob) return;
    const r = await fetchRoutes(here.p, d.p); if (job !== routeJob) return;
    alts = r; pick(r[0]);
  } catch (e) {
    if (job !== routeJob) return;
    const again = el('button', 'Nochmal versuchen', 'second'); again.onclick = () => choose(d, false);
    $('routes').replaceChildren(el('p', e.code || e.status || e.name !== 'Error' ? routeError(e) : e.message), again);
  }
}
function pick(r) {
  route = r; drawRoutes(); $('start').disabled = $('demo').disabled = false;
  $('routes').replaceChildren(...alts.map(a => {
    const b = el('button'); b.setAttribute('aria-pressed', a === r); b.append(el('b', C.fmtDur(a.time)), el('span', C.fmtDist(a.len))); b.onclick = () => pick(a); return b;
  }));
  const b = new maplibregl.LngLatBounds(); r.line.forEach(p => b.extend(p));
  requestAnimationFrame(() => map.fitBounds(b, { padding: pad(), maxZoom: 16 }));
  audit(r);
}
// Zweite Kontrolle: welche Wegarten stecken wirklich in der Route?
async function audit(r) {
  const show = (t, warn) => { if (route === r) { $('audit').textContent = t; $('audit').className = warn ? 'warn' : ''; } };
  if (!r.audit) {
    show('Straßen werden geprüft …');
    try {
      const j = await getJSON(`${ROUTER}/trace_attributes`, { method: 'POST', body: JSON.stringify({ encoded_polyline: r.shape, shape_match: 'edge_walk', ...costing(),
        filters: { action: 'include', attributes: ['edge.use', 'edge.road_class', 'edge.length'] } }) });
      r.audit = C.auditEdges(j.edges);
    } catch { return show('Ohne Autobahn geplant. Achte trotzdem auf die Schilder.'); }
  }
  const a = r.audit, bad = [];
  if (a.motorway) bad.push(`${C.fmtDist(a.motorway * 1000)} Autobahn`);
  if (a.narrow) bad.push(`${C.fmtDist(a.narrow * 1000)} Rad- oder Fußweg`);
  if (a.track) bad.push(`${C.fmtDist(a.track * 1000)} Feldweg`);
  bad.length ? show(`Achtung: ${bad.join(', ')} auf der Strecke. Prüf vor Ort, ob du dort fahren darfst.`, true)
    : show('Keine Autobahn, kein Radweg, kein Feldweg laut Karte.');
}
function clearRoute() { routeJob++; route = null; alts = []; dest = null; pin.remove(); drawRoutes(); $('q').value = ''; $('clear').hidden = true; }
$('cancel').onclick = () => { clearRoute(); setMode('idle'); };

/* ---------- Abbiegepfeile ---------- */
const ANGLE = { 9: 45, 10: 90, 11: 135, 12: 180, 13: -180, 14: -135, 15: -90, 16: -45, 18: 45, 19: -45, 20: 45, 21: -45, 23: 25, 24: -25, 37: 25, 38: -25 };
function arrow(m) {
  const box = s => `<svg viewBox="0 0 64 64">${s}</svg>`;
  if ([4, 5, 6].includes(m.type)) return box('<path d="M20 56V10M20 12h26l-6 9 6 9H20"/>');
  if (m.type === 26 || m.type === 27) return box(`<circle cx="32" cy="32" r="17"/><path d="M32 62V50"/>${m.roundabout_exit_count ? `<text x="32" y="38" text-anchor="middle">${+m.roundabout_exit_count}</text>` : ''}`);
  const a = ANGLE[m.type] ?? 0;
  if (Math.abs(a) === 180) return box(`<g${a > 0 ? '' : ' transform="translate(64) scale(-1 1)"'}><path d="M20 56V24a12 12 0 0 1 24 0v22M35 38l9 9 9-9"/></g>`);
  const t = a * Math.PI / 180, x = 32 + 24 * Math.sin(t), y = 34 - 24 * Math.cos(t);
  const h = s => `${(x - 13 * Math.sin(t + s)).toFixed(1)} ${(y + 13 * Math.cos(t + s)).toFixed(1)}`;
  return box(`<path d="M32 60V34L${x.toFixed(1)} ${y.toFixed(1)}M${h(.7)}L${x.toFixed(1)} ${y.toFixed(1)}L${h(-.7)}"/>`);
}

/* ---------- Fahrt ---------- */
let trip = null, nav = null, prev = null, heading = 0, demoTimer = null;
const newNav = () => ({ seg: 0, said: new Set(), off: 0, last: performance.now() });
function begin(demo) {
  // Muss direkt im Tippen passieren, sonst bleibt die Stimme auf dem iPhone stumm.
  speak(route ? `Los geht's. ${route.steps[0].instruction}` : 'Gute Fahrt!');
  trip = { t: Date.now(), km: 0, n: 0, s: 0, demo }; nav = route ? newNav() : null; prev = null; follow = true;
  freshCells.clear(); drawFresh();
  alts = route ? [route] : []; drawRoutes(); $('fresh').textContent = '0';
  $('etaBox').hidden = $('restBox').hidden = !route; if (route) { $('arrow').innerHTML = arrow(route.steps[0]); $('turnDist').textContent = 'Zur Route'; $('turnText').textContent = route.steps[0].instruction; $('eta').textContent = '–'; $('rest').textContent = C.fmtDist(route.len); }
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  setMode('drive'); wake(); navigator.storage?.persist?.();
  if (demo) {
    let m = 0; const r = route, step = S.vmax / 3.6;
    toast('Probefahrt im Zeitraffer. Sie zählt nicht für dein Revier.');
    const tick = () => { const q = C.pointAt(r.line, r.cum, m); onFix({ p: q.p, acc: 5, ms: step, hd: q.bearing, t: Date.now() }, true); if (m >= r.len) return; m = Math.min(r.len, m + step * Math.max(2, Math.min(8, r.len / 1500))); };
    tick(); demoTimer = setInterval(tick, 1000);
  } else {
    if (!isSecureContext || !navigator.geolocation) { end(); return toast('Der Standort geht nur über eine https-Adresse.'); }
    watch = navigator.geolocation.watchPosition(g => onFix(fromGeo(g)), e => { toast(GEO_ERR[e.code] || 'Standort nicht verfügbar.'); if (e.code === 1) end(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  }
}
$('go').onclick = () => begin(false); $('start').onclick = () => begin(false); $('demo').onclick = () => begin(true);
$('stop').onclick = () => end();
function end() {
  if (!trip) return;
  if (watch != null) navigator.geolocation.clearWatch(watch);
  watch = null; clearInterval(demoTimer); lock?.release?.().catch(() => {}); lock = null; window.speechSynthesis?.cancel();
  const t = trip; trip = null; nav = null; S.open = null;
  if (!t.demo) { closeTrip(t); if (t.km >= .1) toast(`${C.fmtKm(t.km)} km gefahren, ${t.n} neue Felder erobert.`, 6000); }
  save(); freshCells.clear(); drawFresh(); mergeTerritory();
  if (t.demo) { car.remove(); here = null; }
  clearRoute(); setMode('idle'); if (document.body.dataset.view === 'revier') renderRevier();
  map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
}

function onFix(f, demo = false) {
  if (!trip || trip.demo !== demo) return;
  const moved = prev ? C.dist(prev.p, f.p) : 0, dt = prev ? (f.t - prev.t) / 1000 : 0;
  const ms = f.ms ?? (dt > 0 ? moved / dt : 0), kmh = ms * 3.6;
  if (ms > 1.5) { if (Number.isFinite(f.hd)) heading = f.hd; else if (prev && moved > 4) heading = C.bearing(prev.p, f.p); }
  const good = C.counts(f.acc, kmh);
  if (good) claim(f, demo);
  if (prev && good && C.bridgeable(prev, f)) { trip.km += moved / 1000; if (!demo) S.km += moved / 1000; }
  trip.s = Math.round((Date.now() - trip.t) / 1000);
  here = f; if (!demo) { S.last = f.p; S.open = { ...trip }; saveSoon(); }
  $('speed').firstElementChild.textContent = Math.round(kmh < 2 ? 0 : kmh);
  let shown = f.p;
  if (nav && f.acc <= 100) shown = navigate(f, ms) || f.p;
  car.setLngLat(shown).setRotation(heading).addTo(map); here = { ...f, shown };
  prev = f; if (follow) camera();
}

function claim(f, demo) {
  const from = prev && C.bridgeable(prev, f) ? prev.p : f.p;
  let added = 0;
  for (const c of C.cellsBetween(h3, from, f.p)) {
    if (mine.has(c) || (demo && freshCells.has(c))) continue;
    freshCells.add(c); if (!demo) mine.add(c); added++;
  }
  if (!added) return;
  trip.n += added; $('fresh').textContent = trip.n;
  if (!demo && freshCells.size >= 60) mergeTerritory(); else drawFresh();
  if (document.body.dataset.view === 'revier') renderRevier();
}

function camera() {
  if (!here || document.body.dataset.view !== 'navi') return;
  const kmh = (here.ms || 0) * 3.6;
  map.easeTo({ center: here.shown || here.p, bearing: heading, pitch: 50, zoom: kmh > 32 ? 16 : 16.6, duration: 950, easing: t => t,
    padding: wide() ? { top: innerHeight * .35, bottom: 60, left: 412, right: 0 } : { top: innerHeight * .3, bottom: $('panel').offsetHeight + 20, left: 0, right: 0 } });
}
map.on('dragstart', () => { follow = false; });

/* ---------- Zielführung ---------- */
function navigate(f, ms) {
  const r = route, n = nav, hit = C.locate(r.line, r.cum, f.p, n.seg);
  if (hit.off > 45 + Math.min(f.acc, 40)) { n.off++; if (n.off >= 3) reroute(f); return null; }
  n.off = 0; n.seg = hit.seg;
  const left = r.len - hit.along, secs = r.time * left / Math.max(1, r.len);
  $('rest').textContent = C.fmtDist(left);
  $('eta').textContent = new Date(Date.now() + secs * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (left < 25) { arrive(); return hit.p; }
  const i = r.steps.findIndex(s => s.at > hit.along + 4), s = r.steps[i < 0 ? r.steps.length - 1 : i], d = Math.max(0, s.at - hit.along);
  if (n.shown !== s) { n.shown = s; $('arrow').innerHTML = arrow(s); $('turnText').textContent = s.instruction; }
  $('turnDist').textContent = d < 15 ? 'Jetzt' : C.fmtDist(d);
  const nearM = Math.max(45, ms * 6), key = s.begin_shape_index;
  if (d <= nearM && !n.said.has(key + 'n')) { n.said.add(key + 'n').add(key + 'f'); speak(s.verbal_pre_transition_instruction || s.instruction); }
  else if (d <= 300 && d > nearM + 60 && !n.said.has(key + 'f')) { n.said.add(key + 'f'); speak(`In ${Math.round(d / 50) * 50} Metern: ${s.verbal_transition_alert_instruction || s.instruction}`); }
  return hit.p;
}
async function reroute(f) {
  const n = nav; if (trip.demo || n.busy || performance.now() < (n.retry || 0)) return;
  n.busy = true; $('turnDist').textContent = 'Neue Route …';
  try {
    const [r] = await fetchRoutes(f.p, dest.p, (f.ms || 0) > 2 ? heading : null, 0);
    if (nav !== n) return;
    route = r; alts = [r]; nav = newNav(); nav.retry = performance.now() + 10000; drawRoutes(); speak('Neue Route.');
  } catch (e) { n.retry = performance.now() + 15000; if (nav === n) toast(routeError(e)); } finally { n.busy = false; }
}
function arrive() {
  speak('Du bist am Ziel.');
  if (trip.demo) { end(); return toast('Probefahrt beendet.'); }
  // Fahrt läuft weiter und sammelt Felder, bis man sie beendet
  toast('Du bist am Ziel. Deine Fahrt läuft weiter, bis du sie beendest.', 7000);
  nav = null; clearRoute(); $('turn').hidden = $('etaBox').hidden = $('restBox').hidden = true;
}
$('mute').onclick = () => { S.voice = !S.voice; $('mute').setAttribute('aria-pressed', S.voice); if (!S.voice) window.speechSynthesis?.cancel(); save(); };

/* ---------- Start ---------- */
$('mute').setAttribute('aria-pressed', S.voice);
applyColor(); showVmax(); mergeTerritory(); setPanelVar();
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
window.revier = { map };   // für Tests
