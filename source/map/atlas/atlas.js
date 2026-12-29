import { accessPoints, createLayers, symbol, packPins, withinSlice, matches } from './pins.js';
import { createStructure } from './structure.js';
import { createRoutes } from './routes.js';
import { navigationLevels, band, walkingSurface, passageHeading, walkTrack } from './floors.js';
import { landmarkRegion } from './regions.js';
import { Camera, project, unproject } from './camera.js';
import { renderer, fetchMesh, loadSurface } from './terrain.js';
import { createDelivery } from '/js/asset-delivery.js';
import { createLocationPreview, setupIntros } from '/map/atlas/field-guide.mjs';

const $ = (s) => document.querySelector(s);
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const icon = (type) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#i-' + type);
  svg.append(use);
  svg.setAttribute('aria-hidden', 'true');
  return svg;
};
const types = {
  poi: ['主地标', '#c1fe00'],
  area: ['区域', '#dfece5'],
  exit: ['撤离点', '#62f7df'],
  lock: ['上锁房间', '#cfaaFF'],
  vault: ['保险库', '#cfaaFF'],
  device: ['设施', '#74bfff'],
  cache: ['物资', '#ffb779'],
  mission: ['合约与活动', '#f1d768'],
  enemy: ['敌人', '#ff7771'],
  hazard: ['危险物', '#ff9770'],
};
const plane = $('.map-plane'),
  canvas = $('.map-plane canvas'),
  status = $('.map-status');
const ceiling = $('#ceiling'),
  query = $('#poi-query'),
  selector = $('#zone-select');
const list = $('.poi-results'),
  pins = $('.map-pins'),
  card = $('.point-card');
const compact = matchMedia('(max-width: 1000px)');
const narrow = matchMedia('(max-width: 760px)');
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const degrees = Math.PI / 180;
const signed = (n) => (n > 0 ? '+' + n : String(n));
const version = new URL(import.meta.url).search;
const locationPreview = createLocationPreview(card);
const delivery = createDelivery();
let assetVersions, assetFiles;
const assetQuery = name => assetVersions?.[name] ? '?v=' + assetVersions[name] : version;
const assetSource = (name, signal) =>
  delivery.source('/map/atlas/' + name + assetQuery(name), assetFiles?.[name], signal);
const tone = (node, kind) => node.style.setProperty('--tone', types[kind][1]);
let engine,
  zone,
  zones,
  visible,
  selected,
  controller,
  frame,
  ready = false;
let enabled = new Set(),
  markers = [],
  kinds,
  w,
  h,
  zoom,
  scale,
  maxHeight,
  solo;
let pointLabels, preload;
let meshes = [],
  art,
  surfaces,
  region = null,
  painted = true;
const camera = new Camera();
const initialTilt = 39 * degrees;
const ground = new Set(['perimeter', 'dire-marsh', 'outpost']);
// Keep the route layer available while the full models load. Region and pin
// positions are in the same game coordinates in both representations.
let walking = null,
  routeIndex = null,
  landing = null,
  walkPending = false;
const stepIn = $('.floor-start');
const planner = createRoutes({
  project,
  request,
  el,
  icon,
  symbol,
  walk: walkRoute,
  drawTrails,
  layer: switchLayer,
  frame: frameRoute,
  spin(delta) {
    camera.orbit(delta, 0);
    requestFast();
  },
});
const atlas = $('.atlas'),
  originalLabel = plane.getAttribute('aria-label');
