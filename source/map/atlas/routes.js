// Precomputed corridors are in game coordinates. Each part restarts the delta
// stream: there is no verified edge between the end of one part and the next.
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const num = (n) => String(n).padStart(2, '0');
export function decodeRoutes(data, from, to) {
  const reverse = from > to;
  const options = data.paths[[Math.min(from, to), Math.max(from, to)].join('-')] || [];
  return options.map((option) => {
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
      low = Infinity,
      high = -Infinity;
    const gaps = [],
      sections = [],
      profile = [];
    for (const [index, part] of parts.entries()) {
      if (index) gaps.push([parts[index - 1].at(-1), part[0]]);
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
        samples.push([length, z]);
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
    return { parts, points: parts.flat(), gaps, sections, profile, length, low, high };
  });
}

const $ = (s) => document.querySelector(s);
const svg = (tag, attrs) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
};
const defaults = { perimeter: [0, 3], outpost: [14, 19], 'cryo-archive': [24, 26], limbo: [27, 32] };
function elevation({ profile, length, low, high }) {
  const chart = svg('svg', { viewBox: '0 0 240 34', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const x = (n) => ((n / Math.max(1, length)) * 240).toFixed(1);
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

export function createRoutes({ project, frame, request, layer, spin, el }) {
  const atlas = $('.atlas'),
    from = $('#route-from'),
    to = $('#route-to'),
    picker = $('.route-picker'),
    panel = $('.route-panel'),
    summary = $('.route-summary'),
    list = $('.route-list'),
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
    selectedPair,
    hoverPoint;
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
    let points = route?.points,
      span = slug === 'limbo' ? 48 : 135;
    if (target === 'part' && route) {
      currentPart = (currentPart + 1) % route.sections.length;
      points = route.sections[currentPart];
      span = 50;
    } else currentPart = -1;
    if (target === 'gap' && route) {
      currentGap = (currentGap + 1) % route.gaps.length;
      points = route.gaps[currentGap];
      span = 32;
    } else currentGap = -1;
    section.textContent =
      currentPart < 0 ? '查看路段' : currentPart + 1 + ' / ' + route.sections.length + ' ›';
    section.title = currentPart < 0 ? '依次放大查看路段' : '下一个路段';
    if (target === 'all' || !points) {
      points = stops.map((p) => p.xyz).concat(route?.points || []);
      span = 90;
    }
    const overview = target === 'all' || !route;
    frame(points, span, orientation, overview);
    for (const [id, match] of [
      ['route-fit', 'route'],
      ['route-section', 'part'],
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
    mode = next;
    for (const b of document.querySelectorAll('[data-layer]'))
      b.setAttribute('aria-pressed', b.dataset.layer === mode);
    const scene = mode === 'scene';
    for (const b of palette.children) b.disabled = scene;
    edges.disabled = scene;
    ramp.hidden = scene || mono || !route;
    layer(!scene);
    request();
  }
  function setURL(index) {
    const url = new URL(location.href);
    for (const key of ['area', 'mode', 'point', 'alt']) url.searchParams.delete(key);
    url.searchParams.set('route', from.value + '-' + to.value);
    if (index) url.searchParams.set('alt', index + 1);
    history.replaceState(null, '', url);
  }
  function select(i, overview = false) {
    setMarker(null);
    route = options[i];
    setURL(i);
    summary.classList.toggle('has-gap', !!route.gaps.length);
    summary.textContent = route.gaps.length
      ? '导航面断开 · 间隔约 ' + distance(...route.gaps[0]).toFixed(1) + ' m'
      : '导航面连通 · ' + options.length + ' 条候选路线';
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
    list.replaceChildren(
      ...options.map((r, i) => {
        const button = el('button');
        const head = el('strong');
        const via = routeVia(r.points, stops, +from.value, +to.value);
        r.via = via;
        const label = r.gaps.length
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
        head.append(el('b', num(i + 1)), el('span', label), el('em', '约 ' + Math.round(r.length) + ' m'));
        const desc = el(
          'span',
          [name(from.value), ...via.map((v) => v.name), name(to.value)].join(' → '),
          'route-via'
        );
        const ends = el('small', '高度 ' + Math.floor(r.low) + ' ～ ' + Math.ceil(r.high) + ' m');
        const chart = elevation(r);
        const normalText = ends.textContent;
        const samples = r.profile.flat();
        chart.onpointermove = (e) => {
          if (r !== route || e.pointerType === 'touch') return;
          const rect = chart.getBoundingClientRect();
          const offset = ((e.clientX - rect.left) / rect.width) * r.length;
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
        button.append(head, desc, chart, ends);
        button.onclick = () => select(i);
        return button;
      })
    );
    for (const b of document.querySelectorAll('.route-actions button')) b.disabled = false;
    select(options[index] ? index : 0, overview);
  }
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
    setMode('scan');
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
      candidates(Number(params.get('alt')) - 1, true);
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
      const paths = route.parts.map((part) => part.map(at));
      const d = paths.map(pathText).join('');
      trace.setAttribute('d', d);
      back.setAttribute('d', d);
      breaks.setAttribute('d', route.gaps.map((pair) => pathText(pair.map(at))).join(''));
      let arrows = '';
      for (const points of paths) {
        let sum = 0;
        for (let i = 1; i < points.length; i++) {
          const [x, y] = points[i];
          sum += Math.hypot(x - points[i - 1][0], y - points[i - 1][1]);
          if (sum < 85) continue;
          const [px, py] = points[i - 1],
            n = Math.hypot(x - px, y - py);
          if (n < 1) continue;
          const dx = (x - px) / n,
            dy = (y - py) / n;
          arrows += pathText([
            [x - 6 * dx + 5 * dy, y - 6 * dy - 5 * dx],
            [x, y],
            [x - 6 * dx - 5 * dy, y - 6 * dy + 5 * dx],
          ]);
          sum = 0;
        }
      }
      direction.setAttribute('d', arrows);
      for (const dot of dots.children) {
        const [x, y] = at(dot.position);
        dot.setAttribute('cx', x);
        dot.setAttribute('cy', y);
      }
    }
    const a = +from.value,
      b = +to.value,
      boxes = [];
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
    toggleNames() {
      names.checked = !names.checked;
      request();
    },
    settings() {
      return {
        scan: mode !== 'scene',
        navOnly: mode === 'nav',
        mono,
        edges: edges.checked,
        interval: range(),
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
