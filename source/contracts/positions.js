// Match the orthographic camera used by tools/render-contract-maps.mjs.
// A single square covers the widest horizontal dimension of the scene.
export function project(slug, [lo, hi], [x, y]) {
  const side = Math.max(hi[0] - lo[0], hi[1] - lo[1]);
  const dx = (x - (lo[0] + hi[0]) / 2) / side, dy = (y - (lo[1] + hi[1]) / 2) / side;
  return slug === 'cryo-archive' ? [0.5 - dy, 0.5 - dx] : [0.5 - dx, 0.5 + dy];
}

const types = {
  object: ['关联物件', '按任务事件定位。标记为候选位置，出现条件以当局为准。'],
  area: ['搜索区域', '标记位于地标中心，请结合楼层和方位提示搜索。'],
  nearby: ['附近物件', '借助关联物件找位置，实际交互点在附近。'],
  facility: ['候选设施', '标记是相关设施或刷新位置，使用前先核对当局状态。'],
  delivery: ['DCON 交付', '前往当局可用的 DCON，将要求的物品放入并交付。'],
  exit: ['撤离参考', '仅供查找附近的撤离点，开放状态和时间以当局信标为准。'],
};
const pct = (n) => (100 * n).toFixed(4) + '%';
const unique = (xs) => [...new Set(xs)];

export function showLocations(root, locations, maps) {
  let layer = locations[0], active = 0;
  let view = 'group';
  const kinds = unique(locations.map(l => l.type));
  function render() {
    const { type, zone, ids } = layer;
    const zones = locations.filter(l => l.type === type);
    const map = maps[zone];
    const id = ids[active], point = map.points[id];
    const coords = ids.map(key => project(zone, map.bounds, map.points[key].xyz));
    const [lo, hi] = map.bounds;
    const span = Math.max(hi[0] - lo[0], hi[1] - lo[1]);
    const ratio = 1.52;
    const axis = (n) => {
      const values = coords.map(p => p[n]);
      const min = Math.min(...values), max = Math.max(...values);
      return [(min + max) / 2, max - min];
    };
    const [x, width] = axis(0), [y, height] = axis(1);
    const zoom = view === 'point' ? 115 / span : view === 'full' ? 1.04 * ratio :
      Math.max(155 / span, width * 1.28, height * ratio * 1.36);
    const [cx, cy] = view === 'point' ? coords[active] : view === 'full' ? [.5, .5] : [x, y];
    const left = (u) => pct(.5 + (u - cx) / zoom);
    const top = (v) => pct(.5 + (v - cy) * ratio / zoom);
    const link = '/map/' + zone + '/?site=' + id;
    const label = (key) => {
      const p = map.points[key];
      return key.startsWith('ct-') ? '靠近' + p.near : [p.name, p.near].filter(Boolean).join(' · ');
    };
    const picker = ids.length > 1 ? `<select aria-label="按地标与高度选位置" data-site>
      ${ids.map((key, i) => `<option value="${i}" ${active === i ? 'selected' : ''}>${i + 1} · ${label(key)}　Z ${map.points[key].xyz[2].toFixed(1)}</option>`).join('')}
      </select>` : `<strong>${label(id)}</strong>`;
    const options = zones.map(l => `<option value="${l.zone}" ${l === layer ? 'selected' : ''}>${maps[l.zone].name}</option>`);
    root.innerHTML = `<div class="ct-layers">${kinds.map(k => kinds.length > 1 ?
      `<button data-layer="${k}" aria-pressed="${type === k}">${types[k][0]}</button>` : `<b>${types[k][0]}</b>`).join('')}
      ${zones.length > 1 ? `<select aria-label="切换目标地图">${options.join('')}</select>` : `<span>${map.name}</span>`}</div>
      <div class="ct-map${ids.length > 12 && view !== 'point' ? ' ct-dense' : ''}">
        <img src="/contracts/${zone}.webp" alt="${map.name}俯视图" style="left:${left(0)};top:${top(0)};width:${pct(1 / zoom)}">
        ${coords.map(([u, v], i) => {
          if (Math.abs(u - cx) > .5 * zoom || Math.abs(v - cy) > .5 * zoom / ratio) return '';
          return `<button data-pin="${i}" title="${i + 1} · ${label(ids[i])}" aria-pressed="${i === active}" aria-label="定位第 ${i + 1} 处"
            style="left:${left(u)};top:${top(v)}">${i + 1}</button>`;
        }).join('')}
        <div class="ct-scale" style="width:${pct((zoom * span > 350 ? 50 : 20) / (span * zoom))}">${zoom * span > 350 ? 50 : 20} m</div>
      </div>
      <div class="ct-mapbar">
        <div class="ct-zoom">
          <button data-view="full" aria-pressed="${view === 'full'}">全图</button>
          <button data-view="group" aria-pressed="${view === 'group'}">范围</button>
          <button data-view="point" aria-pressed="${view === 'point'}">近看</button>
        </div>
        ${ids.length > 1 ? `<button aria-label="上一处" data-pin="${(active + ids.length - 1) % ids.length}">‹</button>
          <b>${active + 1} / ${ids.length}</b>
          <button aria-label="下一处" data-pin="${(active + 1) % ids.length}">›</button>` : '1 处'}
      </div>
      <div class="ct-point" aria-live="polite">${picker}
        <code>${point.xyz.map((n, i) => 'XYZ'[i] + ' ' + n.toFixed(1)).join('　')}</code></div>
      <div class="ct-links"><a href="${link}" target="_blank" rel="noopener">三维定位 ↗</a>
        <a href="${link}&amp;model=cut&amp;at=point" target="_blank" rel="noopener">查看剖面 ↗</a></div>
      <small>${types[type][1]}</small>`;
  }
  function change(next) {
    layer = next;
    active = 0;
    view = 'group';
    render();
  }
  root.onchange = (e) => {
    if (e.target.matches('[data-site]')) {
      active = Number(e.target.value);
      render();
      root.querySelector('[data-site]').focus({ preventScroll: true });
    } else {
      change(locations.find(l => l.zone === e.target.value && l.type === layer.type));
      root.querySelector('.ct-layers select')?.focus({ preventScroll: true });
    }
  };
  root.onclick = e => {
    const button = e.target.closest('button');
    if (!button) return;
    const d = button.dataset;
    if (d.layer) {
      const matching = locations.filter(l => l.type === d.layer);
      change(matching.find(l => l.zone === layer.zone) || matching[0]);
    } else {
      if (d.pin != null) active = +d.pin;
      if (d.view) view = d.view;
      render();
    }
    if (!e.detail) {
      const key = button.getAttribute('aria-label');
      const selector = key ? '[aria-label="' + key + '"]' : d.layer ? '[data-layer="' + d.layer + '"]' : '[data-view="' + d.view + '"]';
      root.querySelector(selector)?.focus({ preventScroll: true });
    }
  };
  render();
}