let simple = false;
const layers = createLayers({
  $,
  el,
  icon,
  tone,
  types,
  refresh() {
    if (!simple || !zone) return;
    if (pins.hidden) togglePins();
    filter();
  },
  choose: choosePoint,
  zoomGroup(points) {
    // Keep the current orientation and clip plane. Spreading a screen cluster
    // by moving its pins would put them on the wrong buildings.
    const v = view();
    const coords = points.map((p) => project(p, v));
    const span = (i) => {
      const values = coords.map((p) => p[i]);
      return Math.max(...values) - Math.min(...values);
    };
    camera.origin = [0, 1, 2].map((i) => points.reduce((sum, p) => sum + p[i], 0) / points.length);
    const factor = Math.min((w - 85) / Math.max(1, span(0)), (h - 200) / Math.max(1, span(1)));
    zoom = Math.min(110, zoom * clamp(factor * 0.68, 1.55, 4));
    plane.focus({ preventScroll: true });
    requestFast();
  },
});
const model = createStructure({
  el,
  onSite(site) {
    layers.closeGroup();
    const point = site?.id && zone.points.find((p) => p.id === site.id);
    show(point || null, false, false);
  },
  project,
  request,
  fast: requestFast,
  angle: defaultAngle,
  drawer,
  detail: (full) => switchLayer(!full),
  frame: frameModel,
  shiftHeight(dz) {
    camera.origin[2] += dz;
    request();
  },
});
function frameModel({ center, lo, hi, low, high, tilt, yaw, expanded, site }) {
  if (!ready) return;
  measure();
  camera.distance = 0;
  camera.origin = center.slice();
  camera.orient(defaultAngle(), tilt);
  if (yaw) camera.orbit(yaw, 0);
  zoom = 1;
  view();
  const dx = hi[0] - lo[0],
    dy = hi[1] - lo[1];
  const projected = (axis) =>
    Math.abs(axis[0]) * dx + Math.abs(axis[1]) * dy + Math.abs(axis[2]) * (high - low);
  const top = site ? 114 : 74;
  const bottom = $('.model-tools').offsetHeight + 28;
  const sx = Math.max(w * 0.55, w - (w < 620 ? 35 : 105));
  const sy = Math.max(h * 0.37, h - top - bottom);
  const fit = Math.min(sx / Math.max(1, projected(camera.right)), sy / Math.max(1, projected(camera.down)));
  zoom = clamp(
    (fit / scale) *
      (site ? 0.98 : expanded ? 1.03 : camera.top ? 0.95 : zone.scene === 'perimeter' ? 1.17 : 1.09),
    0.15,
    95
  );
  view();
  pan(0, (top - bottom) * 0.5);
  request();
}
function setupExperience(value) {
  simple = value;
  atlas.classList.toggle('structure', value);
  atlas.classList.toggle('cryo', !!zone.access);
  $('#experience span').textContent = value ? '通行图' : '三维地图';
  layers.closeGroup();
  $('.open-list').lastChild.textContent = '点位';
  $('.open-list').setAttribute('aria-controls', value ? 'model-index' : 'atlas-index');
  plane.setAttribute(
    'aria-label',
    value ? '拖动旋转建筑，滚轮缩放，点地标或建筑看局部。Home 复位。' : originalLabel
  );
  if (pins.hidden) togglePins();
}
$('#experience').onclick = () => {
  if (!ready) return;
  const focus = model.site;
  if (planner.active) planner.close();
  model.leave();
  leaveRegion(false);
  show(null, false, false);
  drawer(false);
  history.replaceState(null, '', location.pathname + (simple ? '?mode=map' : ''));
  setupExperience(!simple);
  switchLayer(true);
  reset();
  buildIndex();
  if (simple) model.open(zone, meshes[0]);
  else if (focus?.kind === 'poi') enterRegion(zone.points.find((p) => p.id === focus.id));
  else if (focus?.id) {
    enabled.add(focus.kind);
    filter();
    show(
      zone.points.find((p) => p.id === focus.id),
      true
    );
  }
  request();
};
function frameRoute(points, minimum, mode, overview) {
  measure();
  camera.distance = 0;
  if (mode || !routeFramed) {
    const cryo = zone.slug === 'cryo-archive';
    if (!mode && cryo) mode = 'top';
    camera.orient(defaultAngle(), mode === 'top' ? 0 : 53 * degrees);
    if (mode !== 'top') camera.orbit((cryo ? -2.18 : -0.48) - defaultAngle(), 0);
    routeFramed = true;
  }
  zoom = 1;
  const v = view();
  const extent = (values) => {
    const lo = Math.min(...values),
      hi = Math.max(...values);
    return [(hi + lo) / 2, hi - lo];
  };
  camera.origin = [0, 1, 2].map((i) => extent(points.map((p) => p[i]))[0]);
  v.origin = camera.origin;
  const screen = points.map((p) => project(p, v));
  const [x, dx] = extent(screen.map((p) => p[0])),
    [y, dy] = extent(screen.map((p) => p[1]));
  // Centre the trace between the deck controls and the endpoint picker,
  // leaving enough room for the label above the topmost destination.
  const deck = zone.access && $('.route-deck:not([hidden])');
  const top = deck ? Math.min(h * 0.38, deck.offsetTop + deck.offsetHeight + 50) : 106;
  const bottom = deck ? Math.min(h * 0.2, 80) : 106;
  const usableX = Math.max(w * 0.49, w - (w < 500 ? 108 : 190)),
    usableY = Math.max(h * 0.42, h - top - bottom);
  const margin = overview ? (zone.slug === 'cryo-archive' ? 0.81 : 0.94) : 1;
  zoom = clamp(
    margin *
      Math.min(usableX / Math.max(dx, minimum * scale), usableY / Math.max(dy, minimum * scale * 0.64)),
    0.2,
    110
  );
  camera.move((x - w / 2) / scale, (y - h / 2 - (top - bottom) / (2 * zoom)) / scale);
  request();
}
let routeFramed = false, returnToModel;
function enterRoutes() {
  const origin = region?.point || (simple && zone.points.find((p) => p.kind === 'poi' && p.id === model.site?.id));
  returnToModel = simple ? location.href : null;
  if (simple) {
    model.leave();
    setupExperience(false);
  }
  leaveRegion(false);
  drawer(false);
  show(null, false, false);
  reset();
  routeFramed = false;
  planner.open(zone, assetQuery(zone.slug + '.routes.gz'), origin);
}
function exitRoutes() {
  stopWalk(true);
  planner.close();
  if (returnToModel) {
    history.replaceState(null, '', returnToModel);
    returnToModel = null;
    setupExperience(true);
    reset();
    model.open(zone, meshes[0]);
    filter();
    return;
  }
  const url = new URL(location.href);
  url.searchParams.delete('route');
  url.searchParams.delete('alt');
  url.searchParams.delete('clearance');
  if (zone.slug === 'cryo-archive') url.searchParams.set('mode', 'map');
  history.replaceState(null, '', url);
  measure();
  switchLayer(true);
  reset();
}
$('#routes-toggle').onclick = () => {
  if (!ready) return;
  if (planner.active) exitRoutes();
  else enterRoutes();
};
function placeLanding() {
  stepIn.hidden = true;
  $('.atlas-map').classList.toggle('can-land', !landing && card.hidden && !camera.distance);
  if (!solo || !landing || camera.distance || !card.hidden) return;
  const xy = project(landing, view());
  if (!xy || xy[0] < 0 || xy[0] > w || xy[1] < 60 || xy[1] > h - 65) return;
  const left = clamp(xy[0] - 60, 6, w - 126);
  stepIn.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(xy[1] - 53) + 'px)';
  stepIn.style.setProperty('--tip', xy[0] - left + 'px');
  stepIn.hidden = false;
  stepIn.textContent = walkPending ? '加载实景…' : '从这里步行 ↗';
}
function selectLanding([x, y, z]) {
  routeIndex ??= walkingSurface(meshes[0]);
  const height = routeIndex.height(x, y, z, 0.45);
  if (height == null) return;
  levels([x, y, height]);
  landing = [x, y, height];
  level = Math.round(height);
  syncLevels();
  request();
}
const eyeHeight = 1.65;
function walkLook() {
  camera.orient(walking.yaw, walking.tilt);
  camera.origin = [walking.foot[0], walking.foot[1], walking.foot[2] + eyeHeight];
}
function drawWalkGuide() {
  const { track, foot, at } = walking;
  const svg = walkGuide.querySelector('svg');
  svg.style.display = track ? '' : 'none';
  let hint = 'WASD / 方向键移动 · 拖动转向 · Shift 加速';
  if (matchMedia('(pointer:coarse)').matches) hint = '摇杆移动 · 拖动转向 · 点速度加速';
  if (track) {
    const [u, v] = camera.right;
    // A heading-up minimap uses the local floor coordinates even when the
    // route falls behind the camera or the user looks straight down.
    svg.firstElementChild.setAttribute('d', 'M' + track.points.map(([x, y]) => {
      const dx = x - foot[0], dy = y - foot[1];
      return (3 * (dx * u + dy * v)).toFixed(1) + ',' + (3 * (dx * v - dy * u)).toFixed(1);
    }).join(' '));
    if (!follow.hidden)
      hint = follow.disabled ? '本段结束 · 返回路线查看下一步' :
        '至本段末端 ' + Math.ceil(track.length - at) + ' m · ' + (walking.auto ? '拖动暂停' : '可手动移动');
  }
  walkGuide.querySelector('span').textContent = 'Z ' + foot[2].toFixed(1) + ' m · ' + hint;
}
const speedButton = $('#walk-speed'), follow = $('#walk-follow'), walkGuide = $('.walk-guide');
function sprinting() {
  return speedButton.getAttribute('aria-pressed') === 'true';
}
speedButton.onclick = () => {
  speedButton.setAttribute('aria-pressed', !sprinting());
  speedButton.textContent = sprinting() ? '16 m/s' : '8 m/s';
  plane.focus({ preventScroll: true });
};
function autoWalk(on) {
  if (!walking?.track) return;
  walking.auto = on;
  follow.textContent = on ? '暂停' : '沿线前进';
  follow.setAttribute('aria-pressed', on);
  if (on) startMotion();
}
follow.onclick = () => {
  autoWalk(!walking.auto);
  plane.focus({ preventScroll: true });
};
async function walkRoute(points) {
  if (walking || !points.length) return;
  if (!art) {
    const url = location.href;
    const signal = controller.signal;
    switchLayer(false);
    await detailLoad;
    if (!art || walking || !planner.active || signal.aborted || url !== location.href) return;
  }
  routeIndex ??= walkingSurface(meshes[0]);
  landing = points[0];
  startWalk(walkTrack(points));
}
function startWalk(track = null) {
  if (!landing || !art || (!solo && !track) || !routeIndex) return;
  walkPending = false;
  pending.hidden = true;
  stopMotion();
  const forward = camera.down;
  walking = {
    saved: { ...camera },
    track, at: 0,
    foot: landing,
    tilt: Math.PI * 0.45,
    yaw: track ? track.heading(0) : passageHeading(routeIndex, landing, Math.atan2(-forward[0], forward[1])),
  };
  camera.distance = 6;
  walkLook();
  ceiling.value = maxHeight;
  solo = false;
  follow.hidden = !track;
  follow.disabled = false;
  autoWalk(false);
  syncMode();
  plane.focus({ preventScroll: true });
  request();
}
function stopWalk(restore) {
  if (!walking) return;
  stopMotion();
  if (restore) {
    Object.assign(camera, walking.saved);
    solo = !planner.active || planner.settings().scan;
  }
  walking = null;
  landing = null;
  syncMode();
  request();
}
stepIn.onclick = (e) => {
  e.stopPropagation();
  if (!landing || walkPending) return;
  if (art) {
    startWalk();
    return;
  }
  switchLayer(false, true);
  pending.hidden = true;
  request();
};
$('.lift-off').onclick = () => {
  stopWalk(false);
  plane.focus({ preventScroll: true });
};
$('.back-to-map').onclick = () => stopWalk(true);
let selectDelay,
  lastDraw,
  level = null,
  profile = null,
  detailLoad,
  settle,
  fast = false;
const floorUI = $('.floor-controls');
const pending = $('.scene-loading');
function levels(anchor, select = true) {
  landing = null;
  walkPending = false;
  if (!meshes.length) return;
  profile = navigationLevels(meshes[0], anchor, region);
  if (select) level = profile.nearest;
  syncLevels();
}
function syncLevels() {
  const all = level === null;
  $('.floor-current').textContent = all ? '选层' : signed(level) + ' m';
  $('.floor-all').setAttribute('aria-pressed', all);
  $('.floor-down').disabled = !all && !profile?.heights.some((h) => h < level);
  $('.floor-up').disabled = !all && !profile?.heights.some((h) => h > level);
}
function changeLevel(direction) {
  if (!ready || !solo) return;
  if (!profile || level === null) {
    const hit = surface(w / 2, h / 2, true);
    const anchor = selected?.xyz ?? region?.point.xyz ?? hit?.point ?? camera.origin;
    levels(anchor);
    if (!direction || level === null) {
      request();
      return;
    }
  }
  const adjacent =
    direction < 0 ? profile.heights.filter((h) => h < level).at(-1) : profile.heights.find((h) => h > level);
  setLevel(adjacent ?? level);
}
function setLevel(height) {
  landing = null;
  walkPending = false;
  level = height;
  if (level !== null && !camera.distance) {
    camera.origin = [camera.origin[0], camera.origin[1], level];
  }
  syncLevels();
  request();
}
$('.floor-down').onclick = () => changeLevel(-1);
$('.floor-up').onclick = () => changeLevel(1);
$('.floor-current').onclick = () => {
  if (!ready) return;
  const hit = surface(w / 2, h / 2, true);
  levels(hit?.point ?? region?.point.xyz ?? camera.origin);
  setLevel(profile.nearest);
};
$('.floor-all').onclick = () => setLevel(null);
function requestFast() {
  if (!ready) return;
  fast = true;
  clearTimeout(settle);
  settle = setTimeout(() => {
    fast = false;
    request();
  }, 220);
  request();
}
function syncMode() {
  $('.atlas-map').classList.toggle('walking', !!walking);
  atlas.classList.toggle('route-walk', !!walking?.track);
  walkGuide.hidden = !walking;
  $('.back-to-map').textContent = walking?.track ? '← 返回路线' : '← 返回通行图';
  $('.walk-controls').hidden = !walking;
  const guide = solo || !art;
  $('#walkable').setAttribute('aria-pressed', guide);
  $('#scene-mode').setAttribute('aria-pressed', !guide);
  $('#scene-mode').setAttribute('aria-busy', !!detailLoad && !art && !solo);
  $('#material-toggle').hidden = guide;
  floorUI.hidden = !guide;
  $('.map-height').hidden = guide || !!walking;
  $('.atlas-map').classList.toggle('guiding', guide);
  $('.map-hint span').textContent = guide ? '点亮色地面可步行　双击聚焦' : '拖动旋转　右键平移　双击聚焦';
}

