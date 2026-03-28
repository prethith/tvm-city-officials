/* ── Fix: Remove browser focus rectangle on clicked polygons ───── */
(() => {
  const s = document.createElement('style');
  s.textContent = '.leaflet-interactive:focus{outline:none!important}';
  document.head.appendChild(s);
})();

/* ── CONSTANTS ──────────────────────────────────────────────────── */
const DIVISIONS = [
  { id: 'wards',     label: 'Municipal Wards',          sub: 'Trivandrum Corporation · 101 wards',        available: true  },
  { id: 'assembly',  label: 'Assembly Constituencies',   sub: 'Kerala Legislative Assembly · 7 segments',  available: false },
  { id: 'parliament',label: 'Parliamentary Constituency', sub: 'Lok Sabha · Thiruvananthapuram',            available: false },
];

const WARD_STYLE = {
  normal:   { fillColor: '#e8e3d9', fillOpacity: 0.3,  color: '#b0a898', weight: 0.8, opacity: 0.8 },
  hover:    { fillColor: '#ddd5c8', fillOpacity: 0.55, color: '#8a7f70', weight: 1.5, opacity: 0.9 },
  selected: { fillColor: '#d0c8bc', fillOpacity: 0.7,  color: '#2d2520', weight: 2.5, opacity: 1   },
};

const PANEL_ORDER = ['categories', 'list', 'detail'];
const CHEVRON_SVG = '<svg class="category-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>';

/* ── STATE ──────────────────────────────────────────────────────── */
let map, wardsLayer, locMarker, labelLayerGroup;
let wardFeatures = [];
let districtGeometry = null;
let activeCategory = null, selectedFeature = null, detailFrom = 'categories';

const featureLayerMap = new Map();
const wardByNoMap     = new Map();
let wardDataLoaded = false, wardDataPromise = null;

/* ── UTILS ──────────────────────────────────────────────────────── */
const isMobile = () => window.innerWidth <= 768;
const $ = id => document.getElementById(id);
const on = (id, evt, fn) => $(id).addEventListener(evt, fn);

function debounce(fn, ms = 200) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function fmtNum(n) {
  const v = parseInt(n, 10);
  return isNaN(v) ? '—' : v.toLocaleString('en-IN');
}

function toTitleCase(s) {
  return s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}

function parseCSV(text) {
  const [hdr, ...rows] = text.trim().split('\n');
  const keys = hdr.split(',').map(h => h.trim());
  return rows.map(line => {
    const vals = line.split(',');
    const obj = {};
    for (let i = 0; i < keys.length; i++) obj[keys[i]] = (vals[i] ?? '').trim();
    return obj;
  });
}

/* ── GEOMETRY ───────────────────────────────────────────────────── */
function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInGeometry(pt, g) {
  if (g.type === 'Polygon')      return pointInRing(pt, g.coordinates[0]);
  if (g.type === 'MultiPolygon') return g.coordinates.some(p => pointInRing(pt, p[0]));
  return false;
}

function isWithinDistrict(ll) {
  return !districtGeometry || pointInGeometry([ll.lng, ll.lat], districtGeometry);
}

function computeBBox(g) {
  const coords = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates.flatMap(p => p[0]);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of coords) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

function geoCentroid(g) {
  const rings = g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map(p => p[0]);
  let best = null;
  for (const ring of rings) {
    let A = 0, cx = 0, cy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      const cross = xi * yj - xj * yi;
      A += cross; cx += (xi + xj) * cross; cy += (yi + yj) * cross;
    }
    A *= 0.5;
    const area = Math.abs(A);
    if (!best || area > best.area) best = { cx: cx / (6 * A), cy: cy / (6 * A), area };
  }
  return [best.cy, best.cx];
}

function labelMinZoom(g, name) {
  const coords = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates.flatMap(p => p[0]);
  let minLng = Infinity, maxLng = -Infinity;
  for (const [lng] of coords) { if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng; }
  return Math.max(13, Math.ceil(Math.log2(name.length * 5.2 * 1.3 * 360 / ((maxLng - minLng) * 256))));
}

