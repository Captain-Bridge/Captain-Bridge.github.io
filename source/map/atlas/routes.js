// Precomputed corridors are in game coordinates. Each part restarts the delta
// stream. A break can be a gate, a ladder, or an unverified crossing.
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const num = (n) => String(n).padStart(2, '0');
export function decodeRoutes(data, from, to) {
  const reverse = from > to;
  const key = [Math.min(from, to), Math.max(from, to)].join('-');
  const options = data.paths[key] || [];
  return options.map((option, index) => {
    const plan = data.plans?.[key]?.[index];
    const links = [...(plan?.links ?? (index ? [] : data.links?.[key] || []))];
    if (reverse) links.reverse();
    const gates = links.filter((p) => p.type === 'gate');
    const tier = Math.max(0, ...gates.map((p) => p.at[3]));
    const parts = option.map((values) => {
      const xyz = [0, 0, 0],
        points = [];
      for (let i = 0; i < values.length; i += 3) {
        points.push(xyz.map((_, k) => (xyz[k] += values[i + k]) / 100));
      }
      return reverse ? points.reverse() : points;
    });
    if (reverse) parts.reverse();
    let length = 0,
      transfers = 0,
      low = Infinity,
      high = -Infinity;
    const gaps = [],
      sections = [],
      profile = [];
    for (const [index, part] of parts.entries()) {
      if (index) {
        const gap = [parts[index - 1].at(-1), part[0]];
        gaps.push(gap);
        // Only the reviewed Cryo steps may count toward the estimate. Keep
        // the walkthrough and its section boundaries on solid ground.
        if (plan) transfers += distance(...gap);
      }
      let segment = [part[0]],
        start = length;
      const samples = [];
      for (const [i, p] of part.entries()) {
        const z = p[2];
        if (i) {
          length += distance(part[i - 1], p);
          segment.push(p);
        }
        low = Math.min(low, z);
        high = Math.max(high, z);
        samples.push([length + transfers, z]);
        if (length - start >= 85 && i < part.length - 1) {
          sections.push(segment);
          segment = [p];
          start = length;
        }
      }
      if (length - start < 25 && sections.at(-1)?.at(-1) === segment[0])
        sections.at(-1).push(...segment.slice(1));
      else sections.push(segment);
      profile.push(samples);
    }
    return { parts, points: parts.flat(), gaps, links, sections, profile, length, low, high,
      kind: plan?.kind, branch: plan?.branch, tier, gates, estimate: length + transfers };
  });
}

// Keep the original indices for shared links and direction changes. If a
// selection exceeds the user's clearance, prefer an eligible Control route.
export function routeIndex(options, index, clearance) {
  const allowed = (r) => clearance == null || r.tier <= clearance;
  if (options[index] && allowed(options[index])) return index;
  const main = options.findIndex((r) => r.kind === 'control' && allowed(r));
  return main >= 0 ? main : options.findIndex(allowed);
}

const branchNames = {
  main: '控制区主线', pillar: '柱旁走廊', hall2: '二级门通道', hall3: '三级门通道',
  flank: '侧翼通道', middle: '中央通道', opposite: '对侧通道', bypass: '避开门禁',
};

// Separate the ground distances from the unverified actions between them.
// Do not interpolate through doors or vertical shafts during a walkthrough.
export function routeSteps(route) {
  const steps = [];
  for (const [partIndex, part] of route.parts.entries()) {
    if (partIndex) {
      const index = partIndex - 1;
      steps.push({ gap: index, points: route.gaps[index], link: route.links[index] });
    }
    let start = 0, length = 0;
    for (let i = 1; i < part.length; i++) {
      length += distance(part[i - 1], part[i]);
      const dz = Math.abs(part[i][2] - part[start][2]);
      if (i !== part.length - 1 && length < 53 && !(dz >= 3.2 && length > 9)) continue;
      const previous = steps.at(-1);
      if (length < 12 && previous?.part === part) {
        previous.points.push(...part.slice(start + 1, i + 1));
        previous.length += length;
      } else {
        steps.push({ part, start, points: part.slice(start, i + 1), length });
      }
      start = i;
      length = 0;
    }
  }
  return steps;
}

// A marker directly above a route may be several decks away. Include a
// vertical feature when the path passes either end, not its XY shadow.
export function alongRoute(points, features) {
  const hits = [];
  for (const p of features) {
    const radius = p.tier ? 3.25 : p.access === 'cell' ? 14 : 10;
    let closest = radius ** 2, at;
    for (const anchor of p.trail || [p.xyz]) {
      for (let i = 0; i < points.length; i++) {
        const dz = points[i][2] - anchor[2];
        if (Math.abs(dz) > 2.4) continue;
        const d = (points[i][0] - anchor[0]) ** 2 + (points[i][1] - anchor[1]) ** 2 + dz ** 2;
        if (d < closest) {
          closest = d;
          at = i;
        }
      }
    }
    if (at != null) hits.push({ p, at, distance: Math.sqrt(closest) });
  }
  return hits.sort((a, b) => a.at - b.at);
}

