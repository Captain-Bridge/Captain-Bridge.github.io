const $ = selector => document.querySelector(selector);
const kinds = { permanent: '永久升级', override: '临时覆盖', capstone: '巅峰奖励' };
const roman = ['I', 'II', 'III', 'IV', 'V', 'VI'];
const number = new Intl.NumberFormat('zh-CN');
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const title = node => node.levels[0].title;
const locationOf = (faction, node, level) => `#${faction.id}/${node.id}/${level + 1}`;
const grid = $('.fac-grid');
const caps = $('.fac-caps');
const tabs = $('.fac-tabs');
const levels = $('.fac-levels');
const picker = $('#fac-picker');
const search = $('#fac-query');
const share = $('#fac-share');
const tracked = new Map();
const storageKey = 'marathon.factions.tracked';
const list = $('#fac-list');
let factions, current, selected, tier, messageTimer, materials, rewardImages;

function slot(node) {
  return `grid-area:${node.row+1}/${node.col+1}`;
}

// The SVG and the buttons share one coordinate system, with 100 units per cell.
// Each link belongs to its child so a highlighted route can include both parents.
function connector(node, parent) {
  const x = parent.col * 100 + 50;
  const y = parent.row * 100 + 50;
  const endX = node.col * 100 + 50;
  const endY = node.row * 100 + 50;
  // Traxus has a second prerequisite that passes to the left of the middle node.
  const skip = node.row > parent.row + 1;
  const path = skip
    ? `M${x} ${y} H${x-50} q-12 0 -12 12 V${endY-12} q0 12 12 12 H${endX}`
    : `M${x} ${y} L${endX} ${endY}`;
  return `<path class="fac-edge${skip ? ' fac-bypass' : ''}" data-from="${parent.id}" data-to="${node.id}" d="${path}"/>`;
}

function symbol(icon) {
  return `<span class="fac-symbol" aria-hidden="true" style="--symbol:url('${icon}')"></span>`;
}

function tile(node) {
  const name = escape(title(node));
  const count = node.levels.length;
  const permanent = node.kind === 'permanent';
  const layers = permanent ? Array.from({ length: count-1 }, (_, i) =>
    `<i class="fac-layer" style="--step:${count-i-1}"></i>`).join('') : '';
  const vip = permanent && node.levels.some(l => l.vip);
  return `<div class="fac-slot ${node.kind}${node.main ? ' primary' : ''}${vip ? ' vip' : ''}" style="${slot(node)}">
    <button class="fac-node" data-node="${node.id}" aria-label="${name} · ${kinds[node.kind]} · ${count} 档">
      <span class="fac-tile" aria-hidden="true">
        ${layers}
        <span class="fac-plate">${symbol(node.icon)}
          <span class="fac-pips">${'<i></i>'.repeat(count)}</span>
        </span>
        <span class="fac-lock" title="需解锁最终巅峰"></span><span class="fac-flag"></span>
      </span>
    </button>
    <span class="fac-label" aria-hidden="true">${name}</span>
  </div>`;
}

function drawBoard(faction) {
  $('.fac').dataset.faction = faction.id;
  $('.fac-emblem').src = faction.icon;
  $('.fac-panel').style.setProperty('--crest', `url("${faction.icon}")`);
  for (const tab of tabs.children) tab.setAttribute('aria-pressed', tab.dataset.faction === faction.id);
  const nodes = faction.nodes.filter(n => n.kind !== 'capstone')
    .sort((a, b) => a.row - b.row || a.col - b.col);
  const edges = nodes.flatMap(node => node.parents.map(id =>
    connector(node, nodes.find(n => n.id === id))));
  const utility = nodes.some(n => n.row === 3 && n.col >= 3 && n.kind === 'permanent');
  grid.innerHTML = `<svg class="fac-links" viewBox="0 0 600 400" preserveAspectRatio="none" aria-hidden="true">
    ${edges.join('')}</svg>${utility ? '<span class="fac-aux">永久升级</span>' : ''}${nodes.map(tile).join('')}`;
  $('.fac-mini').innerHTML = nodes.filter(n => n.kind === 'override').map(n =>
    `<button data-node="${n.id}" aria-label="${escape(title(n))}" title="${escape(title(n))}">${symbol(n.icon)}</button>`).join('');
  caps.innerHTML = faction.nodes.filter(n => n.kind === 'capstone').map(node => {
    const count = node.levels[0].required;
    const name = escape(title(node));
    return `<button class="fac-cap" data-node="${node.id}" aria-label="巅峰 ${roman[node.order-1]} · ${name} · 升级 ${count} 次">
      <span class="fac-cap-index">${roman[node.order-1]}</span>
      <span class="fac-cap-name">${name}</span><span class="fac-cap-num">${count} 次</span>
    </button>`;
  }).join('');
  // Replacing a focused node fires focusout synchronously on the old tree.
  current = faction;
}