function findWardAt(latlng) {
  const [x, y] = [latlng.lng, latlng.lat];
  for (const f of wardFeatures) {
    const b = f._meta.bbox;
    if (x < b.minX || x > b.maxX || y < b.minY || y > b.maxY) continue;
    if (pointInGeometry([x, y], f.geometry)) return f;
  }
}


/* ── LAZY WARD DATA LOADER ─────────────────────────────────────── */
async function loadWardData() {
  if (wardDataLoaded) return;
  if (wardDataPromise) return wardDataPromise;

  wardDataPromise = (async () => {
    const [topo, csvText] = await Promise.all([
      fetch('/data/trivandrum_wards.topojson').then(r => r.json()),
      fetch('/data/trivandrum_wards.csv').then(r => r.text()),
    ]);
    const geo = topojson.feature(topo, topo.objects.trivandrum_wards);
    const csvMap = new Map(parseCSV(csvText).map(r => [parseInt(r.ward_no, 10), r]));

    wardFeatures = geo.features.map(f => {
      const row = csvMap.get(parseInt(f.properties.Ward_No, 10));
      if (row) Object.assign(f.properties, row);
      const name = toTitleCase(f.properties.Ward_Name || f.properties.ward_name || '');
      return {
        ...f,
        _meta: {
          name,
          centroid: geoCentroid(f.geometry),
          minZoom: labelMinZoom(f.geometry, name),
          bbox: computeBBox(f.geometry),
        },
      };
    }).sort((a, b) => a.properties.Ward_No - b.properties.Ward_No);

    wardByNoMap.clear();
    for (const f of wardFeatures) wardByNoMap.set(String(f.properties.Ward_No), f);
    wardDataLoaded = true;
  })();

  return wardDataPromise;
}


/* ── WARD LABELS ─────────────────────────────────────────────────── */
function addLabelLayer() {
  if (labelLayerGroup) return;
  labelLayerGroup = L.layerGroup().addTo(map);
  for (const f of wardFeatures) {
    const { name, centroid: latlng, minZoom } = f._meta;
    if (!name) continue;
    const m = L.marker(latlng, {
      icon: L.divIcon({
        className: 'ward-label-icon',
        html: `<span class="ward-label-text">${name}</span>`,
        iconSize: [0, 0], iconAnchor: [0, 0],
      }),
      interactive: false, keyboard: false,
    });
    m._minLabelZoom = minZoom;
    labelLayerGroup.addLayer(m);
  }
  updateLabelVisibility();
}

function removeLabelLayer() {
  if (!labelLayerGroup) return;
  labelLayerGroup.remove();
  labelLayerGroup = null;
}

function updateLabelVisibility() {
  if (!labelLayerGroup) return;
  const z = map.getZoom();
  labelLayerGroup.eachLayer(m => {
    const el = m.getElement();
    if (el) el.style.display = z >= (m._minLabelZoom || 13) ? '' : 'none';
  });
}


/* ── PANEL NAVIGATION ───────────────────────────────────────────── */
function goTo(name) {
  const targetIdx = PANEL_ORDER.indexOf(name);
  const currentIdx = PANEL_ORDER.findIndex(n => $(`panel-${n}`).classList.contains('panel-active'));

  PANEL_ORDER.forEach((n, i) => {
    const el = $(`panel-${n}`);
    const pos = i < targetIdx ? 'panel-left' : i === targetIdx ? 'panel-active' : 'panel-right';
    if (i === currentIdx || i === targetIdx) {
      el.classList.remove('panel-left', 'panel-active', 'panel-right');
      el.classList.add(pos);
    } else {
      el.style.transition = 'none';
      el.classList.remove('panel-left', 'panel-active', 'panel-right');
      el.classList.add(pos);
      // eslint-disable-next-line no-unused-expressions
      el.offsetHeight;
      el.style.transition = '';
    }
  });
  syncDrawer(name);
}

