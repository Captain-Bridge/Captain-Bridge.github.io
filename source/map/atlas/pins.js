// The site uses game-space points in both the overhead and orbital views.
// A facility owns a separate switch even if it shares a high-level category.
const symbols = {
  DCON: 'dcon',
  '空投补给': 'drop',
  '网络信号塔': 'tower',
  '异常物质聚合装置': 'reactor',
  '异常物质': 'anomaly',
  'DNA凭证编码器': 'encoder',
  'DNA测序仪': 'dna',
  '电池输入': 'battery',
  '电池刷新点': 'cell',
  '管道小路': 'duct',
  '梯子': 'ladder',
  '1级门禁': 'gate1',
  '2级门禁': 'gate2',
  '3级门禁': 'gate3',
  '4级门禁': 'gate4',
  '低温填充站': 'cryo',
  '管控资源': 'stock',
  'UESC T3锁箱': 'vault',
  'UESC-FB保险箱': 'vault',
  '高端保险箱': 'vault',
  '至臻保险箱': 'vault',
  '保险箱': 'vault',
  '锁箱': 'lock',
  '目标锁定装置': 'target',
  '实验室电梯': 'lift',
  '排气口': 'vent',
  '医疗柜': 'medical',
  '扫描站': 'scan',
  '高价值目标': 'target',
  '看守者位置': 'enemy',
  'DNA编码器': 'encoder',
  '可骇入终端': 'terminal',
  '团队目标终端': 'terminal',
  '安全接口': 'terminal',
  '保险库入口': 'vault',
  '军需箱': 'ammo',
};
const aliases = {
  poi: 'landmark',
  area: 'area',
  exit: 'exfil extract 撤离点',
  lock: 'locked room 钥匙 门禁',
  vault: 'vault',
  cache: 'loot 物资',
  device: 'facility 设备',
  mission: 'contract mission 任务',
  enemy: 'enemy 敌人',
  hazard: 'hazard 危险物 毒素爆炸物',
  target: '目标',
  medical: 'health container 医疗',
  lift: 'elevator 电梯',
  vent: '通风管道',
  drop: 'supply drop 空投',
  battery: 'battery',
  cell: 'battery 电池 刷新 拾取',
  duct: 'duct vent 通风管道 小路 近路',
  ladder: 'ladder 爬梯 竖梯',
  tower: 'signal tower',
  cryo: 'cryo',
  anomaly: 'anomaly',
};
export const layerKey = (p) => (['device', 'cache', 'mission', 'enemy'].includes(p.kind) ? p.name : p.kind);
export const symbol = (p) => symbols[layerKey(p)] || p.kind;
// Navigation-only records have no photo. Derive stable IDs from world
// coordinates so saved pins survive a reordering of the asset tables.
export function accessPoints({ points, access, bounds }) {
  if (!access) return [];
  const landmarks = points.filter((p) => p.kind === 'poi');
  function pin(name, type, xyz, text, trail, tier) {
    const distance = (p) => Math.hypot(...xyz.map((v, i) => v - p.xyz[i]));
    const closest = landmarks.reduce((a, b) => (distance(a) <= distance(b) ? a : b));
    const id = [type, ...(trail || [xyz]).flat()].join('_').replaceAll('.', 'p');
    return {
      id, name, xyz, text, trail, tier, access: type, source: id,
      kind: type === 'cell' ? 'cache' : 'device', near: closest.name,
    };
  }
  return [
    ...access.batteries.map((xyz) =>
      pin('电池刷新点', 'cell', xyz, '可拾取电池的候选位置，每局不一定刷新。')),
    ...access.gates.map(([x, y, z, tier]) =>
      pin(['', '1级门禁', '2级门禁', '3级门禁', '4级门禁'][tier], 'gate', [x, y, z],
        '安全通行卡等级 ' + tier + '。门的开放状态以当局为准。', null, tier)),
    ...access.ladders.map(([x, y, z, top]) =>
      pin('梯子', 'ladder', [x, y, z < bounds[0][2] ? top : z],
        '梯脚至梯顶 ' + z.toFixed(1) + ' → ' + top.toFixed(1) + ' m',
        [[x, y, z], [x, y, top]])),
    ...access.ducts.map((trail) =>
      pin('管道小路', 'duct', trail[0],
        '按管道模型绘制。两端标记表示模型范围，入口和可通行性需在对局中确认。', trail)),
  ];
}
export function classify(points, types) {
  const groups = new Map();
  for (const kind of Object.keys(types))
    for (const p of points) {
      if (p.kind !== kind) continue;
      const key = layerKey(p);
      if (!groups.has(key))
        groups.set(key, {
          key,
          kind,
          name: key === kind && kind !== 'hazard' ? types[kind][0] : p.name,
          section: ['poi', 'area', 'exit', 'lock', 'vault'].includes(kind) ? '地点' : types[kind][0],
          icon: symbol(p),
          count: 0,
        });
      groups.get(key).count++;
    }
  return [...groups.values()];
}
export function matches(p, query, types) {
  const alternate = p.name === '统舱' ? '筒仓 统仓 筒舱' : p.tier ? ' 一二三四'[p.tier] + '级门' : '';
  const text = [p.name, p.en, p.near, p.text, types[p.kind][0], aliases[p.kind], aliases[symbol(p)], alternate]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((term) => text.includes(term));
}
export function withinSlice([x, y, z], { region, model }) {
  if (!model) return true;
  if (region && !region.contains(x, y)) return false;
  const [a, b, c, d] = model.plane;
  return a * x + b * y + c * z <= d && model.bands.some((t) => z >= t.low && z < t.high);
}
// Position one representative at its true projection. Keep colliding items
// accessible, even when several decks line up exactly in the top-down view.
export function packPins(placements, gap = 5) {
  const groups = [];
  for (const m of placements) {
    const { l, t, r, b } = m;
    let host,
      best = Infinity;
    for (const g of groups) {
      const anchor = g[0];
      if (l >= anchor.r + gap || r <= anchor.l - gap || t >= anchor.b + gap || b <= anchor.t - gap) continue;
      const dist = (anchor.l + anchor.r - l - r) ** 2 + (anchor.b - b) ** 2;
      if (dist < best) {
        best = dist;
        host = g;
      }
    }
    if (host) host.push(m);
    else groups.push([m]);
  }
  return groups;
}