function defaultAngle() {
  return zone.slug === 'cryo-archive' ? Math.PI / 2 : 0;
}
function lens() {
  return Math.min(w, h) * 0.94;
}
function view() {
  const [lo, hi] = zone.bounds;
  const swapped = zone.slug === 'cryo-archive';
  const dx = hi[0] - lo[0],
    dy = hi[1] - lo[1];
  // Fit once in the canonical orientation. Never change magnification as the
  // orbit crosses a pole, or when adjusting the height cut.
  const fitX = (w - (w < 600 ? 34 : 105)) / (swapped ? dy : dx);
  const fitY = (h - (h < 500 ? 84 : 130)) / (swapped ? dx : dy);
  const margin = ground.has(zone.scene) ? 0.87 : 0.95;
  scale = Math.max(0.06, Math.min(fitX, fitY)) * margin * zoom;
  const structure = model.active ? model.settings(!!art) : null;
  return {
    ...camera.view(w, h, scale, lens()),
    model: structure,
    solo: structure ? !structure.painted : solo || !art,
    level: structure ? null : solo || !art ? level : null,
    fast,
    preview: fast && !painted && !region && !camera.distance,
    region: walking ? null : structure ? model.box : region,
    painted: structure ? structure.painted : painted,
    bounds: zone.bounds,
    night: zone.slug.endsWith('-night'),
    range: [lo[2], hi[2]],
    ceiling: structure || solo || !art || +ceiling.value === maxHeight ? 2000 : +ceiling.value,
    ...(planner.active && !walking ? planner.settings() : {}),
  };
}
function request() {
  if (!frame && ready) frame = requestAnimationFrame(paint);
}
function paint() {
  frame = 0;
  if (!ready || !w || !h) return;
  const v = view();
  // Downsample fine roof edges and railing silhouettes on 1x screens.
  const ratio = engine.gpu
    ? Math.min(
        1.8,
        Math.max(v.solo ? 1.15 : 1.4, window.devicePixelRatio || 1),
        Math.sqrt((walking && fast ? 900000 : v.solo ? 1600000 : 2600000) / (w * h))
      )
    : Math.min(1, 1000 / w);
  const width = Math.round(w * ratio),
    height = Math.round(h * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  // Changing a marker or opening its details does not invalidate the WebGL image.
  const key = [
    width,
    height,
    ...v.origin,
    ...v.right,
    ...v.down,
    v.scale,
    v.focal,
    v.solo,
    v.painted,
    v.scan,
    v.navOnly,
    v.solid,
    v.mono,
    v.edges,
    v.interval,
    v.fast,
    v.level,
    v.ceiling,
    v.floor,
    v.region?.point?.id,
    v.model && JSON.stringify(v.model),
    v.region?.x0,
    v.region?.y0,
    v.region?.x1,
  ].join(',');
  if (lastDraw !== key) {
    if (v.model?.lightweight && detailLoad) canvas.hidden = true;
    else {
      canvas.hidden = false;
      engine.draw(v);
    }
    lastDraw = key;
  }
  if (walking) drawWalkGuide();
  else if (planner.active) planner.draw(v);
  else {
    if (model.active) {
      if (model.overview) drawPins(v);
      else drawTrails(v, []);
      model.draw(v);
    } else {
      drawPins(v);
      placeLanding();
    }
  }
  const flight = !!camera.distance;
  $('.map-compass svg').style.transform = `rotate(${camera.heading}rad)`;
  $('#view-top').setAttribute('aria-pressed', camera.top);
  $('#view-3d').setAttribute('aria-pressed', !flight && !camera.top);
  $('#view-fly').setAttribute('aria-pressed', flight);
  $('.atlas-map').classList.toggle('flying', flight);

  $('.map-height output').textContent = +ceiling.value === maxHeight ? '全部' : signed(+ceiling.value) + ' m';
  ceiling.setAttribute('aria-valuetext', $('.map-height output').textContent);
  const meters =
    [1, 2, 5, 10, 20, 50, 100, 200, 500].filter((n) => n * scale < Math.min(w * 0.17, 108)).at(-1) || 1;
  const bar = $('.map-scale');
  bar.firstChild.textContent = meters + ' m';
  $('span.scale-line').style.width = scale * meters + 'px';
}
function togglePins() {
  if (planner.active) return planner.toggleNames();
  pins.hidden = !pins.hidden;
  $('#pin-toggle').setAttribute('aria-pressed', !pins.hidden);
  $('#model-pins').setAttribute('aria-pressed', !pins.hidden);
  layers.closeGroup();
  $('#pin-toggle').title = (pins.hidden ? '显示' : '隐藏') + '地图标记 (H)';
  if (!pins.hidden) measure();
  request();
}
$('#pin-toggle').onclick = $('#model-pins').onclick = togglePins;
function drawTrails(view, points) {
  const paths = $('.access-lines').children;
  const strokes = ['', '', ''];
  for (const p of points) {
    if (!p.trail || (region && !region.includes(p))) continue;
    if (!p.trail.some((xyz) => withinSlice(xyz, view) &&
      (view.level == null ? xyz[2] <= view.ceiling : Math.abs(xyz[2] - view.level) < 3.5))) continue;
    const coords = p.trail.map((q) => project(q, view));
    if (coords.some((xy) => !xy)) continue;
    const i = p === selected || p === model.site ? 2 : p.access === 'duct' ? 0 : 1;
    if (i !== 2 && view.scale < 2.5) continue;
    strokes[i] += 'M' + coords.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
    if (i !== 2 && view.scale < 5) continue;
    for (const [x,y] of [coords[0], coords.at(-1)])
      strokes[i] += 'M' + (x - 2).toFixed(1) + ',' + y.toFixed(1) + 'a2 2 0 1 0 4 0a2 2 0 1 0 -4 0';
  }
  for (const [i, d] of strokes.entries()) paths[i].setAttribute('d', d);
}
function drawPins(v) {
  drawTrails(v, pins.hidden ? [] : visible);
  if (pins.hidden) return;
  const placements = [];
  const priority = selected?.id || model.site?.id;
  const order = priority
    ? markers.slice().sort((a, b) => Number(b.point.id === priority) - Number(a.point.id === priority))
    : markers;
  for (const marker of order) {
    const { node, point, width, height, stem } = marker;
    const xyz = point.trail?.find((q) => withinSlice(q, v) &&
      (v.level == null ? q[2] <= v.ceiling : Math.abs(q[2] - v.level) <= band + 1.3)) || point.xyz;
    if (!withinSlice(xyz, v)) {
      node.hidden = true;
      continue;
    }
    if (region && (!region.includes(point) || (point === region.point && card.hidden))) {
      node.hidden = true;
      continue;
    }
    const xy = project(xyz, v);
    if (
      !xy ||
      (v.level !== null
        ? Math.abs(xyz[2] - v.level) > band + 1.3 && point !== selected
        : xyz[2] > v.ceiling) ||
      xy[0] < 0 ||
      xy[0] > w ||
      xy[1] < 0 ||
      xy[1] > h
    ) {
      node.hidden = true;
      continue;
    }
    const [px, py] = xy;
    const left = Math.round(px - width / 2),
      top = Math.round(py - stem - height);
    const right = left + width,
      bottom = top + height;
    const obstructed =
      top < 0 ||
      left < 0 ||
      right > w ||
      bottom > h - (simple ? 102 : 0) ||
      (top < 68 && right > w - 90) ||
      (top < (region ? 123 : model.site ? 110 : 68) && left < (narrow.matches ? 348 : 435)) ||
      (v.focal && bottom > h - 185 && left < 175 && compact.matches) ||
      (bottom > h - 69 && left < w / 2 + 215 && right > w / 2 - 215) ||
      (right > w - 65 && (narrow.matches ? bottom > h - 248 : top < h / 2 + 92 && bottom > h / 2 - 92));
    if (obstructed && point.id !== priority) {
      node.hidden = true;
      continue;
    }
    marker.anchor = xyz;
    placements.push({ marker, l: left, t: top, r: right, b: bottom });
  }
  for (const cluster of packPins(placements, simple ? 11 : 4)) {
    const { marker, l, t } = cluster[0];
    const { node } = marker;
    node.hidden = false;
    node.style.transform = 'translate(' + l + 'px,' + t + 'px)';
    for (let i = 1; i < cluster.length; i++) cluster[i].marker.node.hidden = true;
    if (!simple) continue;
    marker.group = cluster.length > 1 ? cluster.map((m) => m.marker) : null;
    const count = marker.group?.length;
    if (count !== marker.lastCount) {
      marker.lastCount = count;
      if (count) node.dataset.count = count;
      else delete node.dataset.count;
      node.title = count ? '查看此处 ' + count + ' 个点位' : node.getAttribute('aria-label');
    }
  }
}
function reset() {
  stopWalk(true);
  landing = null;
  walkPending = false;
  stopMotion();
  const [lo, hi] = zone.bounds;
  camera.distance = 0;
  camera.origin = lo.map((n, i) => (n + hi[i]) / 2);
  camera.orient(defaultAngle(), initialTilt);
  zoom = 1;
  level = profile = null;
  syncLevels();
  ceiling.value = maxHeight;
  request();
}
function pan(dx, dy) {
  if (walking) return;
  const unit = camera.distance ? camera.distance / lens() : 1 / scale;
  camera.move(-dx * unit, -dy * unit);
}
function changeZoom(factor, cx = 0, cy = 0) {
  if (camera.distance) {
    travel(0, 1 - 1 / factor, 0, walking ? 2 : camera.distance);
  } else {
    const next = clamp(zoom * factor, 0.2, 110);
    pan(cx * (zoom / next - 1), cy * (zoom / next - 1));
    zoom = next;
  }
  requestFast();
}
function focusPoint(point) {
  stopWalk(true);
  if (solo) levels(point.xyz);
  camera.origin = point.xyz.slice();
  zoom = Math.max(zoom, solo ? 5 : 2.6);
  if (point.xyz[2] > +ceiling.value) ceiling.value = maxHeight;
  if (camera.distance) {
    camera.distance = 32;
    camera.move(0, 0, -camera.distance);
    plane.focus({ preventScroll: true });
  }
  view();
  if (narrow.matches || w < 760) pan(0, -Math.min(95, h * 0.13));
  request();
}
function surface(px, py, onPath = false) {
  if (!ready || px < 0 || py < 0 || px >= w || py >= h) return;
  const v = view();
  const depth = engine.pick(px / w, py / h, !!v.focal, onPath);
  if (depth === null) return;
  return { point: unproject(px, py, depth, v), depth };
}
function pivot(px, py) {
  if (walking) return;
  const hit = surface(px, py);
  if (!hit) return;
  camera.origin = hit.point;
  if (camera.distance) {
    camera.distance = clamp(hit.depth * 0.35, 2, 42);
    camera.move(0, 0, -camera.distance);
  } else zoom = Math.min(110, zoom * 1.8);
  request();
}
function setView(mode) {
  if (!ready) return;
  if (walking?.track) stopWalk(true);
  if (planner.active) {
    planner.stop();
    camera.orient(defaultAngle(), mode === 'top' ? 0 : 53 * degrees);
    request();
    return;
  }
  if (walking) stopWalk(mode !== 'fly');
  stopMotion();
  if (mode === 'fly') {
    if (solo) switchLayer(false);
    if (!camera.distance) {
      view();
      camera.fly(clamp(lens() / scale, 2, 1800));
    }
  } else {
    if (camera.distance) {
      const hit = surface(w / 2, h / 2);
      if (hit && hit.depth > 0) {
        camera.origin = hit.point;
        zoom = clamp((zoom * lens()) / (scale * Math.max(4, hit.depth)), 0.2, 110);
        camera.distance = 0;
      } else camera.fly(0);
    }
    camera.orient(defaultAngle(), mode === 'top' ? 0 : initialTilt);
  }
  plane.focus({ preventScroll: true });
  request();
}
function travel(strafe, forward, up, step) {
  if (walking) {
    if (!(strafe || forward)) return;
    autoWalk(false);
    // Manual movement leaves the rail. Do not snap back across geometry.
    if (walking.track) follow.hidden = true;
    const { foot, yaw } = walking,
      c = Math.cos(yaw),
      s = Math.sin(yaw);
    walking.foot = routeIndex.move(
      foot,
      (-strafe * c + forward * s) * step,
      (-strafe * s - forward * c) * step
    );
    walkLook();
    requestFast();
    return;
  }
  camera.move(strafe * step, 0, forward * step, up * step);
  camera.distance = clamp(camera.distance - forward * step, 5, 1800);
  requestFast();
}
const regionBar = $('.region-bar');
let previousView;
function sceneMode() {
  regionBar.hidden = !region;
  $('.atlas-map').classList.toggle('isolated', !!region);
  if (!region) return;
  const point = region.point;
  const same = zone.points.filter((p) => p.kind === 'poi' && p.name === point.name);
  const suffix = same.length > 1 ? ' ' + String(same.indexOf(point) + 1).padStart(2, '0') : '';
  $('.region-name').textContent = point.name + suffix + (region.approximate ? ' · 近似范围' : '');
}
function frameRegion() {
  const { point, x0, x1, y0, y1 } = region;
  stopMotion();
  const wasTop = camera.top;
  camera.distance = 0;
  camera.orient(defaultAngle(), wasTop ? 0 : solo ? 23 * degrees : initialTilt);
  const [x, y, z] = point.xyz;
  // Centre on the landmark building, even when the trigger covers a large
  // approach corridor. The wheel can still reveal the entire footprint.
  const width = x1 - x0,
    height = y1 - y0;
  const span = Math.max(width, height);
  const weight = solo ? 0.1 : span > 235 ? 0.22 : 0.54;
  camera.origin = [
    x + ((x0 + x1) / 2 - x) * weight,
    y + ((y0 + y1) / 2 - y) * weight,
    solo ? (level ?? z) : z,
  ];
  zoom = 1;
  view();
  const [sx, sy] = defaultAngle() ? [height, width] : [width, height];
  const fit = Math.min(
    (w - (narrow.matches ? 44 : 108)) / clamp(sx + 14, 48, solo ? (narrow.matches ? 120 : 165) : 288),
    (h - (narrow.matches ? 180 : 188)) / clamp(sy * 0.78 + 34, 48, solo ? 132 : 260)
  );
  zoom = clamp(fit / scale, 0.5, 75);
  view();
  pan(0, Math.min(24, h * 0.05));
}
function enterRegion(point, link = true) {
  stopWalk(true);
  routeIndex = null;
  landing = null;
  walkPending = false;
  clearTimeout(selectDelay);
  if (!region) {
    previousView = { camera: { ...camera }, zoom, solo, height: ceiling.value, level, profile };
  }
  region = landmarkRegion(zone, point);
  levels(point.xyz);
  sceneMode();
  ceiling.value = maxHeight;
  frameRegion();
  query.value = '';
  filter();
  show(point, false, false);
  if (link) urlPoint();
  card.hidden = true;
  $('.region-info').setAttribute('aria-expanded', 'false');
  if (ready) plane.focus({ preventScroll: true });
}
function leaveRegion(restore = true) {
  stopWalk(true);
  routeIndex = null;
  landing = null;
  walkPending = false;
  clearTimeout(selectDelay);
  if (!region) return;
  stopMotion();
  region = null;
  sceneMode();
  show(null);
  if (restore && previousView) {
    Object.assign(camera, previousView.camera);
    zoom = previousView.zoom;
    solo = previousView.solo;
    ceiling.value = previousView.height;
    level = previousView.level;
    profile = previousView.profile;
    syncLevels();
    switchLayer(solo);
  }
  previousView = null;
  filter();
  request();
}
function choosePoint(point, focus = false) {
  if (simple) {
    if (model.active) {
      if (pins.hidden) togglePins();
      model.focus(point.id);
    }
    return;
  }
  stopWalk(true);
  landing = null;
  walkPending = false;
  clearTimeout(selectDelay);
  if (point.kind === 'poi') {
    if (region?.point === point) show(point);
    else enterRegion(point);
  } else {
    if (region && !region.includes(point)) leaveRegion();
    show(point, focus);
  }
}
function stepRegion(direction) {
  if (!region) return;
  const landmarks = zone.points.filter((p) => p.kind === 'poi');
  const next = (landmarks.indexOf(region.point) + direction + landmarks.length) % landmarks.length;
  enterRegion(landmarks[next]);
}
$('.region-prev').onclick = () => stepRegion(-1);
$('.region-next').onclick = () => stepRegion(1);
$('.region-exit').onclick = () => leaveRegion();
$('.region-info').onclick = () => show(!card.hidden && selected === region.point ? null : region.point);
$('.region-name').onclick = () => {
  if (solo) levels(region.point.xyz);
  frameRegion();
  request();
};
$('#material-toggle').onclick = () => {
  painted = !painted;
  $('#material-toggle').setAttribute('aria-pressed', painted);
  request();
};

function urlPoint(id) {
  const url = new URL(location.href);
  if (id) url.searchParams.set('point', id);
  else url.searchParams.delete('point');
  if (region) url.searchParams.set('area', region.point.id);
  else url.searchParams.delete('area');
  history.replaceState(null, '', url);
}
function drawer(open) {
  $('.atlas-index').classList.toggle('open', open && !simple);
  $('.model-index').classList.toggle('open', open && simple);
  $('.open-list').setAttribute('aria-expanded', open);
}
function show(point, focus = false, link = true) {
  selected = point;
  card.hidden = !point;
  locationPreview(point, point && (simple ? pointLabels.get(point) : point.name));
  $('.region-info').setAttribute('aria-expanded', !!point && region?.point === point);
  if (link && !simple) urlPoint(point?.id);
  if (simple) layers.select(point);
  for (const node of document.querySelectorAll('.point-node')) {
    if (node.dataset.id === (point?.id || (simple && model.site?.id)))
      node.setAttribute('aria-current', 'true');
    else node.removeAttribute('aria-current');
  }
  if (point) {
    if (!simple && solo && !focus && point.kind !== 'poi') levels(point.xyz);
    const { kind, name, xyz, en, near, text } = point;
    const note = {
      exit: '候选撤离位置，开放方式和时间以当局为准。',
      lock: '上锁房间，所需权限以当局交互提示为准。',
      area: '标记取自游戏内区域范围，供定位参考。',
      vault: '标记为保险库区域。相同编号可能跨越多个空间。',
      device: '设施候选位置，是否可用取决于模式与事件。',
      cache: '物资候选位置，实际内容随对局变化。',
      mission: '活动或合约的候选位置，具体目标以当局为准。',
      enemy: '敌人可能出现的区域，位置和刷新条件会随对局变化。',
      hazard: '毒素爆炸物的候选位置。是否出现、是否已被触发取决于当局。',
    };
    tone(card, kind);
    $('.point-category').textContent = [types[kind][0], en, near && '附近地标 · ' + near]
      .filter(Boolean)
      .join('  /  ');
    $('.point-card h2').textContent = simple ? pointLabels.get(point) : name;
    $('.point-description').textContent = text || note[kind] || '';
    $('.point-actions code').textContent = xyz
      .map((n, i) => 'XYZ'[i] + ' ' + n.toFixed(simple ? 1 : 0))
      .join('  ');
    card.scrollTop = 0;
    if (focus && pins.hidden) togglePins();
    if (focus && !simple) focusPoint(point);
    drawer(false);
  }
  request();
}
function filter() {
  const q = simple ? layers.search() : query.value.trim().toLowerCase();
  visible = simple
    ? layers.filter(zone)
    : zone.points.filter((p) =>
        q
          ? matches(p, q, types)
          : (!region || region.includes(p)) && enabled.has(p.kind)
      );
  visible.sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
  if (selected && !visible.includes(selected)) show(null);
  if (!simple) {
    $('.toggle-kinds').textContent = enabled.size === kinds.length ? '全部隐藏' : '全部显示';
    for (const btn of document.querySelectorAll('.poi-kinds button'))
      btn.setAttribute('aria-pressed', enabled.has(btn.dataset.type));
    const local = region && !q;
    $('.result-heading h3').textContent = q ? '搜索结果' : local ? '区域内点位' : '点位列表';
    const inScope = local ? zone.points.filter(region.includes) : zone.points;
    $('#result-total').textContent = visible.length + ' / ' + inScope.length;
    for (const btn of document.querySelectorAll('.poi-kinds button')) {
      const n = inScope.filter((p) => p.kind === btn.dataset.type).length;
      btn.querySelector('b').textContent = n;
      btn.disabled = !n;
    }
  }
  const links = document.createDocumentFragment(),
    labels = document.createDocumentFragment();

  if (simple) {
    const back = el('button');
    back.append(icon('layers'), el('span', '全图概览'), el('b', '↖'));
    if (!model.site) back.setAttribute('aria-current', 'true');
    back.onclick = () => $('#model-back').click();
    links.append(back);
  }
  markers = visible.map((point) => {
    const { name, kind, id, xyz } = point;
    const label = pointLabels.get(point);
    const row = el('button', undefined, 'point-node');
    const glyph = icon(symbol(point));
    glyph.classList.add('result-icon');
    row.append(
      glyph,
      el('span', label),
      el('small', simple && point.near ? point.near : 'Z ' + signed(Math.round(xyz[2])))
    );
    row.title = point.near ? '附近地标 · ' + point.near : name;
    row.onclick = () => choosePoint(point, true);
    if (kind === 'poi') row.title = (simple ? '定位' : '单独查看') + label;
    links.append(row);
    const named =
      kind === 'poi' ||
      ((kind === 'area' || kind === 'vault') && (!simple || visible.length < 90)) ||
      visible.length === 1;
    const node = el('button', undefined, 'pin point-node' + (named ? ' named' : ''));
    node.append(icon(symbol(point)));
    if (named) node.append(el('span', simple ? label : name));
    node.title = !simple && kind === 'poi' ? '单独查看' + label : label;
    node.setAttribute('aria-label', label);
    node.tabIndex = -1; // The same actions are keyboard accessible in the index.
    const marker = { point, node, stem: named ? 18 : 9 };
    node.onclick = (e) => {
      if (moved && e.detail) return;
      if (simple && marker.group) {
        show(null);
        layers.group(marker.group);
      } else choosePoint(point);
    };
    for (const item of [row, node]) {
      item.dataset.id = id;
      tone(item, kind);
      if (simple && layers.visited(point)) item.classList.add('visited');
      if (point === selected || (simple && model.site?.id === point.id))
        item.setAttribute('aria-current', 'true');
    }
    labels.append(node);
    return marker;
  });
  if (!visible.length)
    links.append(el('p', q ? '未找到对应点位，试试其他名称。' : '选择上方图层以显示点位。'));
  const target = simple ? $('.model-sites') : list;
  target.replaceChildren(links);
  target.scrollTop = 0;
  pins.replaceChildren(labels);
  measure();
  request();
}
function measure() {
  w = plane.clientWidth;
  h = plane.clientHeight;
  for (const m of markers) m.node.hidden = false;
  for (const m of markers) {
    m.width = m.node.offsetWidth;
    m.height = m.node.offsetHeight;
  }
}
function buildIndex() {
  const counts = new Map(),
    numbers = new Map();
  const group = (p) => p.kind + '/' + p.name;
  for (const p of zone.points) {
    const n = 1 + (counts.get(group(p)) || 0);
    counts.set(group(p), n);
    numbers.set(p, n);
  }
  pointLabels = new Map(
    zone.points.map((p) => [
      p,
      p.name + (counts.get(group(p)) > 1 ? ' ' + String(numbers.get(p)).padStart(2, '0') : ''),
    ])
  );
  const index = zones.findIndex((entry) => entry.slug === zone.slug);
  $('.zone-number span').textContent = String(index + 1).padStart(2, '0') + '   /   ' + zone.en;
  $('#zone-title').textContent = zone.name;
  $('.atlas-map').classList.toggle('night', zone.slug.endsWith('-night'));
  selector.value = zone.slug;
  for (const tab of document.querySelectorAll('.zone-tabs a')) {
    if (tab.dataset.zone === zone.slug) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  query.value = '';
  kinds = Object.keys(types).filter((k) => zone.points.some((p) => p.kind === k));
  enabled = simple
    ? new Set(['poi'])
    : new Set(['poi', 'area', 'lock', 'vault'].filter((k) => kinds.includes(k)));
  $('.poi-kinds').replaceChildren(
    ...kinds.map((kind) => {
      const btn = el('button');
      btn.dataset.type = kind;
      tone(btn, kind);
      btn.append(
        icon(kind),
        el('span', types[kind][0]),
        el('b', zone.points.filter((p) => p.kind === kind).length)
      );
      btn.onclick = () => {
        query.value = '';
        if (enabled.has(kind)) enabled.delete(kind);
        else enabled.add(kind);
        filter();
      };
      return btn;
    })
  );
  if (simple) {
    layers.open(zone);
    filter();
    return;
  }
  const id = new URL(location.href).searchParams.get('point');
  const linked = zone.points.find((p) => p.id === id);
  if (linked) enabled.add(linked.kind);
  filter();
  const areaId = new URL(location.href).searchParams.get('area');
  const linkedArea = zone.points.find((p) => p.kind === 'poi' && p.id === areaId);
  if (linkedArea) enterRegion(linkedArea, false);
  if (linked && (!region || region.includes(linked))) show(linked, linked !== linkedArea, false);
}

function fail(error) {
  if (error.name === 'AbortError') return;
  status.hidden = false;
  status.textContent = '地图加载失败，点击重试';
  status.onclick = () => location.reload();
  console.error(error);
}
async function openZone() {
  if (planner.active) {
    planner.close();
    solo = true;
  }
  model.leave();
  $('#experience').disabled = true;
  $('#routes-toggle').disabled = true;
  stopWalk(true);
  routeIndex = null;
  landing = null;
  walkPending = false;
  clearTimeout(selectDelay);
  controller?.abort();
  const { signal } = (controller = new AbortController());
  zone = zones.find((z) => z.slug === location.pathname.replace(/^\/(?:en|zh-hant)\//, '/').split('/')[2]) || zones[0];
  ready = false;
  clearTimeout(settle);
  fast = false;
  const params = new URLSearchParams(location.search);
  // Resolve only published contract markers. Do not add them to ordinary maps
  // or permanently mutate the zone when switching maps within this page.
  const contractSite = params.get('site') || params.get('point');
  if (contractSite?.startsWith('ct-')) {
    try {
      const response = await fetch('/contracts/data.json' + version, { signal });
      const data = await response.json();
      if (signal.aborted) return;
      const point = data.maps[zone.slug]?.points[contractSite];
      if (point) {
        const pin = {
          id: contractSite, kind: 'mission', name: point.device || '当前合约', en: 'Contract',
          source: contractSite, xyz: point.xyz, near: point.near, text: point.name,
          view: point.view && '/contracts/views/' + zone.slug + '/' + point.view,
        };
        zone = { ...zone, points: [...zone.points, pin] };
      }
    } catch (error) {
      if (signal.aborted) return;
      console.warn('合约点位加载失败，继续打开地图', error);
    }
  }
  setupExperience(
    !params.has('point') && !params.has('area') && !params.has('route') && params.get('mode') !== 'map'
  );
  if (solo === undefined || simple) solo = true;
  detailLoad = null;
  pending.hidden = true;
  art = null;
  meshes = [];
  region = null;
  previousView = null;
  sceneMode();
  drawer(false);
  show(null, false, false);
  engine.set([]);
  canvas.hidden = true;
  delete plane.dataset.renderer;
  status.hidden = false;
  status.textContent = '正在加载' + zone.name + '…';
  document.title = zone.name + ' · 3D 互动地图 · 《失落星船：马拉松》中文站';
  ceiling.min = zone.bounds[0][2];
  maxHeight = zone.bounds[1][2] + 46;
  ceiling.max = maxHeight;
  reset();
  buildIndex();
  syncMode();
  const { slug, scene } = zone;
  const files = [slug + '.nav', scene + '.blocks'];
  if (ground.has(scene)) files.push(scene + '.base');
  // Start with the small base (or blocks) so the first visit never races
  // the multi-megabyte scene. Keep the renderer's nav / blocks / base order.
  const guide = [];
  for (let i = files.length - 1; i >= 0; i--) {
    guide[i] = assetSource(files[i] + '.bin', signal).then(source => fetchMesh(source, signal));
  }
  // Store failures until the fallback meshes are ready, including rapid map changes.
  preload = simple ? readDetail(zone, signal).catch((error) => ({ error })) : null;
  const loaded = await Promise.all(guide);
  if (signal.aborted) return;
  for (const mesh of loaded.slice(1)) mesh.context = true;
  if (ground.has(scene)) loaded.at(-1).land = true;
  meshes = loaded;
  lastDraw = null;
  engine.set(meshes, null);
  if (selected || region) levels((selected || region.point).xyz);
  canvas.hidden = false;
  ready = true;
  status.hidden = true;
  syncMode();
  $('#routes-toggle').disabled = false;
  $('#experience').disabled = false;
  if (simple) model.open(zone, meshes[0]);
  else if (!region && !selected && params.has('route')) enterRoutes();
  paint();
  plane.dataset.renderer = engine.gpu ? 'webgl' : 'canvas';
  if (!solo && !simple) switchLayer(false);
}
async function sceneMeshes(files, signal) {
  const sources = await Promise.all(files.map(name => assetSource(name + '.bin', signal)));
  signal.throwIfAborted();
  const fallback = () => Promise.all(sources.map(source => fetchMesh(source, signal)));
  if (!window.Worker) return fallback();
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL('./mesh-worker.js' + version, import.meta.url), { type: 'module' });
    } catch {
      resolve(fallback());
      return;
    }
    const dispose = () => {
      signal.removeEventListener('abort', cancel);
      worker.terminate();
    };
    const cancel = () => {
      dispose();
      reject(new DOMException('地图已切换', 'AbortError'));
    };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }) => {
      dispose();
      if (data.error) reject(new Error(data.error));
      else resolve(data.meshes);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      dispose();
      if (signal.aborted) reject(signal.reason);
      else resolve(fallback());
    };
    worker.postMessage(sources);
  });
}
async function readDetail({ scene, slug }, signal) {
  const files = [scene + '.scene'];
  if (scene === 'dire-marsh') files.push(slug + '.detail');
  const land = ground.has(scene);
  if (land) files.push(scene + '.land');
  const manifest = surfaces[scene];
  const [loaded, strip, soil] = await Promise.all([
    sceneMeshes(files, signal),
    assetSource(scene + '.paint.webp', signal).then(source => loadSurface(source, signal)),
    land ? assetSource(scene + '.land.webp', signal).then(source => loadSurface(source, signal)) : null,
  ]);
  if (signal.aborted) return;
  if (strip.height !== strip.width * manifest.tiles.length) throw new Error('地图材质版本不匹配');
  if (land) loaded.at(-1).land = true;
  const materials = {
    strip,
    soil,
    extent: land ? [...manifest.ground.origin, manifest.ground.span] : [0, 0, 1],
  };
  return { loaded, materials };
}
async function loadDetail(zone, signal) {
  const task = preload || readDetail(zone, signal);
  preload = null;
  const result = await task;
  if (signal.aborted) return;
  if (result.error) throw result.error;
  const { loaded, materials } = result;
  const full = meshes.concat(loaded);
  lastDraw = null;
  engine.set(full, materials);
  meshes = full;
  art = materials;
}
function switchLayer(guide, fromFloor = false) {
  if (!zone) return;
  if (walking && guide) stopWalk(true);
  walkPending = fromFloor;
  solo = guide || fromFloor;
  if (!fromFloor) landing = null;
  pending.hidden = true;
  if (guide && camera.distance) setView('3d');
  if (ready && !guide && !art) {
    pending.textContent = simple ? '正在加载建筑与地表材质…' : '实景加载中…';
    pending.hidden = false;
    if (!detailLoad) {
      const signal = controller.signal;
      detailLoad = loadDetail(zone, signal)
        .then(() => {
          if (signal.aborted) return;
          detailLoad = null;
          pending.hidden = true;
          if (walkPending) startWalk();
          syncMode();
          request();
        })
        .catch((error) => {
          if (signal.aborted) return;
          detailLoad = null;
          lastDraw = null;
          engine.set(meshes, null);
          walkPending = false;
          solo = true;
          if (camera.distance) setView('3d');
          syncMode();
          pending.hidden = false;
          if (planner.active) planner.useGuide();
          if (model.active) model.failure();
          pending.hidden = false;
          pending.textContent = simple
            ? '当前为简化预览，点「游戏材质」重试'
            : '实景未加载，点击「实景」重试';
          console.warn(error);
          request();
        });
    }
  }
  syncMode();
  request();
}
function navigate(slug) {
  const search = planner.active ? '?route=auto' : simple ? '' : '?mode=map';
  history.pushState(null, '', '/map/' + slug + '/' + search);
  openZone().catch(fail);
}
// Movement is only scheduled while a control is held. Releasing the window,
// changing the map, or focusing the search field must also release the keys.
const held = new Set(),
  lifts = new Map();