function syncDrawer(panel) {
  if (!isMobile()) return;
  $('drawer-cats').hidden   = panel !== 'categories';
  $('drawer-list').hidden   = panel !== 'list';
  $('drawer-detail').hidden = panel !== 'detail';
  $('drawer-list-title').textContent = DIVISIONS.find(d => d.id === activeCategory)?.label ?? '';
}


/* ── MAP INIT ───────────────────────────────────────────────────── */
function initMap() {
  map = L.map('map', { zoomControl: false });
  L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; <a href="https://openstreetmap.org">OpenStreetMap</a> &copy; <a href="https://carto.com">CARTO</a>',
    maxZoom: 19,
  }).addTo(map);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  map.on('click', e => { if (isWithinDistrict(e.latlng)) placePin(e.latlng); });
  map.on('zoomend', updateLabelVisibility);
}

function renderDistrictBoundary(geo) {
  districtGeometry = geo.features[0]?.geometry ?? null;
  const layer = L.geoJSON(geo, {
    style: { fillOpacity: 0, color: '#9c8e80', weight: 2, opacity: 0.45 },
    interactive: false,
  }).addTo(map);
  const bounds = layer.getBounds();
  map.setMaxBounds(bounds.pad(0.5));
  map.setMinZoom(10);
  map.fitBounds(bounds, { padding: [32, 32] });
}


/* ── WARD LAYER ─────────────────────────────────────────────────── */
function addWardLayer() {
  if (wardsLayer) return;
  featureLayerMap.clear();
  wardsLayer = L.geoJSON({ type: 'FeatureCollection', features: wardFeatures }, {
    style: () => ({ ...WARD_STYLE.normal }),
    onEachFeature(feature, layer) {
      featureLayerMap.set(feature, layer);
      if (feature._meta.name)
        layer.bindTooltip(feature._meta.name, { direction: 'top', offset: [0, -6], className: 'ward-hover-tip' });
      layer.on({
        mouseover() { if (feature !== selectedFeature) layer.setStyle(WARD_STYLE.hover); layer.bringToFront(); },
        mouseout()  { if (feature !== selectedFeature) layer.setStyle(WARD_STYLE.normal); },
        click(e)    { L.DomEvent.stopPropagation(e); selectFeature(feature); },
      });
    },
  }).addTo(map);
  addLabelLayer();
}

function removeWardLayer() {
  if (!wardsLayer) return;
  wardsLayer.remove();
  wardsLayer = null;
  selectedFeature = null;
  featureLayerMap.clear();
  removeLabelLayer();
}


/* ── CATEGORY SELECTION ─────────────────────────────────────────── */
async function selectCategory(cat) {
  activeCategory = cat.id;
  $('list-panel-title').textContent = cat.label;
  $('list-panel-sub').textContent   = cat.sub;
  if (cat.id === 'wards') {
    await loadWardData();
    addWardLayer();
    buildList($('list-desktop'), wardFeatures);
    buildList($('list-drawer'),  wardFeatures);
  }
  goTo('list');
}

function clearCategory() {
  activeCategory = null;
  removeWardLayer();
  deselect();
  $('search-desktop').value = '';
  $('search-drawer').value  = '';
  goTo('categories');
}


/* ── FEATURE SELECTION ──────────────────────────────────────────── */
function selectFeature(feature) {
  if (selectedFeature) featureLayerMap.get(selectedFeature)?.setStyle(WARD_STYLE.normal);
  selectedFeature = feature;

  const layer = featureLayerMap.get(feature);
  if (layer) {
    layer.setStyle(WARD_STYLE.selected);
    layer.closeTooltip();
    layer.bringToFront();
    map.fitBounds(layer.getBounds(), isMobile()
      ? { paddingTopLeft: [20, 60], paddingBottomRight: [20, 340] }
      : { padding: [80, 80] });
  }

  const wardNo = String(feature.properties.Ward_No);
  document.querySelectorAll('.ward-list li').forEach(li =>
    li.classList.toggle('active', li.dataset.wardNo === wardNo));
  $(`#list-desktop li[data-ward-no="${wardNo}"]`)?.scrollIntoView({ block: 'nearest' });
  showDetail(buildWardDetailHTML(feature), 'list', feature._meta.name);
}

