'use strict';
const $ = s => document.querySelector(s);
const web = document.querySelector('.web-bar');
const en = document.documentElement.lang === 'en';
const groups = { '全部': 'All', '已收藏': 'Saved', '武器': 'Weapons', '植入物': 'Implants',
  '武器配件': 'Mods', '核心': 'Cores', '闪刷': 'Boosts', '合约': 'Contracts', '阵营升级': 'Upgrades',
  '百科': 'Codex', '日志': 'Logs' };
const groupLabel = name => en ? groups[name] || name : name;
let previews = {};
const el = (tag, text) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
};
const image = path => {
  const img = el('img');
  img.alt = '';
  img.src = previews[path] || path;
  return img;
};
const join = (...values) => values.filter(Boolean).join(' · ');
const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[\s-]/g, '');
const savedKey = web ? 'uesc.reader.saved' : 'saved';
const saved = new Set();
try {
  for (const key of JSON.parse(localStorage.getItem(savedKey) || '[]')) saved.add(key);
} catch { /* Browsers can block storage. Keep search accessible. */ }
let rows, matches, current, revision, category = '全部', limit = 0, scroll = 0;

function appendPage() {
  const slice = matches.slice(limit, limit + 36);
  for (const { row, variant } of slice) {
    const button = el('button');
    const v = row.variants[variant];
    const content = el('span', (en && v.en) || v.name || row.title);
    content.append(el('small', join(row.meta, v.tag, row.variants.length > 1 && row.variants.length + (en ? ' variants' : ' 种规格'))));
    button.append(v.image ? image(v.image) : el('b', groupLabel(row.group)), content);
    button.onclick = () => {
      $('#search').blur();
      scroll = window.scrollY;
      location.hash = row.id + '/' + variant;
    };
    $('#results').append(button);
  }
  limit += slice.length;
  $('#more').hidden = limit >= matches.length;
}

function filter(reset = true) {
  if (!rows) return;
  const words = $('#search').value.trim().split(/\s+/).map(normalize);
  matches = [];
  for (const row of rows) {
    if (category === '已收藏' ? !saved.has(row.key) : category !== '全部' && row.group !== category) continue;
    const variant = row.search.findIndex(s => words.every(w => s.includes(w)));
    if (variant !== -1) matches.push({ row, variant });
  }
  if (words[0]) matches.sort((a, b) => Number(b.row.titleKey.includes(words[0])) - Number(a.row.titleKey.includes(words[0])));
  const empty = category === '已收藏' && !saved.size;
  const total = en ? matches.length + (matches.length === 1 ? ' result' : ' results') : matches.length + ' 条资料';
  $('#count').textContent = matches.length ? total :
    en ? (empty ? 'Open an entry to save it' : 'Try another search') :
    empty ? '打开条目后可收藏到本机' : '没找到相关资料，试试其他关键词';
  $('#results').replaceChildren();
  limit = 0;
  do { appendPage(); } while (!reset && limit < matches.length && $('#more').offsetTop < scroll + innerHeight);
  if (reset) window.scrollTo(0, 0);
}

function select(group) {
  category = group;
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-pressed', String(b.textContent === groupLabel(group)));
  filter();
}

function mark() {
  const kept = saved.has(current.key);
  $('#save').textContent = en ? (kept ? '★ Saved' : '☆ Save') : (kept ? '★ 已收藏' : '☆ 收藏');
  $('#save').setAttribute('aria-pressed', String(kept));
}