const stick = $('.fly-stick');
let stickId,
  joystick = [0, 0],
  motion = 0,
  lastTime = 0;
function stopMotion() {
  autoWalk(false);
  held.clear();
  lifts.clear();
  stopStick();
  cancelAnimationFrame(motion);
  motion = 0;
}
function startMotion() {
  if (motion) return;
  lastTime = performance.now();
  motion = requestAnimationFrame(advance);
}
function advance(now) {
  motion = 0;
  if (!ready || !camera.distance || (!walking?.auto && !held.size && !lifts.size && !joystick.some(Boolean))) return;
  const dt = clamp((now - lastTime) / 1000, 0, 0.25);
  lastTime = now;
  const key = (k) => Number(held.has(k));
  const dx = key('KeyD') - key('KeyA') + key('ArrowRight') - key('ArrowLeft') + joystick[0];
  const dy = key('KeyW') - key('KeyS') + key('ArrowUp') - key('ArrowDown') + joystick[1];
  const dz = walking ? 0 : key('KeyE') - key('KeyQ') + [...lifts.values()].reduce((a, b) => a + b, 0);
  const speed =
    (walking ? 8 : clamp(camera.distance * 0.92, 10, 280)) *
    (key('ShiftLeft') || key('ShiftRight') || (walking && sprinting()) ? (walking ? 2 : 3) : 1);
  if (dx || dy || dz) travel(dx, dy, dz, (dt * speed) / Math.max(1, Math.hypot(dx, dy, dz)));
  else if (walking?.auto) {
    const { track } = walking;
    walking.at = Math.min(track.length, walking.at + dt * speed);
    walking.foot = track.sample(walking.at);
    const diff = track.heading(walking.at) - walking.yaw;
    walking.yaw += Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-10 * dt));
    if (walking.at === track.length) {
      autoWalk(false);
      follow.disabled = true;
    }
    walkLook();
    requestFast();
  }
  motion = requestAnimationFrame(advance);
}
function steer(e) {
  if (e.pointerId !== stickId) return;
  const r = stick.getBoundingClientRect(),
    radius = r.width * 0.32;
  const dx = e.clientX - r.left - r.width / 2,
    dy = e.clientY - r.top - r.height / 2;
  const norm = Math.max(radius, Math.hypot(dx, dy));
  joystick = [dx / norm, -dy / norm];
  stick.firstChild.style.transform =
    'translate(' + (dx * radius) / norm + 'px,' + (dy * radius) / norm + 'px)';
  startMotion();
}
function stopStick() {
  stickId = undefined;
  joystick = [0, 0];
  stick.firstChild.style.transform = '';
}
stick.onpointerdown = (e) => {
  if (!camera.distance || stickId != null) return;
  stickId = e.pointerId;
  stick.setPointerCapture(stickId);
  steer(e);
};
stick.onpointermove = steer;
stick.onlostpointercapture =
  stick.onpointerup =
  stick.onpointercancel =
    (e) => {
      if (stickId === e.pointerId) stopStick();
    };
