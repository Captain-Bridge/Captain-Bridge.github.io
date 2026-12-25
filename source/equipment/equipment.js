import { escapeHtml as esc } from '/js/archive-markdown.mjs';
import { directoryRows, equipmentDirectory, implantKey, modKey, modLevel, modName, quality } from './archive-equipment.mjs';
import { itemModels } from './item-models.mjs';
import { createGlossary } from '/js/term-cards.mjs';
import { equipmentTerms } from './gear-terms.mjs';
import { effectValues } from '/js/effect-values.mjs';
import { setupLoadout } from './loadout.mjs';
import { weaponSlot } from './loadout-data.mjs';

const byId = id => document.getElementById(id);
const app = byId('gear-app');
const list = byId('gear-list');
const detail = byId('gear-details');
const message = byId('gear-message');
const controls = Object.fromEntries(['query', 'type', 'tier', 'model'].map(key => [key, byId('gear-' + key)]));
const mobile = matchMedia('(max-width: 760px)');
const kindButtons = [...byId('gear-tabs').querySelectorAll('button[data-kind]')];
const categories = Object.fromEntries(kindButtons.map(button => [button.dataset.kind, button.textContent.trim()]));
const facets = { weapon: '武器类型', implant: '植入部位', core: '适用外壳', mod: '模组类型' };
const grades = ['基础型', '独特武器', '弹药受限', '标准', '强化', '豪华', '卓越', '尊享', '秘藏', '特殊'];
const icons = '/marathon-lore/assets/images/icons/';
const previewVersion = new URL(import.meta.url).search;
const language = document.documentElement.lang === 'en' ? 'en' : 'cn';
let glossary, closeTerm, planner;
const explain = (text, lang = language) => glossary.annotate(text, lang);
function modelImage(item, small = false) {
  const frame = catalog.frames[item.frame];
  const key = frame?.model || itemModels[item.id];
  if (!key) return '';
  return `/${frame ? 'equipment/models' : 'item-models'}/${key}${small ? '-small' : ''}.webp${previewVersion}`;
}
const metrics = item => item.kind === 'weapon' ? item.panel : item.stats;
const grade = item => item.rarity ? item.tier + ' · ' + item.rarity : item.tier;
const unit = name => name === '精准伤害' ? '×' : catalog.units[name] || '';
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\s-]/g, '');
const price = item => item.credits.toLocaleString('zh-CN');
const label = item => item.kind === 'core' && item.shell ? item.type + '外壳' : item.type;
function address(item) {
  const url = new URL(location.href);
  if (url.searchParams.get('kind') !== kind) url.searchParams.delete('kind');
  for (const [key, field] of [['ammo', 'query'], ['type', 'type'], ['stat', 'query']]) {
    if (kind !== linkedFilter?.kind || url.searchParams.get(key) !== controls[field].value) url.searchParams.delete(key);
  }
  return url.pathname + url.search + (item ? '#' + item.id : '');
}
const requested = () => index.get(location.hash.slice(1).toUpperCase());
const index = new Map();
const members = new Map();
const duplicateLabels = new Set();
const search = new Map();
const numberedMods = new Map();
let catalog, directory, kind, matches, current, linkedFilter;
const rowKey = item => [item.kind, item.name, item.tier, subtitle(item)].join('/');
function searchTerms(query) {
  // 完整名称优先精确匹配，避免搜索 I 时把 II 和 III 一起选中。
  const id = kind === 'mod' && numberedMods.get(normalize(query));
  return id ? [normalize(id)] : query.trim().split(/\s+/).map(normalize);
}
const matchesTerms = (item, terms) => terms.every(term => search.get(item.id).includes(term));

function options(control, text, choices) {
  control.replaceChildren(new Option(text, ''), ...choices.map(value => new Option(value, value)));
}

function configure(category, saved = {}) {
  kind = category;
  const rows = directory.categories.get(kind);
  options(controls.type, '全部' + facets[kind], [...new Set(rows.map(label))]);
  options(controls.tier, kind === 'weapon' ? '版本与品质' : '全部品质', grades.filter(g => rows.some(item => item.tier === g || item.rarity === g)));
  controls.model.hidden = kind !== 'mod';
  for (const [key, control] of Object.entries(controls)) control.value = saved[key] || '';
  for (const button of kindButtons) button.setAttribute('aria-pressed', button.dataset.kind === kind);
}

