import { catalogRows, filterRows, shopMarkup, heroMarkup, detailMarkup, storeDescription } from './archive-store.mjs';

const root = document.querySelector('main');
const find = selector => root.querySelector(selector);
const savedKey = 'marathon-store-favorites-v1';

function loadFavorites(byId) {
  try {
    const ids = JSON.parse(localStorage.getItem(savedKey) || '[]');
    return new Set(ids.filter(id => byId.has(id)));
  } catch {
    return new Set();
  }
}

function setupHero(spotlight, byId) {
  const hero = find('.shop-hero');
  // Older catalogs stored the profile preview as an object in this field.
  const slides = Array.isArray(spotlight) ? spotlight.filter(pick => byId.has(pick?.id)) : [];
  if (!slides.length) {
    hero.hidden = true;
    return;
  }
  let current = 0;
  function show(index) {
    current = (index + slides.length) % slides.length;
    const pick = slides[current];
    hero.dataset.theme = pick.theme;
    find('.feature-slide').innerHTML = heroMarkup(byId.get(pick.id), current, slides.length);
  }
  find('.feature-nav').hidden = slides.length < 2;
  hero.querySelectorAll('[data-slide]').forEach(button => {
    button.addEventListener('click', () => show(current + Number(button.dataset.slide)));
  });
  show(0);
}

