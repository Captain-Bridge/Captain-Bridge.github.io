import { nodes } from './site-nodes.mjs';

const links = [{ href: '/', number: '00', title: '首页' }, ...nodes];
const mark = code => `<svg class="section-mark" aria-hidden="true" width="32" height="32"><use href="/images/sections.svg#${code.toLowerCase().replaceAll(' ', '-')}" /></svg>`;
const nodeList = nodes.map(({ href, number, title, hint, code, quote }) =>
  `<a class="node-link" data-node="${href.split('/')[1]}" href="${href}" title="${hint}">
    <span class="node-head" aria-hidden="true">${mark(code)}<span class="node-id">${number} / ${code}</span><span class="node-arrow">↗</span></span>
    <span class="node-copy"><strong>${title}</strong><span>${quote}</span></span>
  </a>`).join('\n');
const searchControl = `<button type="button" class="site-find" aria-haspopup="dialog" aria-label="站内搜索" aria-keyshortcuts="/" hidden>
  <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
  <span>搜索</span><kbd>/</kbd>
</button>`;
const flashBoostRelatedRoutes = new Set([
  '/marathon-lore/entry/career/symbisis/intelligence/continuous_run/',
  '/news/articles/dev-deep-dive-expedition-phase-1/',
  '/news/articles/marathon-update-1-3-0/',
]);
// Both tools keep independent URLs. Schema saves and their UI are served
// together by the Cloudflare Worker, outside the static Pages build.
const gearKinds = { weapon: '武器', implant: '植入物', core: '核心', mod: '武器配件' };
function gearTabs(boosts) {
  const tabs = Object.entries(gearKinds).map(([key, name]) => boosts
    ? `<a href="/equipment/?kind=${key}">${name}<span aria-hidden="true">↗</span></a>`
    : `<button type="button" data-kind="${key}">${name}<span></span></button>`);
  tabs.push(boosts
    ? '<span aria-current="page">闪刷加成<span id="boost-total"></span></span>'
    : '<a href="/flash-boosts/">闪刷加成<span aria-hidden="true">↗</span></a>');
  tabs.push('<a href="https://marathon.uesc.top/schemas/">方案速查<span aria-hidden="true">↗</span></a>');
  return `<div class="gear-tabs" id="gear-tabs" role="group" aria-label="装备分类">${tabs.join('')}</div>`;
}
export function applySiteShell(html, route, english = false) {
  const compact = english ? { '互动地图': 'Maps', '装备图鉴': 'Gear', '阵营升级': 'Factions', '阵营合约': 'Contracts',
    '经典马拉松终端': 'Terminals', '社区内容': 'About' } : {};
  const section = route === '/' ? 'home' : route.startsWith('/marathon-lore/') ? 'lore' : route.startsWith('/news/') ? 'news' : route.startsWith('/Classic-marathon/') ? 'classic' : route.split('/')[1];
  const isNewsArticle = route.startsWith('/news/articles/');
  const isArticle = isNewsArticle || route.startsWith('/marathon-lore/entry/');
  const parentRoute = section === 'flash-boosts' ? '/equipment/' : route;
  const active = href => href === '/' ? route === '/' : parentRoute.startsWith(href);
  if (section === 'equipment' || section === 'flash-boosts') {
    html = html.replace('<!-- gear-tabs -->', gearTabs(section === 'flash-boosts'));
  }
  const current = nodes.find(node => active(node.href));
  const label = current ? `<span class="site-label" aria-hidden="true">${mark(current.code)}<span>${current.number}</span> ${current.code}</span>` : '';
  html = html.replace('<!-- node-label -->', label);
  if (section === 'home') {
    html = html.replace('<!-- node-list -->', nodeList).replace('<!-- node-count -->', nodes.at(-1).number);
  }
  const headerLink = isNewsArticle
    ? `<a class="site-news-back" href="/news/"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m12 5-7 7 7 7M5 12h14"/></svg>返回新闻列表</a>`
    : `<a class="site-brand" href="/" aria-label="Marathon 中文站首页"><img src="/marathon-lore/assets/images/icons/marathon-brand-mark.webp" alt="" width="32" height="32"><strong>MARATHON</strong></a>`;
  const header = `<a class="skip-link" href="#site-main">跳至主要内容</a>
<header class="site-header${isNewsArticle ? ' site-header--news-article' : ''}">
  ${headerLink}
  <button class="site-menu-toggle" type="button" aria-label="导航" aria-expanded="false" aria-controls="site-navigation"><span>导航</span><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7h18M3 17h18"/></svg></button>
  <nav id="site-navigation" class="site-navigation" aria-label="站点导航">${links.map(({ href, nav, title, number }) => `<a href="${href}"${(nav || compact[title]) ? ` title="${title}"` : ''}${active(href) ? ` class="is-current" aria-current="${isNewsArticle ? 'location' : 'page'}"` : ''} data-number="${number}">${compact[title] || nav || title}</a>`).join('')}</nav>
  ${searchControl}
  <!-- language-switch -->
</header>`;
  const footer = `<footer class="archive-footer">
    <a class="footer-wordmark" href="/" aria-label="返回首页">MARATHON</a>
    <div><p>天际的某处，他们在等待。</p><small>失落星船：马拉松　/　非官方中文资料站</small></div>
    <span class="barcode" aria-hidden="true"></span>
    <a class="footer-contact" href="/about/">社区内容 <span aria-hidden="true">↗</span></a>
  </footer>`;
  let intro = '';
  if (['lore', 'news', 'classic'].includes(section) && !isArticle && route !== '/marathon-lore/entries/') {
    intro = `<section class="page-intro${section === 'classic' ? ' page-intro-compact' : ''}" aria-labelledby="page-title">
      <div>${label}<h1 id="page-title">${current.title}</h1></div>
      <p>${current.quote}</p></section>`;
  }
  html = html.replace(/<nav\b[^>]*class=["']community-nav["'][^>]*>[\s\S]*?<\/nav>/gi, '');
  // Decorative full-page videos belong to the old interface; game content and
  // video embeds inside articles are retained.
  if (section !== 'home') html = html.replace(/<video\b[^>]*class=["'][^"']*(?:page-bg-video|viewport-bg-video)[^"']*["'][^>]*>[\s\S]*?<\/video>/gi, '');
  html = html.replace(/<script\b[^>]*src=["']\/js\/community-timestamp\.js[^"']*["'][^>]*><\/script>/gi, '');
  html = html.replace(/<body([^>]*)>/i, (_, attributes) => {
    const classes = attributes.match(/class=["']([^"']*)["']/)?.[1] || '';
    const cleaned = attributes.replace(/\sclass=["'][^"']*["']/i, '');
    return `<body${cleaned} class="${classes} site-design site-${section}${isArticle ? ' site-article' : ''}">${header}${intro}`;
  });
  html = html.replace(/<main\b([^>]*)>/i, (_, attributes) => /\bid=/.test(attributes) ? `<main${attributes} tabindex="-1">` : `<main id="site-main"${attributes} tabindex="-1">`);
  // Encyclopedia main already has an application ID used by legacy scripts.
  if (html.includes('id="lore-app"')) html = html.replace('href="#site-main"', 'href="#lore-app"');
  if (flashBoostRelatedRoutes.has(route)) {
    html = html.replace('</main>', '<aside class="expedition-tool-link"><a class="text-link" href="/flash-boosts/">查询闪刷加成与预览配装 <span aria-hidden="true">↗</span></a></aside>\n</main>');
  }
  html = html.replace('</body>', `${footer}\n</body>`);
  // Some controls only exist after the viewer or the item details have loaded.
  if (html.includes('<select') || ['store', 'contracts', 'map'].includes(section)) {
    html = html.replace('</head>', '<script src="/js/choices.js" defer></script>\n</head>');
  }
  html = html.replace('</head>', '<link rel="stylesheet" href="/css/shared.css">\n<script src="/js/site-ui.js" defer></script>\n</head>');
  return html;
}