function deselect() {
  if (selectedFeature) {
    featureLayerMap.get(selectedFeature)?.setStyle(WARD_STYLE.normal);
    selectedFeature = null;
  }
  document.querySelectorAll('.ward-list li').forEach(li => li.classList.remove('active'));
}


/* ── HTML BUILDERS ──────────────────────────────────────────────── */
function buildWardDetailHTML(f) {
  const p = f.properties, { name } = f._meta, a = p.alliance || 'OTH';
  return `
    <p class="detail-ward-no">Ward ${p.Ward_No}</p>
    <h2 class="detail-name">${name}</h2>
    <span class="alliance-badge ${a}">${a}</span>
    <div class="detail-section"><p class="detail-section-label">Elected Representative</p>
      <dl class="detail-dl">
        <div class="detail-row"><dt>Councillor</dt><dd>${p.councillor || '—'}</dd></div>
        <div class="detail-row"><dt>Votes won</dt><dd>${fmtNum(p.votes)}</dd></div>
      </dl></div>
    <div class="detail-section"><p class="detail-section-label">Population (2011 Census)</p>
      <dl class="detail-dl">
        <div class="detail-row"><dt>Total</dt><dd>${fmtNum(p.total_population)}</dd></div>
        <div class="detail-row"><dt>Male</dt><dd>${fmtNum(p.males)}</dd></div>
        <div class="detail-row"><dt>Female</dt><dd>${fmtNum(p.females)}</dd></div>
      </dl></div>`;
}

function buildLocationHTML({ lat, lng }, ward) {
  const wardHTML = ward
    ? `<p class="detail-ward-no">Ward ${ward.properties.Ward_No}</p>
       <h2 class="detail-name">${ward._meta.name}</h2>
       <span class="alliance-badge ${ward.properties.alliance || 'OTH'}">${ward.properties.alliance || 'OTH'}</span>
       <dl class="detail-dl" style="margin-top:12px">
         <div class="detail-row"><dt>Councillor</dt><dd>${ward.properties.councillor || '—'}</dd></div>
         <div class="detail-row"><dt>Votes won</dt><dd>${fmtNum(ward.properties.votes)}</dd></div>
         <div class="detail-row"><dt>Population</dt><dd>${fmtNum(ward.properties.total_population)}</dd></div>
       </dl>`
    : '<p class="coming-soon">Outside Trivandrum Corporation limits</p>';
  return `
    <div class="detail-section"><p class="detail-section-label">Location</p>
      <p class="location-coords">${lat.toFixed(4)}°N, ${lng.toFixed(4)}°E</p></div>
    <div class="detail-section"><p class="detail-section-label">Municipal Ward</p>${wardHTML}</div>
    <div class="detail-section"><p class="detail-section-label">Assembly Constituency</p>
      <p class="coming-soon">Data coming soon</p></div>
    <div class="detail-section"><p class="detail-section-label">Parliamentary Constituency</p>
      <p class="coming-soon">Data coming soon</p></div>`;
}


/* ── DETAIL PANEL ───────────────────────────────────────────────── */
function showDetail(html, from, title = '') {
  detailFrom = from;
  $('btn-back-label').textContent = from === 'list' ? 'Back' : 'All divisions';
  $('detail-desktop').innerHTML = html;
  goTo('detail');
  if (isMobile()) {
    $('drawer-detail-title').textContent = title;
    $('detail-drawer').innerHTML = html;
    if (!$('drawer').classList.contains('open')) openDrawer();
  }
}

function closeDetail() {
  if (detailFrom === 'list') {
    deselect(); goTo('list');
  } else {
    locMarker?.remove(); locMarker = null;
    goTo('categories');
    if (isMobile()) closeDrawer();
  }
}