function markPath(node) {
  const path = new Set();
  function walk(n) {
    if (path.has(n.id)) return;
    path.add(n.id);
    for (const id of n.parents || []) walk(current.nodes.find(x => x.id === id));
  }
  walk(node);
  for (const button of grid.querySelectorAll('.fac-node')) {
    button.classList.toggle('in-path', path.has(button.dataset.node));
  }
  for (const edge of grid.querySelectorAll('[data-to]')) {
    edge.classList.toggle('in-path', path.has(edge.dataset.to));
    edge.classList.toggle('outgoing', edge.dataset.from === node.id);
  }
  [...caps.children].forEach((cap, i) => cap.classList.toggle('in-path', i < node.order));
}

// Hover and keyboard focus preview the route without changing the chosen tier or the URL.
const board = $('.fac-board');
function preview(event) {
  const button = event.target.closest('button[data-node]');
  if (button && !button.contains(event.relatedTarget)) {
    markPath(current.nodes.find(n => n.id === button.dataset.node));
  }
}
board.addEventListener('pointerover', event => { if (event.pointerType === 'mouse') preview(event); });
board.addEventListener('focusin', preview);
board.addEventListener('pointerout', event => {
  if (event.pointerType === 'mouse' && !event.relatedTarget?.closest?.('button[data-node]')) markPath(selected);
});
board.addEventListener('focusout', () => markPath(selected));
$('#fac-names').onclick = event => {
  const enabled = board.classList.toggle('show-names');
  event.currentTarget.setAttribute('aria-pressed', enabled);
};

function costs(items) {
  return `<ul class="fac-items">${items.map(item => {
    const file = materials[item.name];
    const icon = file ? `<img src="${escape(file)}" alt="">` :
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10"/></svg>';
    return `<li data-tier="${escape(item.tier)}">
      <span class="fac-thumb">${icon}</span>
      <span>${escape(item.name)}</span>
      <strong>${number.format(item.count)}</strong>
    </li>`;
  }).join('')}</ul>`;
}

function rewards(node, items) {
  return `<ul class="fac-rewards" aria-label="解锁效果">${items.map(item => {
    const image = rewardImages?.[item.id];
    const glyph = node.icon ? symbol(node.icon) : '<span class="fac-star" aria-hidden="true"></span>';
    const art = image ? `<img src="${escape(image)}" alt=""><span class="fac-reward-type">${glyph}</span>` : glyph;
    const detail = item.value || (item.count ? '×' + item.count : '');
    return `<li data-tier="${escape(item.tier || '')}">
      <span class="fac-item-art">${art}</span>
      <span>${escape(item.name)}${item.tier ? `<small>${escape(item.tier)}</small>` : ''}</span>
      <strong>${escape(detail)}</strong>
    </li>`;
  }).join('')}</ul>`;
}

function rankText(level) {
  return level.required ? `永久升级 ${level.required} 次` : `${level.vip ? 'VIP ' : ''}${level.rank} 级`;
}

function details(node, level) {
  const cap = current.nodes.find(n => n.order === 6);
  const parents = (node.parents || []).map(id => current.nodes.find(n => n.id === id));
  const links = parents.map(n => `<button data-node="${n.id}">前置 · ${escape(title(n))} ↗</button>`);
  if (level.finalCapstone) links.push(`<button data-node="${cap.id}">需解锁巅峰 VI ↗</button>`);
  const discount = level.costs?.find(item => item.discounted);
  const badges = node.kind === 'override'
    ? '<span>临时</span>' + (level.summary.includes('远征') ? '<span>远征</span>' : '')
    : `<span>${node.kind === 'permanent' ? '永久' : '巅峰 ' + roman[node.order-1]}</span>`;
  return `<div class="fac-tags">${badges}</div>
    <div class="fac-description">${level.summary.split(/\n+/).map(p => `<p>${escape(p)}</p>`).join('')}</div>
    ${level.rewards?.length ? rewards(node, level.rewards) : ''}
    <div class="fac-terms">
      ${level.costs ? `<button type="button" id="fac-track" aria-keyshortcuts="R"></button>
        ${costs(level.costs)}` : ''}
      ${discount ? `<p class="fac-discount">解锁特莱克斯巅峰 VI 后，每次仅需 <strong>${discount.discounted}</strong> 信用点。</p>` : ''}
      <div class="fac-gates"><span>${rankText(level)}</span>${links.join('')}</div>
    </div>`;
}