function filters() {
  return Object.fromEntries(Object.entries(controls).map(([key, control]) => [key, control.value]));
}

function symbol(item) {
  if (item.icon) return '/equipment/icons/' + item.icon + '.webp';
  return icons + (item.shell || 'weapon') + '.svg';
}

function subtitle(item) {
  if (item.kind === 'mod') {
    const series = members.get(item.id);
    if (series?.size === 1) return item.type + ' · ' + [...series][0];
  }
  return [label(item), item.ammo === item.tier ? null : item.ammo].filter(Boolean).join(' · ');
}

function tierLabel(item) {
  const level = modLevel(item);
  return level ? level + ' · ' + item.tier : item.tier;
}

function tierStrip(variants) {
  const names = variants.map(tierLabel).join('、');
  return `<span class="gear-strip" role="img" aria-label="${names}" title="${names}">${variants.map(item =>
    `<i data-tier="${item.tier}"></i>`).join('')}</span>`;
}

function row(variants, position, rows) {
  const item = variants[0];
  const merged = variants.length > 1;
  const series = kind === 'weapon';
  const first = series && position > 0 && rows[position - 1][0].frame !== item.frame;
  const art = modelImage(item, true);
  const src = art || symbol(item);
  let value = price(item);
  if (merged) {
    const prices = variants.map(entry => entry.credits);
    value = [...new Set([Math.min(...prices), Math.max(...prices)])].map(v => v.toLocaleString('zh-CN')).join('–');
  }
  const description = series && (item.rarity || item.mode) ? catalog.frames[item.frame].name : subtitle(item);
  const name = merged && kind === 'mod' ? modName(item) : item.name;
  const number = duplicateLabels.has(rowKey(item)) ? ` <small class="gear-code">#${item.id}</small>` : '';
  return `<a class="gear-row${first ? ' gear-series-start' : ''}" href="#${item.id}" data-id="${item.id}" data-tier="${quality(item)}"
    ${merged ? `data-variants="${variants.map(entry => entry.id).join(' ')}"` : ''}>
    <span class="gear-icon${art ? ' has-art' : ''}"><img loading="lazy" alt="" src="${src}" width="52" height="52"></span>
    <span class="gear-label"><strong>${esc(name)}${number}</strong>
      ${merged ? `<small class="gear-variants">${esc(description)} ${tierStrip(variants)}</small>` :
        `<small class="gear-summary"><span>${grade(item)}</span>${esc(description)}</small>`}
      ${item.mode ? `<small class="gear-mode">${esc(item.mode)}</small>` : ''}
    </span>
    <span class="gear-price">${value}</span>
  </a>`;
}

function renderList() {
  const { query, type, tier, model } = filters();
  const terms = searchTerms(query);
  const exact = query && linkedFilter?.kind === kind && linkedFilter.query === query;
  matches = directory.categories.get(kind).filter(item =>
    (!type || label(item) === type) && (!tier || item.tier === tier || item.rarity === tier)
    && (!model || members.get(item.id)?.has(model))
    && (exact ? linkedFilter.test(item) : matchesTerms(item, terms)));
  const rows = directoryRows(kind, matches);
  byId('gear-count').textContent = categories[kind] + ' / ' + rows.length + (kind === 'implant' || kind === 'mod' ? ' 款' : ' 条');
  list.innerHTML = rows.map(row).join('') || '<div class="gear-empty">没有匹配的装备。<button class="gear-text" data-clear>清除筛选</button></div>';
  list.scrollTop = 0;
}

function statGrid(stats) {
  return `<dl class="gear-stats">${stats.map(([name, value]) =>
    `<div><dt>${explain(name)}</dt><dd class="${value < 0 ? 'loss' : 'gain'}">${value > 0 ? '+' : ''}${value}</dd></div>`
  ).join('')}</dl>`;
}

function comparison(item, id) {
  const weapon = index.get(id);
  if (!weapon) return '';
  return `<dl class="gear-stats gear-panel gear-compare">${Object.entries(item.changes[id]).map(([name, value]) =>
    `<div><dt>${explain(name)}</dt><dd><span>${esc(weapon.panel[name])} → </span>${esc(value)}<small>${esc(unit(name))}</small></dd></div>`
  ).join('')}</dl>`;
}