/* ── WARD LIST ──────────────────────────────────────────────────── */
function buildList(container, data) {
  if (!data.length) { container.innerHTML = '<li class="list-empty">No results found</li>'; return; }
  const frag = document.createDocumentFragment();
  for (const f of data) {
    const p = f.properties, { name } = f._meta, a = p.alliance || 'OTH';
    const li = document.createElement('li');
    li.dataset.wardNo = p.Ward_No;
    if (f === selectedFeature) li.classList.add('active');
    li.innerHTML = `<span class="ward-dot dot-${a}" aria-hidden="true"></span>
      <span class="ward-info"><span class="ward-name">${name}</span><span class="ward-meta">${p.councillor || ''}</span></span>
      <span class="ward-no-badge">${p.Ward_No}</span>`;
    frag.appendChild(li);
  }
  container.innerHTML = '';
  container.appendChild(frag);
}

function filterFeatures(q) {
  q = q.trim().toLowerCase();
  if (!q) return wardFeatures;
  return wardFeatures.filter(f => {
    const p = f.properties;
    return (p.Ward_Name || p.ward_name || '').toLowerCase().includes(q) ||
           (p.councillor || '').toLowerCase().includes(q) ||
           String(p.Ward_No || '').startsWith(q);
  });
}

function setupListDelegation() {
  for (const id of ['list-desktop', 'list-drawer'])
    $(id).addEventListener('click', e => {
      const li = e.target.closest('li[data-ward-no]');
      if (li) { const f = wardByNoMap.get(li.dataset.wardNo); if (f) selectFeature(f); }
    });
}

function setupSearch() {
  on('search-desktop', 'input', debounce(e => buildList($('list-desktop'), filterFeatures(e.target.value))));
  on('search-drawer',  'input', debounce(e => buildList($('list-drawer'),  filterFeatures(e.target.value))));
}


/* ── CATEGORY CARDS ─────────────────────────────────────────────── */
function buildCategoryNav(containerId) {
  const nav = $(containerId);
  for (const cat of DIVISIONS) {
    const btn = document.createElement('button');
    btn.className = 'category-card' + (cat.available ? '' : ' category-card-disabled');
    btn.disabled = !cat.available;
    btn.innerHTML = `<div class="category-card-info">
      <span class="category-card-label">${cat.label}</span>
      <span class="category-card-sub">${cat.sub}</span></div>
      ${cat.available ? CHEVRON_SVG : '<span class="coming-soon-badge">Soon</span>'}`;
    if (cat.available) btn.addEventListener('click', () => selectCategory(cat));
    nav.appendChild(btn);
  }
}


/* ── MOBILE DRAWER ──────────────────────────────────────────────── */
function openDrawer() {
  $('drawer').classList.add('open');
  $('drawer').setAttribute('aria-hidden', 'false');
  $('overlay').classList.add('active');
}

function closeDrawer(silent = false) {
  const d = $('drawer');
  if (d.contains(document.activeElement)) document.activeElement.blur();
  d.classList.remove('open');
  d.setAttribute('aria-hidden', 'true');
  if (!silent) $('overlay').classList.remove('active');
}


/* ── PIN PLACEMENT ──────────────────────────────────────────────── */
async function placePin(latlng) {
  if (!wardFeatures.length) await loadWardData();
  locMarker?.remove();
  locMarker = L.circleMarker(latlng, {
    radius: 7, fillColor: '#2563eb', fillOpacity: 0.9, color: '#fff', weight: 2,
  }).addTo(map);
  map.setView(latlng, Math.max(map.getZoom(), 14));

  if (activeCategory) {
    activeCategory = null;
    removeWardLayer();
    $('search-desktop').value = '';
    $('search-drawer').value  = '';
  } else if (selectedFeature) {
    featureLayerMap.get(selectedFeature)?.setStyle(WARD_STYLE.normal);
    selectedFeature = null;
    document.querySelectorAll('.ward-list li').forEach(li => li.classList.remove('active'));
  }

  showDetail(buildLocationHTML(latlng, findWardAt(latlng)), 'categories', 'My Location');
}