// Pins are local bookmarks for individual tiers, never an estimate of account progress.
function remember(location) {
  const [slug, id, value] = location.slice(1).split('/');
  const faction = factions.find(f => f.id === slug);
  const node = faction?.nodes.find(n => n.id === id);
  const level = node?.levels[value - 1];
  if (level?.costs && location === locationOf(faction, node, value - 1)) {
    tracked.set(location, { faction, node, index: value - 1, level });
  }
}

function showTracking() {
  $('#fac-total').textContent = tracked.size;
  const pinned = new Set(Array.from(tracked.values(), pin => pin.node.id));
  for (const button of grid.querySelectorAll('.fac-node')) {
    button.classList.toggle('tracked', pinned.has(button.dataset.node));
  }
  for (const button of levels.children) {
    button.classList.toggle('tracked', tracked.has(locationOf(current, selected, Number(button.dataset.level))));
  }
  const track = $('#fac-track');
  if (!track) return;
  const active = tracked.has(locationOf(current, selected, tier));
  track.setAttribute('aria-pressed', active);
  track.innerHTML = `<kbd aria-hidden="true">R</kbd> ${active ? '取消追踪' : '追踪回收资源'}`;
}

function toggleTracking() {
  if (!selected.levels[tier].costs) return;
  const target = locationOf(current, selected, tier);
  if (!tracked.delete(target)) remember(target);
  try {
    localStorage.setItem(storageKey, JSON.stringify([...tracked.keys()]));
  } catch { /* Browsers can disable storage. Keep the in-memory list usable. */ }
  showTracking();
}

$('#fac-tracked').onclick = () => {
  const totals = new Map();
  const pins = [];
  for (const { faction, node, index, level } of tracked.values()) {
    for (const item of level.costs) {
      if (!totals.has(item.name)) totals.set(item.name, { ...item, count: 0 });
      totals.get(item.name).count += item.count;
    }
    pins.push(`<button data-faction="${faction.id}" data-node="${node.id}" data-level="${index}">
      ${escape(faction.name)} · ${escape(level.title)} · 第 ${index+1} 档 ↗</button>`);
  }
  $('#fac-totals').innerHTML = pins.length ? costs([...totals.values()]) :
    '<p>还没有追踪的档位。选择升级或覆盖后，点击「追踪回收资源」即可添加。</p>';
  $('#fac-pins').innerHTML = pins.join('');
  list.showModal();
};

function select(faction, node, index, write = true) {
  if (current !== faction) drawBoard(faction);
  if (selected !== node) {
    selected = node;
    for (const button of document.querySelectorAll('.fac-board [data-node], .fac-mini [data-node]')) {
      button.setAttribute('aria-pressed', button.dataset.node === node.id);
    }
    levels.hidden = node.levels.length === 1;
    levels.innerHTML = node.levels.map((level, i) => `<button data-level="${i}" title="${rankText(level)}"
      aria-label="第 ${i+1} 档，${escape(level.title)}，${rankText(level)}">
      ${level.vip ? '<span class="fac-star" aria-hidden="true"></span>' : ''}${i+1}</button>`).join('');
  }
  tier = index;
  markPath(node);
  const level = node.levels[index];
  for (const button of levels.children) button.setAttribute('aria-pressed', Number(button.dataset.level) === tier);
  const active = grid.querySelector('[aria-pressed="true"]');
  active?.classList.toggle('gated', Boolean(level.finalCapstone));
  active?.querySelectorAll('.fac-pips i').forEach((pip, i) => pip.classList.toggle('filled', i <= tier));
  $('#fac-kind').textContent = kinds[node.kind] + (node.order ? ' ' + roman[node.order-1] : '') + ' / ' + current.en.toUpperCase();
  $('#fac-type').textContent = node.type;
  $('#fac-rank').textContent = rankText(level);
  $('#fac-title').textContent = level.title;
  $('#fac-info').innerHTML = details(node, level);
  showTracking();
  share.textContent = '复制链接';
  document.title = `${level.title} · ${faction.name} - 阵营升级 - 《失落星船：马拉松》中文站`;
  if (write) history.replaceState(null, '', locationOf(faction, node, tier));
}

