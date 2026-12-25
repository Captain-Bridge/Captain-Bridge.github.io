(() => {
  // Installed 1.0 and 1.1 clients only call WebView.reload(). Upgrade that
  // action to a single fresh document request, without adding a history entry.
  const android = navigator.userAgent.match(/\bUESCArchive\/([\d.]+)/);
  if (android) {
    const page = new URL(location.href);
    if (page.searchParams.has('_uesc_refresh')) {
      page.searchParams.delete('_uesc_refresh');
      history.replaceState(history.state, '', page.href);
    } else if (['1', '1.1'].includes(android[1]) && navigator.onLine !== false &&
        performance.getEntriesByType('navigation')[0]?.type === 'reload') {
      page.searchParams.set('_uesc_refresh', String(Date.now()));
      location.replace(page.href);
      return;
    }
  }
  document.documentElement.classList.add('js-enabled');
  // A home-screen app can be resumed on any page, including the map or a guide.
  if ((navigator.standalone || matchMedia('(display-mode: standalone)').matches) &&
      !document.querySelector('script[src^="/app/install.js"]')) {
    const sync = document.createElement('script');
    sync.src = '/app/install.js';
    document.head.appendChild(sync);
  }
  const toggle = document.querySelector('.site-menu-toggle');
  const header = document.querySelector('.site-header');
  // Resolve the destination when activated: the viewer, loadout and reader
  // can change their current record without a hashchange event.
  for (const language of header?.querySelectorAll('.site-language') || []) {
    if (language.hash.startsWith('#marathon-lore/')) continue;
    const prefix = language.hreflang === 'en' ? '/en' : language.hreflang === 'zh-Hant' ? '/zh-hant' : '';
    function pairPage() {
      const url = new URL(location.href);
      url.pathname = prefix + url.pathname.replace(/^\/(?:en|zh-hant)(?=\/)/, '').replace(/\/index\.html$/, '/');
      const tag = url.hash.match(/^(#\/?marathon-lore\/tags)(?:\/([^?]*))?(?:\?.*)?$/);
      if (tag) {
        try {
          const labels = JSON.parse(document.querySelector('#tag-links')?.textContent || '{}');
          const origins = JSON.parse(document.querySelector('#tag-origins')?.textContent || '{}');
          const name = decodeURIComponent(tag[2] || '').trim();
          const key = name.toLowerCase();
          const origin = new URLSearchParams(url.hash.split('?')[1]).get('zh');
          const lookup = (dict, key, fallback) => Object.hasOwn(dict, key) ? dict[key] : fallback;
          let zh = name;
          if (location.pathname.startsWith('/en/')) {
            zh = origin && origins[origin] === key ? origin : lookup(labels.zh,key,name);
          } else if (location.pathname.startsWith('/zh-hant/')) {
            zh = origin && labels.tw[origin.toLowerCase()] === name ? origin : lookup(labels.cn,key,name);
          }
          const target = prefix === '/en' ? lookup(labels.en,zh.toLowerCase(),zh)
            : prefix ? lookup(labels.tw,zh.toLowerCase(),zh) : zh;
          const remember = prefix === '/en' ? Object.hasOwn(origins,zh)
            : prefix && labels.cn[target.toLowerCase()] !== zh;
          url.hash = tag[1] + (target ? '/' + encodeURIComponent(target) : '') +
            (remember ? '?zh=' + encodeURIComponent(zh) : '');
        } catch { /* Keep an unrecognized legacy fragment as given. */ }
      }
      const terminal = header.querySelector('.site-language[data-terminal]');
      if (terminal) url.hash = terminal.dataset.terminal;
      if (url.pathname.endsWith('/flash-boosts/')) {
        url.searchParams.delete('lang');
        const build = new URLSearchParams(url.hash.slice(1));
        build.set('lang', prefix === '/en' ? 'en' : prefix ? 'tw' : 'cn');
        url.hash = build.toString();
      }
      language.href = url.href;
    }
    pairPage();
    for (const event of ['focus', 'pointerenter', 'pointerdown', 'contextmenu', 'click']) {
      language.addEventListener(event, pairPage);
    }
    for (const event of ['pageshow', 'hashchange', 'popstate']) window.addEventListener(event, pairPage);
  }
  const close = () => {
    header?.classList.remove('is-open');
    toggle?.setAttribute('aria-expanded', 'false');
  };
  toggle?.addEventListener('click', () => {
    const opened = header.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', String(opened));
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.site-header') || event.target.closest('.site-navigation a')) close();
  });
  header?.addEventListener('focusout', event => {
    if (event.relatedTarget && !header.contains(event.relatedTarget)) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && header?.classList.contains('is-open')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
      toggle.focus();
    }
  }, true);
  matchMedia('(min-width: 1001px)').addEventListener('change', close);

  const find = header?.querySelector('.site-find');
  if (find && window.HTMLDialogElement?.prototype.showModal) {
    const version = new URL(document.currentScript.src).search;
    const shortcuts = Array.from(header.querySelectorAll('.site-navigation a'), a => [a.title || a.textContent, '站点导航', a.pathname]);
    const dialog = document.createElement('dialog');
    dialog.className = 'site-search';
    dialog.setAttribute('aria-label', '站内搜索');
    dialog.innerHTML = `<form method="dialog">
      <input type="search" autocomplete="off" autofocus placeholder="搜索栏目、条目或日志标题" aria-label="搜索栏目、条目或日志标题">
      <button type="button" aria-label="关闭搜索">×</button>
      </form><p role="status"></p><div class="site-results"></div>`;
    const input = dialog.querySelector('input');
    const list = dialog.querySelector('.site-results');
    const status = dialog.querySelector('p');
    const normalize = text => text.normalize('NFKC').toLowerCase().trim();
    let index, pending = false;
    function render() {
      const term = normalize(input.value);
      const words = term.split(/\s+/);
      const matches = term ? shortcuts.concat(index || []).filter(row => {
        const haystack = normalize([row[0], row[1], row[3]].join(' '));
        return words.every(word => haystack.includes(word));
      }) : shortcuts;
      if (term) {
        const rank = ([name]) => {
          const title = normalize(name);
          return title === term ? 0 : title.startsWith(term) ? 1 : words.every(word => title.includes(word)) ? 2 : 3;
        };
        matches.sort((a, b) => rank(a) - rank(b));
      }
      const limit = 32;
      status.textContent = pending ? '正在载入条目…' : !index ? '索引暂时不可用，可搜索栏目。重新打开可重试。'
        : !term ? '快速访问' : !matches.length ? '没有找到匹配的名称，请换个关键词。'
        : `找到 ${matches.length} 项${matches.length > limit ? '，显示前 ' + limit + ' 项' : ''}`;
      list.replaceChildren(...matches.slice(0, limit).map(([name, category, href]) => {
        const link = document.createElement('a');
        const label = document.createElement('small');
        link.href = href;
        link.textContent = name;
        label.textContent = category;
        link.append(label);
        return link;
      }));
      list.scrollTop = 0;
    }
    async function openSearch() {
      close();
      if (!dialog.isConnected) document.body.append(dialog);
      input.value = '';
      dialog.showModal();
      if (index || pending) return render();
      pending = true;
      render();
      try {
        const response = await fetch('/site-search.json' + version);
        if (response.ok) {
          const rows = await response.json();
          if (Array.isArray(rows)) index = rows.filter(row => Array.isArray(row) &&
            typeof row[0] === 'string' && typeof row[1] === 'string' && /^\/[a-z]/i.test(row[2]));
          for (const row of index || []) {
            if (row[1].includes(' · ')) continue;
            if (row[2].includes('/equipment/#')) row[1] = '装备图鉴 · ' + row[1];
            if (row[2].includes('/contracts/#')) row[1] = '阵营合约 · ' + row[1];
          }
        }
      } catch { /* The static navigation remains available offline. */ }
      pending = false;
      if (dialog.open) render();
    }
    find.hidden = false;
    find.addEventListener('click', openSearch);
    document.addEventListener('keydown', event => {
      if (event.key !== '/' || event.repeat || event.isComposing || event.defaultPrevented ||
          event.altKey || event.metaKey || event.ctrlKey || event.shiftKey || event.target.isContentEditable ||
          event.target.closest?.('input,textarea,select') || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      openSearch();
    });
    dialog.addEventListener('click', event => {
      if (event.target === dialog || event.target.closest('button,a')) dialog.close();
    });
    dialog.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const link = event.target.closest('a');
      if (event.key === 'ArrowDown') (link ? link.nextElementSibling || input : list.firstElementChild)?.focus();
      else (link ? link.previousElementSibling || input : list.lastElementChild)?.focus();
    });
    dialog.querySelector('form').addEventListener('submit', event => {
      event.preventDefault();
      list.firstElementChild?.click();
    });
    input.addEventListener('input', render);
  }
  // Remote news media can be blocked or unavailable; retain a useful local cover.
  function fallbackImage(image) {
    if (!image.matches('.home-news-image img, .feature-media img, .article-thumb img, .story-figure img') || image.dataset.fallbackApplied) return;
    image.dataset.fallbackApplied = 'true';
    image.src = '/images/archive-hero-800.webp';
  }
  document.addEventListener('error', event => {
    if (event.target instanceof HTMLImageElement) fallbackImage(event.target);
  }, true);
  document.querySelectorAll('.home-news-image img, .story-figure img').forEach(image => {
    if (image.complete && !image.naturalWidth) fallbackImage(image);
  });
  if (matchMedia('(pointer: coarse)').matches) {
    const hint = document.querySelector('.map-hint span');
    if (hint) hint.textContent = '双指缩放';
  }
})();