/* ── GEOLOCATION ─────────────────────────────────────────────────── */
function locateUser() {
  if (!window.isSecureContext)
    return alert('Location access requires a secure connection.\nPlease open via https:// or localhost.');
  if (!navigator.geolocation) return alert('Geolocation is not supported by your browser.');
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      const ll = L.latLng(coords.latitude, coords.longitude);
      if (!isWithinDistrict(ll)) return alert('Your location is outside Trivandrum district.');
      placePin(ll);
    },
    err => alert({ 1: 'Location access was denied.', 2: 'Position could not be determined.', 3: 'Location request timed out.' }[err.code] || 'Could not get your location.'),
    { enableHighAccuracy: true, timeout: 10000 },
  );
}


/* ── SIDEBAR RESIZE ─────────────────────────────────────────────── */
function setupSidebarResize() {
  const resizer = $('sidebar-resizer');
  resizer.addEventListener('mousedown', e => {
    let startX = e.clientX;
    let startW = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--sidebar-w'), 10);
    resizer.classList.add('dragging');
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    const onMove = ev => document.documentElement.style.setProperty('--sidebar-w', Math.max(220, startW + ev.clientX - startX) + 'px');
    const onUp = () => {
      resizer.classList.remove('dragging');
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}


/* ── WIRE UP UI ─────────────────────────────────────────────────── */
function setupUI() {
  on('btn-locate-desktop', 'click', locateUser);
  on('btn-back-to-cats', 'click', clearCategory);
  on('btn-back-from-detail', 'click', closeDetail);
  on('btn-locate-mobile', 'click', locateUser);
  on('btn-browse', 'click', openDrawer);
  on('btn-drawer-close', 'click', () => closeDrawer());
  on('btn-drawer-close-list', 'click', () => closeDrawer());
  on('btn-drawer-back-to-cats', 'click', clearCategory);
  on('btn-drawer-back-from-detail', 'click', closeDetail);
  on('overlay', 'click', () => closeDrawer());
  on('btn-drawer-close-detail', 'click', () => {
    deselect();
    if (locMarker) { locMarker.remove(); locMarker = null; }
    closeDrawer();
    goTo('categories');
  });
  setupSidebarResize();
}


/* ── INIT ────────────────────────────────────────────────────────── */

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load ${url} (${res.status})`);
  }
  return res.json();
}

function showMapError(message) {
  const isFile = location.protocol === 'file:';

  const msg = isFile
    ? `Serve over HTTP — e.g. <code>python3 -m http.server</code>`
    : message;

  $('map').innerHTML = `
    <div class="map-error">
      <p class="map-error-title">Map data could not be loaded</p>
      <p class="map-error-msg">${msg}</p>
    </div>
  `;
}



// async function init() {
//   initMap();

//   try {
//     const districtTopoData = await fetchJSON('/data/tvm_district_boundary.topojson');

//     const districtGeo = topojson.feature(
//       districtTopoData,
//       districtTopoData.objects.tvm_district_boundary
//     );

//     renderDistrictBoundary(districtGeo);

//   } catch (e) {
//     showMapError(e.message);
//     return;
//   }

//   renderDistrictBoundary(topojson.feature(districtTopoData, districtTopoData.objects.tvm_district_boundary));
//   buildCategoryNav('category-nav');
//   buildCategoryNav('drawer-category-nav');
//   goTo('categories');
//   setupListDelegation();
//   setupSearch();
//   setupUI();
// }


async function init() {
  initMap();

  try {
    const districtTopoData = await fetchJSON('/data/tvm_district_boundary.topojson');

    const districtGeo = topojson.feature(
      districtTopoData,
      districtTopoData.objects.tvm_district_boundary
    );

    renderDistrictBoundary(districtGeo);

  } catch (e) {
    showMapError(e.message);
    return;
  }

  // ✅ continue app setup
  buildCategoryNav('category-nav');
  buildCategoryNav('drawer-category-nav');
  goTo('categories');
  setupListDelegation();
  setupSearch();
  setupUI();
}

init().catch(err => console.error('Init failed:', err));