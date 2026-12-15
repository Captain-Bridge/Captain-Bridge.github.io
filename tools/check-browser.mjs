// Dependency-free Chromium smoke checks. Build and serve public/ before running.
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.env.PREVIEW_URL || 'http://127.0.0.1:4173';
const output = path.join(root, 'artifacts/browser-check');
await fs.mkdir(output, { recursive: true });
const candidates = [process.env.CHROME_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean);
let executable;
for (const candidate of candidates) {
  if (await fs.stat(candidate).then(() => true, () => false)) { executable = candidate; break; }
}
if (!executable) throw new Error('Set CHROME_PATH to a Chromium browser executable.');
const profile = path.join(output, `profile-${process.pid}`);
const child = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
child.on('error', error => { throw error; });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let cdp;
for (let i = 0; i < 100; i++) {
  const port = await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
  if (port) { cdp = `http://127.0.0.1:${port.split('\n')[0]}`; break; }
  await delay(100);
}
if (!cdp) throw new Error('Browser did not start.');
async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', event => {
    const data = JSON.parse(event.data);
    if (data.id) {
      const request = pending.get(data.id);
      if (!request) return;
      pending.delete(data.id);
      clearTimeout(request.timer);
      if (data.error) request.reject(new Error(JSON.stringify(data.error)));
      else request.resolve(data.result);
    } else listeners.forEach(listener => listener(data));
  });
  return {
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const requestId = ++id;
        const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`CDP timeout: ${method}`)); }, 15000);
        pending.set(requestId, { resolve, reject, timer });
        ws.send(JSON.stringify({ id: requestId, method, params }));
      });
    },
    onEvent(listener) { listeners.push(listener); },
    close() { ws.close(); },
  };
}
const failures = [];
const report = [];
const routes = [
  ['home', '/', '.shell'], ['news', '/news/', '.article-card'],
  ['article', '/news/articles/marathon-update-1-1-0/', '.story-content'],
  ['lore', '/marathon-lore/', '[data-kind="category"]'],
  ['lore-detail', '/marathon-lore/#marathon-lore/loot/weapon/secret_collection/biotoxic_disinjector/__variant_b', '.detail-copy'],
  ['lore-title', '/marathon-lore/#marathon-lore/career/titles/spy_master/masterpiece/__variant_b', '.visual-media img'],
  ['lore-recording', '/marathon-lore/#marathon-lore/world/perimeter/perimeter_collection/vacuum_tree/vacuum_tree_log1', '.detail-copy.terminal'],
  ['lore-ranked', '/marathon-lore/#marathon-lore/season/rating/season_one_skin', '.entry-card'],
  ['lore-static', '/marathon-lore/entry/loot/weapon/secret_collection/biotoxic_disinjector/', '.lore-article h1'],
  ['tags', '/marathon-lore/#marathon-lore/tags', '.tag-item'],
  ['flash-boosts', '/flash-boosts/', '.boost-card'],
  ['store', '/store/', '.store-card'], ['bundles', '/store/#bundles', '.store-bundle-card'],
  ['classic', '/Classic-marathon/', '#terminal-body .doc-section'], ['about', '/about/', 'main'],
];
try {
  for (const width of [320, 360, 390, 768, 844, 1100, 1440]) {
    for (const [name, route, selector] of routes.filter(([name]) => !process.env.CHECK_ROUTES || process.env.CHECK_ROUTES.split(',').includes(name))) {
      const target = await fetch(`${cdp}/json/new?about:blank`, { method: 'PUT' }).then(response => response.json());
      const client = await connect(target.webSocketDebuggerUrl);
      const errors = [];
      const requests = [];
      client.onEvent(event => {
        if (event.method === 'Log.entryAdded' && event.params.entry.level === 'error' && event.params.entry.url?.startsWith(base)) errors.push(event.params.entry.text);
        if (event.method === 'Runtime.exceptionThrown') errors.push(event.params.exceptionDetails.exception?.description || event.params.exceptionDetails.text);
        if (event.method === 'Network.responseReceived' && event.params.response.url.startsWith(base) && event.params.response.status >= 400) errors.push(`${event.params.response.status} ${event.params.response.url}`);
        if (event.method === 'Network.requestWillBeSent') requests.push(event.params.request.url);
      });
      async function evaluate(expression) {
        const value = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text);
        return value.result.value;
      }
      async function waitFor(expression) {
        for (let i = 0; i < 100; i++) { if (await evaluate(expression)) return true; await delay(100); }
        return false;
      }
      try {
        await client.send('Page.enable');
        await client.send('Runtime.enable');
        await client.send('Log.enable');
        await client.send('Network.enable');
        await client.send('Network.setBlockedURLs', { urls: ['*googletagmanager.com*', '*google-analytics.com*'] });
        await client.send('Emulation.setDeviceMetricsOverride', { width, height: width === 1440 ? 1000 : width === 844 ? 390 : 844, deviceScaleFactor: 1, mobile: width < 1000 });
        await client.send('Emulation.setTouchEmulationEnabled', { enabled: width < 1000, maxTouchPoints: 5 });
        if (name === 'lore-static') await client.send('Emulation.setScriptExecutionDisabled', { value: true });
        await client.send('Page.navigate', { url: base + route });
        const ready = await waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
        await evaluate('document.fonts.ready.then(() => true)');
        await delay(350);
        const layout = await evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,body:document.body.scrollWidth,video:performance.getEntriesByType('resource').filter(r=>/\\.mp4(?:$|[?])/.test(r.name)).length,text:document.body.innerText.slice(0,180)})`);
        if (!ready) errors.push(`Did not render ${selector}`);
        if (layout.scroll > width + 1 || layout.body > width + 1) errors.push(`Horizontal page overflow: ${JSON.stringify(layout)}`);
        if (ready && (width === 390 || width === 1440)) {
          const themedScrollbars = await evaluate(`(() => {
            const root = document.documentElement;
            const inner = document.querySelector({
              'flash-boosts': '.boost-build-body',
              'lore-recording': '.detail-copy.terminal',
              classic: '#terminal-body',
            }[${JSON.stringify(name)}] || 'main');
            const terminal = inner.matches('.detail-copy.terminal, #terminal-body');
            const thumb = terminal ? '73, 139, 85' : '119, 139, 72';
            const track = terminal ? '12, 23, 15' : '19, 28, 21';
            if (matchMedia('(hover: hover) and (pointer: fine) and (forced-colors: none)').matches) {
              return getComputedStyle(root, '::-webkit-scrollbar-thumb').backgroundColor === 'rgb(119, 139, 72)' &&
                getComputedStyle(inner, '::-webkit-scrollbar-thumb').backgroundColor === 'rgb(' + thumb + ')' &&
                getComputedStyle(inner, '::-webkit-scrollbar-track').backgroundColor === 'rgb(' + track + ')';
            }
            return getComputedStyle(root).scrollbarColor === 'rgb(119, 139, 72) rgb(19, 28, 21)' &&
              getComputedStyle(inner).scrollbarColor === 'rgb(' + thumb + ') rgb(' + track + ')';
          })()`);
          if (!themedScrollbars) errors.push('Page or inner scrollbar did not use the shared theme');
        }
        if (ready && name === 'lore-title') {
          if (!await waitFor(`document.querySelector('.visual-media img').naturalWidth > 0`)) {
            errors.push('Lore title image did not load');
          } else {
            const fits = await evaluate(`(() => {
              const stage = document.querySelector('.detail-stage-body');
              const pane = stage.querySelector('.visual-pane');
              const image = pane.querySelector('img');
              const stageRect = stage.getBoundingClientRect();
              const paneRect = pane.getBoundingClientRect();
              const imageRect = image.getBoundingClientRect();
              return paneRect.right <= stageRect.right + 1 &&
                imageRect.width > 0 && imageRect.height > 0 &&
                imageRect.left >= paneRect.left - 1 && imageRect.right <= paneRect.right + 1 &&
                imageRect.bottom <= paneRect.bottom + 1 &&
                Math.abs(imageRect.height - imageRect.width * image.naturalHeight / image.naturalWidth) < 1;
            })()`);
            if (!fits) errors.push('Lore title image is clipped or distorted');
          }
        }
        if (width < 1000 && (layout.video || requests.some(url => /\.mp4(?:$|[?])/.test(url)))) errors.push('Mobile requested a background video');
        if (name === 'lore' && requests.some(url => /content\/modules\//.test(url))) errors.push('Lore home eagerly fetched category modules');
        if (name === 'news' && requests.some(url => /marathon-news\.json/.test(url))) errors.push('News fetched full article data');
        if (ready && name === 'news') {
          const pagination = await evaluate(`(() => {
            const grid = document.querySelector('.news-grid');
            return {
              columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
              cards: grid.children.length,
              hasNext: !document.querySelector('[data-pagination-next]').disabled,
            };
          })()`);
          if (pagination.hasNext && pagination.cards % pagination.columns !== 0) errors.push(`News page ends in a partial row: ${JSON.stringify(pagination)}`);
          const feature = await evaluate(`(() => {
            const card = document.querySelector('.feature-strip');
            const cover = card.querySelector('.feature-media').getBoundingClientRect();
            const copy = card.querySelector('.feature-copy').getBoundingClientRect();
            const frame = card.getBoundingClientRect();
            return {
              coversCopy: innerWidth <= 1000 ? cover.bottom > copy.top + 1 : cover.right > copy.left + 1,
              fits: cover.width > 0 && cover.height > 0 && cover.right <= frame.right + 1 && copy.right <= frame.right + 1,
            };
          })()`);
          if (feature.coversCopy || !feature.fits) errors.push(`Featured news cover and copy do not fit their layout: ${JSON.stringify(feature)}`);
        }
        if (await evaluate(`Boolean(document.querySelector('main')?.innerText.includes('undefined'))`)) errors.push('Rendered an undefined data field');
        if (ready && (name === 'lore-detail' || name === 'lore-ranked')) {
          const menus = await evaluate(`(() => {
            const parent = document.querySelector('.deep-view-tabs-primary');
            const child = document.querySelector('.deep-view-tabs-secondary');
            return { parentBottom: parent.getBoundingClientRect().bottom, childTop: child.getBoundingClientRect().top,
              parentKinds: [...parent.querySelectorAll('button')].every(button => button.dataset.kind === 'category'),
              childKinds: [...child.querySelectorAll('button')].every(button => button.dataset.kind === 'section'),
              parentActive: getComputedStyle(parent.querySelector('.is-active')).backgroundColor,
              childActive: getComputedStyle(child.querySelector('.is-active')).backgroundColor };
          })()`);
          if (menus.childTop <= menus.parentBottom || !menus.parentKinds || !menus.childKinds || menus.parentActive === menus.childActive) errors.push('Encyclopedia menu hierarchy is not visually distinct');
        }
        if (ready && (name === 'store' || name === 'bundles')) {
          const columns = await evaluate(`getComputedStyle(document.querySelector('.store-grid')).gridTemplateColumns.trim().split(/\\s+/).length`);
          const expected = width > 1000 ? 4 : width > 700 ? 2 : 1;
          if (columns !== expected) errors.push(`Store grid has ${columns} columns; expected ${expected}`);
        }
        if (name === 'classic') {
          const terminal = await evaluate(`({width:document.querySelector('.terminal-screen').getBoundingClientRect().width,color:getComputedStyle(document.querySelector('.terminal-body')).color,font:getComputedStyle(document.querySelector('.terminal-body')).fontFamily})`);
          if (width === 1440 && terminal.width < 620) errors.push('Classic terminal screen was narrowed by the outer layout');
          if (!terminal.font.includes('Consolas') || terminal.color !== 'rgb(0, 255, 0)') errors.push('Classic terminal typography or color changed');
        }
        if (ready && name === 'lore-recording') {
          await evaluate(`document.querySelector('.detail-stage-body').scrollIntoView({block:'start'})`);
          await delay(100);
          if (width > 1000) {
            const before = await evaluate(`(() => {const copy=document.querySelector('.detail-copy'); const r=copy.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+100,top:copy.scrollTop,imageTop:document.querySelector('.visual-media').getBoundingClientRect().top,page:scrollY}})()`);
            await client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: before.x, y: before.y, deltaX: 0, deltaY: 420 });
            await delay(250);
            const after = await evaluate(`({top:document.querySelector('.detail-copy').scrollTop,imageTop:document.querySelector('.visual-media').getBoundingClientRect().top,page:scrollY})`);
            if (after.top <= before.top || Math.abs(after.imageTop-before.imageTop)>1 || after.page !== before.page) errors.push('Recording wheel did not independently scroll the text');
            await evaluate(`document.querySelector('.detail-copy').scrollTop=0`);
            await delay(400);
            await client.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: before.x, y: before.y, deltaX: 0, deltaY: -300 });
            await delay(250);
            if (await evaluate('scrollY') >= after.page) errors.push('Recording scroll edge trapped the page');
            await evaluate(`document.querySelector('.detail-copy').scrollTop=0;document.querySelector('.detail-ticker-top').scrollIntoView({block:'start'})`);
          } else {
            const before = await evaluate(`(() => {const copy=document.querySelector('.detail-copy');copy.scrollIntoView({block:'start'});return {page:scrollY,height:copy.clientHeight,scroll:copy.scrollHeight}})()`);
            await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: width / 2, y: 260, id: 0 }] });
            for (let i=1;i<=6;i++) {
              await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: width / 2, y: 260-i*25, id: 0 }] });
              await delay(20);
            }
            await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await delay(200);
            if (await evaluate('scrollY') <= before.page || before.scroll > before.height+1) errors.push('Recording text does not use native page scrolling on mobile');
            await evaluate(`document.querySelector('.detail-ticker-top').scrollIntoView({block:'start'})`);
          }
        }
        if (width === 390 || width === 1440 || (width === 1100 && name === 'news')) {
          await evaluate(`Promise.race([Promise.all([...document.images].filter(image=>{const r=image.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0}).map(image=>image.decode().catch(()=>{}))),new Promise(resolve=>setTimeout(resolve,4000))])`);
          const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
          await fs.writeFile(path.join(output, `${name}-${width}.png`), Buffer.from(shot.data, 'base64'));
        }
        // Exercise primary navigation and detail rendering on a phone and desktop.
        if (ready && (width === 390 || width === 1440)) {
          if (name === 'lore-recording') {
            if (!await evaluate(`Boolean(document.querySelector('[data-audio-track]') && document.querySelector('audio source')?.src.includes('vacuum_tree_log1.opus'))`)) errors.push('Recording audio control is missing');
            await evaluate(`document.querySelector('[data-log-id="vacuum_tree_log2"]').click()`);
            if (!await waitFor(`document.querySelector('.detail-copy')?.getAttribute('aria-label')==='盆栽照料手册' && document.querySelector('.detail-copy').scrollTop===0 && !document.querySelector('audio')`)) errors.push('Recording switch failed to reset text and audio');
            await evaluate(`document.querySelector('[data-log-id="vacuum_tree_log1"]').click()`);
            if (!await waitFor(`Boolean(document.querySelector('audio source')?.src.includes('vacuum_tree_log1.opus'))`)) errors.push('Recording audio did not return after switching');
          }
          if (width === 390 && name === 'home') {
            await evaluate(`document.querySelector('.site-menu-toggle').click()`);
            if (!await waitFor(`document.querySelector('.site-menu-toggle').getAttribute('aria-expanded')==='true' && document.querySelector('.site-navigation').getBoundingClientRect().height>0`)) errors.push('Mobile navigation did not open');
            await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
            if (!await waitFor(`document.querySelector('.site-menu-toggle').getAttribute('aria-expanded')==='false'`)) errors.push('Mobile navigation did not close');
          }
          if (name === 'article') {
            await evaluate(`document.querySelector('[data-lang="en"]').click()`);
            if (!await waitFor(`!document.querySelector('[data-lang-panel="en"]').hidden && document.querySelector('[data-lang-panel="zh"]').hidden`)) errors.push('English news body switch failed');
            await evaluate(`document.querySelector('[data-lang="zh"]').click()`);
            if (!await waitFor(`!document.querySelector('[data-lang-panel="zh"]').hidden`)) errors.push('Chinese news body switch failed');
          }
          if (name === 'lore') {
            if (width === 390) {
              await evaluate(`{ const originalFetch = window.fetch; window.fetch = (input, ...args) => { if (String(input).includes('/modules/')) { window.fetch = originalFetch; return Promise.reject(new Error('Simulated one-time network failure')); } return originalFetch(input, ...args); }; }`);
            }
            await evaluate(`document.querySelector('[data-kind="category"]').click()`);
            if (width === 390) {
              if (!await waitFor(`Boolean(document.querySelector('[data-retry]'))`)) errors.push('Missing retry after category failure');
              else await evaluate(`document.querySelector('[data-retry]').click()`);
            }
            if (!await waitFor(`Boolean(document.querySelector('[data-kind="section"]'))`)) errors.push('Category navigation failed');
            await evaluate(`document.querySelector('[data-action="back"]').click()`);
            if (!await waitFor(`Boolean(document.querySelector('[data-kind="category"]'))`)) errors.push('Lore back failed');
          }
          if (name === 'tags') {
            await evaluate(`{ const input = document.querySelector('.tag-search-input'); input.value = '生涯'; input.form.requestSubmit(); }`);
            if (!await waitFor(`Boolean(document.querySelector('.tag-result'))`)) errors.push('Tag search failed');
            await evaluate(`document.querySelector('.tag-result').click()`);
            if (!await waitFor(`Boolean(document.querySelector('.detail-copy'))`)) errors.push('Tag result deep link failed');
          }
          if (name === 'store' || name === 'bundles') {
            await evaluate(`document.querySelector('.store-card').click()`);
            if (!await waitFor(`Boolean(document.querySelector('.store-detail-layout'))`)) errors.push('Store detail navigation failed');
            const detail = await evaluate('({scroll:document.documentElement.scrollWidth,body:document.body.scrollWidth})');
            if (detail.scroll > width + 1 || detail.body > width + 1) errors.push('Store detail overflow');
            if (name === 'bundles' && await evaluate(`document.querySelectorAll('.store-member').length > 1`)) {
              await evaluate(`document.querySelectorAll('.store-member')[1].click()`);
              if (!await waitFor(`document.querySelectorAll('.store-member')[1]?.getAttribute('aria-pressed')==='true'`)) errors.push('Bundle member selection failed');
            }
            const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
            await fs.writeFile(path.join(output, `${name}-detail-${width}.png`), Buffer.from(shot.data, 'base64'));
          }
          if (name === 'news') {
            const cardLinks = `[...document.querySelectorAll('.article-title a')].map(link => link.href)`;
            const firstPage = await evaluate(cardLinks);
            await evaluate(`document.querySelector('[data-pagination-next]').click()`);
            if (!await waitFor(`location.search.includes('page=2')`)) errors.push('News next page failed');
            const secondPage = await evaluate(cardLinks);
            if (secondPage.some(url => firstPage.includes(url))) errors.push('News cards repeat across successive pages');
            if (width === 1440) {
              const anchor = JSON.stringify(secondPage[0]);
              await client.send('Emulation.setDeviceMetricsOverride', { width: 950, height: 1000, deviceScaleFactor: 1, mobile: false });
              if (!await waitFor(`document.querySelectorAll('.article-card').length === 8 && (${cardLinks}).includes(${anchor})`)) errors.push('News pagination lost its place after switching to two columns');
              await client.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
              if (!await waitFor(`JSON.stringify(${cardLinks}) === ${JSON.stringify(JSON.stringify(secondPage))}`)) errors.push('News pagination did not restore the same cards after resizing back');
            }
            await evaluate('history.back()');
            if (!await waitFor(`!location.search.includes('page=2') && document.querySelector('[data-page-state]').textContent.includes('1')`)) errors.push('News browser back failed');
            await evaluate(`document.querySelector('[data-pagination-pages] [data-page]:last-child').click()`);
            const lastPageFits = await evaluate(`(() => {
              const total = parseInt(document.querySelector('[data-total-count]').textContent, 10);
              const expected = total % ${firstPage.length} || ${firstPage.length};
              return document.querySelector('[data-pagination-next]').disabled && (${cardLinks}).length === expected;
            })()`);
            if (!lastPageFits) errors.push('News last page does not contain exactly the remaining cards');
          }
          if (name === 'classic') {
            for (const index of [1, 2]) {
              await evaluate(`document.querySelectorAll('#series-switch button')[${index}].click()`);
              if (!await waitFor(`document.querySelectorAll('#series-switch button')[${index}]?.getAttribute('aria-pressed')==='true' && Boolean(document.querySelector('#terminal-body .doc-section'))`)) errors.push(`Classic series ${index + 1} failed`);
            }
          }
        }
        if (ready && name === 'flash-boosts') {
          const search = (value) => evaluate(`(() => {
            const input = document.querySelector('#boost-search');
            input.value = ${JSON.stringify(value)};
            input.dispatchEvent(new Event('input', { bubbles: true }));
          })()`);
          if (!await evaluate("document.querySelectorAll('.boost-card').length === 82 && document.querySelector('.site-navigation [aria-current=page]').pathname === '/flash-boosts/'")) {
            errors.push('Flash Boosts initial catalog or active navigation is wrong');
          }
          await search('撕裂弹药');
          if (!await evaluate("document.querySelectorAll('.boost-card').length === 1 && document.querySelector('.boost-card h3').textContent === '裂片弹'")) {
            errors.push('Flash Boosts search omitted the original translation alias');
          }
          await evaluate("document.querySelector('.boost-tier-button[data-add=shredder-rounds][data-tier=\"3\"]').click()");
          if (!await evaluate("document.querySelector('#boost-build-count').textContent === '1 / 6' && location.hash.includes('build=shredder-rounds:3') && document.querySelector('.boost-effect-summary dd').textContent === '11%'")) {
            errors.push('Clicking a tier did not add a boost at that tier');
          }
          await evaluate("document.querySelector('.boost-tier-button[data-add=shredder-rounds][data-tier=\"1\"]').click()");
          if (!await evaluate("document.querySelector('#boost-build-count').textContent === '1 / 6' && document.querySelector('.boost-effect-summary dd').textContent === '5%'")) {
            errors.push('Clicking another tier did not replace the selected tier in the same slot');
          }
          if (width <= 900) {
            await evaluate("document.querySelector('#boost-build-toggle').click()");
            if (!await evaluate("document.querySelector('#boost-build-panel').getBoundingClientRect().height > 0")) errors.push('Mobile build panel did not open');
          }
          await evaluate("document.querySelector('[data-build-action=up]').click()");
          if (!await evaluate("location.hash.includes('build=shredder-rounds:2') && document.querySelector('.boost-tier-button[aria-pressed=true] .boost-tier-value').textContent === '8%' && document.querySelector('.boost-effect-summary dd').textContent === '8%'")) {
            errors.push('Flash Boosts upgrade did not update the URL, tier value and build effects');
          }
          await evaluate('window.flashBoostBeforeReload = true');
          await client.send('Page.reload');
          if (!await waitFor("!window.flashBoostBeforeReload && document.querySelector('[data-build-slug=shredder-rounds]')?.dataset.tier === '2'")) {
            errors.push('Flash Boosts share URL did not restore the installed tier');
          }
          if (width === 390 || width === 1440) {
            if (width === 390) await evaluate("document.querySelector('#boost-build-toggle[aria-expanded=false]')?.click()");
            const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
            await fs.writeFile(path.join(output, `flash-boosts-build-${width}.png`), Buffer.from(shot.data, 'base64'));
            await evaluate("document.querySelector('#boost-share').click()");
            if (!await waitFor("document.querySelector('#boost-share').textContent === '链接已复制' || document.querySelector('#boost-share-fallback:not([hidden])')?.value === location.href")) {
              errors.push('Flash Boosts could not copy or display the share URL');
            }
            await evaluate(`(() => {
              const shell = document.querySelector('#boost-shell');
              shell.value = 'Vandal';
              shell.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            if (!await evaluate("document.querySelectorAll('.boost-card').length === 68 && Boolean(document.querySelector('[data-add=thermal-energizer]'))")) {
              errors.push('Shell filter did not include both matching and universal Flash Boosts');
            }
            await evaluate("document.querySelector('[data-lang=en]').click()");
            if (!await evaluate("document.querySelector('.boost-hero h1').textContent === 'Expedition Flash Boosts' && document.querySelectorAll('.boost-card').length === 68 && document.querySelector('.boost-effect-summary strong').textContent === 'Shredder Rounds'")) {
              errors.push('Language switch did not update the build effects and preserve the Flash Boosts filter');
            }
            await evaluate("document.querySelector('[data-lang=cn]').click()");
            await evaluate("location.hash = 'build=shredder-rounds,extinction-rounds,leeching-voltage,mass-stabilizer,lightweight-composites,shield-disruptor'");
            if (await waitFor("document.querySelectorAll('.boost-effect-summary').length === 6")) {
              const groups = await evaluate("[...document.querySelectorAll('.boost-effect-group')].map(group => [group.querySelector('h4').textContent, group.querySelectorAll('li').length])");
              if (JSON.stringify(groups) !== JSON.stringify([['重型弹药', 2], ['MIPS 弹药', 2], ['电流轻电池', 2]])) {
                errors.push('Build effects did not group interleaved boosts by ammo type');
              }
              const summaries = await evaluate("[...document.querySelectorAll('.boost-effect-summary')].map(row => ({ effect: row.querySelector('p').textContent, value: row.querySelector('dd').textContent }))");
              if (!summaries[0].effect.includes('无护盾') || !summaries[5].effect.includes('对护盾') || summaries[0].value !== '5%' || summaries[5].value !== '5%') {
                errors.push('Build effects did not keep differently scoped damage bonuses separate');
              }
              await evaluate("document.querySelector('#boost-effects-jump').click()");
              if (!await evaluate("document.activeElement.id === 'boost-effects-title' && document.querySelector('.boost-build-body').scrollTop > 0")) {
                errors.push('Build effects shortcut did not reveal the summary');
              }
              const effectsShot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
              await fs.writeFile(path.join(output, `flash-boosts-effects-${width}.png`), Buffer.from(effectsShot.data, 'base64'));
              await evaluate("document.querySelector('.boost-tier-button[data-add=shield-disruptor][data-tier=\"4\"]').click()");
              if (!await evaluate("document.querySelector('#boost-build-count').textContent === '6 / 6' && document.querySelector('.boost-effect-group:last-child li:last-child dd').textContent === '14%'")) {
                errors.push('Tier selection could not update an existing boost in a full build');
              }
              await evaluate("document.querySelector('.boost-tier-button[data-add=thermal-energizer]').click()");
              if (!await evaluate("document.querySelector('#boost-build-count').textContent === '6 / 6' && !document.querySelector('[data-build-slug=thermal-energizer]') && !document.querySelector('#boost-full').hidden")) {
                errors.push('A tier button added a seventh boost or failed to show the full-build warning');
              }
            } else {
              errors.push('Shared build did not show all six effect summaries');
            }
            await evaluate("location.hash = 'build=thermal-energizer'");
            if (!await waitFor("document.querySelector('.boost-effect-summary small')?.textContent.includes('暴徒') && !document.querySelector('.boost-effect-summary dd')")) {
              errors.push('Build effects did not show the shell requirement for an effect without numeric stats');
            }
            await evaluate("document.querySelector('#boost-clear').click()");
            if (!await evaluate("document.querySelector('#boost-effects').hidden && document.querySelector('#boost-effects-jump').hidden")) {
              errors.push('Clearing the build did not hide the effect summaries');
            }
          }
        }
        if (ready && name === 'article') {
          const isReachable = selector => `(() => {
            const control = document.querySelector(${JSON.stringify(selector)});
            if (!control) return false;
            const rect = control.getBoundingClientRect();
            return control.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
          })()`;
          const back = '.site-news-back';
          const toggle = '.site-menu-toggle';
          const sectionLink = '.site-navigation a[href="/marathon-lore/"]';
          await evaluate('scrollTo({top: (document.documentElement.scrollHeight - innerHeight) / 2, behavior: "instant"})');
          if (!await evaluate(`scrollY > innerHeight / 2 && ${isReachable(back)}`)) errors.push('Back to news is inaccessible halfway through the article');
          if (width <= 1000) {
            if (!await evaluate(isReachable(toggle))) errors.push('Mobile navigation toggle is inaccessible halfway through the article');
            await evaluate(`document.querySelector('${toggle}').click()`);
          }
          if (!await evaluate(isReachable(sectionLink))) errors.push('Encyclopedia link is inaccessible halfway through the article');
          if (width <= 1000) {
            await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}))`);
            if (!await evaluate(`document.activeElement.matches('${toggle}') && document.activeElement.getAttribute('aria-expanded') === 'false'`)) errors.push('Mobile article navigation did not close and restore focus');
          }
          if (width === 390) {
            await evaluate(`document.querySelector('${back}').click()`);
            if (!await waitFor(`location.pathname === '/news/' && Boolean(document.querySelector('.article-card'))`)) errors.push('Article back link did not return to the news list');
          } else if (width === 1440) {
            await evaluate(`document.querySelector(${JSON.stringify(sectionLink)}).click()`);
            if (!await waitFor(`location.pathname === '/marathon-lore/' && Boolean(document.querySelector('[data-kind="category"]'))`)) errors.push('Article navigation did not open the encyclopedia');
          }
        }
        report.push({ name, width, ready, layout, errors });
        if (errors.length) failures.push({ name, width, errors });
        console.log(`${errors.length ? 'FAIL' : 'PASS'} ${name} @ ${width}${errors.length ? ': ' + errors.join('; ') : ''}`);
      } finally {
        client.close();
        await fetch(`${cdp}/json/close/${target.id}`);
      }
    }
  }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  if (failures.length) { console.error(JSON.stringify(failures, null, 2)); process.exitCode = 1; }
} finally {
  const version = await fetch(`${cdp}/json/version`).then(response => response.json());
  const browser = await connect(version.webSocketDebuggerUrl);
  await browser.send('Browser.close').catch(() => {});
  browser.close();
  child.unref();
}