function modPreview(item, compareId) {
  if (!item.changes) return '';
  const ids = Object.keys(item.changes);
  const first = ids.find(id => index.get(id).name === controls.model.value);
  if (controls.model.value && !first) return '<p class="gear-muted">该型号的已解析面板数值没有变化。</p>';
  const selected = ids.includes(compareId) ? compareId : first || ids[0];
  return `<section class="gear-section">
    <h3>装配前后</h3>
    <select id="gear-preview-model" aria-label="对比武器型号">
      ${ids.map(id => `<option value="${id}" ${id === selected ? 'selected' : ''}>${esc(index.get(id).name)}</option>`).join('')}
    </select>
    <p class="gear-muted">对比默认配置与单独装配此配件后的面板，只列出数值有变化的型号和属性。</p>
    <div id="gear-changes" aria-live="polite">${comparison(item, selected)}</div>
  </section>`;
}

function statistics(item, parameters) {
  if (item.panel) {
    const rows = Object.entries(item.panel).map(([name, value]) => `
      <div>
        <dt>${explain(name)}</dt><dd>${esc(value)}<small>${esc(unit(name))}</small></dd>
      </div>`);
    return `<section class="gear-section">
      <h3>武器面板</h3>
      <p class="gear-muted">${item.preset || item.builtIn ? '含固定预装模组' : '默认配置'} · 按游戏内检视公式换算</p>
      <dl class="gear-stats gear-panel">${rows.join('')}</dl>
      ${item.missing ? `<p class="gear-note">${esc(item.missing.join('、'))}缺少可核实的静态值，暂不显示。</p>` : ''}
    </section>`;
  }
  const stats = Object.entries(item.stats || {});
  if (!stats.length) {
    if (item.note || item.count || (item.kind === 'core' && parameters)) return '';
    return `<p class="gear-muted">${item.kind === 'core' ? '游戏内只提供此核心的效果说明和基础价值，未列出独立属性点。' : '此模组未列出固定的属性点变化。'}</p>`;
  }
  return `<section class="gear-section">
    <h3>属性变化</h3>
    <p class="gear-muted">游戏内记录的属性加减点数，具体效果取决于装备配置。</p>
    ${statGrid(stats.slice(0, 6))}
    ${stats.length > 6 ? `<details><summary>其余属性（${stats.length - 6}）</summary>${statGrid(stats.slice(6))}</details>` : ''}
  </section>`;
}

function tagLink(item, title) {
  return `<a class="gear-tag" data-id="${item.id}" href="#${item.id}" ${item === current ? 'aria-current="true"' : ''}>${esc(title)}</a>`;
}

function tierPicker(item) {
  const variants = item.kind === 'implant' ? directory.implants.get(implantKey(item))
    : item.kind === 'mod' ? directory.mods.get(modKey(item)) : null;
  if (!variants || variants.length < 2) return '';
  return `<div class="gear-tiers" role="group" aria-label="切换${categories[item.kind]}品质">${variants.map(entry =>
    `<a href="#${entry.id}" data-id="${entry.id}" data-tier="${entry.tier}" ${entry === item ? 'aria-current="true"' : ''}>${tierLabel(entry)}</a>`
  ).join('')}</div>`;
}

function related(item) {
  const blocks = [];
  if (item.frame) {
    const family = directory.weapons.get(item.frame);
    if (family.length > 1) blocks.push(['同系列', family.map(other =>
      tagLink(other, other.name + (other.tier === '弹药受限' ? ' · 受限' : ''))).join('')]);
    if (item.preset) {
      const installed = item.preset.map(id => index.get(id));
      blocks.push(['预装模组', installed.map(mod => tagLink(mod, mod.name + ' · ' + mod.tier)).join('')]);
    }
    if (item.pools) {
      const compatible = directory.categories.get('mod').filter(mod => members.get(mod.id)?.has(item.name));
      const count = directoryRows('mod', compatible).length;
      blocks.push(['关联配件', `<button type="button" class="gear-tag" data-model="${esc(item.name)}">查看模组池（${count}） ↗</button>`]);
    }
  }
  if (item.kind === 'mod') {
    const pool = catalog.items.filter(weapon => weapon.pools && members.get(item.id)?.has(weapon.name));
    const presets = catalog.items.filter(weapon => weapon.preset?.includes(item.id));
    if (pool.length) blocks.push(['关联型号', pool.map(weapon => tagLink(weapon, weapon.name)).join('')]);
    if (presets.length) blocks.push(['预装此模组的变体', presets.map(weapon => tagLink(weapon, weapon.name + (weapon.tier === '弹药受限' ? ' · 受限' : ''))).join('')]);
  }
  return blocks.map(([title, content]) => `<section class="gear-section"><h3>${esc(title)}</h3><div class="gear-links">${content}</div></section>`).join('');
}