for (const btn of document.querySelectorAll('[data-lift]')) {
  btn.onpointerdown = (e) => {
    if (!camera.distance) return;
    btn.setPointerCapture(e.pointerId);
    lifts.set(e.pointerId, +btn.dataset.lift);
    startMotion();
  };
  btn.onpointerup = btn.onpointercancel = btn.onlostpointercapture = (e) => lifts.delete(e.pointerId);
  btn.onclick = (e) => {
    if (!e.detail && camera.distance) travel(0, 0, +btn.dataset.lift, 2);
  };
}
window.addEventListener('blur', stopMotion);
document.addEventListener('visibilitychange', stopMotion);
document.addEventListener('focusin', (e) => {
  if (!e.target.closest('.atlas-map')) stopMotion();
});
window.addEventListener('keyup', (e) => held.delete(e.code));
document.addEventListener('keydown', (e) => {
  if (!ready || !camera.distance || e.ctrlKey || e.metaKey || e.altKey || !e.target.closest('.atlas-map'))
    return;
  if (e.code.startsWith('Arrow') || ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
    if (!e.code.startsWith('Shift')) e.preventDefault();
    held.add(e.code);
    startMotion();
  }
});
const pointers = new Map();
let moved = false,
  dragOrbit,
  start;
function gesture() {
  const [a, b] = [...pointers.values()];
  if (!b) return { x: a.clientX, y: a.clientY, target: a.target };
  const dx = a.clientX - b.clientX,
    dy = a.clientY - b.clientY;
  return {
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
    size: Math.hypot(dx, dy),
    angle: Math.atan2(dy, dx),
  };
}
function startGesture() {
  start = gesture();
  dragOrbit = null;
  const [pointer] = pointers.values();
  // Capture the visible surface before a pending redraw can replace the preview.
  if (pointers.size === 1 && !camera.distance && !camera.top && !(pointer.buttons & 6) && !pointer.shiftKey)
    dragOrbit = beginOrbit();
}
function beginOrbit() {
  const rect = plane.getBoundingClientRect();
  const x = start.x - rect.left, y = start.y - rect.top;
  // A raised label can cover an unrelated surface further away.
  const pin = start.target.closest('.pin');
  const anchor = pin && markers.find((marker) => marker.node === pin)?.anchor;
  const point = anchor || (lastDraw && !canvas.hidden && surface(x, y)?.point);
  return camera.startOrbitDrag(y - h / 2, point);
}
plane.addEventListener('pointerdown', (e) => {
  if (!ready || pointers.size >= 2) return;
  if (planner.active) {
    planner.stop();
    planner.hideSettings();
  }
  if (e.button === 1) e.preventDefault();
  plane.focus({ preventScroll: true });
  pointers.set(e.pointerId, e);
  moved = pointers.size > 1;
  startGesture();
  if (!e.target.closest('button')) plane.setPointerCapture(e.pointerId);
});
plane.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId) || !ready) return;
  pointers.set(e.pointerId, e);
  const next = gesture(),
    dx = next.x - start.x,
    dy = next.y - start.y;
  if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
  moved = true;
  if (!plane.hasPointerCapture(e.pointerId)) plane.setPointerCapture(e.pointerId);
  plane.classList.add('drag');
  if (pointers.size === 2) {
    if (start.size > 1 && next.size > 1) {
      // Keep the same world point under the midpoint throughout a pinch and twist.
      const rect = plane.getBoundingClientRect();
      const cx = rect.left + w / 2,
        cy = rect.top + h / 2;
      view();
      pan(cx - start.x, cy - start.y);
      changeZoom(next.size / start.size);
      if (!walking) camera.roll(next.angle - start.angle);
      view();
      pan(next.x - cx, next.y - cy);
    } else pan(dx, dy);
  } else if ((camera.top && !dragOrbit) || (!walking && e.buttons & 6) || (e.shiftKey && !camera.distance)) pan(dx, dy);
  else {
    const sensitivity = ((camera.distance ? -1 : 1) * Math.PI) / Math.max(280, Math.min(w, h) * 0.84);
    const yaw = dx * sensitivity;
    if (walking) {
      autoWalk(false);
      walking.yaw += yaw;
      walking.tilt = clamp(walking.tilt + dy * sensitivity, 0.15, Math.PI - 0.15);
      walkLook();
    } else if (camera.distance) camera.orbit(yaw, dy * sensitivity);
    else {
      // A drag that started with Shift can switch from panning to orbiting.
      dragOrbit ??= beginOrbit();
      let pitch = dy * sensitivity;
      if (simple) {
        const tilt = Math.acos(clamp(camera.eye[2], -1, 1));
        pitch = tilt - clamp(tilt - pitch, 0.04, Math.PI * 0.5);
      }
      dragOrbit(yaw, pitch);
    }
  }
  start = next;
  requestFast();
});
function endPointer(e) {
  if (e.type === 'lostpointercapture' && e.target !== plane) return;
  if (!pointers.delete(e.pointerId)) return;
  if (pointers.size) startGesture();
  else plane.classList.remove('drag');
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
  plane.addEventListener(event, endPointer);
plane.addEventListener('dblclick', (e) => {
  clearTimeout(selectDelay);
  if (moved || !ready || e.target.closest('.floor-start,.route-label')) return;
  const pin = e.target.closest('.pin');
  if (pin) {
    const point = visible.find((p) => p.id === pin.dataset.id);
    if (point) choosePoint(point, true);
    return;
  }
  const r = plane.getBoundingClientRect();
  pivot(e.clientX - r.left, e.clientY - r.top);
});
plane.addEventListener('contextmenu', (e) => e.preventDefault());
plane.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (!ready) return;
    const r = plane.getBoundingClientRect();
    changeZoom(
      Math.exp(-clamp(e.deltaY * (e.deltaMode ? 15 : 1), -200, 200) * 0.0022),
      e.clientX - r.left - w / 2,
      e.clientY - r.top - h / 2
    );
  },
  { passive: false }
);
plane.addEventListener('click', (e) => {
  if (planner.active || moved || e.target.closest('.pin,.floor-start') || !ready) return;
  if (model.active) {
    if (!$('.pin-group').hidden) return layers.closeGroup();
    if (!card.hidden) return show(null);
    if (e.detail > 1) return;
    const r = plane.getBoundingClientRect();
    const hit = surface(e.clientX - r.left, e.clientY - r.top);
    if (hit && (model.separated || !model.site)) model.pick(hit.point);
    return;
  }
  if (!card.hidden) {
    show(null);
    return;
  }
  if (solo && e.detail < 2) {
    const r = plane.getBoundingClientRect(),
      hit = surface(e.clientX - r.left, e.clientY - r.top, true);
    if (hit) {
      clearTimeout(selectDelay);
      selectDelay = setTimeout(() => {
        if (!ready || !solo) return;
        selectLanding(hit.point);
      }, 215);
    }
  }
});
function action(name) {
  if (!ready) return;
  if (name === 'in') changeZoom(1.35);
  if (name === 'out') changeZoom(1 / 1.35);
  if (name === 'reset') {
    if (model.active) return model.reset();
    if (planner.active) return planner.focus('route', zone.access ? 'top' : '3d');
    leaveRegion(false);
    show(null);
    reset();
  }
  if (name === 'rotate') camera.roll(30 * degrees);
  if (name === 'reset') request();
  else requestFast();
}
function rotateByKey(angle) {
  if (planner.active) planner.stop();
  // Positive world yaw moves the near side of the map to the left.
  camera.orbit(angle * degrees, 0);
}
plane.addEventListener('keydown', (e) => {
  if (!ready || e.ctrlKey || e.metaKey || e.altKey) return;
  if ((simple || planner.active) && ['PageUp', 'PageDown'].includes(e.key)) {
    if (planner.active) {
      e.preventDefault();
      planner.shiftDeck(e.key === 'PageUp' ? 1 : -1);
    } else if (simple) {
      e.preventDefault();
      model.step(e.key === 'PageUp' ? 1 : -1);
    }
    return;
  }
  const keys = {
    ArrowLeft: () => pan(45, 0),
    ArrowRight: () => pan(-45, 0),
    ArrowUp: () => pan(0, 45),
    ArrowDown: () => pan(0, -45),
    q: () => rotateByKey(15),
    e: () => rotateByKey(-15),
    Home: () => action('reset'),
    PageUp: () => changeLevel(1),
    PageDown: () => changeLevel(-1),
    '+': () => action('in'),
    '=': () => action('in'),
    '-': () => action('out'),
  };
  if (camera.distance && (e.code.startsWith('Arrow') || ['KeyQ', 'KeyE'].includes(e.code))) return;
  if (Object.hasOwn(keys, e.key)) {
    e.preventDefault();
    keys[e.key]();
    requestFast();
  }
});
document.addEventListener('keydown', (e) => {
  if ($('dialog[open]')) return;
  if (
    e.code === 'KeyH' &&
    ready &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    !e.repeat &&
    !e.target.closest?.('input,textarea,select,[contenteditable]')
  ) {
    togglePins();
    return;
  }
  if (
    region &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    !e.repeat &&
    !e.target.closest?.('input,textarea,select') &&
    ['[', ']'].includes(e.key)
  )
    stepRegion(e.key === ']' ? 1 : -1);
  if (e.key !== 'Escape' || !zone) return;
  if (walking) return stopWalk(true);
  if (planner.active) {
    if ($('.atlas').classList.contains('route-settings')) planner.hideSettings();
    else exitRoutes();
    return;
  }
  if (simple) {
    if ($('.model-index').classList.contains('open')) drawer(false);
    else if (!$('.pin-group').hidden) layers.closeGroup();
    else if (!card.hidden) show(null);
    else if (model.active) model.escape();
    return;
  }
  if ($('.atlas-index').classList.contains('open')) drawer(false);
  else if (landing) {
    landing = null;
    walkPending = false;
    request();
  } else if (region && !card.hidden) show(null);
  else if (region) leaveRegion();
  else if (solo && level !== null && card.hidden) setLevel(null);
  else if (camera.distance && !selected) setView('3d');
  else if (query.value) {
    query.value = '';
    filter();
  } else show(null);
});
for (const btn of document.querySelectorAll('.map-tools button'))
  btn.onclick = () => action(btn.dataset.action);