// Give distances in world space. X/Y neighbours separated by many floors can
// be much farther away than points just down the corridor.
export function nearbyPoints(points, origin, radius = 60) {
  const [x, y, z] = origin.xyz;
  return points
    .filter((p) => p.id !== origin.id)
    .map((point) => {
      const [px, py, pz] = point.xyz;
      return { point, dz: pz - z, distance: Math.hypot(px - x, py - y, pz - z) };
    })
    .filter((p) => p.distance <= radius)
    .sort((a, b) => a.distance - b.distance);
}
export function createLayers({ $, el, icon, tone, types, refresh, choose, zoomGroup }) {
  const query = $('#model-query'),
    filters = $('.pin-filters'),
    mark = $('#pin-found'),
    hide = $('#pin-hide-found'),
    done = $('#pin-progress'),
    menu = $('.pin-group');
  let layers = [],
    enabled,
    found,
    slug,
    buttons,
    sections,
    hideFound = false,
    selected,
    persistent = true;
  const key = () => 'tciv:visited:1:' + slug;
  const press = (btn, value) => btn.setAttribute('aria-pressed', value);
  function search() {
    return query.value.trim();
  }
  function reset() {
    query.value = '';
    refresh();
  }
  function select(p) {
    selected = p;
    if (!p) return;
    const on = found.has(p.id);
    press(mark, on);
    mark.textContent = on ? '✓ 已探索' : '标为已探索';
    mark.title = on ? '撤销探索记录' : '仅保存在本机浏览器';
  }
  mark.onclick = () => {
    if (!selected) return;
    const id = selected.id;
    if (found.has(id)) found.delete(id);
    else found.add(id);
    try {
      localStorage.setItem(key(), JSON.stringify([...found]));
    } catch {
      persistent = false;
    }
    select(selected);
    refresh();
  };
  hide.onclick = () => {
    hideFound = !hideFound;
    refresh();
  };
  $('#pin-all').onclick = () => {
    enabled = new Set(layers.map((l) => l.key));
    hideFound = false;
    reset();
  };
  $('#pin-none').onclick = () => {
    enabled.clear();
    reset();
  };
  $('#pin-main').onclick = () => {
    enabled = new Set(['poi']);
    hideFound = false;
    reset();
  };
  query.oninput = refresh;
  query.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) $('.model-sites .point-node')?.click();
    if (e.key === 'Escape' && query.value) {
      e.stopPropagation();
      e.preventDefault();
      reset();
    }
  };
  function open(zone) {
    query.value = '';
    slug = zone.slug;
    $('.model-index').scrollTop = 0;
    hideFound = false;
    persistent = true;
    found = new Set();
    try {
      const saved = JSON.parse(localStorage.getItem(key()) || '[]');
      if (Array.isArray(saved))
        found = new Set(zone.points.filter((p) => saved.includes(p.id)).map((p) => p.id));
    } catch {
      persistent = false;
    }
    layers = classify(zone.points, types);
    enabled = new Set(['poi']);
    const target = new URLSearchParams(location.search).get('site');
    const initial = zone.points.find((p) => p.id === target);
    if (initial) enabled.add(layerKey(initial));
    filters.replaceChildren();
    let section, grid;
    sections = [];
    buttons = layers.map((layer) => {
      if (layer.section !== section) {
        section = layer.section;
        const details = el('details');
        details.open =
          section === '地点' ||
          (initial && layers.some((l) => l.section === section && l.key === layerKey(initial)));
        const summary = el('summary');
        const count = el('small');
        const members = layers.filter((l) => l.section === section);
        summary.append(icon(layer.kind), el('span', section), count);
        tone(summary, layer.kind);
        grid = el('div', undefined, 'filter-grid');
        details.append(summary, grid);
        sections.push({ count, members, total: members.reduce((n, l) => n + l.count, 0) });
        filters.append(details);
      }
      const btn = el('button');
      btn.dataset.layerKey = layer.key;
      btn.title = layer.name + ' · ' + layer.count + ' 处';
      tone(btn, layer.kind);
      btn.append(icon(layer.icon), el('span', layer.name), el('b', layer.count));
      if (layer.name.replace(/[a-zA-Z0-9 -]{2}/g, 'x').length > 5) btn.className = 'wide';
      btn.onclick = () => {
        if (enabled.has(layer.key)) enabled.delete(layer.key);
        else enabled.add(layer.key);
        reset();
      };
      grid.append(btn);
      return btn;
    });
    closeGroup();
  }
  function filter(zone) {
    const q = search();
    const result = zone.points.filter(
      (p) => (!hideFound || !found.has(p.id)) && (q ? matches(p, q, types) : enabled.has(layerKey(p)))
    );
    closeGroup();
    buttons.forEach((b, i) => press(b, enabled.has(layers[i].key)));
    for (const { count, members, total } of sections) {
      const n = members.reduce((n, l) => n + (enabled.has(l.key) ? l.count : 0), 0);
      count.textContent = n ? n + ' / ' + total : total;
      count.classList.toggle('on', n > 0);
    }
    filters.hidden = !!q;
    $('#pin-count').textContent = result.length + ' / ' + zone.points.length;
    $('#pin-list-heading').textContent = q ? '搜索结果' : '点位列表';
    done.textContent = '已探索 ' + found.size + ' / ' + zone.points.length + (persistent ? '' : ' · 本次');
    press(hide, hideFound);
    return result;
  }
  function closeGroup() {
    menu.hidden = true;
    $('#pin-expand').onclick = null;
    $('.pin-group-items').replaceChildren();
  }
  $('.pin-group-close').onclick = closeGroup;
  function nearby(points, origin, labels) {
    const around = nearbyPoints(points, origin).filter(({ point }) => !hideFound || !found.has(point.id));
    group(
      around.map((entry) => ({ ...entry, label: labels.get(entry.point) })),
      true
    );
  }
  function group(entries, near = false) {
    const list = $('.pin-group-items');
    const expand = $('#pin-expand');
    expand.hidden = near;
    expand.onclick = () => {
      closeGroup();
      zoomGroup(entries.map(({ point }) => point.xyz));
    };
    $('.pin-group h3').textContent = near
      ? '附近 60 m · ' + entries.length + ' 处'
      : entries.length + ' 个重叠点位';
    $('.pin-group p').textContent = near ? '所有图层 · 直线距离与相对高度' : '按实际高度从高到低排列';
    list.replaceChildren(
      ...(near ? entries : entries.slice().sort((a, b) => b.point.xyz[2] - a.point.xyz[2])).map(
        ({ point, node, label, distance, dz }) => {
          const btn = el('button');
          tone(btn, point.kind);
          btn.append(
            icon(symbol(point)),
            el('span', label || node.getAttribute('aria-label')),
            el(
              'small',
              near
                ? distance.toFixed(1) +
                    ' m  ' +
                    (Math.abs(dz) < 0.5 ? '同高' : (dz > 0 ? '↑' : '↓') + Math.abs(dz).toFixed(1) + ' m')
                : 'Z ' + point.xyz[2].toFixed(1) + ' m'
            )
          );
          btn.onclick = () => {
            closeGroup();
            if (near) {
              enabled.add(layerKey(point));
              reset();
            }
            choose(point, true);
          };
          return btn;
        }
      )
    );
    if (!entries.length) list.append(el('p', '此范围内没有其他点位。'));
    menu.hidden = false;
    menu.scrollTop = 0;
    list.scrollTop = 0;
    list.firstChild.focus({ preventScroll: true });
  }
  return { open, filter, select, search, group, nearby, closeGroup, visited: (p) => found?.has(p.id) };
}