function effectSection(title, parts) {
  const description = parts.map(([name, effect]) =>
    `<p class="gear-effect gear-extra"><strong>${esc(name)}</strong><br>${explain(effect)}</p>`
  ).join('');
  return `<section class="gear-section"><h3>${title}</h3>${description}</section>`;
}

function extraEffects(item) {
  const fixed = (item.builtIn || []).map(parts =>
    effectSection(parts.length === 2 ? '双芯片' : '专属效果', parts)
  ).join('');
  if (!item.traits) return fixed;
  const traits = item.traits.map(({ owner, name, effect }) =>
    [owner && owner !== name ? owner + ' · ' + name : name, effect]);
  return fixed + effectSection('装备特性', traits);
}

function renderDetail(item, compareId) {
  closeTerm();
  const parameters = effectValues(item.id, document.documentElement.lang.startsWith('en') ? 'en' : 'cn');
  const frame = catalog.frames[item.frame];
  const art = modelImage(item);
  const previewName = frame ? frame.name + '系列' : item.name;
  const prefix = item.kind === 'mod' ? '武器模组' : categories[item.kind];
  detail.dataset.tier = quality(item);
  detail.innerHTML = `
    <div class="gear-tools gear-pair">
      <button class="gear-text gear-back" data-back>← 返回目录</button>
      <span class="gear-number">${prefix} / ${item.id}</span>
      ${item.kind !== 'weapon' || weaponSlot(item) ? '<button class="gear-text" data-equip>＋ 加入配装</button>' : ''}
      <button class="gear-text" data-share>复制链接 ↗</button>
    </div>
    <div class="gear-stage${art ? ' has-photo' : ''}">
      ${art ? `<button type="button" class="gear-preview" data-zoom aria-haspopup="dialog" aria-label="放大${esc(previewName)}预览"><img class="gear-photo" src="${art}" alt="${esc(previewName)}模型"></button>
        <span class="gear-caption">模型预览${frame?.skin ? ' · ' + esc(frame.skin) : ''} ↗</span>` :
        `<img class="gear-emblem" src="${symbol(item)}" alt="">`}
      <div class="gear-title">
        <p class="gear-eyebrow">${item.mode ? esc(item.mode) + ' / ' : ''}<span>${explain(grade(item))}</span> / ${item.kind === 'weapon' ? explain(label(item)) : esc(label(item))}${item.ammo && item.ammo !== item.tier ? ' / ' + explain(item.ammo) : ''}</p>
        <h2>${esc(item.name)}</h2>
        ${item.en === item.name ? '' : `<p class="gear-en" lang="en">${esc(item.en)}</p>`}
        <p class="gear-value"><strong>${price(item)}</strong> 信用点 · 基础价值</p>
      </div>
    </div>
    <div class="gear-body">
      ${tierPicker(item)}
      <p class="gear-effect">${explain(item.effect)}</p>
      ${parameters}
      ${item.count ? `<p class="gear-quantity">${esc(item.count[0])} <strong>${esc(item.count[1])}</strong></p>` : ''}
      ${item.effectEn ? `<details class="gear-original"><summary>英文原文</summary><p class="gear-effect" lang="en">${explain(item.effectEn, 'en')}</p></details>` : ''}
      ${item.lore ? `<details><summary>补充说明</summary><p class="gear-effect">${explain(item.lore)}</p></details>` : ''}
      ${item.note ? `<p class="gear-note">${esc(item.note)}</p>` : ''}
      ${extraEffects(item)}
      ${modPreview(item, compareId)}${statistics(item, parameters)}${related(item)}
    </div>`;
}

