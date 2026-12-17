import { escapeHtml as esc } from './archive-markdown.mjs';

const groups = {
  shell: '疾行者外壳', weapon: '武器风格', charm: '武器挂件', sticker: '武器贴纸',
  emblem: '档案徽标', background: '档案背景', pack: '背包外观'
};

export function storeGroup(item) {
  if (item.itemIds) return 'bundle';
  return Object.keys(groups).find(key => item.category.endsWith(groups[key])) || 'other';
}

export function storePriceMarkup(price, label) {
  if (!String(price ?? '').trim()) return '';
  return `<span class="store-price" aria-label="${esc(label)}参考价 ${esc(price)}">
    <img class="store-price-mark" src="/images/laxury_coin.svg" alt="" width="18" height="18">
    <strong>${esc(price)}</strong></span>`;
}

export function storeImageMarkup(src, alt, classes, lazy = false) {
  return `<span class="store-image-frame ${classes}">
    <img class="store-image" src="${esc(src)}" alt="${esc(alt)}" decoding="async"${lazy ? ' loading="lazy"' : ''}>
    <span class="store-image-fallback">图像暂不可用</span></span>`;
}

function storeTabs(tab) {
  return `<nav class="store-tabs" aria-label="商店视图">
    ${[['catalog', '藏品目录'], ['bundles', '组合包']].map(([id, title]) =>
      `<button class="store-tab" type="button" data-kind="store-tab" data-store-tab="${id}"
        aria-current="${tab === id ? 'page' : 'false'}">${title}</button>`).join('')}
  </nav>`;
}

function target(record) {
  return `type="button" data-kind="${record.itemIds ? 'store-bundle' : 'store-item'}" data-store-id="${esc(record.id)}"`;
}

const arrow = '<span class="shop-arrow" aria-hidden="true">↗</span>';
const count = value => String(value).padStart(2, '0');

function spotlight(shop, byId, stickers) {
  const bundle = shop.bundles.find(b => b.featured) || shop.bundles[0];
  const picks = shop.spotlight;
  if (!picks || !bundle) return '';
  const card = byId.get(picks.background);
  const badge = byId.get(picks.emblem);
  return `<section class="shop-feature" aria-label="精选外观">
    <button class="shop-poster shop-lead" ${target(bundle)}>
      <img class="poster-art" src="${esc(bundle.coverImage)}" fetchpriority="high" alt="">
      <span class="poster-tag">精选组合包</span>
      <span class="poster-caption">
        <strong>${esc(bundle.title)}</strong>
        <span class="poster-meta">${bundle.itemIds.length} 件藏品 ${storePriceMarkup(bundle.price, bundle.title)}</span>
      </span>${arrow}
    </button>
    <button class="shop-poster shop-profile" ${target(card)}>
      <img class="poster-art" src="${esc(card.detailImage)}" alt="">
      <span class="poster-tag">档案背景</span>
      <span class="poster-caption"><img src="${esc(badge.detailImage)}" alt=""><strong>${esc(card.title)}</strong></span>${arrow}
    </button>
    <button class="shop-poster shop-stickers" type="button" data-shop-pick="sticker">
      <span class="poster-tag">${count(stickers)} 款</span>
      <span class="poster-sheet">${picks.stickers.map(id => `<img src="${esc(byId.get(id).detailImage)}" alt="">`).join('')}</span>
      <span class="poster-caption"><strong>武器贴纸</strong></span>${arrow}
    </button>
  </section>`;
}

function card(record, group, circulating) {
  const bundle = group === 'bundle';
  const meta = bundle ? `组合包 · ${record.itemIds.length} 件` : record.category;
  const tag = record.acquisition === 'bundle-only' ? '组合包限定' : record.availability === 'archive' ? '历史收录' : '';
  const image = group === 'background' ? record.bannerImage : record.coverImage;
  return `<button class="store-card ${bundle ? 'store-bundle-card' : 'store-item-card'}" ${target(record)}
    data-group="${group}" data-rarity="${esc(record.rarity || '')}">
    ${storeImageMarkup(image, '', 'store-card-media', true)}
    ${circulating ? '<span class="shop-live">当期</span>' : ''}
    <span class="store-card-footer">
      <span class="store-card-copy"><small>${esc(meta)}</small><strong>${esc(record.title)}</strong></span>
      ${tag ? `<small class="shop-exclusive">${tag}</small>` : storePriceMarkup(record.price, record.title)}
    </span>
  </button>`;
}

