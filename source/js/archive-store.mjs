import { escapeHtml as esc, markdownToHtml } from './archive-markdown.mjs';

const groups = {
  shell: '疾行者外壳', weapon: '武器风格', charm: '武器挂件', sticker: '武器贴纸',
  emblem: '档案徽标', background: '档案背景', pack: '背包外观'
};
const labels = { ...groups, shell: '外壳外观', weapon: '武器外观', charm: '武器挂坠' };

export function storeGroup(item) {
  return item.group || Object.keys(groups).find(key => item.category.endsWith(groups[key])) || 'other';
}

const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[\s·._\-[\]]/g, '');

export function catalogRows(shop) {
  const highlights = Array.isArray(shop.highlights) ? shop.highlights : [];
  const order = new Map(highlights.map((id, i) => [id, i]));
  const rank = item => order.get(item.id) ?? order.size;
  return [...shop.items].sort((a, b) => rank(a) - rank(b)).map(item => {
    const group = storeGroup(item);
    const model = item.model ?? (group === 'shell' || group === 'weapon' ? item.category.slice(0, -groups[group].length) : '');
    const text = normalize([item.title, item.category, labels[group], item.rarity, item.origin, item.challenge].join(' '));
    return { item, group, model, text };
  });
}

export function filterRows(rows, { group, model, rarity, origin, query, saved }, favorites) {
  const terms = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  return rows.filter(row =>
    (group === 'all' || group === row.group) &&
    (!model || model === row.model) &&
    (!rarity || rarity === row.item.rarity) &&
    (!origin || origin === row.item.origin) &&
    (!saved || favorites.has(row.item.id)) &&
    (row.item.availability !== 'archive' || saved || terms.length) &&
    terms.every(term => row.text.includes(term)));
}

const paths = {
  arrow: 'M5 19 19 5M5 5h14v14',
  prev: 'm14 5-7 7 7 7', next: 'm10 5 7 7-7 7',
  down: 'm6 9 6 6 6-6', close: 'M5 5l14 14M19 5 5 19',
  save: 'M5 3h14v18l-7-5-7 5Z',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  zoom: 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6',
  shrink: 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6',
  all: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  shell: 'M4 12V8l4-5h8l4 5v4l-2 6-4 3h-4l-4-3zM4 9h16M9 9l1 4h4l1-4M12 17v4',
  weapon: 'M2 8h4V6h11v2h5v5h-4v-2h-5l2 5h-3l-2-5H8l-2 7H3l2-7H2z',
  charm: 'M12 3v6M8 3h8M5 14l7-5 7 5-7 7zM12 14v1',
  sticker: 'M3 3h18v10l-8 8H3zM13 21v-8h8',
  emblem: 'M4 3h16v12l-8 6-8-6zM8 7h8v6l-4 3-4-3z',
  background: 'M2 5h20v14H2zM2 16l6-6 5 5 3-3 6 6M16 9h1',
  pack: 'M4 21V9l4-4h8l4 4v12zM9 5V2h6v3M8 13h8v5H8zM8 9h8'
};
export const icon = name => `<svg aria-hidden="true" class="shop-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="${paths[name]}"/></svg>`;
const num = n => String(n).padStart(2, '0');
const title = ({item, model}) => esc(model ? `${item.title} · ${model}` : `${item.title} · ${item.category}`);
const category = ({group, model, item}) => esc(model ? `${model} · ${labels[group]}` : labels[group] || item.category);
const rarity = item => `<span class="shop-rarity">${esc(item.rarity)}</span>`;
const image = (src, alt = '', load = '') => `<img class="store-image" src="${esc(src)}" alt="${esc(alt)}" decoding="async" ${load}>`;
const target = row => `type="button" data-store-id="${esc(row.item.id)}" aria-label="查看${title(row)}" aria-haspopup="dialog"`;

export function heroMarkup(row, index, length) {
  const { item, group } = row;
  return `<button class="shop-feature${item.shellArt ? ' has-art' : ''}" ${target(row)} data-group="${group}">
    <span class="feature-graphic" aria-hidden="true">
      <span class="feature-orbit">07　/　${group === 'weapon' ? 'WEAPON' : 'SHELL'}</span>
      <span class="feature-type">${num(index + 1)}</span>
    </span>
    ${image(item.detailImage, '', 'fetchpriority="high"')}
    <span class="feature-copy">
      <span class="feature-tag"><i></i>精选外观
        <span class="feature-count" aria-hidden="true">${num(index + 1)} <i></i> ${num(length)}</span>
      </span>
      <strong>${esc(item.title)}</strong>
      <span class="feature-info">${category(row)}</span>
      <span class="feature-action">查看详情 ${icon('arrow')}</span>
    </span>
    <span class="feature-print" aria-hidden="true"></span>
  </button>`;
}

function card(row) {
  const { item, group, model } = row;
  return `<article class="shop-product${item.shellArt ? ' has-art' : ''}" data-group="${group}" data-rarity="${esc(item.rarity)}">
    <button class="store-card" ${target(row)}>
      <span class="store-card-media">${image(item.bannerImage || item.coverImage, '', 'loading="lazy"')}</span>
      <span class="store-card-copy">
        <strong>${esc(item.title)}</strong>
        <span>${rarity(item)}${esc(model || labels[group] || item.category)}${item.availability === 'archive' ? ' · 历史收录' : ''}</span>
        ${item.origin ? `<small class="shop-source">${esc(item.origin)}</small>` : ''}
      </span>
    </button>
    <button type="button" class="shop-save" data-save="${esc(item.id)}" aria-label="收藏${title(row)}" title="收藏" aria-pressed="false">${icon('save')}</button>
  </article>`;
}