function fromHash() {
  const [slug, id, index] = location.hash.slice(1).split('/');
  const faction = factions.find(f => f.id === slug) || factions[0];
  const node = faction.nodes.find(n => n.id === id) || faction.nodes[0];
  select(faction, node, /^[1-9]$/.test(index) && node.levels[index-1] ? index-1 : 0, false);
}

function searchResults() {
  const term = search.value.trim().toLowerCase();
  const results = [];
  for (const f of factions) {
    for (const node of f.nodes) {
      const list = term ? node.levels : node.levels.slice(0, 1);
      list.forEach((level, index) => {
        const itemNames = [...level.costs || [], ...level.rewards || []].map(item => item.name);
        const text = [f.name, f.en, kinds[node.kind], level.title, level.summary, ...itemNames].join(' ').toLowerCase();
        if (!text.includes(term)) return;
        const label = node.order ? '巅峰 ' + roman[node.order-1] : (term ? `第 ${index+1} 档` : kinds[node.kind]);
        const hit = term && itemNames.find(name => name.toLowerCase().includes(term) && name !== level.title);
        results.push(`<button data-faction="${f.id}" data-node="${node.id}" data-level="${index}">
          <img src="${f.icon}" alt=""><span>${escape(f.name)} · ${label}<b>${escape(level.title)}</b></span>
          <span>${hit ? escape(hit) : rankText(level)}</span></button>`);
      });
    }
  }
  $('#fac-count').textContent = results.length ? `${results.length} ${term ? '个匹配档位' : '个升级节点'}` : '没有匹配结果，请换个关键词。';
  $('#fac-results').innerHTML = results.join('');
  $('#fac-results').scrollTop = 0;
}

$('#fac-help').onclick = () => $('#fac-guide').showModal();
$('#fac-search').onclick = () => {
  search.value = '';
  searchResults();
  picker.showModal();
};
search.oninput = searchResults;
$('.fac').addEventListener('click', event => {
  if (event.target.closest('#fac-track')) return toggleTracking();
  const button = event.target.closest('button[data-faction], button[data-node], button[data-level]');
  if (!button) return;
  const { faction, node, level } = button.dataset;
  const f = faction ? factions.find(f => f.id === faction) : current;
  if (level == null && (node ? node === selected.id : faction === current.id)) return;
  const target = node ? f.nodes.find(n => n.id === node) : faction ? f.nodes[0] : selected;
  if (picker.open) picker.close();
  if (list.open) list.close();
  select(f, target, Number(level || 0));
});
share.onclick = async () => {
  const link = new URL(locationOf(current, selected, tier), location.href).href;
  try {
    await navigator.clipboard.writeText(link);
    share.textContent = '已复制';
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => { share.textContent = '复制链接'; }, 1800);
  } catch {
    window.prompt('复制当前档位链接', link);
  }
};

function shortcuts(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing ||
      event.repeat || event.defaultPrevented || $('.fac-dialog[open]') ||
      event.target.closest?.('input,textarea,select,[contenteditable]')) return;
  const key = event.key.toLowerCase();
  if (key === 'w' || key === 's') {
    const next = (factions.indexOf(current) + (key === 's' ? 1 : -1) + factions.length) % factions.length;
    select(factions[next], factions[next].nodes[0], 0);
  } else if ((key === 'a' || key === 'd') && !levels.hidden) {
    const count = selected.levels.length;
    select(current, selected, (tier + count + (key === 'd' ? 1 : -1)) % count);
  } else if (key === 'r') {
    toggleTracking();
  }
}

async function start() {
  const response = await fetch('/factions/data.json' + new URL(import.meta.url).search);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  factions = data.factions;
  materials = data.materials;
  rewardImages = data.rewardImages;
  try {
    const pins = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(pins)) pins.filter(v => typeof v === 'string').forEach(remember);
  } catch { /* Browser storage is optional. */ }
  $('#fac-build').textContent = data.build;
  tabs.innerHTML = factions.map(f => `<button data-faction="${f.id}">
    <img src="${f.icon}" alt="">${escape(f.name)}
    <span class="fac-keys" aria-hidden="true"><kbd>W</kbd><kbd>S</kbd></span></button>`).join('');
  fromHash();
  window.addEventListener('hashchange', fromHash);
  window.addEventListener('keydown', shortcuts);
  $('#fac-loading').hidden = true;
  $('#fac-app').hidden = false;
  $('#fac-search').disabled = false;
}
start().catch(error => {
  console.error(error);
  $('#fac-loading').innerHTML = '阵营升级树加载失败。 <a href="/factions/">重新加载</a>';
});