export function storeDetailVisual(item) {
  if (!item) return '';
  const group = storeGroup(item);
  return `<section class="store-detail-visual${item.showroom ? ' showroom' : ''}" data-group="${group}" aria-label="${esc(item.title)}外观">
    <div class="shop-object-name"><strong>${esc(item.title)}</strong><span>${esc(item.category)}</span></div>
    ${storeImageMarkup(item.detailImage, item.title, 'store-detail-image')}
    ${item.bannerImage ? storeImageMarkup(item.bannerImage, '横版档案背景', 'store-detail-banner') : ''}
  </section>`;
}

const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[\s·_\-\[\]]/g, '');
const filters = { catalog: { group: 'all', query: '' }, bundles: { group: 'all', query: '' } };

export function mountStore(root, shop, tab) {
  const catalog = tab === 'catalog';
  const current = filters[tab];
  const byId = new Map(shop.items.map(item => [item.id, item]));
  const rotation = new Set(shop.rotation);
  const order = new Map((shop.highlights || []).map((id, i) => [id, i]));
  const rank = item => rotation.has(item.id) ? -1 : order.get(item.id) ?? Infinity;
  const rows = (catalog ? [...shop.items].sort((a, b) => rank(a) - rank(b)) : shop.bundles).map(item => {
    const members = item.itemIds?.map(id => byId.get(id)?.title) || [];
    return { item, group: storeGroup(item), active: rotation.has(item.id),
      text: normalize([item.title, item.category, item.rarity, ...members].join(' ')) };
  });
  const counts = { all: 0, rotation: 0 };
  for (const row of rows) {
    if (row.item.availability === 'archive') continue;
    counts.all++;
    counts[row.group] = (counts[row.group] || 0) + 1;
    if (row.active) counts.rotation++;
  }
  const choices = { all: catalog ? '全部' : '全部组合包', rotation: '当期在售', ...(catalog ? groups : {}) };
  root.innerHTML = `<div class="view view-store">
    <header class="shop-heading"><h1 id="page-title">商店</h1>${storeTabs(tab)}
      <span class="shop-note">按商店来源收录，价格与轮换以游戏内为准</span>
    </header>
    ${catalog ? spotlight(shop, byId, counts.sticker) : ''}
    <div class="shop-tools">
      <div class="shop-filters" role="group" aria-label="筛选外观">
        ${Object.entries(choices).filter(([key]) => counts[key]).map(([key, label]) =>
          `<button type="button" data-shop-group="${key}">${label}<small>${count(counts[key])}</small></button>`).join('')}
      </div>
      <label class="shop-search">
        <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input type="search" autocomplete="off" aria-label="搜索商店" value="${esc(current.query)}" placeholder="${catalog ? '搜索名称或型号' : '搜索组合包或藏品'}">
      </label>
    </div>
    <div class="shop-result" role="status"></div>
    <div class="store-grid">${rows.map(r => card(r.item, r.group, r.active)).join('')}</div>
    <div class="shop-empty" hidden>没有找到匹配的藏品<button type="button">清除筛选</button></div>
  </div>`;
  const cards = root.querySelectorAll('.store-card');
  const buttons = root.querySelectorAll('[data-shop-group]');
  const search = root.querySelector('.shop-search input');
  const empty = root.querySelector('.shop-empty');
  const result = root.querySelector('.shop-result');
  function filter() {
    const query = normalize(current.query);
    let visible = 0;
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.shopGroup === current.group)));
    rows.forEach(({ item, text, group, active }, i) => {
      const match = current.group === 'all' || group === current.group || (current.group === 'rotation' && active);
      const show = match && text.includes(query) && (query || item.availability !== 'archive');
      cards[i].hidden = !show;
      if (show) visible++;
    });
    empty.hidden = visible !== 0;
    result.textContent = query && visible ? `找到 ${visible} 项` : '';
  }
  buttons.forEach(button => button.addEventListener('click', () => {
    current.group = button.dataset.shopGroup;
    filter();
  }));
  search.addEventListener('input', () => {
    current.query = search.value;
    filter();
  });
  function reset(group) {
    current.query = search.value = '';
    current.group = group;
    filter();
    const selected = root.querySelector('[aria-pressed="true"][data-shop-group]');
    selected?.focus({ preventScroll: true });
    root.querySelector('.shop-tools').scrollIntoView({ block: 'start' });
  }
  empty.querySelector('button').addEventListener('click', () => reset('all'));
  root.querySelector('[data-shop-pick]')?.addEventListener('click', event => reset(event.currentTarget.dataset.shopPick));
  filter();
}
