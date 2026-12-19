// Match the orthographic camera used by tools/render-contract-maps.mjs.
// A single square covers the widest horizontal dimension of the scene.
export function project(slug, [lo, hi], [x, y]) {
  const side = Math.max(hi[0] - lo[0], hi[1] - lo[1]);
  const dx = (x - (lo[0] + hi[0]) / 2) / side, dy = (y - (lo[1] + hi[1]) / 2) / side;
  return slug === 'cryo-archive' ? [0.5 - dy, 0.5 - dx] : [0.5 - dx, 0.5 + dy];
}

const types = {
  interaction: ['互动点', '标记为设备所在位置，可用状态以当局为准。'],
  object: ['关联物件', '按任务事件定位。标记为候选位置，出现条件以当局为准。'],
  area: ['搜索区域', '标记位于地标中心，请结合楼层和方位提示搜索。'],
  nearby: ['附近物件', '借助关联物件找位置，实际交互点在附近。'],
  facility: ['候选设施', '标记是相关设施或刷新位置，使用前先核对当局状态。'],
  delivery: ['DCON 交付', '前往当局可用的 DCON，将要求的物品放入并交付。'],
  exit: ['撤离参考', '仅供查找附近的撤离点，开放状态和时间以当局信标为准。'],
};
const pct = (n) => (100 * n).toFixed(4) + '%';
const unique = (xs) => [...new Set(xs)];

// A nearby clue can reference another step's photographed object.
const fixed = new Set(['interaction', 'object', 'facility', 'delivery', 'exit']);
const layerKey = l => l.title || l.type;

export function enlarge(root, button) {
  const story = button.matches('.ct-art');
  const dialog = document.createElement('dialog');
  dialog.className = story ? 'ct-enlarged ct-art-view' : 'ct-enlarged';
  dialog.setAttribute('aria-label', story ? '放大图片预览' : '放大查看近景');
  dialog.innerHTML = `<div class="ct-filmbar"><strong></strong>
    <button aria-label="两倍放大" aria-pressed="false" data-magnify>2×</button>
    ${story ? '' : '<button aria-pressed="true" data-reticle>显示标记</button>'}
    <button aria-label="${story ? '关闭图片' : '关闭近景'}" data-dismiss autofocus>×</button></div>
    <div class="ct-viewport"></div>`;
  const viewport = dialog.querySelector('.ct-viewport');
  const frame = button.querySelector('.ct-frame').cloneNode(true);
  viewport.append(frame);
  dialog.querySelector('strong').textContent = frame.querySelector('img').alt;
  const toggle = dialog.querySelector('[data-reticle]');
  const magnify = dialog.querySelector('[data-magnify]');
  dialog.onclick = e => {
    if (e.target === toggle) {
      const hidden = frame.classList.toggle('ct-unmarked');
      toggle.setAttribute('aria-pressed', String(!hidden));
    } else if (e.target === magnify || viewport.contains(e.target)) {
      const zoomed = viewport.classList.toggle('ct-magnified');
      magnify.setAttribute('aria-pressed', String(zoomed));
      viewport.scrollLeft = (viewport.scrollWidth - viewport.clientWidth) / 2;
      viewport.scrollTop = (viewport.scrollHeight - viewport.clientHeight) / 2;
    } else if (e.target === dialog || e.target.closest('[data-dismiss]')) dialog.close();
  };
  dialog.onclose = () => dialog.remove();
  root.append(dialog);
  dialog.showModal();
}