$('.map-compass').onclick = () => {
  if (!ready) return;
  if (walking) {
    walking.yaw = defaultAngle();
    walkLook();
  } else camera.orient(defaultAngle(), camera.top ? 0 : initialTilt);
  request();
};
for (const mode of ['3d', 'top', 'fly']) $('#view-' + mode).onclick = () => setView(mode);
$('#walkable').onclick = () => {
  if (!solo && (selected || region)) levels((selected || region.point).xyz);
  switchLayer(true);
};
$('#scene-mode').onclick = () => switchLayer(false);
ceiling.oninput = () => {
  if (selected && selected.xyz[2] > +ceiling.value) show(null);
  requestFast();
};
$('.height-all').onclick = () => {
  ceiling.value = ceiling.max;
  request();
};
$('.open-list').onclick = () => drawer($('.open-list').getAttribute('aria-expanded') !== 'true');
$('.close-list').onclick = () => drawer(false);
$('.atlas-map').addEventListener('pointerdown', () => drawer(false), true);
$('.atlas-help').onclick = () => $('.atlas-guide').showModal();
setupIntros(() => zone?.slug, version);
$('.close-card').onclick = () => show(null);
$('.point-focus').onclick = () => (simple ? model.focus(selected.id) : focusPoint(selected));
$('#pin-near').onclick = () => {
  if (!simple || !selected) return;
  const center = selected;
  show(null);
  layers.nearby(zone.points, center, pointLabels);
};
$('.point-cut').onclick = () => {
  if (simple) {
    model.focus(selected.id, true);
    show(null);
    return;
  }
  if (solo) switchLayer(false);
  ceiling.value = Math.ceil(selected.xyz[2] + 3);
  focusPoint(selected);
};
for (const btn of [$('.point-share'), $('#route-share')])
  btn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      btn.textContent = '已复制';
      setTimeout(() => btn.replaceChildren(icon('link')), 1500);
    } catch {
      window.prompt(planner.active ? '复制路线链接' : '复制点位链接', location.href);
    }
  };