export function traceArrows(paths, width = Infinity, height = Infinity) {
  let arrows = '';
  // Sample by projected length, independent of the spacing of mesh portals.
  for (const path of paths) {
    let left = 31;
    for (let i = 1; i < path.length; i++) {
      const [px, py] = path[i - 1], [x, y] = path[i];
      const len = Math.hypot(x - px, y - py);
      if (!len) continue;
      const dx = (x - px) / len, dy = (y - py) / len;
      while (left <= len) {
        const a = px + dx * left, b = py + dy * left;
        left += 56;
        if (a < -10 || b < -10 || a > width + 10 || b > height + 10) continue;
        arrows += 'M' + (a - 7 * dx + 5 * dy).toFixed(1) + ',' + (b - 7 * dy - 5 * dx).toFixed(1)
          + 'L' + a.toFixed(1) + ',' + b.toFixed(1)
          + 'L' + (a - 7 * dx - 5 * dy).toFixed(1) + ',' + (b - 7 * dy + 5 * dx).toFixed(1);
      }
      left -= len;
    }
  }
  return arrows;
}

const $ = (s) => document.querySelector(s);
const svg = (tag, attrs) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
};
const defaults = { perimeter: [0, 3], outpost: [14, 19], 'cryo-archive': [24, 26], limbo: [27, 32] };
function elevation({ profile, estimate, low, high }) {
  const chart = svg('svg', { viewBox: '0 0 240 34', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const x = (n) => ((n / Math.max(1, estimate)) * 240).toFixed(1);
  for (const part of profile) {
    const d =
      'M' +
      part
        .map(([n, z]) => x(n) + ',' + (31 - (28 * (z - low)) / Math.max(4, high - low)).toFixed(1))
        .join(' ');
    chart.append(
      svg('path', {
        d: d + 'V34H' + x(part[0][0]) + 'Z',
        fill: 'currentColor',
        opacity: '.14',
        stroke: 'none',
      }),
      svg('path', { d })
    );
  }
  return chart;
}

// Use the original landmark triggers, including their vertical bounds. Two
// floors can share a footprint without sharing a location label.
export function routeVia(points, stops, from, to) {
  const inside = ([x, y, z], { z: limits, outline }) =>
    z >= limits[0] &&
    z <= limits[1] &&
    outline.every(([a, b], i) => {
      const [c, d] = outline[(i + 1) % outline.length];
      return (c - a) * (y - b) >= (d - b) * (x - a);
    });
  return stops
    .filter((s) => s.id !== from && s.id !== to && s.regions?.length)
    .map((s) => {
      const order = points.findIndex((p) => s.regions.some((r) => inside(p, r)));
      return { id: s.id, name: s.name, order };
    })
    .filter((s) => s.order !== -1)
    .sort((a, b) => a.order - b.order);
}

export function createRoutes({ project, frame, request, layer, spin, el, icon, symbol, walk, drawTrails }) {
  const atlas = $('.atlas'),
    from = $('#route-from'),
    to = $('#route-to'),
    picker = $('.route-picker'),
    panel = $('.route-panel'),
    clearanceBar = $('.route-clearance'),
    summary = $('.route-summary'),
    note = $('.route-note'),
    defaultNote = note.textContent,
    list = $('.route-list'),
    sites = $('.route-sites'),
    guide = $('.route-guide'),
    deck = $('.route-deck'),
    access = $('.route-access'),
    allFacilities = $('#access-all'),
    compare = $('#route-compare'),
    toggle = $('#routes-toggle'),
    lines = $('.route-lines'),
    labels = $('.route-names'),
    display = $('#route-display'),
    names = $('#route-labels'),
    rotate = $('#route-rotate'),
    edges = $('#route-edges'),
    gap = $('#route-gap'),
    section = $('#route-section'),
    palette = $('.route-palette'),
    ramp = $('.route-ramp'),
    plane = $('.map-plane'),
    desc = plane.getAttribute('aria-label');
  const trace = lines.querySelector('.trace'),
    context = lines.querySelector('.trace-context'),
    back = lines.querySelector('.trace-back'),
    direction = lines.querySelector('.trace-direction'),
    breaks = lines.querySelector('.trace-gap'),
    dots = lines.querySelector('g');
  let active = false,
    slug,
    stops,
    data,
    options,
    route,
    pickTo = true,
    mode = 'scan',
    mono = true,
    currentPart = -1,
    currentGap = -1,
    pending,
    raf,
    last = 0,
    selectedPair, clearance = null,
    hoverPoint,
    facilities = [], steps = [], annotations = [],
    currentStep = -1, height = null, prevMode = 'nav', bounds;
  const enabled = new Set(['gate', 'duct', 'ladder', 'vent']);
  const cryo = () => slug === 'cryo-archive';
  const fullArea = () => allFacilities.getAttribute('aria-pressed') === 'true';
  const zText = (z) => (z > 0 ? '+' : '') + (+z.toFixed(1)) + ' m';
  function setDeck(z) {
    if (!route || !cryo()) return;
    const low = fullArea() ? bounds[0][2] : Math.floor(route.low);
    const high = fullArea() ? bounds[1][2] : Math.ceil(route.high);
    height = z == null ? null : Math.max(low, Math.min(high, Math.round(z)));
    const current = $('#deck-current');
    current.textContent = height == null ? '全层' : zText(height);
    current.title = height == null ? '只看当前路段高度' : '显示全部高度';
    $('#deck-down').disabled = height != null && height <= low;
    $('#deck-up').disabled = height != null && height >= high;
    $('#deck-all').hidden = height == null;
    const step = steps[currentStep];
    const ladder = step?.link?.type === 'ladder';
    $('.ladder-ends').hidden = !ladder;
    if (ladder) {
      const ends = step.points.map((p) => p[2]).sort((a, b) => b - a);
      for (const [i, btn] of [$('#deck-top'), $('#deck-base')].entries()) {
        btn.textContent = (i ? '梯脚 ' : '梯顶 ') + zText(ends[i]);
        btn.setAttribute('aria-pressed', height === Math.round(ends[i]));
        btn.onclick = () => setDeck(ends[i]);
      }
    }
    request();
  }
  function reference() {
    return (steps[currentStep]?.points[0] || route.points[0])[2];
  }
  function shiftDeck(delta) {
    if (!route || !cryo()) return;
    setDeck((height ?? reference()) + delta * 4);
  }
  $('#deck-up').onclick = () => shiftDeck(1);
  $('#deck-down').onclick = () => shiftDeck(-1);
  $('#deck-current').onclick = () => setDeck(height == null ? reference() : null);
  $('#deck-all').onclick = () => setDeck(null);
  compare.onclick = () => setMode(mode === 'scene' ? prevMode : 'scene');
  function openStep(i) {
    const step = steps[i];
    if (!step) return;
    currentStep = i;
    if (step.gap != null) currentGap = step.gap - 1;
    focus(step.gap != null ? 'gap' : 'step');
  }
  $('#route-walk').onclick = () => {
    if (steps[currentStep]?.gap != null) openStep(currentStep + 1);
    const step = steps[Math.max(0, currentStep)];
    if (!step?.part) return;
    stop();
    expand(false);
    walk(step.part.slice(step.start));
  };
  function directions(step) {
    const { points, link } = step;
    const delta = points.at(-1)[2] - points[0][2];
    if (link?.type === 'gate') return ['', '1级门禁', '2级门禁', '3级门禁', '4级门禁'][link.at[3]];
    if (link?.type === 'passage') return '上层走廊 · 绕过立柱';
    if (link?.type === 'ladder') return (delta > 0 ? '爬梯上行' : '爬梯下行') + ' ' + Math.round(Math.abs(delta)) + ' m';
    if (step.gap != null) return '断点 · 通行待核实';
    const action = delta > 1.5 ? '上行' : delta < -1.5 ? '下行' : '前行';
    return action + ' ' + Math.round(step.length) + ' m';
  }
  function buildGuide() {
    currentStep = -1;
    guide.hidden = deck.hidden = !cryo();
    sites.replaceChildren();
    annotations = [];
    steps = [];
    if (!cryo()) return;
    steps = routeSteps(route);
    const nearby = alongRoute(route.points, facilities);
    $('.route-steps').replaceChildren(...steps.map((step, i) => {
      const b = el('button'), p = step.points;
      const start = route.points.indexOf(p[0]), end = route.points.indexOf(p.at(-1));
      const gate = nearby.find(({ p, at }) => p.tier && at >= start && at < end &&
        !route.gates.some((door) => distance(p.xyz, door.at) < .05));
      const hint = step.gap != null ? '需确认' : gate ? gate.p.name + ' · ' + '附近' : '';
      b.append(el('b', num(i + 1)));
      if (step.part) {
        step.arrow = el('i', '↑');
        step.arrow.setAttribute('aria-hidden', true);
        b.append(step.arrow);
      }
      b.append(el('span', directions(step)), el('small', hint || zText(p.at(-1)[2])));
      b.classList.toggle('crossing', step.gap != null);
      b.onclick = () => openStep(i);
      return b;
    }));
    renderSites(nearby);
  }
  allFacilities.onclick = () => {
    allFacilities.setAttribute('aria-pressed', !fullArea());
    if (route) {
      setDeck(height);
      renderSites(alongRoute(route.points, facilities));
    }
  };
  function renderSites(nearby) {
    sites.replaceChildren();
    annotations = [];
    if (fullArea()) {
      const local = new Set(nearby.map(({p}) => p));
      for (const p of facilities)
        if (!local.has(p)) nearby.push({p, at: -1, distance: Infinity});
    }
    const append = (xyz, label, cls, onClick, p) => {
      const node = el('button', undefined, 'route-site ' + cls);
      if (p) node.append(icon(symbol(p)));
      else node.textContent = label;
      node.title = label + ' · ' + zText(xyz[2]);
      node.setAttribute('aria-label', node.title);
      node.onclick = onClick;
      sites.append(node);
      annotations.push({ node, xyz, p, width: p ? 26 : node.offsetWidth });
    };
    steps.forEach((s, i) => {
      if (s.gap == null) return;
      append(s.points[0], directions(s), 'crossing', () => openStep(i));
    });
    for (const btn of access.querySelectorAll('[data-facility]')) {
      const count = nearby.filter(({ p }) => p.access === btn.dataset.facility).length;
      btn.querySelector('b').textContent = count;
      btn.disabled = !count;
    }
    for (const { p, at } of nearby.sort((a, b) => Number(!!b.p.tier) - Number(!!a.p.tier) || a.distance - b.distance)) {
      const xyz = (at >= 0 && p.trail?.find((v) => Math.abs(v[2] - route.points[at][2]) < 2.4)) || p.xyz;
      append(xyz, p.name, p.access, () => {
        stop();
        setDeck(xyz[2]);
        frame(p.trail || [xyz], 32);
      }, p);
    }
  }
  function prepareAccess(zone) {
    bounds = zone.bounds;
    facilities = zone.points.filter((p) => p.access || p.name === '排气口' || p.name === '电池输入')
      .map((p) => p.access ? p : { ...p, access: p.name === '排气口' ? 'vent' : 'input' });
    access.hidden = !cryo();
    allFacilities.setAttribute('aria-pressed', false);
    if (!cryo()) return;
    const keys = [['gate', '分级门禁'], ['ladder', '梯子'], ['duct', '管道小路'], ['vent', '排气口'],
      ['cell', '电池刷新点'], ['input', '电池输入']];
    access.querySelector('div').replaceChildren(...keys.map(([key, title]) => {
      const btn = el('button');
      btn.dataset.facility = key;
      btn.append(icon(key === 'gate' ? 'lock' : symbol(facilities.find((p) => p.access === key))),
        el('span', title), el('b'));
      btn.setAttribute('aria-pressed', enabled.has(key));
      btn.onclick = () => {
        if (enabled.has(key)) enabled.delete(key);
        else enabled.add(key);
        btn.setAttribute('aria-pressed', enabled.has(key));
        request();
      };
      return btn;
    }));
  }
  const name = (id) => stops.find((p) => p.id === +id).name;
  const pathText = (points) => 'M' + points.map(([x, y]) => x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
  function showOptions(open) {
    display.setAttribute('aria-expanded', open);
    atlas.classList.toggle('route-settings', open);
  }
  function expand(open) {
    panel.classList.toggle('expanded', open);
    $('#route-expand').setAttribute('aria-expanded', open);
    $('#route-expand').textContent = open ? '收起' : '展开';
  }
  function stop() {
    cancelAnimationFrame(raf);
    last = 0;
    rotate.checked = false;
  }
  function advance(now) {
    if (!rotate.checked || !active) return;
    if (last) spin(Math.min(80, now - last) * 0.00016);
    last = now;
    raf = requestAnimationFrame(advance);
  }
  const marker = svg('circle', { r: 6, class: 'profile-marker', visibility: 'hidden' });
  lines.append(marker);
  function setMarker(point) {
    hoverPoint = point;
    marker.setAttribute('visibility', point ? 'visible' : 'hidden');
    request();
  }
  function focus(target = 'route', orientation) {
    if (!active) return;
    stop();
    showOptions(false);
    if (target === 'part' && steps.length) return openStep((currentStep + 1) % steps.length);
    let points = route?.points,
      span = slug === 'limbo' ? 48 : 135;
    if (target === 'step') {
      points = steps[currentStep].points;
      span = 39;
    } else if (target === 'part' && route) {
      currentPart = (currentPart + 1) % route.sections.length;
      points = route.sections[currentPart];
      span = 50;
    } else currentPart = -1;
    if (target === 'gap' && route) {
      currentGap = (currentGap + 1) % route.gaps.length;
      points = route.gaps[currentGap];
      currentStep = steps.findIndex((s) => s.gap === currentGap);
      span = 32;
    } else currentGap = -1;
    if (target !== 'step' && target !== 'gap') currentStep = -1;
    if (cryo() && route) {
      if (currentStep >= 0) {
        currentPart = currentStep;
        expand(false);
        const z = currentGap >= 0 ? points[0][2] : (points[0][2] + points.at(-1)[2]) / 2;
        setDeck(z);
      } else setDeck(mode === 'scene' ? reference() : null);
      $('#route-walk').textContent = steps[currentStep]?.gap != null ? '从另一端步行 ↗' : '从本段步行 ↗';
      $('.route-guide strong').textContent = currentStep < 0 ? '分段指引' : directions(steps[currentStep]);
      const container = $('.route-steps');
      for (const [i, b] of [...container.children].entries()) {
        b.setAttribute('aria-pressed', i === currentStep);
        if (i === currentStep && container.clientHeight) {
          const y = b.getBoundingClientRect().top - container.getBoundingClientRect().top;
          if (y < 0 || y + b.offsetHeight > container.clientHeight)
            container.scrollTop += y - container.clientHeight / 2;
        }
      }
      if (currentStep < 0) container.scrollTop = 0;
    }
    section.textContent =
      currentPart < 0 ? '查看路段' : currentPart + 1 + ' / ' + (steps.length || route.sections.length) + ' ›';
    section.title = currentPart < 0 ? '依次放大查看路段' : '下一个路段';
    if (target === 'all' || !points) {
      points = stops.map((p) => p.xyz).concat(route?.points || []);
      span = 90;
    }
    const overview = target === 'all' || !route;
    frame(points, span, orientation, overview);
    for (const [id, match] of [
      ['route-fit', 'route'],
      ['route-section', steps.length ? 'step' : 'part'],
      ['route-gap', 'gap'],
      ['route-overview', 'all'],
    ]) {
      $('#' + id).setAttribute('aria-pressed', match === target);
    }
  }
  function choose(toEnd) {
    pickTo = toEnd;
    picker.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', !!i === pickTo));
    request();
  }
  function setMode(next) {
    if (mode !== 'scene') prevMode = mode;
    mode = next;
    for (const b of document.querySelectorAll('[data-layer]'))
      b.setAttribute('aria-pressed', b.dataset.layer === mode);
    const scene = mode === 'scene';
    compare.textContent = scene ? '返回导航' : '对照实景';
    if (scene && route && height == null) setDeck(reference());
    for (const b of palette.children) b.disabled = scene;
    edges.disabled = scene;
    ramp.hidden = scene || mono || !route;
    layer(!scene);
    request();
  }
  function setURL(index) {
    const url = new URL(location.href);
    for (const key of ['area', 'mode', 'point', 'alt', 'site', 'crop', 'model', 'at', 'clearance']) url.searchParams.delete(key);
    url.searchParams.set('route', from.value + '-' + to.value);
    if (index) url.searchParams.set('alt', index + 1);
    if (clearance != null) url.searchParams.set('clearance', clearance);
    history.replaceState(null, '', url);
  }
  function select(i, overview = false) {
    setMarker(null);
    route = options[i];
    buildGuide();
    setURL(i);
    summary.classList.toggle('has-gap', route.kind
      ? route.links.some((link) => link.type === 'passage')
      : !!route.gaps.length);
    if (route.kind) {
      const checks = route.links.filter((link) => link.type === 'passage').length;
      gap.textContent = route.gates.length === route.links.length ? '查看门禁' : '通行点';
      const text = [route.tier ? '所需权限 ' + route.tier : '未见分级门'];
      if (checks) text.push('柱旁待核实 × ' + checks);
      const ladder = route.links.find((link) => link.type === 'ladder');
      if (ladder) text.push('梯子' + ' ' + Math.round(ladder.at[3] - ladder.at[2]) + ' m');
      if (clearance != null)
        text.push('可选路线 ' + options.filter((r) => r.tier <= clearance).length + '/' + options.length);
      summary.textContent = text.join(' · ');
    } else {
      gap.textContent = '定位断点';
      summary.textContent = route.gaps.length
        ? '导航面断开 · 间隔约 ' + distance(...route.gaps[0]).toFixed(1) + ' m'
        : '导航面连通 · ' + options.length + ' 条候选路线';
    }
    gap.hidden = !route.gaps.length;
    const [lo, hi] = range();
    ramp.children[1].textContent = lo + ' m';
    ramp.children[2].textContent = hi + ' m';
    ramp.hidden = mode === 'scene' || mono;
    for (const [j, b] of [...list.children].entries()) b.setAttribute('aria-pressed', j === i);
    dots.replaceChildren(
      ...[route.points[0], route.points.at(-1), ...route.gaps.flat()].map((p, k) => {
        const dot = svg('circle', { r: k < 2 ? 5 : 6, class: k < 2 ? 'terminal' : 'rupture' });
        dot.position = p;
        return dot;
      })
    );
    focus(overview ? 'all' : 'route');
  }
  function candidates(index = 0, overview = false) {
    if (!data) return;
    selectedPair = [+from.value, +to.value];
    options = decodeRoutes(data, ...selectedPair);
    if (!options.length) throw new Error('路线数据缺失');
    const planned = options[0].kind === 'control';
    clearanceBar.hidden = !planned;
    panel.classList.toggle('cryo-plans', planned);
    for (const b of clearanceBar.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', b.dataset.clearance === String(clearance ?? ''));
    }
    note.textContent = options[0].kind === 'control'
      ? '权限按沿途经过的最高级别门禁计算。选 0 可避开已识别的分级门。里程含虚线段的直线估算，实际通行以当局为准。'
      : defaultNote;
    list.replaceChildren(
      ...options.map((r, i) => {
        const button = el('button');
        const head = el('strong');
        const via = routeVia(r.points, stops, +from.value, +to.value);
        r.via = via;
        let label;
        if (r.kind === 'control') label = branchNames[r.branch] || '控制区主线';
        else if (r.kind === 'shortcut') label = r.links.length ? '侧廊捷径' : '相邻捷径';
        else label = r.gaps.length
          ? '分段参考'
          : !i
            ? options.length > 1
              ? '较短路线'
              : '参考路线'
            : r.high > options[0].high + 4
              ? '高处绕行'
              : r.low < options[0].low - 4
                ? '低处绕行'
                : '备选路线';
        head.append(el('b', num(i + 1)), el('span', label), el('em', '约 ' + Math.round(r.estimate) + ' m'));
        const desc = el(
          'span',
          [name(from.value), ...via.map((v) => v.name), name(to.value)].join(' → '),
          'route-via'
        );
        const saving = r.kind === 'shortcut'
          ? '比主线短约 ' + Math.round(options[0].estimate - r.estimate) + ' m · ' : '';
        const ends = el('small', saving + '高度 ' + Math.floor(r.low) + ' ～ ' + Math.ceil(r.high) + ' m');
        const chart = elevation(r);
        const normalText = ends.textContent;
        const samples = r.profile.flat();
        chart.onpointermove = (e) => {
          if (r !== route || e.pointerType === 'touch') return;
          const rect = chart.getBoundingClientRect();
          const offset = ((e.clientX - rect.left) / rect.width) * r.estimate;
          const i = samples.findIndex(([length]) => length >= offset);
          if (i < 0) return;
          setMarker(r.points[i]);
          ends.textContent =
            '距起点 ' + Math.round(samples[i][0]) + ' m · 高度 ' + samples[i][1].toFixed(1) + ' m';
        };
        chart.onpointerleave = () => {
          ends.textContent = normalText;
          setMarker(null);
        };
        button.append(head);
        if (planned) {
          button.disabled = clearance != null && r.tier > clearance;
          const details = [r.tier ? '需权限 ' + r.tier : '未见分级门'];
          if (r.gates.length > 1) details.push('门禁 × ' + r.gates.length);
          if (r.links.some((p) => p.type === 'passage')) details.push('待核实');
          if (r.links.some((p) => p.type === 'ladder')) details.push('梯子');
          button.append(el('span', details.join(' · '), 'route-requirement'));
        }
        button.append(desc, chart, ends);
        button.onclick = (e) => {
          if (cryo() && r === route && chart.contains(e.target)) {
            const rect = chart.getBoundingClientRect();
            const offset = ((e.clientX - rect.left) / rect.width) * r.estimate;
            const point = r.points[samples.findIndex(([length]) => length >= offset)];
            const i = steps.findIndex((s) => s.part && s.points.includes(point));
            if (i >= 0) {
              openStep(i);
              setDeck(point[2]);
              return;
            }
          }
          select(i);
        };
        return button;
      })
    );
    for (const b of document.querySelectorAll('.route-actions button')) b.disabled = false;
    const next = routeIndex(options, index, clearance);
    if (next < 0) throw new Error('路线数据缺失');
    select(next, overview);
  }
  clearanceBar.onclick = (e) => {
    const button = e.target.closest('button[data-clearance]');
    if (!button || !data) return;
    clearance = button.dataset.clearance === '' ? null : +button.dataset.clearance;
    candidates(options.indexOf(route));
  };
  function swap() {
    [from.value, to.value] = [to.value, from.value];
    candidates(route ? options.indexOf(route) : 0);
  }
  function change(select, id) {
    if (id === +(select === to ? from : to).value) return swap();
    select.value = id;
    candidates();
  }
  function close() {
    if (!active) return;
    pending?.abort();
    active = false;
    stop();
    showOptions(false);
    expand(false);
    route = data = options = null;
    currentStep = currentGap = currentPart = -1;
    height = null;
    steps = annotations = [];
    deck.hidden = guide.hidden = true;
    sites.replaceChildren();
    context.removeAttribute('d');
    setMarker(null);
    atlas.classList.remove('routing');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.lastElementChild.textContent = '区域路线';
    plane.setAttribute('aria-label', desc);
    trace.removeAttribute('d');
    back.removeAttribute('d');
    breaks.removeAttribute('d');
    direction.removeAttribute('d');
    dots.replaceChildren();
    labels.replaceChildren();
  }
  async function open(zone, version, origin) {
    active = true;
    slug = zone.slug;
    mono = !cryo();
    prepareAccess(zone);
    atlas.classList.add('routing');
    plane.setAttribute('aria-label', '区域路线地图，拖动旋转，双击聚焦，Home 查看整条路线。');
    toggle.setAttribute('aria-pressed', 'true');
    toggle.lastElementChild.textContent = '点位地图';
    $('.route-head small').textContent = zone.en;
    $('.route-head h2').textContent = zone.name;
    const pois = zone.points.filter((p) => p.kind === 'poi');
    stops = pois.map((p) => {
      const copies = pois.filter((q) => q.name === p.name);
      const title = p.name + (copies.length > 1 ? ' ' + num(copies.indexOf(p) + 1) : '');
      const id = Number(p.source.split('/')[1]),
        button = el('button', undefined, 'route-label');
      button.append(el('b'), el('span', title));
      button.onclick = () => {
        if (!data) return;
        change(pickTo ? to : from, id);
        choose(!pickTo);
      };
      return { name: title, xyz: p.xyz, id, button, regions: p.regions };
    });
    labels.replaceChildren(...stops.map((s) => s.button));
    for (const input of [from, to]) {
      input.replaceChildren(...stops.map((s) => new Option(s.name, s.id)));
      input.disabled = true;
    }
    const params = new URLSearchParams(location.search);
    const level = params.get('clearance');
    clearance = cryo() && /^[0-4]$/.test(level) ? +level : null;
    clearanceBar.hidden = true;
    panel.classList.remove('cryo-plans');
    let ids = (params.get('route') || '').split('-').map(Number);
    if (ids.length !== 2 || ids[0] === ids[1] || !ids.every((id) => stops.some((p) => p.id === id)))
      ids = defaults[slug] || stops.slice(0, 2).map((s) => s.id);
    if (origin) {
      const start = Number(origin.source.split('/')[1]);
      ids = [start, ids[0] === start ? ids[1] : ids[0]];
    }
    [from.value, to.value] = ids;
    list.replaceChildren();
    summary.classList.remove('has-gap');
    summary.textContent = '正在读取路线…';
    gap.hidden = true;
    for (const b of document.querySelectorAll('.route-actions button, #route-swap, #route-share'))
      b.disabled = true;
    for (const [i, b] of [...palette.children].entries()) b.setAttribute('aria-pressed', !!i === mono);
    setMode(cryo() ? 'nav' : 'scan');
    choose(true);
    focus('all');
    setURL(Math.max(0, Number(params.get('alt')) - 1));
    const { signal } = (pending = new AbortController());
    try {
      const response = await fetch('/map/atlas/' + slug + '.routes.gz' + version, { signal });
      if (!response.ok) throw new Error('路线数据未加载');
      const payload = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
      if (signal.aborted) return;
      if (String(payload.build) !== $('.atlas-source span').textContent)
        throw new Error('路线与地图版本不匹配');
      data = payload;
      candidates(Number(params.get('alt')) - 1, !cryo());
      for (const b of [from, to, $('#route-swap'), $('#route-share')]) b.disabled = false;
    } catch (e) {
      if (signal.aborted) return;
      console.warn(e);
      summary.textContent = '路线读取失败，请重试。';
      summary.classList.add('has-gap');
      const retry = el('button', '重新加载');
      retry.onclick = () => {
        close();
        open(zone, version);
      };
      list.replaceChildren(retry);
    }
  }
  function range() {
    if (!route) return [-10, 10];
    const low = Math.floor(route.low);
    return [low, Math.max(low + 5, Math.ceil(route.high))];
  }
  function draw(view) {
    const at = (p) => project(p, view),
      { w, h } = view;
    if (hoverPoint) {
      const [x, y] = at(hoverPoint);
      marker.setAttribute('cx', x);
      marker.setAttribute('cy', y);
    }
    if (route) {
      const active = [];
      for (const part of route.parts) {
        let segment;
        for (const point of part) {
          if (height !== null && Math.abs(point[2] - height) > 2.2) {
            segment = null;
            continue;
          }
          if (!segment) active.push(segment = []);
          segment.push(at(point));
        }
      }
      const paths = active.filter((p) => p.length > 1);
      const d = paths.map(pathText).join('');
      context.setAttribute('d', height == null ? '' : route.parts.map((part) => pathText(part.map(at))).join(''));
      trace.setAttribute('d', d);
      back.setAttribute('d', d);
      breaks.setAttribute('d', route.gaps.map((pair) => pathText(pair.map(at))).join(''));
      direction.setAttribute('d', traceArrows(paths, w, h));
      for (const step of steps) {
        if (!step.arrow) continue;
        const a = at(step.points[0]), b = at(step.points.at(-1));
        step.arrow.style.transform = 'rotate(' + Math.atan2(b[0] - a[0], a[1] - b[1]) + 'rad)';
      }
      for (const dot of dots.children) {
        const [x, y] = at(dot.position);
        dot.setAttribute('cx', x);
        dot.setAttribute('cy', y);
      }
    }
    const a = +from.value,
      b = +to.value,
      boxes = [];
    // A tall Control route can put its destination directly under the deck picker.
    if (!deck.hidden) {
      const half = deck.offsetWidth / 2;
      boxes.push([w / 2 - half, deck.offsetTop, w / 2 + half, deck.offsetTop + deck.offsetHeight]);
    }
    const priority = (id) => (id === a || id === b ? 2 : route?.via.some((s) => s.id === id) ? 1 : 0);
    for (const s of [...stops].sort((p, q) => priority(q.id) - priority(p.id))) {
      const btn = s.button,
        marker = s.id === a ? 'A' : s.id === b ? 'B' : '';
      const [x, y] = at(marker && route ? (s.id === a ? route.points[0] : route.points.at(-1)) : s.xyz);
      btn.classList.toggle('via', priority(s.id) === 1);
      const width = 16 + s.name.length * 13 + (marker ? 27 : 0);
      const rightPad = w >= 760 && Math.abs(y - h * 0.5) < 110 ? 74 : w < 760 && y > h - 222 ? 52 : 5;
      const left = Math.max(4, Math.min(w - width - rightPad, x - width / 2));
      let top = y - (marker ? 44 : 14);
      if (marker && top < 3) top = y + 10;
      const hide =
        !names.checked ||
        x < 0 ||
        x > w ||
        top < 0 ||
        top + 28 > h ||
        (!marker && boxes.some((r) => left < r[2] && left + width > r[0] && top < r[3] && top + 28 > r[1]));
      btn.hidden = hide;
      if (hide) continue;
      if (marker && boxes.some((r) => left < r[2] && left + width > r[0] && top < r[3] && top + 28 > r[1]))
        top = y + 10;
      if (btn.firstChild.textContent !== marker) {
        btn.firstChild.textContent = marker;
        btn.classList.toggle('endpoint', !!marker);
      }
      btn.title = '设为' + (pickTo ? '终点' : '起点') + ' · ' + s.name;
      btn.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(top) + 'px)';
      boxes.push([left - 6, top - 5, left + width + 6, top + 33]);
    }
    const trails = [];
    for (const { node, xyz, p, width } of annotations) {
      const [x, y] = at(xyz);
      const left = x - width / 2;
      let top = y - (p ? 13 : 35);
      const show = !p || (enabled.has(p.access) && (height == null ||
        (p.trail || [xyz]).some((v) => Math.abs(v[2] - height) <= 2.6)));
      if (show && p?.trail) trails.push(p);
      const overlap = () => boxes.some((r) =>
        left < r[2] && left + width > r[0] && top < r[3] && top + 26 > r[1]);
      if (!p && (top < 0 || overlap())) top = y + 12;
      node.hidden = !show || left < 0 || left + width > w || top < 0 || top + 26 > h || overlap();
      if (node.hidden) continue;
      node.style.transform = 'translate(' + Math.round(left) + 'px,' + Math.round(top) + 'px)';
      boxes.push([left - 2, top - 2, left + width + 2, top + 28]);
    }
    drawTrails(view, trails);
  }
  display.onclick = () => showOptions(display.getAttribute('aria-expanded') !== 'true');
  $('.route-head button').onclick = () => showOptions(false);
  $('#route-expand').onclick = () => expand(!panel.classList.contains('expanded'));
  for (const btn of document.querySelectorAll('[data-layer]')) btn.onclick = () => setMode(btn.dataset.layer);
  for (const [i, btn] of [...palette.children].entries())
    btn.onclick = () => {
      mono = !!i;
      for (const b of palette.children) b.setAttribute('aria-pressed', b === btn);
      ramp.hidden = mono || !route;
      request();
    };
  edges.onchange = names.onchange = request;
  rotate.onchange = () => (rotate.checked ? (raf = requestAnimationFrame(advance)) : stop());
  // Keep the previous selection when the new value is the opposite endpoint.
  for (const input of [from, to])
    input.onchange = () => {
      const id = +input.value;
      input.value = selectedPair[input === from ? 0 : 1];
      change(input, id);
    };
  $('#route-swap').onclick = swap;
  $('#route-fit').onclick = () => focus();
  $('#route-overview').onclick = () => focus('all');
  gap.onclick = () => focus('gap');
  section.onclick = () => focus('part');
  picker.querySelectorAll('button').forEach(
    (btn, i) =>
      (btn.onclick = () => {
        choose(!!i);
        names.checked = true;
      })
  );
  return {
    get active() {
      return active;
    },
    open,
    close,
    focus,
    draw,
    stop,
    shiftDeck,
    toggleNames() {
      names.checked = !names.checked;
      request();
    },
    settings() {
      const solid = mode === 'nav' && cryo() && !!route;
      const limit = solid && !fullArea();
      return {
        solid,
        scan: mode !== 'scene',
        navOnly: mode === 'nav',
        mono,
        edges: edges.checked,
        interval: range(),
        level: height,
        floor: height == null ? (limit ? route.low - 2.2 : -2000) : height - 2.2,
        ceiling: height == null ? (limit ? route.high + 2.2 : 2000) : height + 2.2,
      };
    },
    hideSettings() {
      showOptions(false);
    },
    useGuide() {
      setMode('scan');
    },
  };
}