function mount(shop) {
  const rows = catalogRows(shop);
  const byId = new Map(rows.map(row => [row.item.id, row]));
  const favorites = loadFavorites(byId);
  root.classList.add('shop');
  root.addEventListener('error', event => {
    if (event.target.matches('.store-image')) event.target.replaceWith('图像暂不可用');
  }, true);
  root.innerHTML = shopMarkup(rows);
  setupHero(shop.spotlight, byId);

  const grid = find('.store-grid');
  const cards = [...grid.children];
  const saves = new Map([...grid.querySelectorAll('[data-save]')].map(button => [button.dataset.save, button]));
  const tools = find('.shop-tools');
  const search = find('.shop-search input');
  const model = find('.shop-model select');
  const origin = find('.shop-origin select');
  const rarity = find('.shop-quality select');
  const saved = find('.shop-saved');
  const groupsBar = find('.shop-filters');
  const empty = find('.shop-empty');
  const active = { group: 'all', saved: false };
  let visible = [];

  function filter(restart = true) {
    const pinned = tools.getBoundingClientRect().top <= 0;
    visible = filterRows(rows, { ...active, query: search.value, model: model.value, origin: origin.value, rarity: rarity.value }, favorites);
    const matches = new Set(visible);
    cards.forEach((card, index) => { card.hidden = !matches.has(rows[index]); });
    find('.shop-result').textContent = `${visible.length} 件外观`;
    saved.setAttribute('aria-pressed', active.saved);
    empty.hidden = visible.length > 0;
    if (!visible.length) {
      const firstSave = active.saved && favorites.size === 0;
      empty.querySelector('strong').textContent = firstSave ? '还没有收藏外观' : '没有匹配的外观';
      empty.querySelector('p').textContent = firstSave ? '点击单品右上角的书签，即可在此浏览本机收藏。' : '试试其他名称、型号、来源或稀有度。';
      empty.querySelector('button').textContent = firstSave ? '浏览全部外观' : '清除筛选';
    }
    // A sticky toolbar may be many rows below the first match.
    if (restart && pinned) window.scrollBy(0, grid.getBoundingClientRect().top - tools.offsetHeight);
  }

  function selectGroup(group) {
    active.group = group;
    for (const button of groupsBar.children) {
      button.setAttribute('aria-pressed', button.dataset.shopGroup === group);
    }
    const models = new Set(rows.filter(row => row.group === group && row.model && row.item.availability !== 'archive').map(row => row.model));
    const list = [...models].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
    model.replaceChildren(new Option(group === 'shell' ? '全部外壳' : '全部武器', ''), ...list.map(m => new Option(m, m)));
    model.parentElement.hidden = !list.length;
    filter();
  }

  groupsBar.addEventListener('click', event => {
    const button = event.target.closest('[data-shop-group]');
    if (button && button.dataset.shopGroup !== active.group) selectGroup(button.dataset.shopGroup);
  });
  saved.addEventListener('click', () => {
    active.saved = !active.saved;
    filter();
  });
  search.addEventListener('input', () => filter());
  model.addEventListener('change', () => filter());
  origin.addEventListener('change', () => filter());
  rarity.addEventListener('change', () => filter());
  empty.querySelector('button').addEventListener('click', () => {
    search.value = rarity.value = origin.value = '';
    active.saved = false;
    selectGroup('all');
    groupsBar.scrollLeft = 0;
  });
  selectGroup('all');

  const dialog = find('.shop-dialog');
  const saveDetail = find('.detail-save');
  // A modal makes the global language switch inaccessible until it closes.
  const alternates = [...document.querySelectorAll('.site-header .site-language')].map(link => {
    const clone = link.cloneNode(true);
    clone.className = 'detail-language';
    return clone;
  });
  saveDetail.after(...alternates);
  const zoom = find('.shop-zoom');
  const viewer = find('.store-detail-visual');
  const prose = find('.store-markdown');
  const pageTitle = document.title;
  let current;
  let sequence = [];
  let request;

  function syncFavorite(id) {
    const marked = favorites.has(id);
    saves.get(id).setAttribute('aria-pressed', marked);
    saves.get(id).title = marked ? '取消收藏' : '收藏';
    if (current?.item.id === id) {
      saveDetail.setAttribute('aria-pressed', marked);
      saveDetail.querySelector('span').textContent = marked ? '已收藏' : '收藏';
    }
  }
  favorites.forEach(syncFavorite);
  function toggleFavorite(id) {
    if (favorites.has(id)) favorites.delete(id);
    else favorites.add(id);
    try { localStorage.setItem(savedKey, JSON.stringify([...favorites])); }
    catch { /* Storage can be disabled. Keep this session's selections. */ }
    syncFavorite(id);
    if (active.saved && !dialog.open) filter(false);
  }

  function setZoom(expanded) {
    dialog.classList.toggle('is-zoomed', expanded);
    zoom.setAttribute('aria-pressed', expanded);
    zoom.setAttribute('aria-label', expanded ? '还原图片' : '放大图片');
    if (expanded) zoom.focus({ preventScroll: true });
  }

  async function describe(item) {
    request?.abort();
    if (item.description) {
      prose.innerHTML = storeDescription(item.description);
      return;
    }
    request = new AbortController();
    const { signal } = request;
    prose.textContent = '正在读取…';
    try {
      const result = await fetch(item.bodyFile, { signal });
      if (!result.ok) throw new Error(result.status);
      const text = await result.text();
      if (!signal.aborted) prose.innerHTML = storeDescription(text);
    } catch {
      if (!signal.aborted) prose.textContent = '外观说明暂时无法读取。';
    }
  }

  function show(row) {
    if (!dialog.open || !sequence.includes(row)) {
      // A shared link or poster may point outside the current filters.
      sequence = visible.includes(row) ? visible : rows.filter(r => r.group === row.group && (!r.item.availability || r === row));
    }
    current = row;
    const { item, group } = row;
    for (const alternate of alternates) alternate.hash = '#catalog/' + encodeURIComponent(item.id);
    const { visual, heading } = detailMarkup(row);
    viewer.dataset.group = group;
    viewer.classList.toggle('showroom', Boolean(item.showroom));
    viewer.classList.toggle('has-art', Boolean(item.shellArt));
    viewer.innerHTML = visual;
    dialog.dataset.rarity = item.rarity;
    find('.detail-heading').innerHTML = heading;
    find('.detail-nav span').textContent = `${sequence.indexOf(row) + 1} / ${sequence.length}`;
    find('.detail-nav').hidden = sequence.length < 2;
    find('.detail-scroll').scrollTop = 0;
    syncFavorite(item.id);
    document.title = `${item.title} · ${item.category} - ${pageTitle}`;
    describe(item);
    if (!dialog.open) dialog.showModal();
  }

  function close() {
    request?.abort();
    current = null;
    setZoom(false);
    dialog.close();
    document.title = pageTitle;
    if (active.saved) filter(false);
  }

  function navigate(row) {
    const hash = '#catalog/' + encodeURIComponent(row.item.id);
    if (dialog.open) history.replaceState(history.state, '', hash);
    else history.pushState({ fromShop: true }, '', hash);
    show(row);
  }
  function dismiss() {
    if (history.state?.fromShop) history.back();
    else {
      history.replaceState(null, '', location.pathname + location.search);
      close();
    }
  }
  function syncLocation() {
    const match = location.hash.match(/^#(?:marathon-lore\/store\/)?catalog\/([^/]+)$/);
    let row;
    if (match) {
      try { row = byId.get(decodeURIComponent(match[1])); }
      catch { /* Invalid URL escape. Fall back to the catalog. */ }
    }
    if (row) show(row);
    else {
      if (dialog.open) close();
      if (match || /^#(?:bundles|catalog)(?:\/|$)/.test(location.hash)) {
        history.replaceState(null, '', location.pathname + location.search);
      }
    }
  }
  function step(direction) {
    const i = sequence.indexOf(current);
    if (i >= 0 && sequence.length > 1) navigate(sequence[(i + direction + sequence.length) % sequence.length]);
  }

  root.addEventListener('click', event => {
    const card = event.target.closest('[data-store-id]');
    const bookmark = event.target.closest('[data-save]');
    if (card) navigate(byId.get(card.dataset.storeId));
    if (bookmark) toggleFavorite(bookmark.dataset.save);
  });
  saveDetail.addEventListener('click', () => toggleFavorite(current.item.id));
  find('.shop-return').addEventListener('click', dismiss);
  dialog.querySelectorAll('[data-step]').forEach(button => {
    button.addEventListener('click', () => step(Number(button.dataset.step)));
  });
  zoom.addEventListener('click', () => setZoom(!dialog.classList.contains('is-zoomed')));
  viewer.addEventListener('click', () => setZoom(!dialog.classList.contains('is-zoomed')));
  function exitPreview(event) {
    event.preventDefault();
    if (event.cancelable && dialog.classList.contains('is-zoomed')) setZoom(false);
    else dismiss();
  }
  dialog.addEventListener('cancel', exitPreview);
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dismiss();
  });
  dialog.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey || event.ctrlKey) return;
    // Browser-initiated dialog cancellation may be non-cancelable, even for Escape.
    if (event.key === 'Escape') return exitPreview(event);
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      step(event.key === 'ArrowRight' ? 1 : -1);
    }
  });
  window.addEventListener('hashchange', syncLocation);
  syncLocation();
}

async function load() {
  root.innerHTML = '<p class="shop-loading" role="status">正在读取外观…</p>';
  try {
    const version = new URL(import.meta.url).search;
    const response = await fetch('/store/content/modules/store.json' + version);
    if (!response.ok) throw new Error(response.status);
    mount(await response.json());
  } catch (error) {
    console.error(error);
    root.innerHTML = '<p class="shop-loading">外观加载失败。<button type="button">重新加载</button></p>';
    find('button').addEventListener('click', load, { once: true });
  }
}

load();