export function shopMarkup(rows) {
  const counts = { all: 0 };
  const origins = new Set();
  for (const { item, group } of rows) {
    if (item.availability === 'archive') continue;
    counts.all++;
    if (item.origin) origins.add(item.origin);
    counts[group] = (counts[group] || 0) + 1;
  }
  return `<section class="shop-hero" aria-label="精选外观">
    <div class="feature-slide" aria-live="polite" aria-atomic="true"></div>
    <div class="feature-nav">
      <button type="button" data-slide="-1" aria-label="上一件精选">${icon('prev')}</button>
      <button type="button" data-slide="1" aria-label="下一件精选">${icon('next')}</button>
    </div>
  </section>
  <div class="shop-tools">
    <div class="shop-heading">
      <h1><svg class="section-mark" aria-hidden="true"><use href="/images/sections.svg#cosmetics"/></svg>外观</h1>
      <span class="shop-result" role="status"></span>
      <label class="shop-search">
        ${icon('search')}<input type="search" aria-label="搜索外观" autocomplete="off" placeholder="搜索名称、型号或来源">
      </label>
      <label class="shop-select shop-model" hidden>
        <select aria-label="按型号筛选"></select>${icon('down')}
      </label>
      <label class="shop-select shop-origin">
        <select aria-label="按获取来源筛选">
          <option value="">全部来源</option>
          ${[...origins].map(origin => `<option>${esc(origin)}</option>`).join('')}
        </select>${icon('down')}
      </label>
      <label class="shop-select shop-quality">
        <select aria-label="按稀有度筛选">
          <option value="">全部稀有度</option>
          ${['豪华','卓越','尊享'].map(quality => `<option>${quality}</option>`).join('')}
        </select>${icon('down')}
      </label>
      <button type="button" class="shop-saved" aria-pressed="false" title="查看当前浏览器保存的外观">${icon('save')}我的收藏</button>
    </div>
    <div class="shop-filters" role="group" aria-label="外观类别">
      ${Object.entries({ all: '全部', ...labels }).filter(([key]) => counts[key]).map(([key, label]) =>
        `<button type="button" data-shop-group="${key}">${icon(key)}${label}<small>${counts[key]}</small></button>`).join('')}
    </div>
  </div>
  <p class="shop-note">含往季和限时奖励，标注的来源不代表当前仍可获取。</p>
  <div class="store-grid">${rows.map(card).join('')}</div>
  <div class="shop-empty" hidden><strong></strong><p></p><button type="button">清除筛选</button></div>
  <dialog class="shop-dialog" aria-labelledby="detail-name">
    <div class="store-detail-layout">
      <div class="store-detail-visual"></div>
      <div class="store-detail-info">
        <header class="detail-top">
          <button type="button" class="detail-save" aria-pressed="false" aria-label="收藏当前外观">${icon('save')}<span>收藏</span></button>
          <button type="button" class="shop-return" aria-label="关闭详情" autofocus>${icon('close')}</button>
        </header>
        <div class="detail-scroll">
          <div class="detail-heading"></div>
          <div class="store-markdown"></div>
        </div>
        <div class="detail-nav">
          <button type="button" data-step="-1" aria-label="上一件">${icon('prev')}上一件</button>
          <span></span>
          <button type="button" data-step="1" aria-label="下一件">下一件${icon('next')}</button>
        </div>
      </div>
      <button type="button" class="shop-zoom" aria-label="放大图片" aria-pressed="false">${icon('zoom')}${icon('shrink')}</button>
    </div>
  </dialog>`;
}

export function detailMarkup(row) {
  const { item } = row;
  return {
    visual: `<span class="store-detail-image">${image(item.detailImage, item.title)}</span>
      ${item.bannerImage ? `<span class="store-detail-banner">${image(item.bannerImage, '横版档案背景')}</span>` : ''}`,
    heading: `<div>${rarity(item)}${category(row)}${item.availability === 'archive' ? ' · 历史收录' : ''}</div>
      <h2 id="detail-name">${esc(item.title)}</h2>
      ${item.origin ? `<p class="detail-origin">获取来源 <b>${esc([item.origin, item.challenge].filter(Boolean).join(' · '))}</b></p>` : ''}`
  };
}

// The heading already identifies the item. Keep the game's prose and series notes.
export function storeDescription(markdown) {
  const body = markdown.replace(/^#{1,2} .+$/gm, '')
    .replace(/^(?:外壳|框架)(?:型号|风格)：.+$/gm, '')
    .replace(/^(?:SHELL|FRAME) (?:MODEL|STYLE):.+$/gm, '')
    .replace(/^(?:<span[^>]*>)?[一—]{6,}(?:<\/span>)?$/gm, '')
    .replace(/\n---\s+\*\*适配武器\*\*[\s\S]*$/, '');
  return markdownToHtml(body);
}
