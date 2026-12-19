import { enlarge, showLocations } from './positions.js';
import { closeComms, commsButtons, commsFor, loadComms, openComms } from './comms.js';

const $ = (selector) => document.querySelector(selector);
const types = { priority: '优先合约', standard: '标准合约', target: '目标合约', vip: 'VIP 合约' };
const colors = { cyac: '#c1fe00', nv: '#ff5394', telrax: '#ff9548', mida: '#cf9dfc', arachne: '#ff7169', sekiguchi: '#80efdc' };
const xp = { listed: '有奖励，点数未标明', rule: '奖励规则含经验，点数未标明', unlisted: '未列出' };
const escape = (text) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const number = (v) => v.toLocaleString('zh-CN');
const num = (n) => String(n).padStart(2, '0');
const matches = (text) => text.toLowerCase().replace(/[\s\[\]/：:（）·-]/g, '');
const crest = (f) => `<i class="ct-crest" aria-hidden="true" style="--logo:url('${f.icon}')"></i>`;
const category = $('.ct-types'), rows = $('.ct-rows'), query = $('#ct-query');
const groups = [], index = new Map(), checks = new Set();
const store = 'marathon-contracts-v1';
let data, current, stepIndex, faction, kind, search = '';

function items(list) {
  return list.map(({ item, count, name: override, note, tier }) => {
    const { name, image } = data.items[item];
    const label = escape(override || name);
    return `<li>${image ? `<img src="${image}" loading="lazy" alt="">` : '<i aria-hidden="true"></i>'}
      ${note && override?.startsWith('解放货物')
        ? `<details><summary>${label}</summary><p>${escape(note)}</p></details>` : `<span>${label}</span>`}
      ${tier ? `<small data-tier="${tier}">${tier}</small>` : ''}
      ${count != null ? `<b>× ${number(count)}</b>` : ''}</li>`;
  }).join('');
}
function dossier(f, group, c) {
  return matches([f.name, f.en, f.agent, types[group], c.name, c.en, c.special, c.description, c.brief,
    ...c.objectives.flatMap(o => [o.text, o.tip, ...o.hints || [], ...o.options || [],
      ...(o.zones || []).map(z => data.maps[z].name), ...(o.examples || []).map(id => data.items[id].name)]),
    ...c.rewards.map(r => r.name || data.items[r.item].name)].join(' '));
}
function buildIndex() {
  for (const f of data.factions) {
    for (const type in types) {
      for (const variants of f[type]) {
        const group = { f, type, variants };
        groups.push(group);
        for (const c of variants) index.set(c.id, { c, group, words: dossier(f, type, c) });
      }
    }
  }
  try {
    const saved = JSON.parse(localStorage.getItem(store) || '[]');
    if (Array.isArray(saved)) saved.forEach(id => checks.add(id));
  } catch { /* In private browsing, use the in-memory checklist. */ }
}
function setMenu(open) {
  $('#ct-list').classList.toggle('is-open', open);
  $('#ct-toggle').setAttribute('aria-expanded', open);
}
function drawNav() {
  document.documentElement.style.setProperty('--faction', colors[faction.id]);
  $('.ct-factions').innerHTML = data.factions.map(f =>
    `<button data-faction="${f.id}" aria-pressed="${f === faction}" style="--tab:${colors[f.id]}">
      ${crest(f)}<span>${f.name}</span></button>`).join('');
  category.innerHTML = Object.entries(types).map(([type, label]) =>
    `<button data-type="${type}" aria-pressed="${type === kind}">${label}<small>${faction[type].length}</small>
      ${type === 'vip' ? '<span>每周重置</span>' : ''}</button>`).join('');
  drawList();
}
function drawList() {
  const terms = search.split(/\s+/).map(matches);
  let result = '', last = '', count = 0;
  for (const { f, type, variants } of groups) {
    if (!search && (f !== faction || type !== kind)) continue;
    const found = variants.filter(v => !search || terms.every(t => index.get(v.id).words.includes(t)));
    if (!found.length) continue;
    const active = found.includes(current);
    const first = variants[0], target = active ? current : found[0];
    let label = first.name;
    if (variants.length > 1 && first.level === 'I') label = first.name.replace(/I$/, '').trimEnd();
    const section = f.name + ' · ' + types[type];
    if (search && last !== section) {
      result += `<h3>${section}</h3>`;
      last = section;
    }
    const sub = first.special === '低温档案室'
      ? first.objectives.some(o => o.text.includes('神经节')) ? '含神经节撤离' : '常规'
      : variants.length > 1 ? variants.map(v => v.level).join(' / ') : '';
    const done = target.objectives.every((_, n) => checks.has(target.id + '-' + n));
    count++;
    result += `<a href="#${target.id}" data-id="${target.id}" ${active ? 'aria-current="true"' : ''}>
      <i aria-hidden="true">${done ? '✓' : num(count)}</i><span>${escape(label)}</span>${sub ? `<small>${sub}</small>` : ''}</a>`;
  }
  category.hidden = Boolean(search);
  rows.innerHTML = result || `<p>${search ? '没有符合条件的合约。试试缩短关键词。' :
    '本版合约池未列出' + faction.name + '的' + types[kind] + '。'}</p>`;
}
function drawHeader(group) {
  const c = current;
  const buttons = group.variants.map(v =>
    `<button data-id="${v.id}" aria-pressed="${c === v}">${v.level}</button>`).join('');
  $('#ct-header').innerHTML = `${crest(faction)}
    <div class="ct-line"><b>${faction.name}　/　${types[kind]}</b>
      ${c.special && kind !== 'vip' ? `<span>${c.special}</span>` : ''}
      <a href="/factions/#${faction.id}" class="ct-upgrades">阵营升级 ↗</a></div>
    <div class="ct-heading">
      <h2>${escape(c.name)}</h2>
      ${group.variants.length > 1 ? `<div class="ct-levels" role="group" aria-label="切换合约等级">${buttons}</div>` : ''}
    </div>
    <p>${escape(c.description)}</p>
    <section class="ct-story" aria-labelledby="ct-story-title">
      <h3 id="ct-story-title">合约剧情</h3>
      ${c.storyImage ? `<button class="ct-art" aria-label="放大图片预览" aria-haspopup="dialog">
        <span class="ct-frame ct-art-frame"><img src="${escape(c.storyImage)}" width="944" height="340"
          alt="${escape(c.name)}" decoding="async"></span>
        <span class="ct-expand" aria-hidden="true">放大图片</span>
      </button>` : ''}
      <p>${escape(c.brief)}</p>
    </section>
    <div class="ct-archive"><a href="${faction.contact}">阵营代理 · ${escape(faction.agent)} ↗</a>
      ${c.log ? `<a href="${c.log}">合约日志 ↗</a>` : ''}</div>
    ${commsButtons(commsFor(data, faction, c))}`;
  const art = $('.ct-art');
  if (art) {
    art.querySelector('img').onerror = () => art.remove();
    art.onclick = () => enlarge($('#ct-header'), art);
  }
}
function drawRewards() {
  const c = current;
  const earned = c.objectives.reduce((sum, a) => sum + (a.reputation || 0), 0);
  const rep = earned + (c.reputation || 0);
  const parts = [];
  if (earned) parts.push('目标 +' + number(earned));
  if (c.reputation != null) parts.push('交付 +' + number(c.reputation));
  $('#ct-rewards').innerHTML = `<h3>合约奖励</h3>
    <div class="ct-rep"><div><span>${faction.name}声望</span><small>${parts.join('　')}</small></div>
      <strong>${parts.length ? '+' + number(rep) : '未标明'}</strong></div>
    <div class="ct-xp">摇篮经验值 <span>${xp[c.cradle]}</span></div>
    ${c.rewards.length ? `<ul class="ct-items">${items(c.rewards)}</ul>` : '<p>未列出额外物品奖励。</p>'}`;
}
function drawTasks() {
  const tasks = current.objectives;
  const completed = tasks.filter((_, n) => checks.has(current.id + '-' + n)).length;
  $('#ct-tasks').innerHTML = `<h3>任务目标<small>已完成 ${completed} / ${tasks.length}</small></h3>` +
    tasks.map((o, i) => `<div class="ct-task">
      <label title="标记此目标已完成"><input type="checkbox" data-check="${i}" aria-label="完成目标 ${i + 1}"
        ${checks.has(current.id + '-' + i) ? 'checked' : ''}></label>
      <button class="ct-step" data-step="${i}" aria-pressed="${i === stepIndex}" aria-controls="ct-guide">
        <span>${escape(o.text)}</span><small>目标进度 ${number(o.count)}${o.reputation != null ? `　声望 +${number(o.reputation)}` : ''}</small>
        <i aria-hidden="true">›</i></button>
    </div>`).join('');
}
function drawGuide() {
  const o = current.objectives[stepIndex], total = current.objectives.length;
  const zones = o.suggested || o.zones || [];
  const both = zones.includes('dire-marsh') && zones.includes('dire-marsh-night');
  const location = zones.filter(z => !both || z !== 'dire-marsh-night')
    .map(z => both && z === 'dire-marsh' ? '恐怖沼泽（日 / 夜）' : data.maps[z].name).join(' / ');
  const hints = (o.hints || []).filter(h => h !== o.text && h !== o.tip);
  const action = o.tip || hints.shift();
  const examples = o.examples?.map(item => ({ item })) || [];
  const label = (o.suggested ? '建议区域 · ' : '') + location || (o.options ? '死斗' : '');
  $('#ct-guide').innerHTML = `<h3>完成攻略<span>${num(stepIndex + 1)} / ${num(total)}</span>
    ${total > 1 ? `<button data-step="${(stepIndex + total - 1) % total}" aria-label="上一个目标">←</button>
      <button data-step="${(stepIndex + 1) % total}" aria-label="下一个目标">→</button>` : ''}</h3>
    <h4>${escape(o.text)}</h4>
    ${label ? `<b class="ct-zone-label">${label}</b>` : ''}
    <p class="ct-how">${escape(action)}</p>
    ${o.text.includes('++') ? '<p class="ct-bonus">带 ++ 的条件可获得额外进度。</p>' : ''}
    ${o.options ? `<details class="ct-options" open><summary>可能抽到的条件 · ${o.options.length} 选 1</summary>
      <ul>${o.options.map(h => `<li>${escape(h)}</li>`).join('')}</ul></details>` : ''}
    <div id="ct-places"></div>
    ${hints.length ? `<div class="ct-hints"><b>游戏内提示</b>${hints.map(h => `<p>${escape(h)}</p>`).join('')}</div>` : ''}
    ${examples.length ? `<h5>相关物品</h5><ul class="ct-items">${items(examples)}</ul>` : ''}`;
  if (o.locations) showLocations($('#ct-places'), o.locations, data.maps);
  else if (!o.options) $('#ct-places').innerHTML = `<div class="ct-unmapped">此目标没有可核实的固定点位。${
    zones.map(z => `<a href="/map/${z}/" target="_blank" rel="noopener">查看${data.maps[z].name} ↗</a>`).join('')}</div>`;
}
function setStep(n, update = true) {
  stepIndex = Number.isInteger(n) && current.objectives[n] ? n : 0;
  if (update) history.replaceState(null, '', '#' + current.id + (stepIndex ? '/' + (stepIndex + 1) : ''));
  for (const button of document.querySelectorAll('.ct-step')) button.setAttribute('aria-pressed', +button.dataset.step === stepIndex);
  drawGuide();
}
function select(id, step = 0, update = true) {
  closeComms();
  const { c, group } = index.get(id) || index.values().next().value;
  current = c;
  kind = group.type;
  faction = group.f;
  const scroll = rows.scrollTop;
  if (update && location.hash !== '#' + c.id) history.pushState(null, '', '#' + c.id);
  document.title = c.name + ' · ' + faction.name + '合约 - 《失落星船：马拉松》中文站';
  drawNav();
  rows.scrollTop = scroll;
  $('#ct-sheet').hidden = false;
  drawHeader(group);
  drawTasks();
  drawRewards();
  setStep(step, false);
  setMenu(false);
}
function browse(f, type) {
  search = query.value = '';
  rows.scrollTop = 0;
  if (f[type].length) select(f[type][0][0].id);
  else {
    faction = f;
    kind = type;
    drawNav();
    $('#ct-sheet').hidden = true;
    setMenu(true);
  }
}
function openLink() {
  const [id, n] = location.hash.slice(1).split('/');
  search = query.value = '';
  select(id.toUpperCase(), Number(n) - 1, false);
  const active = rows.querySelector('[aria-current]');
  if (active && active.offsetTop > rows.clientHeight) rows.scrollTop = active.offsetTop;
}
function listen() {
  query.addEventListener('input', () => {
    search = query.value.trim();
    drawList();
    rows.scrollTop = 0;
    setMenu(true);
  });
  query.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) rows.querySelector('a')?.click();
  });
  query.addEventListener('focus', () => setMenu(true));
  $('#ct-toggle').onclick = e => setMenu(e.currentTarget.getAttribute('aria-expanded') !== 'true');
  $('#ct-app').addEventListener('click', e => {
    const button = e.target.closest('a[data-id],button');
    if (!button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const d = button.dataset;
    if (d.replay) {
      const title = d.replay === 'intro' ? faction.name + ' · ' + faction.agent : current.name;
      openComms(commsFor(data, faction, current)[d.replay], d.replay, title);
    } else if (d.faction) {
      browse(data.factions.find(f => f.id === d.faction), kind === 'vip' ? 'vip' : 'priority');
      setMenu(true);
    } else if (d.type) {
      browse(faction, d.type);
      setMenu(true);
    } else if (d.id) {
      e.preventDefault();
      const fromList = rows.contains(button);
      select(d.id);
      if (fromList && $('#ct-header').getBoundingClientRect().top < 0)
        $('#ct-header').scrollIntoView({ block: 'start' });
    } else if (d.step != null) {
      setStep(+d.step);
      if (matchMedia('(max-width: 760px)').matches && button.classList.contains('ct-step'))
        $('#ct-guide').scrollIntoView({ block: 'start' });
    }
  });
  $('#ct-tasks').addEventListener('change', e => {
    const n = e.target.dataset.check;
    if (n == null) return;
    const key = current.id + '-' + n;
    if (e.target.checked) checks.add(key);
    else checks.delete(key);
    try { localStorage.setItem(store, JSON.stringify([...checks])); } catch { /* optional */ }
    drawTasks();
    drawList();
    $('#ct-tasks input[data-check="' + n + '"]').focus({ preventScroll: true });
  });
  window.addEventListener('popstate', openLink);
}
async function start() {
  const version = new URL(import.meta.url).search;
  const [response] = await Promise.all([
    fetch('/contracts/data.json' + version), loadComms(version),
  ]);
  if (!response.ok) throw Error('合约目录加载失败');
  data = await response.json();
  buildIndex();
  $('#ct-build').textContent = `游戏版本 ${data.build}　/　${index.size} 份合约　数据说明`;
  $('#ct-app').hidden = false;
  $('#ct-loading').hidden = true;
  openLink();
  listen();
}
start().catch(error => {
  console.error(error);
  $('#ct-app').hidden = true;
  $('#ct-loading').hidden = false;
  $('#ct-loading').textContent = '合约暂时无法载入，请刷新重试。';
});