function route() {
  const [id, variant] = location.hash.slice(1).split('/').map(Number);
  const row = rows[id];
  const v = row?.variants[variant];
  $('article').hidden = !v;
  $('#catalog').hidden = !!v;
  if (!v) {
    current = null;
    if (category === '已收藏') filter(false);
    window.scrollTo(0, scroll);
    return;
  }
  current = row;
  mark();
  const box = $('#detail');
  const title = v.name || row.title;
  box.replaceChildren(el('b', join(groupLabel(row.group), row.meta)), el('h1', (en && v.en) || title),
    el('small', join(en && v.en ? title : v.en, v.tag)));
  if (row.variants.length > 1) {
    const picker = el('select');
    picker.setAttribute('aria-label', en ? 'Switch variant' : '切换规格');
    row.variants.forEach((item, i) => picker.add(new Option(join(item.tag, (en && item.en) || item.name), i)));
    picker.selectedIndex = variant;
    picker.onchange = () => {
      history.replaceState(null, '', '#' + id + '/' + picker.value);
      route();
    };
    box.append(picker);
  }
  if (v.image) box.append(image(v.image));
  for (const block of v.sections) {
    const [first, ...rest] = block.split('\n');
    const p = el('p');
    if (/^(武器面板|效果参数|属性变化（点）|升级消耗|解锁奖励|合约奖励)$|^\d+\. /.test(first)) {
      p.append(el('b', first), rest.length ? '\n' + rest.join('\n') : '');
    } else p.textContent = block;
    box.append(p);
  }
  const online = el('a', en ? 'View online ↗' : '查看网页版 ↗');
  online.href = (web ? (en ? '/en' : '') : 'https://marathon.uesc.top') + v.link;
  box.append(online);
  window.scrollTo(0, 0);
}

let requestId = 0;
async function refreshData() {
  const id = ++requestId;
  const response = await fetch(web ? '/offline/index.json' : 'index.json', { cache: 'no-store' });
  if (!response.ok) throw Error('Unavailable snapshot');
  const snapshot = await response.json();
  if (id !== requestId || (rows && snapshot.revision === revision)) return;
  const y = window.scrollY;
  const selected = current?.variants[Number(location.hash.split('/')[1])]?.link;
  const next = snapshot.rows;
  if (snapshot.schema !== 1 || !next?.length) throw Error('Unknown snapshot');
  next.forEach((row, i) => {
    row.id = i;
    // A new grade may sort before the grade originally used as the bookmark.
    row.key = row.variants.find(v => saved.has(v.link))?.link || row.variants[0].link;
    row.titleKey = normalize(row.title);
    row.search = row.variants.map(v => normalize([row.title, row.group, row.meta, v.name, v.en, v.tag, ...v.sections].join(' ')));
  });
  rows = next;
  revision = snapshot.revision;
  previews = snapshot.previews || {};
  $('#stamp').textContent = 'UESC  /  ' + snapshot.date + '  /  ' + rows.length + (en ? ' entries · ZH' : ' 条资料');
  const categories = new Set(['全部', '已收藏', ...rows.map(r => r.group)]);
  $('nav').replaceChildren();
  for (const group of categories) {
    const b = el('button', groupLabel(group));
    b.onclick = () => select(group);
    $('nav').append(b);
  }
  if (selected) {
    const row = rows.find(r => r.variants.some(v => v.link === selected));
    const hash = row ? '#' + row.id + '/' + row.variants.findIndex(v => v.link === selected) : '';
    history.replaceState(null, '', location.pathname + location.search + hash);
  }
  select(categories.has(category) ? category : '全部');
  route();
  if (!current) while (limit < matches.length && $('#more').offsetTop < y + innerHeight) appendPage();
  window.scrollTo(0, y);
}

function reloadGuide() {
  refreshData().catch(() => {
    if (!rows) $('#stamp').textContent = en ? 'Reopen the guide to retry.' : '内置资料读取失败，请重新打开离线速查。';
  });
}

function start() {
  $('#reset').onclick = () => { $('#search').value = ''; select('全部'); };
  $('#search').oninput = () => filter();
  $('#more').onclick = appendPage;
  $('#back').onclick = () => history.back();
  $('#save').onclick = () => {
    if (!saved.delete(current.key)) saved.add(current.key);
    mark();
    try { localStorage.setItem(savedKey, JSON.stringify([...saved])); }
    catch { $('#save').textContent = en ? 'Session only' : '仅本次有效'; }
  };
  history.scrollRestoration = 'manual';
  window.onhashchange = () => { if (rows) route(); };
  if (web) {
    navigator.serviceWorker?.addEventListener('controllerchange', reloadGuide);
    window.addEventListener('pageshow', event => { if (event.persisted) reloadGuide(); });
  } else window.addEventListener('archive-updated', reloadGuide);
  reloadGuide();
}

start();