$('.toggle-kinds').onclick = () => {
  if (!zone) return;
  query.value = '';
  enabled = enabled.size === kinds.length ? new Set() : new Set(kinds);
  filter();
};
query.oninput = () => {
  if (zone) filter();
};
query.onkeydown = (e) => {
  if (e.key === 'Enter' && visible?.length) choosePoint(visible[0], true);
};
selector.onchange = () => navigate(selector.value);
window.addEventListener('popstate', () => {
  if (zones) openZone().catch(fail);
});
compact.addEventListener('change', () => drawer(false));
new ResizeObserver(() => {
  measure();
  request();
}).observe(plane);
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  ready = false;
  status.hidden = false;
  status.textContent = '正在恢复地图…';
});
canvas.addEventListener('webglcontextrestored', () => {
  engine = renderer(canvas);
  lastDraw = null;
  engine.set(meshes, art);
  ready = !!meshes.length;
  status.hidden = ready;
  request();
});
async function init() {
  engine = renderer(canvas);
  const [data, materials] = await Promise.all(
    ['zones', 'surfaces'].map(async (name) => (await fetch('/map/atlas/' + name + '.json' + version)).json())
  );
  surfaces = materials;
  assetVersions = data.assets;
  assetFiles = data.files;
  zones = data.zones;
  for (const zone of zones) zone.points.push(...accessPoints(zone));
  $('.atlas-source span').textContent = data.build;
  $('.map-scale').replaceChildren(document.createTextNode(''), el('span', undefined, 'scale-line'));
  for (const { slug, name } of zones) {
    const link = el('a', name);
    link.href = '/map/' + slug + '/';
    link.dataset.zone = slug;
    link.onclick = (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      navigate(slug);
    };
    $('.zone-tabs').append(link);
    selector.add(new Option(name, slug));
  }
  await openZone();
}
init().catch(fail);
