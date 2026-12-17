// The building viewer clips existing geometry. Heights are representative
// concentrations of walkable space, not official storey names.
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
export function footprint(point, radius) {
  const [x, y] = point.xyz;
  return {
    point,
    square: true,
    x0: x - radius,
    x1: x + radius,
    y0: y - radius,
    y1: y + radius,
    low: -2000,
    high: 2000,
    contains(px, py, pad = 0) {
      return Math.abs(x - px) <= radius + pad && Math.abs(y - py) <= radius + pad;
    },
  };
}
export function splitHeights(mesh, box, span, anchor) {
  const { vertices: v, indices: f } = mesh;
  // A different room can occupy the same X/Y footprint many decks above.
  // Limit suggested heights to the landmark's actual vertical envelope.
  const volumes = box?.point.regions;
  const minZ = volumes?.length ? Math.min(...volumes.map((r) => r.z[0])) - 1 : -Infinity;
  const maxZ = volumes?.length ? Math.max(...volumes.map((r) => r.z[1])) + 1 : Infinity;
  const area = new Map();
  let bottom = Infinity,
    roof = -Infinity;
  for (let i = 0; i < f.length; i += 3) {
    const a = f[i] * 3,
      b = f[i + 1] * 3,
      c = f[i + 2] * 3;
    const x = (v[a] + v[b] + v[c]) / 3,
      y = (v[a + 1] + v[b + 1] + v[c + 1]) / 3;
    if (box && !box.contains(x, y)) continue;
    const weight =
      Math.abs((v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (v[b + 1] - v[a + 1])) * 0.5;
    if (weight < 0.001) continue;
    const z = Math.round((v[a + 2] + v[b + 2] + v[c + 2]) / 3);
    if (z < minZ || z > maxZ) continue;
    bottom = Math.min(bottom, z);
    roof = Math.max(roof, z);
    const center = box ? 1 / (1 + (8 * ((x - anchor[0]) ** 2 + (y - anchor[1]) ** 2)) / (span * span)) : 1;
    area.set(z, (area.get(z) || 0) + weight * center);
  }
  const heights = [...area.keys()];
  if (!heights.length) {
    const h = Math.round(anchor[2]);
    return { bands: [], floor: h, low: h - 15, high: h + 24 };
  }
  const score = (h) => area.get(h) + 0.4 * ((area.get(h - 1) || 0) + (area.get(h + 1) || 0));
  heights.sort((a, b) => score(b) - score(a));
  const major = heights.filter((h) => score(h) > score(heights[0]) * 0.035);
  const floor = box
    ? major.reduce((a, b) => (Math.abs(b - anchor[2]) < Math.abs(a - anchor[2]) ? b : a))
    : heights[0];
  const chosen = [floor];
  for (const z of major) {
    if (chosen.length >= 3) break;
    if (chosen.every((h) => Math.abs(z - h) >= 4)) chosen.push(z);
  }
  chosen.sort((a, b) => a - b);
  // Put cuts just below the next dominant landing, so that both its
  // walkable surface and the supporting slab travel together.
  const spacing = Math.max(8, span * 0.52);
  const bands = chosen.map((height, i) => {
    const low = i ? height - 0.85 : bottom - 2;
    const high = i + 1 === chosen.length ? height + 3.1 : chosen[i + 1] - 0.85;
    return { low, high, height, shift: (i - (chosen.length - 1) / 2) * spacing };
  });
  const stops = [...chosen];
  for (const z of major) if (stops.every((h) => Math.abs(z - h) >= 3)) stops.push(z);
  stops.sort((a, b) => a - b);
  return { bands, floor, low: bottom - 2, high: roof + 12, stops };
}

const $ = (s) => document.querySelector(s);
const all = (s) => [...document.querySelectorAll(s)];
const labels = (n) => (n === 3 ? ['下部', '中部', '上部'] : n === 2 ? ['下部', '上部'] : ['地面']);
const pressed = (btn, on) => btn.setAttribute('aria-pressed', on);
const degrees = Math.PI / 180;
export function createStructure({
  el,
  onSite,
  project,
  request,
  fast,
  frame,
  detail,
  angle,
  drawer,
  shiftHeight,
}) {
  const root = $('.atlas'),
    index = $('.model-sites'),
    local = $('.model-local'),
    tip = $('.model-tip');
  const locator = $('#model-locator'),
    inset = locator.querySelector('canvas'),
    rect = locator.querySelector('rect'),
    pointer = locator.querySelector('path');
  const cuts = $('.model-cut'),
    slider = $('#model-slice'),
    axis = $('#model-axis'),
    toolbar = $('.model-bands'),
    badge = $('.model-labels');
  const floorButton = $('#model-floor'),
    texture = $('.model-texture');
  let zone,
    mesh,
    points,
    site,
    box,
    profile,
    radius,
    deck,
    mode = 'outside',
    isolate = -1,
    look = '3d',
    flip = 1,
    autoFloor = true,
    floors = false,
    painted = true,
    cropped = false,
    active = false,
    mini;
  const whole = () => zone.bounds[0].map((n, i) => (n + zone.bounds[1][i]) / 2);
  const width = () =>
    box ? 2 * radius : Math.max(...zone.bounds[1].slice(0, 2).map((n, i) => n - zone.bounds[0][i]));
  const anchor = () => site?.xyz || whole();
  const bounds = () =>
    box
      ? [
          [box.x0, box.y0, profile.low],
          [box.x1, box.y1, profile.high],
        ]
      : zone.bounds;
  const expanded = () => mode === 'split' && isolate < 0;
  function coordinate() {
    const c = Math.round(Math.cos(angle())),
      s = Math.round(Math.sin(angle()));
    return axis.value === 'z' ? [0, 0, 1] : axis.value === 'x' ? [-c, -s, 0] : [-s, c, 0];
  }
  function plane() {
    if (mode !== 'cut') return [0, 0, 0, 2000];
    return [...coordinate().map((n) => n * flip), +slider.value * flip];
  }
  function slices() {
    if (mode !== 'split') return [{ low: -2000, high: 2000, shift: 0 }];
    if (isolate < 0) return profile.bands;
    const height = profile.stops[deck];
    return [{ low: height - 1.25, high: height + 2.65, shift: 0, height }];
  }
  function resizeCut() {
    const [lo, hi] = bounds(),
      a = coordinate(),
      k = a.findIndex((x) => x !== 0);
    const range = [lo[k] * a[k], hi[k] * a[k]].sort((a, b) => a - b);
    slider.min = range[0];
    slider.max = range[1];
    slider.value = axis.value === 'z' ? profile.floor + 2.55 : (range[0] + range[1]) / 2;
    flip = 1;
    updateCut();
  }
  function updateCut() {
    const label =
      axis.value === 'z'
        ? Math.round(+slider.value) + ' m'
        : Math.round((100 * (+slider.value - +slider.min)) / (+slider.max - +slider.min)) + '%';
    $('output[for=model-slice]').textContent = label;
    slider.setAttribute('aria-valuetext', label);
    pressed($('#model-flip'), flip < 0);
  }
  function remember() {
    const url = new URL(location.href);
    for (const k of ['area', 'point', 'route', 'alt', 'mode', 'site', 'model']) url.searchParams.delete(k);
    if (site && cropped) url.searchParams.set('crop', '1');
    else url.searchParams.delete('crop');
    if (site) url.searchParams.set('site', site.id || site.xyz.map((n) => n.toFixed(1)).join(','));
    if (mode !== 'outside') url.searchParams.set('model', mode);
    if (
      mode === 'cut' &&
      site &&
      axis.value === 'z' &&
      look === 'top' &&
      Math.abs(+slider.value - site.xyz[2] - 3) < 0.26 &&
      flip === 1
    )
      url.searchParams.set('at', 'point');
    else url.searchParams.delete('at');
    if (url.href !== location.href) history.replaceState(null, '', url);
  }
  function update() {
    remember();
    local.hidden = !site;
    locator.hidden = !site;
    $('#model-crop').hidden = mode !== 'outside';
    pressed($('#model-crop'), cropped);
    if (site) {
      $('.model-local strong').textContent = site.label;
      $('.model-local span').textContent = radius * 2 + ' m';
      $('#model-less').disabled = radius <= 20;
      $('#model-more').disabled = radius >= 130;
      const [x, y] = mini.xy(site.xyz),
        r = radius * mini.scale;
      rect.setAttribute('x', x - r);
      rect.setAttribute('y', y - r);
      rect.setAttribute('width', r * 2);
      rect.setAttribute('height', r * 2);
    }
    root.classList.toggle('local-model', !!site);
    root.classList.toggle('model-expanded', expanded());
    for (const b of index.querySelectorAll('button')) {
      if (!site ? !b.dataset.id : site.id && site.id === b.dataset.id) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    }
    for (const b of all('[data-model]')) pressed(b, mode === b.dataset.model);
    for (const b of all('[data-look]')) pressed(b, look === b.dataset.look);
    pressed(floorButton, floors);
    pressed(texture, painted);
    cuts.hidden = mode !== 'cut';
    toolbar.hidden = mode !== 'split';
    $('.model-heights').hidden = mode !== 'split' || isolate < 0;
    if (!$('.model-heights').hidden) {
      $('.model-heights strong').textContent = '地面高度 ' + profile.stops[deck] + ' m';
      $('#model-below').disabled = deck <= 0;
      $('#model-above').disabled = deck >= profile.stops.length - 1;
    }
    badge.replaceChildren();
    toolbar.replaceChildren();
    if (mode === 'split') {
      const names = labels(profile.bands.length);
      for (let i = -1; i < profile.bands.length; i++) {
        const b = el('button', i < 0 ? '全部展开' : names[i]);
        pressed(b, i === isolate);
        if (i >= 0) b.title = '主要通行高度约 ' + profile.bands[i].height + ' m';
        b.onclick = () => choose(i);
        toolbar.append(b);
        if (i >= 0 && expanded()) {
          const label = el('button', names[i] + ' · ' + profile.bands[i].height + ' m');
          label.onclick = () => choose(i);
          badge.append(label);
        }
      }
    }
    tip.textContent =
      mode === 'cut'
        ? '拖动滑块移开遮挡，橙色标出切口'
        : mode === 'split'
          ? expanded()
            ? '点一段单独看 · 按通行高度分段，不代表实际楼层'
            : '点「全部展开」对照上下位置'
          : site
            ? cropped
              ? '加减号调整范围 · 关闭「独显」恢复周围建筑'
              : '点「独显」单独看此处 · 加减号调整范围'
            : matchMedia('(pointer:coarse)').matches
              ? '点地标或建筑看局部 · 单指旋转 · 双指缩放'
              : '点地标或建筑看局部 · 拖动旋转 · 滚轮缩放';
    request();
  }
  function reposition() {
    const [lo, hi] = bounds();
    let low = profile.low,
      high = profile.high;
    if (mode === 'split') {
      const bands = slices();
      low = bands[0].low + bands[0].shift;
      high = bands.at(-1).high + bands.at(-1).shift;
    } else if (box && mode === 'outside' && !cropped) {
      low = site.xyz[2] - radius * 0.28;
      high = site.xyz[2] + radius * 0.28;
    } else if (!box) {
      low = lo[2];
      high = hi[2];
    }
    const center = anchor().slice();
    center[2] = (low + high) / 2;
    const tilt = look === 'top' ? 0 : look === 'side' ? 88 : expanded() ? 71 : mode === 'cut' ? 40 : 48;
    const yaw = look === '3d' ? -0.48 : 0;
    frame({ center, lo, hi, low, high, tilt: tilt * degrees, yaw, expanded: expanded(), site });
  }
  function choose(i) {
    isolate = i;
    if (i >= 0) deck = profile.stops.indexOf(profile.bands[i].height);
    look = i < 0 ? '3d' : 'top';
    update();
    reposition();
  }
  function changeMode(next) {
    if (next === 'split' && !profile.bands.length) {
      tip.textContent = '当前范围没有通行面，请扩大范围或选择另一栋建筑。';
      return;
    }
    if (next !== 'outside') onSite(null);
    mode = next;
    isolate = -1;
    if (autoFloor) floors = mode !== 'outside';
    if (mode === 'cut') resizeCut();
    if (expanded()) look = '3d';
    update();
    reposition();
  }
  function select(p, keepSize = false) {
    if (!active) return;
    drawer(false);
    const changed = p !== site;
    site = p || null;
    if (!keepSize || changed) onSite(site);
    if (!site) cropped = false;
    if (!keepSize)
      radius = zone.slug === 'limbo' ? 30 : zone.slug === 'cryo-archive' || zone.slug === 'outpost' ? 50 : 60;
    box = site ? footprint(site, radius) : null;
    profile = splitHeights(mesh, box, width(), anchor());
    isolate = -1;
    if (expanded() && look === 'top') look = '3d';
    if (mode === 'split' && !profile.bands.length) {
      mode = 'outside';
      if (autoFloor) floors = false;
    }
    if (mode === 'cut') resizeCut();
    detail(true);
    update();
    reposition();
  }
  function localPoint(xyz) {
    const closest = points.reduce((a, b) =>
      Math.hypot(xyz[0] - a.xyz[0], xyz[1] - a.xyz[1]) < Math.hypot(xyz[0] - b.xyz[0], xyz[1] - b.xyz[1])
        ? a
        : b
    );
    return { xyz, label: closest.name + '附近' };
  }
  function pick(xyz) {
    if (expanded()) {
      const i = profile.bands.findIndex(
        (b) => xyz[2] >= b.low + b.shift - 0.1 && xyz[2] <= b.high + b.shift + 0.28
      );
      if (i >= 0) choose(i);
    } else if (!site) select(localPoint(xyz));
  }
  function drawInset() {
    const [ox, oy] = whole(),
      scale = 164 / width();
    const c = Math.round(Math.cos(angle())),
      s = Math.round(Math.sin(angle()));
    const xy = ([x, y]) => [
      90 - scale * ((x - ox) * c + (y - oy) * s),
      90 + scale * ((y - oy) * c - (x - ox) * s),
    ];
    mini = { xy, scale };
    const ctx = inset.getContext('2d');
    ctx.clearRect(0, 0, 360, 360);
    ctx.fillStyle = '#526963';
    const v = mesh.vertices;
    for (let i = 0; i < v.length; i += 3) {
      const x = v[i] - ox,
        y = v[i + 1] - oy;
      ctx.fillRect(
        Math.round(180 - 2 * scale * (x * c + y * s)),
        Math.round(180 + 2 * scale * (y * c - x * s)),
        3,
        3
      );
    }
    ctx.fillStyle = '#e4f0e6';
    for (const p of points) {
      const [x, y] = xy(p.xyz);
      ctx.fillRect(2 * x - 3, 2 * y - 3, 7, 7);
    }
    locator.onclick = (e) => {
      if (!e.detail) return select(null);
      const r = inset.getBoundingClientRect(),
        dx = (((e.clientX - r.left) / r.width) * 180 - 90) / scale,
        dy = (((e.clientY - r.top) / r.height) * 180 - 90) / scale;
      const xyz = [ox - dx * c - dy * s, oy - dx * s + dy * c, 0];
      let min = Infinity;
      for (let i = 0; i < v.length; i += 3) {
        const dist = (v[i] - xyz[0]) ** 2 + (v[i + 1] - xyz[1]) ** 2;
        if (dist < min) {
          min = dist;
          xyz[2] = v[i + 2];
        }
      }
      if (min < radius * radius) select(localPoint(xyz), true);
      else tip.textContent = '小地图中灰绿色的部分可以查看。';
    };
  }
  function findSite(id) {
    const p = points.find((p) => p.id === id) || zone.points.find((p) => p.id === id);
    return p && (p.label ? p : { ...p, label: p.name });
  }
  function open(map, nav) {
    zone = map;
    mesh = nav;
    active = true;
    site = null;
    box = null;
    mode = 'outside';
    look = '3d';
    floors = false;
    painted = true;
    autoFloor = true;
    const params = new URLSearchParams(location.search);
    cropped = params.get('crop') === '1';
    const target = params.get('site'),
      style = params.get('model');
    $('.model-title small').textContent = zone.en;
    $('.model-title h2').textContent = zone.name;
    points = zone.points
      .filter((p) => p.kind === 'poi')
      .map((p, i, all) => {
        const same = all.filter((q) => q.name === p.name);
        return {
          ...p,
          label: p.name + (same.length > 1 ? ' ' + String(same.indexOf(p) + 1).padStart(2, '0') : ''),
        };
      });
    drawInset();
    let initial = findSite(target);
    if (!initial && target) {
      const coords = target.split(',').map(Number);
      if (
        coords.length === 3 &&
        coords.every(
          (n, i) => Number.isFinite(n) && n >= zone.bounds[0][i] - 20 && n <= zone.bounds[1][i] + 40
        )
      )
        initial = localPoint(coords);
    }
    select(initial);
    if (style === 'cut' || style === 'split') changeMode(style);
    if (style === 'cut' && initial && params.get('at') === 'point') {
      axis.value = 'z';
      look = 'top';
      floors = false;
      resizeCut();
      slider.value = initial.xyz[2] + 3;
      updateCut();
      update();
      reposition();
    }
  }
  function settings(detailed) {
    return {
      bands: slices(),
      plane: plane(),
      floors,
      sliced: mode !== 'outside',
      lightweight: !detailed,
      painted: painted && detailed,
    };
  }
  function draw(v) {
    if (site) {
      const [x, y] = mini.xy(site.xyz);
      const dir = Math.atan2(v.right[1], v.right[0]) - angle() - Math.PI;
      pointer.setAttribute('d', 'M0 -10L5 6L0 3L-5 6Z');
      pointer.setAttribute('transform', 'translate(' + x + ' ' + y + ') rotate(' + -dir / degrees + ')');
    }
    if (!expanded()) return;
    for (const [i, node] of [...badge.children].entries()) {
      const b = profile.bands[i],
        p = anchor().slice();
      p[2] = b.height + b.shift;
      const [, y] = project(p, v);
      node.hidden = y < 68 || y > v.h - 128;
      node.style.top = Math.round(y - 12) + 'px';
    }
  }
  for (const b of all('[data-look]'))
    b.onclick = () => {
      if (!active) return;
      look = b.dataset.look;
      if (expanded() && look === 'top')
        return choose(profile.bands.findIndex((b) => b.height === profile.floor));
      update();
      reposition();
    };
  for (const b of all('[data-model]'))
    b.onclick = () => {
      if (active) changeMode(b.dataset.model);
    };
  slider.oninput = () => {
    updateCut();
    if (location.search.includes('at=point')) remember();
    fast();
  };
  axis.onchange = () => {
    resizeCut();
    remember();
    request();
  };
  $('#model-flip').onclick = () => {
    flip *= -1;
    updateCut();
    remember();
    request();
  };
  floorButton.onclick = () => {
    if (active) {
      autoFloor = false;
      floors = !floors;
      update();
    }
  };
  $('#model-crop').onclick = () => {
    cropped = !cropped;
    update();
  };
  texture.onclick = () => {
    if (active) {
      painted = !painted;
      if (painted) detail(true);
      update();
    }
  };
  $('#model-reset').onclick = () => {
    if (active) {
      look = '3d';
      if (mode === 'cut') resizeCut();
      update();
      reposition();
    }
  };
  function step(dir) {
    if (mode !== 'split' || isolate < 0) return;
    const next = clamp(deck + dir, 0, profile.stops.length - 1);
    if (next === deck) return;
    const delta = profile.stops[next] - profile.stops[deck];
    deck = next;
    const z = profile.stops[deck];
    isolate = profile.bands.findLastIndex((b) => b.low <= z);
    update();
    shiftHeight(delta);
  }
  $('#model-below').onclick = () => step(-1);
  $('#model-above').onclick = () => step(1);
  $('#model-back').onclick = () => {
    mode = 'outside';
    look = '3d';
    if (autoFloor) floors = false;
    select(null);
  };
  $('#model-less').onclick = () => {
    radius = clamp(radius - 10, 20, 130);
    select(site, true);
  };
  $('#model-more').onclick = () => {
    radius = clamp(radius + 10, 20, 130);
    select(site, true);
  };
  $('.model-close').onclick = () => drawer(false);
  return {
    open,
    draw,
    pick,
    settings,
    reset: reposition,
    step,
    focus(id, cut = false) {
      const p = findSite(id);
      if (!p) return;
      mode = cut ? 'cut' : 'outside';
      if (cut) {
        axis.value = 'z';
        look = 'top';
      }
      if (autoFloor) floors = false;
      select(p);
      if (cut) {
        slider.value = p.xyz[2] + 3;
        updateCut();
        remember();
      }
    },
    get active() {
      return active;
    },
    get site() {
      return site;
    },
    get box() {
      return mode === 'outside' && !cropped ? null : box;
    },
    get overview() {
      return !expanded();
    },
    get separated() {
      return expanded();
    },
    leave() {
      active = false;
      site = box = profile = zone = mesh = null;
      root.classList.remove('model-expanded', 'local-model');
    },
    escape() {
      if (isolate >= 0) choose(-1);
      else if (mode !== 'outside') changeMode('outside');
      else if (site) select(null);
      else reposition();
    },
    failure() {
      painted = false;
      pressed(texture, false);
    },
  };
}