export function showLocations(root, locations, maps) {
  let layer = locations[0], active = 0;
  let view = 'group';
  const kinds = unique(locations.map(layerKey));
  function layerName(key) {
    if (key === 'object' && kinds.includes('delivery')) return '物品来源';
    if (key === 'facility' && kinds.includes('网络终端')) return '塔身外观';
    return types[key]?.[0] || key;
  }
  const missing = new Set();
  function render() {
    const { type, zone, ids } = layer;
    const zones = locations.filter(l => layerKey(l) === layerKey(layer));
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
      if (p.device) return p.near + ' · ' + p.device;
      return key.startsWith('ct-') ? '靠近' + p.near : [p.name, p.near].filter(Boolean).join(' · ');
    };
    const picker = ids.length > 1 ? `<select aria-label="按地标与高度选位置" data-site>
      ${ids.map((key, i) => `<option value="${i}" ${active === i ? 'selected' : ''}>${i + 1} · ${label(key)}　Z ${map.points[key].xyz[2].toFixed(1)}</option>`).join('')}
      </select>` : `<strong>${label(id)}</strong>`;
    const options = zones.map(l => `<option value="${l.zone}" ${l === layer ? 'selected' : ''}>${maps[l.zone].name}</option>`);
    const src = fixed.has(type) && point.view ? `/contracts/views/${zone}/${point.view}` : '';
    const available = src && !missing.has(src);
    const photo = view === 'point' && available;
    const model = photo && point.view.startsWith('m-');
    const picture = photo ? `<button class="ct-camera" aria-label="放大查看近景" aria-haspopup="dialog">
        <span class="ct-frame"><img src="${src}" alt="${map.name} · ${label(id)} · ${model ? '目标物件' : '周边环境'}"></span>
        <span class="ct-mode">第一人称渲染${model ? '' : ' · 周边'}</span><span class="ct-expand">放大</span>
      </button>` : `<div class="ct-map${ids.length > 12 && view !== 'point' ? ' ct-dense' : ''}">
        <img src="/contracts/${zone}.webp" alt="${map.name}俯视图" style="left:${left(0)};top:${top(0)};width:${pct(1 / zoom)}">
        ${coords.map(([u, v], i) => {
          if (Math.abs(u - cx) > .5 * zoom || Math.abs(v - cy) > .5 * zoom / ratio) return '';
          return `<button data-pin="${i}" title="${i + 1} · ${label(ids[i])}" aria-pressed="${i === active}" aria-label="定位第 ${i + 1} 处"
            style="left:${left(u)};top:${top(v)}">${i + 1}</button>`;
        }).join('')}
        <div class="ct-scale" style="width:${pct((zoom * span > 350 ? 50 : 20) / (span * zoom))}">${zoom * span > 350 ? 50 : 20} m</div>
      </div>`;
    let note = '';
    if (photo && model && point.name === '网络信号塔') note = '方框标出信号塔外墙，供辨认建筑。';
    else if (photo && model && point.device) note = `方框标出${point.device}。`;
    else if (photo) note = model ? '方框标出目标物件。' : '方框指向目标坐标，仅展示周边环境。';
    else if (view === 'point' && src) note = '近景未能载入，已切换到俯视图。';
    else if (view === 'point' && fixed.has(type)) note = '此处暂无清晰的第一人称视角，显示俯视图。';
    const hint = point.device === '虱虫巢穴' ? '标记为巢穴候选位置，先确认当局巢穴是否活跃。' : types[type][1];
    root.innerHTML = `<div class="ct-layers">${kinds.map(k => kinds.length > 1 ?
      `<button data-layer="${k}" aria-pressed="${layerKey(layer) === k}">${layerName(k)}</button>` :
      `<b>${type === 'interaction' ? '互动点 · ' : ''}${layerName(k)}</b>`).join('')}
      ${zones.length > 1 ? `<select aria-label="切换目标地图">${options.join('')}</select>` : `<span>${map.name}</span>`}</div>
      ${picture}
      <div class="ct-mapbar">
        <div class="ct-zoom">
          <button data-view="full" aria-pressed="${view === 'full'}">全图</button>
          <button data-view="group" aria-pressed="${view === 'group'}">范围</button>
          <button data-view="point" aria-pressed="${view === 'point'}" title="${available ? '第一人称渲染' : '放大俯视图'}">游戏内位置</button>
        </div>
        ${ids.length > 1 ? `<div class="ct-pager"><button aria-label="上一处" data-pin="${(active + ids.length - 1) % ids.length}">‹</button>
          <b>${active + 1} / ${ids.length}</b>
          <button aria-label="下一处" data-pin="${(active + 1) % ids.length}">›</button></div>` : '1 处'}
      </div>
      <div class="ct-point" aria-live="polite">${picker}
        <code>${point.xyz.map((n, i) => 'XYZ'[i] + ' ' + n.toFixed(1)).join('　')}</code></div>
      <div class="ct-links"><a href="${link}" target="_blank" rel="noopener">三维定位 ↗</a>
        <a href="${link}&amp;model=cut&amp;at=point" target="_blank" rel="noopener">查看剖面 ↗</a></div>
      <small>${note}${hint}</small>`;
    if (photo) {
      const img = root.querySelector('.ct-camera img');
      img.onerror = () => {
        missing.add(src);
        if (root.contains(img)) render();
      };
    }
  }
  function change(next) {
    // A daytime and nighttime map can share the exact same placement.
    active = Math.max(0, next.ids.indexOf(layer.ids[active]));
    layer = next;
    render();
  }
  root.onchange = (e) => {
    if (e.target.matches('[data-site]')) {
      active = Number(e.target.value);
      render();
      root.querySelector('[data-site]').focus({ preventScroll: true });
    } else {
      change(locations.find(l => l.zone === e.target.value && layerKey(l) === layerKey(layer)));
      root.querySelector('.ct-layers select')?.focus({ preventScroll: true });
    }
  };
  root.onclick = e => {
    const button = e.target.closest('button');
    if (!button || button.closest('dialog')) return;
    if (button.matches('.ct-camera')) return enlarge(root, button);
    const d = button.dataset;
    if (d.layer) {
      const matching = locations.filter(l => layerKey(l) === d.layer);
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