function display(item, reveal = false, compareId) {
  current = item;
  list.querySelector('[aria-current]')?.removeAttribute('aria-current');
  app.classList.toggle('show-detail', Boolean(item && requested()));
  detail.hidden = !item;
  if (!item) return closeTerm();
  const active = list.querySelector(`[data-id="${item.id}"], [data-variants~="${item.id}"]`);
  if (active?.hasAttribute('data-variants')) {
    active.dataset.id = item.id;
    active.dataset.tier = item.tier;
    active.href = '#' + item.id;
    const thumbnail = active.querySelector('img');
    const src = modelImage(item, true) || symbol(item);
    if (thumbnail.getAttribute('src') !== src) thumbnail.src = src;
  }
  active?.setAttribute('aria-current', 'true');
  // 通过链接进入时只滚动目录内超出可见区域的距离。
  if (reveal && active && !mobile.matches) {
    const bottom = active.offsetTop + active.offsetHeight;
    if (active.offsetTop < list.scrollTop) list.scrollTop = active.offsetTop;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }
  renderDetail(item, compareId);
}

function refresh() {
  history.replaceState({ kind, ...filters() }, '', address());
  linkedFilter = readLink();
  renderList();
  display(matches[0]);
}

function visit(item, target) {
  const fromList = target.matches('.gear-row');
  const switchingTier = target.matches('.gear-tiers a');
  if (switchingTier && item === current) return;
  const compareId = switchingTier ? byId('gear-preview-model')?.value : undefined;
  const changeFilters = !matches.includes(item);
  const returnY = mobile.matches && fromList ? window.scrollY :
    switchingTier && !changeFilters ? history.state?.returnY : undefined;
  if (changeFilters) {
    if (switchingTier) {
      if (controls.tier.value) controls.tier.value = item.tier;
      const query = controls.query.value;
      if ((linkedFilter?.query === query && !linkedFilter.test(item)) || !matchesTerms(item, searchTerms(query))) {
        controls.query.value = modLevel(item) && numberedMods.has(normalize(query)) ? modName(item) : '';
      }
    } else {
      configure(item.kind);
    }
    renderList();
  }
  history.pushState({ kind, ...filters(), returnY }, '', address(item));
  display(item, !fromList && (!switchingTier || changeFilters), compareId);
  if (switchingTier) {
    detail.querySelector('.gear-tiers [aria-current]')?.focus({ preventScroll: true });
    return;
  }
  if (mobile.matches || (!fromList && detail.getBoundingClientRect().top < 0)) {
    if (mobile.matches) window.scrollTo(0, 0);
    else detail.scrollIntoView({ block: 'start' });
    detail.focus({ preventScroll: true });
  }
}

// Use actual ammo and stat fields for glossary jumps. A full-text search would
// include e.g. ammo-restricted variants mentioning a different ammo type in lore.
function readLink() {
  const params = new URLSearchParams(location.search);
  const ammo = params.get('ammo');
  const type = params.get('type');
  const stat = params.get('stat');
  const weapons = directory.categories.get('weapon');
  if (ammo && weapons.some(item => item.ammo === ammo)) {
    return { kind: 'weapon', query: ammo, test: item => item.ammo === ammo };
  }
  if (type && weapons.some(item => item.type === type)) return { kind: 'weapon', type };
  if (stat) {
    const test = item => Object.hasOwn(item.stats || {}, stat);
    for (const kind of ['implant', 'mod']) {
      if (directory.categories.get(kind).some(test)) return { kind, query: stat, test };
    }
  }
  const category = params.get('kind');
  if (Object.hasOwn(categories, category)) return { kind: category };
}

function restore() {
  if (planner.sync()) return;
  linkedFilter = readLink();
  const item = requested();
  if (!item && location.hash) history.replaceState(null, '', address());
  const saved = history.state || linkedFilter || {};
  const category = item?.kind || (Object.hasOwn(categories, saved.kind) ? saved.kind : 'weapon');
  configure(category, category === saved.kind ? saved : {});
  renderList();
  if (item && !matches.includes(item)) {
    configure(category);
    renderList();
  }
  display(item || matches[0], true);
}

async function share(button) {
  const url = new URL(address(current), location.href).href;
  try {
    await navigator.clipboard.writeText(url);
    button.textContent = '链接已复制';
    setTimeout(() => { button.textContent = '复制链接 ↗'; }, 1800);
  } catch {
    window.prompt('复制此装备的链接', url);
  }
}

function start(data) {
  catalog = data;
  directory = equipmentDirectory(data.items);
  const baseWeapons = [...directory.weapons.values()].map(([base]) => ({ ...base, image: modelImage(base, true) }));
  glossary = createGlossary(equipmentTerms(baseWeapons));
  closeTerm = glossary.bind(app.closest('.gear'));
  byId('build-number').textContent = data.build;
  byId('gear-checked').textContent = data.checked;
  for (const [name, color] of Object.entries(data.colors)) {
    app.closest('.gear').style.setProperty('--color-' + name, color);
  }
  for (const item of data.items) {
    index.set(item.id, item);
    for (const code of item.pools || []) {
      for (const id of data.pools[code]) {
        if (!members.has(id)) members.set(id, new Set());
        members.get(id).add(item.name);
      }
    }
  }
  const labels = new Set();
  for (const item of data.items) {
    const key = rowKey(item);
    if (labels.has(key)) duplicateLabels.add(key);
    labels.add(key);
    if (modLevel(item)) {
      numberedMods.set(normalize(item.name), item.id);
      numberedMods.set(normalize(item.en), item.id);
    }
    search.set(item.id, normalize([item.name, item.alias, item.en, item.effect, item.effectEn, item.lore, item.ammo, grade(item), item.mode,
      ...(item.ammo ? glossary.keywords(item.ammo, language) : []),
      ...(item.traits || []).flatMap(({ owner, name, effect }) => [owner, name, effect]),
      ...(item.builtIn || []).flatMap(parts => [parts.length === 2 ? '双芯片' : '专属效果', ...parts.flat()]),
      item.id, label(item), data.frames[item.frame]?.name, ...(item.count || []), ...Object.keys(metrics(item) || {}),
      ...(members.get(item.id) || [])].join(' ')));
  }
  for (const button of kindButtons) {
    const key = button.dataset.kind;
    button.querySelector('span').textContent = directoryRows(key, directory.categories.get(key)).length;
  }
  options(controls.model, '全部关联型号', data.items.filter(item => item.pools).map(item => item.name));
  message.hidden = true;
  app.hidden = false;
  planner = setupLoadout({ catalog, directory, app, modelImage, symbol, grade, unit, explain, closeTerm, language });
  restore();
  for (const [key, control] of Object.entries(controls)) control.addEventListener(key === 'query' ? 'input' : 'change', refresh);
  detail.addEventListener('change', event => {
    if (event.target.id === 'gear-preview-model') {
      closeTerm();
      byId('gear-changes').innerHTML = comparison(current, event.target.value);
    }
  });
  app.addEventListener('click', event => {
    const target = event.target.closest('button, a');
    if (!target) return;
    const data = target.dataset;
    if (data.id) {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      visit(index.get(data.id), target);
    } else if (data.kind || target.id === 'gear-reset' || 'clear' in data) {
      configure(data.kind || kind);
      refresh();
    } else if (data.model) {
      history.pushState(null, '', address());
      configure('mod', { model: data.model });
      refresh();
      app.scrollIntoView();
    } else if ('back' in data) {
      const returnY = history.state?.returnY;
      history.replaceState({ kind, ...filters() }, '', address());
      app.classList.remove('show-detail');
      const active = list.querySelector('[aria-current]');
      active?.focus({ preventScroll: true });
      if (Number.isFinite(returnY)) window.scrollTo(0, returnY);
      else active?.scrollIntoView({ block: 'nearest' });
    } else if ('zoom' in data) {
      const viewer = byId('gear-viewer');
      const frame = catalog.frames[current.frame];
      byId('gear-view-title').textContent = frame ? [frame.name, frame.skin].filter(Boolean).join(' · ') : current.name;
      viewer.querySelector('img').src = modelImage(current);
      viewer.showModal();
    } else if ('equip' in data) planner.add(current);
    else if ('share' in data) share(target);
  });
  window.addEventListener('popstate', restore);
  mobile.addEventListener('change', () => display(current, true));
}

byId('gear-guide').addEventListener('click', () => byId('gear-info').showModal());
fetch('/equipment/equipment.json' + previewVersion)
  .then(response => {
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  })
  .then(start)
  .catch(error => {
    console.error(error);
    app.hidden = true;
    message.hidden = false;
    message.textContent = '装备数据加载失败，请刷新页面重试。';
  });
