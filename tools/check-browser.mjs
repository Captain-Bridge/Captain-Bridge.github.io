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
const profile = await fs.mkdtemp(path.join(output, 'profile-'));
const child = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
let startupError;
child.once('error', error => { startupError = error; });
const closed = new Promise(resolve => child.once('close', () => resolve(true)));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let cdp;
async function cleanupProfile() {
  // Only remove the directory created by this run, after the browser has exited.
  const timeout = new Promise(resolve => setTimeout(() => resolve(false), 6000).unref());
  if (!await Promise.race([closed, timeout])) {
    child.unref();
    console.warn('Browser still running, keeping its temporary profile.');
    return;
  }
  const dir = await fs.realpath(profile);
  const expected = path.join(await fs.realpath(root), 'artifacts', 'browser-check', path.basename(profile));
  if (dir !== expected || !/^profile-[a-zA-Z0-9]{6}$/.test(path.basename(dir))) {
    throw new Error('Unexpected browser profile path, refusing cleanup.');
  }
  await fs.rm(dir, { recursive: true, maxRetries: 6, retryDelay: 200 });
}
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
  ['home-static', '/', '.node-link[href="/contracts/"]'],
  ['android-refresh', '/?source=app#guide', '.landing-links'],
  ['article', '/news/articles/marathon-update-1-1-0/', '.story-content'],
  ['beginner-guide', '/news/articles/symbiosis-beginner-guide/', '.run-guide'],
  ['lore', '/marathon-lore/', '[data-kind="category"]'],
  ['lore-artwork', '/marathon-lore/#marathon-lore/force/cyac/sponsor_kit/cyac_randal/__variant_b', '.visual-media.showroom img[src="/item-models/BFCD7ED3.webp"]'],
  ['store-artwork', '/store/#catalog/Alatavectus_Recon', '.store-detail-visual.has-art img[src="/store/assets/shells/80ACC026.webp"]'],
  ['store-backpack', '/store/#catalog/cosmetic_233D2C9E', '.store-detail-visual[data-group="pack"] img[src="/item-models/233D2C9E.webp"]'],
  ['lore-profile', '/marathon-lore/#marathon-lore/runner/rook/welcome_center/mainly_rook/__variant_b', '.profile-art.background img[src="/cosmetics/3A077DA0-wide.webp"]'],
  ['store-sticker', '/store/#catalog/white_rabbit_recon_bundle_Unrestrained', '.store-detail-visual[data-group="sticker"] img'],
  ['store-style', '/store/#catalog/Cyber_Red_Blade_retaliator_LMG', '.store-detail-visual.showroom img[src="/item-models/15E22ADB.webp"]'],
  ['lore-detail', '/marathon-lore/#marathon-lore/loot/weapon/secret_collection/biotoxic_disinjector/__variant_b', '.detail-copy'],
  ['lore-collection', '/marathon-lore/#marathon-lore/world/perimeter/perimeter_collection/vacuum_tree/__variant_b', '.visual-media img[src="/item-models/A3690D01.webp"]'],
  ['lore-title', '/marathon-lore/#marathon-lore/career/titles/spy_master/masterpiece/__variant_b', '.visual-media img'],
  ['lore-recording', '/marathon-lore/#marathon-lore/world/perimeter/perimeter_collection/vacuum_tree/vacuum_tree_log1', '.detail-copy.terminal'],
  ['lore-ranked', '/marathon-lore/#marathon-lore/season/rating/season_one_skin', '.entry-card'],
  ['lore-static', '/marathon-lore/entry/loot/weapon/secret_collection/biotoxic_disinjector/', '.lore-article h1'],
  ['tags', '/marathon-lore/#marathon-lore/tags', '.tag-item'],
  ['flash-boosts', '/flash-boosts/', '.boost-card'],
  ['equipment', '/equipment/', '.gear-row'],
  ['equipment-looks', '/equipment/#loadout=destroyer&w1=DF4263CA&w2=6F95AD10,600C4B83', '[data-look="shell"]'],
  ['atlas', '/map/', '.map-plane[data-renderer]'],
  ['intros', '/map/intros/?group=perimeter#80BACAB4', '.tx-line[aria-current]'],
  ['factions', '/factions/', '.fac-node[aria-pressed="true"]'],
  ['contracts', '/contracts/', '.ct-step[aria-pressed="true"]'],
  ['store', '/store/', '.store-card'],
  ['classic', '/Classic-marathon/', '#terminal-body .doc-section'], ['about', '/about/', 'main'],
];
try {
  for (let i = 0; i < 100; i++) {
    if (startupError) throw startupError;
    const port = await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '');
    if (port) { cdp = `http://127.0.0.1:${port.split('\n')[0]}`; break; }
    await delay(100);
  }
  if (!cdp) throw new Error('Browser did not start.');
  for (const width of [320, 360, 390, 768, 844, 1100, 1440]) {
    for (const [name, route, selector] of routes.filter(([name]) => !process.env.CHECK_ROUTES || process.env.CHECK_ROUTES.split(',').includes(name))) {
      if (name === 'android-refresh' && width !== 390) continue;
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
      async function checkImageShare(selector) {
        if (width !== 390 && width !== 1440) return;
        const previous = await evaluate('location.href');
        const gunLabels = await evaluate(`(() => {
          document.querySelector('${selector}').click();
          return Array.from(document.querySelectorAll('.bs-gun .bs-row b'), el => el.textContent);
        })()`);
        if (selector === '[data-share-image]' && (gunLabels.length !== 2 || gunLabels.some(label => /\d+\s*(?:分|pts)/.test(label)))) {
          errors.push('Expected both weapon labels without rarity scores in shared image');
        }
        if (!await waitFor(`document.querySelector('.le-preview img')?.naturalWidth === 1080 &&
          document.querySelector('.le-actions:not([hidden]) a')?.download.endsWith('.png')`)) {
          errors.push(`Missing PNG preview or download for ${selector}`);
        }
        await evaluate(`document.querySelector('.le-heading button')?.click()`);
        if (previous !== await evaluate('location.href')) errors.push(`Sharing ${selector} changed the selection`);
      }
      try {
        await client.send('Page.enable');
        // Hidden headless tabs suspend animation frames during rapid route changes.
        await client.send('Page.bringToFront');
        await client.send('Emulation.setFocusEmulationEnabled', { enabled: true });
        await client.send('Runtime.enable');
        await client.send('Log.enable');
        await client.send('Network.enable');
        if (name === 'android-refresh') {
          await client.send('Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 16; wv) UESCArchive/1.1' });
        }
        await client.send('Network.setBlockedURLs', { urls: ['*googletagmanager.com*', '*google-analytics.com*'] });
        await client.send('Emulation.setDeviceMetricsOverride', { width, height: width === 1440 ? 1000 : width === 844 ? 390 : 844, deviceScaleFactor: 1, mobile: width < 1000 });
        await client.send('Emulation.setTouchEmulationEnabled', { enabled: width < 1000, maxTouchPoints: 5 });
        if (name === 'lore-static' || name === 'home-static') await client.send('Emulation.setScriptExecutionDisabled', { value: true });
        if (name === 'home') await client.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
        if (name === 'store-backpack' && width === 320) {
          // A cached pre-gallery catalog must still open the requested single item.
          await client.send('Page.addScriptToEvaluateOnNewDocument', { source: `{
            const originalFetch = window.fetch;
            window.fetch = async (input, ...args) => {
              const response = await originalFetch(input, ...args);
              if (!String(input).includes('/modules/store.json')) return response;
              const data = await response.json();
              data.spotlight = { background: 'Acid_Etched_Abyss_card', stickers: [] };
              return Response.json(data);
            };
          }` });
        }
        await client.send('Page.navigate', { url: base + route });
        const ready = await waitFor(`Boolean(document.querySelector(${JSON.stringify(selector)}))`);
        await evaluate('document.fonts.ready.then(() => true)');
        await delay(350);
        const layout = await evaluate(`({width:innerWidth,scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,body:document.body.scrollWidth,video:performance.getEntriesByType('resource').filter(r=>/\\.mp4(?:$|[?])/.test(r.name)).length,text:document.body.innerText.slice(0,180)})`);
        if (!ready) errors.push(`Did not render ${selector}`);
        if (ready && !name.endsWith('-static')) {
          const hints = await evaluate(`Array.from(document.querySelectorAll('link[as="fetch"],link[rel="modulepreload"]'), link => link.href)`);
          for (const url of hints) {
            const hits = requests.filter(request => request === url).length;
            if (hits !== 1) errors.push(`Expected one request for ${url}, got ${hits}`);
          }
        }
        if (name === 'android-refresh') {
          const historyLength = await evaluate('history.length');
          await client.send('Page.reload');
          const reloaded = await waitFor(`performance.getEntriesByType('navigation')[0]?.name.includes('_uesc_refresh=') &&
            document.readyState === 'complete' && location.search === '?source=app' && location.hash === '#guide' &&
            history.length === ${historyLength} && !document.querySelector('.app-download, #ios-guide, .installed-links:not([hidden])')`);
          if (!reloaded || requests.filter(url => url.includes('_uesc_refresh=')).length !== 1) {
            errors.push('Android legacy refresh did not fetch a fresh page once and restore the original URL');
          }
        }
        if (name === 'home' || name === 'home-static') {
          if (!await evaluate(`(() => {
            const links = [...document.querySelectorAll('.node-link')];
            const nav = [...document.querySelectorAll('.site-navigation a')].slice(1);
            const rows = new Map();
            for (const link of links) rows.set(link.offsetTop, (rows.get(link.offsetTop) || 0) + 1);
            const layout = innerWidth > 960 ? '5,4' : innerWidth > 700 ? '3,3,3' : '2,2,2,2,1';
            return links.length === 9 && links.length === nav.length &&
              [...rows.values()].join(',') === layout &&
              document.querySelectorAll('.home-news-item').length === 3 &&
              links.every((link, i) => link.pathname === nav[i].pathname &&
                link.clientHeight >= 100 &&
                link.querySelector('.node-copy').getBoundingClientRect().bottom <= link.getBoundingClientRect().bottom &&
                link.querySelector('.node-copy').scrollWidth <= link.clientWidth &&
                link.querySelector('.node-copy > span').innerText.trim() &&
                link.querySelector('.section-mark use')?.getBBox().width > 0);
          })()`)) errors.push('Home directory is incomplete, clipped or inconsistent with the header');
          if (await evaluate(`Boolean(document.querySelector('.app-download, #ios-guide, .installed-links:not([hidden])'))`)) {
            errors.push('Unexpected installation or cache controls on the public home page');
          }
          if (requests.some(url => url.includes('/site-search.json'))) errors.push('Search loaded before opening');
          if (name === 'home-static' && !await evaluate(`document.querySelector('.plate-controls').hidden &&
            document.querySelectorAll('.plate:not([hidden])').length === 1 && document.querySelector('.plate img').naturalWidth > 0`)) {
            errors.push('Home cover is unavailable without scripts');
          }
        }
        if (name === 'home') {
          if (!await evaluate(`(() => {
            const picker = document.querySelector('.plate-picker');
            const menu = document.querySelector('.plate-options');
            picker.click();
            const panel = menu.getBoundingClientRect();
            const cover = document.querySelector('.landing').getBoundingClientRect();
            const fits = panel.height > 0 && panel.top >= cover.top && panel.bottom <= cover.bottom &&
              panel.left >= 0 && panel.right <= innerWidth && menu.scrollWidth <= menu.clientWidth;
            picker.click();
            return fits && menu.hidden;
          })()`)) errors.push('Cover list is clipped or cannot be dismissed');
        }
        if (name === 'home' && (width === 390 || width === 1440)) {
          if (await evaluate("document.querySelector('.landing-plates [hidden] img[src]') !== null")) errors.push('Inactive features loaded on startup');
          const destinations = ['/marathon-lore/#marathon-lore/runner', '/map/perimeter/', '/news/articles/symbiosis-beginner-guide/',
            '/equipment/', '/contracts/', '/store/', '/factions/', '/Classic-marathon/'];
          const clock = "document.querySelector('.plate-meter').getAnimations()[0]";
          const toggle = "document.querySelector('.plate-playback')";
          const picker = "document.querySelector('.plate-picker')";
          const options = "document.querySelector('.plate-options')";
          const active = "document.querySelector('.plate:not([hidden]):not([inert])')";
          const checkSlide = async (i, state) => {
            if (!await waitFor(`(() => {
              const plate = ${active};
              return document.querySelectorAll('.plate:not([hidden])').length === 1 &&
                plate?.getAttribute('href') === '${destinations[i]}' && plate.querySelector('img').naturalWidth > 0 &&
                Number(document.querySelector('.plate-counter b').textContent) === ${i + 1} &&
                ${options}.hidden && ${picker}.getAttribute('aria-expanded') === 'false' &&
                ${options}.children[${i}].getAttribute('aria-selected') === 'true' && ${clock}.playState === '${state}';
            })()`)) errors.push(`Home feature ${i + 1} failed (${state})`);
          };
          if (!await evaluate(`${clock}.playState === 'running' && ${clock}.currentTime > 0`)) errors.push('Home slideshow did not start');
          await evaluate(`${picker}.click()`);
          if (!await evaluate(`${picker}.getAttribute('aria-expanded') === 'true' &&
            ${options}.children.length === ${destinations.length} && document.activeElement === ${options}.firstElementChild &&
            ${clock}.playState === 'paused'`)) errors.push('Opening the cover list did not focus the active cover and pause rotation');
          await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End' });
          if (!await evaluate(`document.activeElement === ${options}.lastElementChild`)) errors.push('Cover list keyboard navigation failed');
          await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
          if (!await evaluate(`document.activeElement === ${picker}`)) errors.push('Cover picker lost focus on Escape');
          await checkSlide(0, 'running');
          await evaluate(`${toggle}.click()`);
          if (!await evaluate(`${clock}.playState === 'paused' && ${toggle}.ariaLabel === '播放轮播'`)) errors.push('Cannot pause home slideshow');
          await evaluate("document.querySelector('.plate-prev').click()");
          await checkSlide(destinations.length - 1, 'paused');
          await evaluate("document.querySelector('.plate-next').click()");
          await checkSlide(0, 'paused');
          await evaluate(`${picker}.click(); ${options}.children[4].click()`);
          await checkSlide(4, 'paused');
          await evaluate(`${toggle}.click()`);
          await evaluate(`for (let i = 4; i < ${destinations.length}; i++) document.querySelector('.plate-next').click()`);
          await checkSlide(0, 'running');
          await evaluate("document.querySelector('.plate').focus()");
          if (!await evaluate(`${clock}.playState === 'paused'`)) errors.push('Focused feature kept rotating');
          await evaluate("document.querySelector('.plate').blur()");
          for (let step = 1; step <= destinations.length; step++) {
            // Complete each dwell without waiting six seconds per cover.
            await evaluate(`${clock}.finish()`);
            await checkSlide(step % destinations.length, 'running');
          }
          await evaluate(`document.querySelector('.home-original-quote summary').click()`);
          if (!await evaluate("document.querySelector('.home-original-quote').open")) errors.push('Quotation did not expand');
          await evaluate(`document.querySelector('.home-original-quote summary').click()`);
          if (width === 390) await evaluate("document.querySelector('.site-find').click()");
          else await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '/', code: 'Slash' });
          if (!await waitFor("document.activeElement.matches('.site-search input') && document.querySelector('.site-search p').textContent === '快速访问'")) {
            errors.push('Global search failed to open or load');
          } else {
            await client.send('Input.insertText', { text: 'M77' });
            if (!await waitFor(`document.querySelector('.site-results a[href="/equipment/#6F95AD10"]')?.textContent.includes('M77突击步枪')`)) errors.push('Missing equipment search result');
            if (!await evaluate(`document.querySelector('.site-results a[href="/equipment/#6F95AD10"] small')?.textContent.startsWith('装备图鉴 · ')`)) errors.push('Missing equipment search label');
            await evaluate(`(() => {
              const field = document.querySelector('.site-search input');
              field.value = '阵营合约 赛博艾克米';
              field.dispatchEvent(new Event('input'));
            })()`);
            if (!await evaluate(`document.querySelector('.site-results a[href^="/contracts/#"] small')?.textContent === '阵营合约 · 赛博艾克米'`)) errors.push('Missing contract search label');
            await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown' });
            if (!await evaluate("document.activeElement.matches('.site-results a')")) errors.push('Cannot focus search result');
            await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            if (!await waitFor("!document.querySelector('.site-search[open]')")) errors.push('Search did not close on Escape');
          }
        }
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
            const pageThumb = 'rgb(129, 118, 206)';
            const pageTrack = 'rgb(9, 8, 25)';
            const thumb = terminal ? 'rgb(73, 139, 85)' : pageThumb;
            const track = terminal ? 'rgb(12, 23, 15)' : pageTrack;
            if (matchMedia('(hover: hover) and (pointer: fine) and (forced-colors: none)').matches) {
              return getComputedStyle(root, '::-webkit-scrollbar-thumb').backgroundColor === pageThumb &&
                getComputedStyle(root, '::-webkit-scrollbar-track').backgroundColor === pageTrack &&
                getComputedStyle(inner, '::-webkit-scrollbar-thumb').backgroundColor === thumb &&
                getComputedStyle(inner, '::-webkit-scrollbar-track').backgroundColor === track;
            }
            return getComputedStyle(root).scrollbarColor === pageThumb + ' ' + pageTrack &&
              getComputedStyle(inner).scrollbarColor === thumb + ' ' + track;
          })()`);
          if (!themedScrollbars) errors.push('Page or inner scrollbar did not use the shared theme');
        }
        if (ready && name === 'lore-profile') {
          const contained = await evaluate(`(async () => {
            const art = document.querySelector('.profile-art');
            const images = [...art.querySelectorAll('img')];
            await Promise.all(images.map(image => image.decode()));
            return images.length === 2 && art.parentElement.clientHeight >= art.offsetHeight &&
              art.scrollWidth <= art.clientWidth && images[0].getBoundingClientRect().bottom <= images[1].getBoundingClientRect().top;
          })()`);
          if (!contained) errors.push('Archive portrait and banner do not fit their panel');
        }
        if (ready && name === 'store-backpack' && (width === 390 || width === 1440)) {
          const dyed = await evaluate(`(async () => {
            const large = document.querySelector('.store-detail-image img');
            const small = new Image();
            small.src = '/item-models/233D2C9E-small.webp';
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 128;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            for (const image of [large, small]) {
              await image.decode();
              ctx.clearRect(0, 0, 128, 128);
              ctx.drawImage(image, 0, 0, 128, 128);
              const pixels = ctx.getImageData(0, 0, 128, 128).data;
              // A neutral fallback or an opaque decal sheet hides the red mask and blue fabric.
              let red = 0, blue = 0;
              for (let i = 0; i < pixels.length; i += 4) {
                const [r, g, b, a] = pixels.subarray(i, i + 4);
                if (a < 200) continue;
                if (r > 125 && r > g*2 && r > b*2) red++;
                if (b > 85 && b > r+28 && b > g+15) blue++;
              }
              if (red < 400 || blue < 900) return false;
            }
            return true;
          })()`);
          if (!dyed) errors.push('Missing Yokai backpack materials');
        }
        if (ready && name === 'store-sticker') {
          const single = await evaluate(`(async () => {
            const image = document.querySelector('.store-detail-image img');
            await image.decode();
            return image.naturalWidth === 512 && image.naturalHeight === 256 &&
              document.querySelector('.shop-dialog[open] #detail-name')?.textContent === '无拘' &&
              !document.querySelector('.store-price,.store-acquisition-note');
          })()`);
          if (!single) errors.push('Expected an individual Unrestrained preview');
        }
        if (ready && ['lore-artwork', 'store-artwork', 'store-style'].includes(name)) {
          const fits = await evaluate(`(async () => {
            const frame = document.querySelector('.showroom, .store-detail-visual.has-art');
            const image = frame.querySelector('img');
            await image.decode();
            const box = frame.getBoundingClientRect();
            const art = image.getBoundingClientRect();
            return !frame.querySelector('button') && image.naturalWidth > 0 &&
              getComputedStyle(image).objectFit === 'contain' &&
              art.width > 0 && art.height > 0 && art.left >= box.left - 1 &&
              art.right <= box.right + 1 && art.bottom <= box.bottom + 1;
          })()`);
          if (!fits) errors.push('Expected a complete model preview without image controls');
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
        if (ready && name === 'lore' && [390, 1440].includes(width)) {
          await evaluate(`document.querySelector('.site-find').click()`);
          await client.send('Input.insertText', { text: '夜间巡逻笔记' });
          const result = '.site-results a[href$="/__variant_a/B_Anomaly_log4"]';
          if (!await waitFor(`document.querySelector('${result}')?.textContent.includes('4/4')`)) {
            errors.push('Missing individual log in search');
          } else {
            await evaluate(`document.querySelector('${result}').click()`);
            if (!await waitFor(`document.querySelector('.detail-rail-list .is-active')?.dataset.logId === 'B_Anomaly_log4'`)) {
              errors.push('Log search opened a different document');
            } else {
              await evaluate(`document.querySelector('.detail-copy').scrollTop = 500; document.querySelector('.lore-share').click()`);
              if (!await waitFor(`document.querySelector('.le-preview img')?.naturalHeight > 1200 &&
                document.querySelector('.le-actions a')?.download === '夜间巡逻笔记.png'`)) errors.push('Full log PNG not generated');
              await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
              if (!await waitFor(`!document.querySelector('.lore-export, .lore-sheet') &&
                document.querySelector('.detail-stage-head h2')?.textContent === '夜间巡逻笔记'`)) errors.push('Closing share lost the active log');
            }
          }
        }
        if (ready && name === 'beginner-guide') {
          const issue = await evaluate(`(async () => {
            const el = selector => document.querySelector(selector);
            const visible = () => el('[data-lang-panel]:not([hidden])');
            const original = visible();
            if (original.dataset.langPanel !== 'zh' || original.querySelectorAll('.rg-view').length !== 6 ||
                original.querySelectorAll('.rg-shells a').length !== 9) return 'Incomplete illustrated guide';
            if (!original.querySelector('.rg-view').href.includes('/map/perimeter/?site=ct-1995-'))
              return 'Missing relay terminal map link';
            const box = original.querySelector('[data-run="0"]');
            box.click();
            el('.rg-tools [data-lang=en]').click();
            const translated = visible();
            const matches = translated.dataset.langPanel === 'en' && translated.querySelector('[data-run="0"]').checked === box.checked;
            const fits = document.documentElement.scrollWidth <= innerWidth + 1;
            el('.rg-tools [data-lang=zh]').click();
            box.click();
            if (!matches || !fits || visible() !== original) return 'Guide translation or checklist failed';
            await Promise.all([...original.querySelectorAll('img')].map(img => { img.loading = 'eager'; return img.decode(); }));
            return '';
          })()`);
          if (issue) errors.push(issue);
        }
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
        if (ready && name === 'store') {
          const columns = await evaluate(`getComputedStyle(document.querySelector('.store-grid')).gridTemplateColumns.trim().split(/\\s+/).length`);
          const expected = width >= 1500 ? 5 : width > 1000 ? 4 : width > 740 ? 3 : 2;
          if (columns !== expected) errors.push(`Store grid has ${columns} columns; expected ${expected}`);
          const filtered = await evaluate(`(() => {
            const el = selector => document.querySelector(selector);
            const cards = () => [...document.querySelectorAll('.shop-product:not([hidden]) .store-card')];
            const type = q => { const input = el('.shop-search input'); input.value = q; input.dispatchEvent(new Event('input')); };
            const select = (cls, value) => {
              const control = el(cls + ' select');
              control.scrollIntoView({ block: 'nearest', behavior: 'instant' });
              control.click();
              const menu = el('.choice-popup');
              if (!menu || menu.children.length !== control.options.length ||
                  menu.children[control.selectedIndex]?.getAttribute('aria-selected') !== 'true')
                throw Error('Stale or missing options for ' + cls);
              const rect = menu.getBoundingClientRect();
              if (rect.top < 0 || rect.left < 0 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1)
                throw Error('Clipped list for ' + cls);
              menu.children[[...control.options].findIndex(o => o.value === value)].click();
              if (control.value !== value || menu.isConnected) throw Error('Selection failed for ' + cls);
            };
            if (cards().length !== 652 || /组合包|售价|参考价/.test(document.body.innerText)) return 'Unexpected shop content';
            const hero = () => el('.shop-feature').dataset.storeId;
            const first = hero();
            el('[data-slide="1"]').click();
            if (hero() === first) return 'Shop poster did not advance';
            el('[data-slide="-1"]').click();
            if (hero() !== first) return 'Shop poster did not return';
            el('[data-shop-group="shell"]').click();
            select('.shop-model', '暴徒');
            if (cards().length !== 20) return 'Expanded shell styles missing';
            select('.shop-origin', '商店');
            if (cards().length !== 6) return 'Model filter failed';
            select('.shop-quality', '尊享');
            if (!cards().length || cards().some(card => card.parentElement.dataset.rarity !== '尊享')) return 'Rarity filter failed';
            select('.shop-quality', '');
            el('[data-shop-group="sticker"]').click();
            if (cards().length !== 29 || cards().some(c => c.parentElement.dataset.group !== 'sticker')) return 'Sticker filter failed';
            select('.shop-origin', '');
            if (cards().length !== 109) return 'Expanded sticker sources missing';
            type('软柿子');
            if (cards().length !== 1) return 'Sticker search failed';
            cards()[0].parentElement.querySelector('.shop-save').click();
            type('');
            el('.shop-saved').click();
            if (cards().length !== 1 || !cards()[0].textContent.includes('软柿子')) return 'Favorites filter failed';
            cards()[0].parentElement.querySelector('.shop-save').click();
            if (cards().length || el('.shop-empty').hidden) return 'Empty favorites failed';
            el('.shop-saved').click();
            type('ZZ_NO_MATCH');
            if (cards().length || el('.shop-empty').hidden) return 'Store empty state failed';
            el('.shop-empty button').click();
            el('[data-shop-group="background"]').click();
            type('酸蚀深渊');
            if (cards().length !== 1 || !cards()[0].querySelector('img[src$="-wide.webp"]')) return 'Banner search failed';
            cards()[0].click();
            return '';
          })()`);
          if (filtered) errors.push(filtered);
          else if (!await waitFor(`Boolean(document.querySelector('dialog[open] .store-detail-banner img') && document.querySelector('.store-detail-image img'))`)) {
            errors.push('Missing profile compositions');
          } else {
            await evaluate(`document.querySelector('.shop-return').click()`);
            if (!await waitFor(`!document.querySelector('dialog[open]') && document.querySelector('.shop-search input')?.value === '酸蚀深渊' && document.querySelectorAll('.shop-product:not([hidden])').length === 1`)) errors.push('Store filters lost on return');
            await evaluate(`{ const input = document.querySelector('.shop-search input'); input.value = ''; input.dispatchEvent(new Event('input')); document.querySelector('[data-shop-group="all"]').click(); window.scrollTo(0,0); }`);
          }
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
          if (name === 'factions') await evaluate('Promise.all(document.querySelector(".fac-grid").getAnimations({subtree:true}).map(a=>a.finished))');
          await evaluate(`Promise.race([Promise.all([...document.images].filter(image=>{const r=image.getBoundingClientRect();return r.top<innerHeight&&r.bottom>0}).map(image=>image.decode().catch(()=>{}))),new Promise(resolve=>setTimeout(resolve,4000))])`);
          const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
          await fs.writeFile(path.join(output, `${name}-${width}.png`), Buffer.from(shot.data, 'base64'));
        }
        // Exercise primary navigation and detail rendering on a phone and desktop.
        if (ready && (width === 390 || width === 1440)) {
          if (name === 'lore-recording') {
            if (!await evaluate(`Boolean(document.querySelector('[data-audio-track]') && document.querySelector('audio source')?.src.includes('vacuum_tree_log1.opus'))`)) errors.push('Recording audio control is missing');
            await evaluate(`document.querySelector('[data-voice=en]').click()`);
            const englishVoice = `document.querySelector('[data-voice=en]')?.ariaPressed === 'true' &&
              document.querySelector('audio source')?.getAttribute('src')?.startsWith('/marathon-lore/assets/audio/en/80BAAC2C.opus?v=')`;
            if (!await evaluate(`(${englishVoice}) && document.querySelector('audio').paused && !location.pathname.startsWith('/en/')`)) errors.push('Voice change disturbed playback or site language');
            await evaluate(`document.querySelector('[data-log-id="vacuum_tree_log2"]').click()`);
            if (!await waitFor(`document.querySelector('.detail-copy')?.getAttribute('aria-label')==='盆栽照料手册' && document.querySelector('.detail-copy').scrollTop===0 && !document.querySelector('audio')`)) errors.push('Recording switch failed to reset text and audio');
            await evaluate(`document.querySelector('[data-log-id="vacuum_tree_log1"]').click()`);
            if (!await waitFor(englishVoice)) errors.push('Lost Codex voice preference');
            await evaluate(`document.querySelector('[data-voice=zh]').click()`);
            if (!await waitFor(`Boolean(document.querySelector('audio source')?.src.includes('vacuum_tree_log1.opus'))`)) errors.push('Recording audio did not return after switching');
            if (width === 390 || width === 1440) {
              await client.send('Runtime.evaluate', { userGesture: true, expression: `
                document.querySelector('audio').muted = true;
                document.querySelector('.voice-play').click();
              ` });
              if (!await waitFor(`document.querySelector('[data-voice-cue][aria-current]')`)) errors.push('No playing dialogue');
              await evaluate(`(() => {
                const cue = [...document.querySelectorAll('[data-voice-cue]')].findLast(span => {
                  const [a,b,c,d] = span.dataset.voiceCue.split(',').map(Number);
                  return b-a > 2500 && d-c > 2500;
                });
                cue.id = 'test-cue';
                document.querySelector('audio').currentTime = Number(cue.dataset.voiceCue.split(',')[0])/1000 + .2;
              })()`);
              if (!await waitFor(`document.querySelector('#test-cue[aria-current]')?.getBoundingClientRect().bottom < innerHeight`)) errors.push('Dialogue did not scroll into view');
              await evaluate(`document.querySelector('audio').pause(); document.querySelector('[data-voice=en]').click()`);
              if (!await waitFor(`document.querySelector('audio').currentTime > 10 && document.querySelector('#test-cue[aria-current]')`)) errors.push('Lost the current line when changing voices');
              await delay(350);
              await evaluate(`(innerWidth > 1000 ? document.querySelector('.detail-copy') : window).scrollBy(0,-160)`);
              if (!await waitFor(`document.querySelector('.voice-follow')?.ariaPressed === 'false'`)) errors.push('Manual scroll did not suspend following');
              await evaluate(`document.querySelector('.voice-follow').click()`);
              if (!await waitFor(`document.querySelector('.voice-follow')?.ariaPressed === 'true'`)) errors.push('Could not resume following');
              await evaluate(`document.querySelector('[data-voice=zh]').click()`);
            }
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
            if (requests.some(url => url.includes('/search-text.json'))) errors.push('Codex body index loaded before a search');
            await evaluate(`{ const input = document.querySelector('.tag-search-input'); input.value = '阿拉克尼'; input.form.requestSubmit(); }`);
            const match = `document.querySelector('.tag-item.is-active')?.dataset.tag === '' && document.querySelector('.tag-item:nth-child(2)')?.dataset.tag === '阿拉克尼' && document.querySelector('.tag-search-input')?.value === '阿拉克尼' && location.hash.includes('?q=')`;
            if (!await waitFor(match)) errors.push('Tag search failed to prioritize exact matches');
            await evaluate(`document.querySelector('.tag-result').click()`);
            if (!await waitFor(`Boolean(document.querySelector('.detail-copy'))`)) errors.push('Tag result deep link failed');
            await evaluate(`document.querySelector('[data-action="back"]').click()`);
            if (!await waitFor(match)) errors.push('Tag search not restored on return from detail');
            await evaluate(`location.hash = '#/marathon-lore/tags/' + encodeURIComponent('纽卡洛里')`);
            if (!await waitFor(`document.querySelector('.tag-item.is-active')?.dataset.tag === '纽卡洛里' && document.querySelector('.tag-search-input')?.value === '' && document.querySelectorAll('.tag-result').length > 1`)) errors.push('Tag deep link retained stale search');
            await evaluate(`{ const input = document.querySelector('.tag-search-input'); input.value = '送往群星深处'; input.form.requestSubmit(); }`);
            if (!await waitFor(`document.querySelector('.tag-result[data-log-id="On_AI_log3"] .codex-excerpt mark')?.textContent === '送往群星深处'`)) errors.push('Codex text search missed the passage or highlighted the wrong text');
          }
          if (name === 'store') {
            await evaluate(`document.querySelector('.store-card').click()`);
            if (!await waitFor(`document.querySelector('dialog[open] .store-markdown')?.childElementCount > 0`)) errors.push('Store detail navigation failed');
            const detail = await evaluate('({scroll:document.documentElement.scrollWidth,body:document.body.scrollWidth})');
            if (detail.scroll > width + 1 || detail.body > width + 1) errors.push('Store detail overflow');
            const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
            await fs.writeFile(path.join(output, `${name}-detail-${width}.png`), Buffer.from(shot.data, 'base64'));
            await evaluate('history.back()');
            if (!await waitFor(`!document.querySelector('dialog[open]')`)) {
              errors.push('Browser back did not reopen the store');
            } else {
              const top = await evaluate(`(() => {
                document.querySelector('[data-shop-group="sticker"]').click();
                const card = document.querySelector('.store-card[data-store-id="cosmetic_6F114FD0"]');
                card.scrollIntoView({block:'center'});
                const y = scrollY;
                card.click();
                return y;
              })()`);
              if (!await waitFor(`Boolean(document.querySelector('dialog[open] .store-detail-visual[data-group="sticker"]'))`)) errors.push('Sticker detail failed');
              await evaluate(`document.querySelector('.shop-zoom').click()`);
              if (!await evaluate(`!!document.querySelector('.shop-dialog.is-zoomed')`)) errors.push('Full-size preview failed');
              await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 });
              if (!await waitFor(`!!document.querySelector('dialog[open]:not(.is-zoomed)')`)) errors.push('Escape did not exit full-size preview');
              await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', windowsVirtualKeyCode: 39 });
              if (!await waitFor(`location.hash.startsWith('#catalog/') && !location.hash.includes('6F114FD0') && !!document.querySelector('dialog[open] .store-detail-visual[data-group="sticker"]')`)) errors.push('Navigation did not stay in filtered results');
              await evaluate('history.back()');
              if (!await waitFor(`!document.querySelector('dialog[open]') && document.querySelector('[data-shop-group="sticker"]')?.getAttribute('aria-pressed') === 'true' && Math.abs(scrollY - ${top}) < 2`)) errors.push('Store position lost on browser back');
            }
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
        if (ready && name === 'intros') {
          const player = await evaluate(`(() => {
            const el = selector => document.querySelector(selector);
            const count = selector => document.querySelectorAll(selector).length;
            if (count('.tx-line') !== 59 || el('.tx-line[aria-current]').dataset.clip !== '80BACAB4')
              return 'Missing run intro or wrong selected clip';
              el('.intro-voice [data-voice=en]').click();
              if (el('.tx-console audio').lang !== 'en' || !el('.tx-save').title.includes('英文') ||
                  el('.tx-bilingual').checked || el('.tx-line[aria-current]').dataset.clip !== '80BACAB4')
                return 'Switching run intro voices changed subtitles, selection or download language';
              el('.intro-voice [data-voice=zh]').click();
            if (el('audio').currentSrc || performance.getEntriesByType('resource').some(r => r.name.includes('.m4a')))
              return 'Audio loaded before playback';
            el('.tx-bilingual').click();
            const category = el('.tx-tools select');
            category.value = 'all';
            category.dispatchEvent(new Event('change'));
            if (count('.tx-line') !== 303) return 'Missing intro recordings';
            category.value = 'override';
            category.dispatchEvent(new Event('change'));
            if (count('.tx-signal') !== 8 || !el('.tx-alt').offsetWidth) return 'Missing alternate lines or translation';
            const query = el('.tx-tools input[type=search]');
            query.value = 'candles';
            query.dispatchEvent(new Event('input'));
            if (count('.tx-line') !== 5 || !el('.tx-line').innerText.includes('异常信号覆盖'))
              return 'Voice search lost signal context';
            query.value = 'no such transmission';
            query.dispatchEvent(new Event('input'));
            if (count('.tx-line') || !el('.tx-toggle').disabled) return 'Empty result can still play';
          })()`);
          if (player) errors.push(player);
          if (!player && width === 390) {
            await client.send('Runtime.evaluate', { userGesture: true, expression: `(() => {
              const query = document.querySelector('.tx-tools input[type=search]');
              query.value = '';
              query.dispatchEvent(new Event('input'));
              document.querySelector('.tx-console audio').muted = true;
              document.querySelector('.tx-toggle').click();
            })()` });
            for (const lang of ['zh', 'en']) {
              if (lang === 'en') await evaluate(`document.querySelector('.intro-voice [data-voice=en]').click()`);
              if (!await waitFor(`(() => {
                const audio = document.querySelector('.tx-console audio');
                return audio.lang === '${lang}' && !audio.paused && audio.currentTime > 0 &&
                  audio.currentSrc.includes('.m4a?v=') && audio.currentSrc.includes('/intro/en/') === ${lang === 'en'};
              })()`)) errors.push('Run intro playback failed: ' + lang);
            }
            await evaluate(`document.querySelector('.tx-console audio').pause();
              document.querySelector('.intro-voice [data-voice=zh]').click()`);
          }
        }
        if (ready && name === 'atlas') {
          const overview = await evaluate(`(async () => {
            const el = selector => document.querySelector(selector);
            const count = selector => document.querySelectorAll(selector).length;
            const tick = () => new Promise(resolve => setTimeout(() => requestAnimationFrame(resolve), 65));
            if (el('.site-navigation [aria-current="page"]').pathname !== '/map/') return 'Missing active map navigation';
            if (count('.zone-tabs a') !== 6 || !count('.pin.named:not([hidden])')) return 'Missing map selector or labels';
            if (!el('.structure .model-tools')?.offsetWidth || !el('[data-model=outside][aria-pressed=true]') ||
                el('.floor-controls').offsetWidth || el('.model-tools').scrollWidth > el('.model-tools').clientWidth + 1)
              return 'Default building view is unavailable or obstructed';
            for (let i=0; i<180 && !el('.scene-loading').hidden; i++)
              await new Promise(done=>setTimeout(done,65));
            await tick();
            const files=performance.getEntriesByType('resource').map(r=>r.name);
            if (files.some(name => name.includes('/views/') || name.includes('/atlas/intro')))
              return 'Point images or dialogue downloaded before selection';
            el('.intro-toggle').click();
            try {
              for (let i=0; i<100 && !el('.intro-list article'); i++) await tick();
              const group = el('.intro-tools select');
              if (group.value !== 'perimeter' || count('.intro-list article') !== 55)
                return 'Missing current map voice lines for ' + group.value + ' / ' + el('.intro-count').textContent;
              group.value = 'override';
              group.dispatchEvent(new Event('change'));
              if (count('.intro-list section button') !== 8) return 'Missing alternate voices';
              el('.intro-browser [data-voice=en]').click();
              if (el('.intro-browser [data-voice=en]').ariaPressed !== 'true' || count('.intro-list section button') !== 8)
                return 'Voice switch lost the signal overrides';
              el('.intro-browser [data-voice=zh]').click();
              const library = el('.intro-browser footer a');
              if (library?.pathname !== '/map/intros/' || library.search !== '?group=override') return 'Lost audio library filter';
            } finally {
              el('.intro-browser').close();
            }
            if (!el('.model-texture[aria-pressed=true]') || el('.map-plane canvas').hidden ||
              !files.some(name=>name.includes('.paint.webp')) || !files.some(name=>name.includes('.land.webp')))
              return 'Default 3D overview is missing game materials';
            if (innerWidth<=1000) el('.open-list').click();
            const search=el('#model-query');
            if (!search.offsetWidth || !el('[data-layer-key=hazard][aria-pressed=false]')) return 'Initial filter state';
            el('#pin-none').click();
            el('[data-layer-key=DCON]').click();
            if (count('.model-sites .point-node')!==4 || count('.pin')!==4) return 'Independent facility filters';
            search.value='TAD';
            search.dispatchEvent(new Event('input'));
            if (count('.model-sites .point-node')!==15) return 'TAD search failed';
            el('.model-sites .point-node').click();
            await tick();
            if (el('.point-card').hidden || !el('.point-card h2').textContent.includes('目标锁定装置') ||
                !location.search.includes('site=')) return 'Incorrect 3D details or share URL';
            const preview = el('.site-preview img');
            await preview.decode();
            if (preview.naturalWidth !== 912 || !preview.src.includes(new URLSearchParams(location.search).get('site')))
              return 'Wrong location preview';
            el('.site-preview').click();
            if (el('.site-viewer[open] img')?.src !== preview.src) return 'Wrong enlarged location';
            el('.site-viewer').close();
            el('#pin-found').click();
            if(!el('.model-sites .visited[aria-current]')) return 'Unable to record explored points';
            el('#pin-hide-found').click();
            if(count('.model-sites .point-node')!==14) return 'Could not hide explored point';
            el('#pin-hide-found').click();
            el('.model-sites .visited').click();
            el('#pin-found').click();
            el('#pin-near').click();
            if (el('.pin-group').hidden || !el('.pin-group-items button small')?.textContent.includes(' m'))
              return 'Missing distance and height for nearby points';
            el('.pin-group-items button').click();
            if (el('.point-card').hidden || !el('.pin[aria-current]')) return 'Missing nearby position';
            el('.point-cut').click();
            if (!el('[data-look=top][aria-pressed=true]') || !location.search.includes('at=point'))
              return 'Cannot reveal the selected location under the roof';
            el('#model-back').click();
            el('#pin-all').click();
            await tick();
            const cluster=el('.pin[data-count]:not([hidden])');
            if(!cluster) return 'Missing map clusters';
            cluster.click();
            if (el('.pin-group').hidden || count('.pin-group-items button')!==+cluster.dataset.count)
              return 'Unable to inspect stacked points';
            const oldWidth=el('.map-scale span').style.width;
            const oldScaleLabel=el('.map-scale').textContent;
            el('#pin-expand').click();
            await tick();
            if (!el('.pin-group').hidden || (oldWidth===el('.map-scale span').style.width &&
                oldScaleLabel===el('.map-scale').textContent)) return 'Cluster did not zoom in';
            el('#model-reset').click();
            el('#pin-main').click();
            return '';
          })()`);
          if (overview) errors.push(overview);
          const issue = await evaluate(`(async () => {
            const el = selector => document.querySelector(selector);
            const count = selector => document.querySelectorAll(selector).length;
            const tick = () => new Promise(resolve => setTimeout(() => requestAnimationFrame(resolve), 65));
            el('#experience').click();
            await tick();
            if (!el('#walkable[aria-pressed=true]') || !el('.floor-controls').offsetWidth)
              return 'Could not switch to the walkable guide';
            if (innerWidth <= 1000) {
              if (!el('.open-list').offsetWidth) return 'Missing mobile index';
              el('.open-list').click();
            }
            const field = el('#poi-query');
            if (!field.offsetWidth) return 'Hidden map search';
            field.value = '储水库仓库';
            field.dispatchEvent(new Event('input'));
            if (count('.poi-results button') !== 1) return 'Search across map layers failed';
            el('.poi-results button').click();
            await tick();
            if (el('.point-card').hidden || !location.search.includes('point=') || !el('.pin[aria-current]')) return 'Point selection failed';
            if (innerWidth <= 1000 && el('.atlas-index').offsetWidth) return 'Index covered the point card';
            el('.close-card').click();
            if (location.search.includes('point=')) return 'Stale point link';
            field.value = '';
            field.dispatchEvent(new Event('input'));
            const exits = el('.poi-kinds [data-type=exit]');
            exits.click();
            if (exits.getAttribute('aria-pressed') !== 'true') return 'Extraction filter did not toggle';
            el('#view-top').click();
            el('#scene-mode').click();
            for (let i=0; i<120 && !el('#scene-mode[aria-pressed=true]'); i++)
              await new Promise(done => setTimeout(done,50));
            if (!el('#scene-mode[aria-pressed=true]') || !el('.map-height').offsetWidth) return 'Failed to load scene on demand';
            el('[data-action=rotate]').click();
            el('#ceiling').value = '-10';
            el('#ceiling').dispatchEvent(new Event('input'));
            await tick();
            if (!el('#view-top[aria-pressed=true]') || !el('#scene-mode[aria-pressed=true]') ||
              !el('.map-height output').textContent.includes('-10')) return 'Floor cut or view toggle failed';
            el('[data-action=reset]').click();
            await tick();
            if (el('.map-height output').textContent !== '全部' || el('#walkable[aria-pressed=true]')) return 'View reset failed';
            const totals = el('#result-total').textContent;
            el('#pin-toggle').click();
            if (el('.map-pins').offsetWidth || el('#result-total').textContent !== totals) return 'Marker visibility changed the filters';
            const plane = el('.map-plane');
            const rect = plane.getBoundingClientRect();
            const scale = () => el('.map-scale span').style.width;
            const before = scale();
            plane.dispatchEvent(new MouseEvent('dblclick', {
              clientX: rect.x + rect.width * .5, clientY: rect.y + rect.height * .5, bubbles: true,
            }));
            await tick();
            if (before === scale()) return 'Cannot pick a surface to orbit';
            el('#view-fly').click();
            await tick();
            if (!el('#view-fly[aria-pressed=true]') || el('.map-scale').offsetWidth ||
                document.activeElement !== plane) return 'Free flight was not activated';
            if (innerWidth <= 1000 && !el('.fly-stick').offsetWidth) return 'Missing mobile flight controls';
            el('#pin-toggle').click();
            el('[data-action=reset]').click();
            await tick();
            if (!el('#view-3d[aria-pressed=true]') || !el('.map-pins').offsetWidth || el('.fly-stick').offsetWidth)
              return 'Could not leave flight mode';
            el('#walkable').click();
            await tick();
            exits.click();
            const oldScale = scale();
            const pin = el('.pin[title^="单独查看"]:not([hidden])');
            if (!pin) return 'No visible landmark marker';
            pin.click();
            await tick();
            const area = () => new URL(location.href).searchParams.get('area');
            if (el('.region-bar').hidden || area() !== pin.dataset.id || !el('.region-name').offsetWidth)
              return 'Landmark did not open from a map marker';
            const floor = () => el('.floor-current').textContent;
            const original = floor();
            if (!original.includes(' m') || el('.result-heading h3').textContent !== '区域内点位')
              return 'Missing local navigation level';
            el(el('.floor-up').disabled ? '.floor-down' : '.floor-up').click();
            await tick();
            if (original===floor()) return 'Could not change navigation level';
            el('.floor-all').click();
            if (!el('.floor-all[aria-pressed=true]')) return 'Could not restore all levels';
            el('.region-next').click();
            await tick();
            if (!area() || area() === pin.dataset.id) return 'Cannot switch landmarks';
            plane.dispatchEvent(new KeyboardEvent('keydown', {key:'[',bubbles:true}));
            el('.region-info').click();
            await tick();
            if (area() !== pin.dataset.id || el('.point-card').hidden || !location.search.includes('point='))
              return 'Regional details or link lost';
            plane.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape',bubbles:true}));
            if (area() !== pin.dataset.id || !el('.point-card').hidden || location.search.includes('point='))
              return 'Escape should dismiss details without leaving the region';
            el('#scene-mode').click();
            el('#material-toggle').click();
            await tick();
            if (!el('#material-toggle[aria-pressed=false]')) return 'Could not turn off materials';
            el('#material-toggle').click();
            el('.region-exit').click();
            await tick();
            if (!el('.region-bar').hidden || area() || new URL(location.href).searchParams.has('point') ||
                scale() !== oldScale || !el('.point-card').hidden)
              return 'Full map did not restore the previous view';
            if (el('.map-plane canvas').getContext('webgl2')?.getError()) return 'WebGL error drawing map';
            return '';
          })()`);
          if (issue) errors.push(issue);
          const routing = await evaluate(`(async () => {
            const el = s => document.querySelector(s);
            const tick = () => new Promise(resolve => setTimeout(() => requestAnimationFrame(resolve), 65));
            const pick = (key, id) => {
              const input = el('#route-' + key);
              input.value = id;
              input.dispatchEvent(new Event('change'));
            };
            const read = () => new URL(location.href).searchParams.get('route');
            el('#routes-toggle').click();
            for (let i=0; i<70 && el('#route-from').disabled; i++) await tick();
            await tick();
            if (!el('.routing .route-panel')?.offsetWidth || !el('.trace').getAttribute('d') ||
              !el('.route-label.endpoint') || el('.map-pins').offsetWidth) return 'Route view failed to open';
            if (el('.route-panel').scrollWidth > el('.route-panel').clientWidth + 1)
              return 'Route planner overflows the page';
            if (el('#route-display').offsetWidth) {
              el('#route-display').click();
              if (!el('.route-options').offsetWidth) return 'Missing mobile route display settings';
              el('#route-display').click();
            }
            if (el('#route-expand').offsetWidth) {
              el('#route-expand').click();
              if (!el('.route-note').offsetWidth) return 'Cannot expand route details';
              el('#route-expand').click();
            }
            const spin = el('#route-rotate');
            spin.click();
            el('.map-plane').dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', bubbles: true }));
            if (spin.checked) return 'Keyboard rotation should stop automatic rotation';
            pick('to', 6);
            await tick();
            if (read()!=='0-6' || !el('.trace-gap').getAttribute('d') || !el('#route-gap').offsetWidth ||
              document.querySelectorAll('.rupture').length!==2) return 'Missing surface discontinuity';
            const trace = () => el('.trace').getAttribute('d');
            const before = trace();
            el('#route-gap').click();
            await tick();
            if (trace()===before) return 'Did not focus on the route break';
            el('#route-swap').click();
            if (read()!=='6-0') return 'Route direction was not reversed';
            pick('from', 2);
            el('#route-section').click();
            el('[data-layer=nav]').click();
            el('.route-palette button').click();
            await tick();
            if (read()!=='2-0' || el('.trace-gap').getAttribute('d') || el('#route-gap').offsetWidth ||
                !el('#route-section[aria-pressed=true]')) return 'Connected segments did not replace break';
            el('#route-overview').click();
            await tick();
            el('.route-label:not(.endpoint):not([hidden])').click();
            if (read()==='2-0') return 'Map labels cannot set a route endpoint';
            el('#routes-toggle').click();
            await tick();
            if (read() || el('.routing') || !el('.map-pins').offsetWidth || !el('.floor-controls').offsetWidth)
              return 'Could not return from routes to landmark map';
            if (el('.map-plane canvas').getContext('webgl2')?.getError()) return 'WebGL error drawing routes';
            return '';
          })()`);
          if (routing) errors.push(routing);
          const buildings = await evaluate(`(async () => {
            const el = s => document.querySelector(s);
            const tick = () => new Promise(done=>setTimeout(()=>requestAnimationFrame(done),75));
            el('#experience').click();
            await tick();
            if (innerWidth<=1000) el('.open-list').click();
            if (!el('.model-index').offsetWidth) return 'Missing building index';
            el('.model-sites button:nth-child(2)').click();
            await tick();
            const site = new URL(location.href).searchParams.get('site');
            if (!site || el('.model-local').hidden || el('#model-locator').hidden || !el('.map-pins').offsetWidth ||
                !el('#model-crop[aria-pressed=false]')) return 'Landmark should retain its surroundings';
            el('#model-crop').click();
            if (!location.search.includes('crop=1')) return 'Could not isolate the first landmark';
            el('#model-crop').click();
            const size = el('.model-local span').textContent;
            el('#model-more').click();
            if (el('.model-local span').textContent===size) return 'Cannot resize building footprint';
            el('[data-model=cut]').click();
            for (const axis of ['x','y','z']) {
              const input = el('#model-axis');
              input.value=axis;
              input.dispatchEvent(new Event('change'));
              const slice=el('#model-slice');
              slice.value=(Number(slice.min)+Number(slice.max))/2;
              slice.dispatchEvent(new Event('input'));
              if (!slice.offsetWidth || !slice.getAttribute('aria-valuetext')) return 'Missing cut slider';
              await tick();
            }
            el('#model-flip').click();
            if (!el('#model-flip[aria-pressed=true]')) return 'Reverse cut failed';
            el('[data-model=split]').click();
            await tick();
            if (!el('.model-expanded') || !el('.model-labels button') ||
                document.querySelectorAll('.model-bands button').length!==4) return 'Missing separated decks';
            el('.model-bands button:nth-child(2)').click();
            el('[data-look=top]').click();
            await tick();
            if (el('.model-expanded') || !el('[data-look=top][aria-pressed=true]') ||
                !el('.model-bands button:nth-child(2)[aria-pressed=true]')) return 'Could not inspect a single deck';
            const reading = () => el('.model-heights strong').textContent;
            const startHeight = reading();
            el('#model-above').click();
            await tick();
            if (!startHeight || reading()===startHeight) return 'No adjacent walkable height';
            el('#model-below').click();
            if (startHeight!==reading()) return 'Did not restore the same horizontal slice';
            el('[data-model=outside]').click();
            const compass = () => new DOMMatrix(getComputedStyle(el('.map-compass svg')).transform);
            el('[data-look=top]').click();
            el('[data-action=rotate]').click();
            await tick();
            if (Math.abs(compass().b - 0.5) > 1e-5 || compass().a < 0)
              return 'Rotate should turn the overhead map 30 degrees clockwise';
            el('[data-look=side]').click();
            el('[data-action=rotate]').click();
            await tick();
            // Viewed edge-on, north projects almost horizontally after a 30° yaw.
            if (compass().b < 0.95) return 'Rotate should turn the side view around world Z, not roll the screen';
            el('#model-back').click();
            el('#model-reset').click();
            await tick();
            if (!el('.model-local').hidden || !el('.pin.named:not([hidden])') || location.search)
              return 'Did not return to building overview';
            const turnKey = async key => {
              const code = 'Key' + key.toUpperCase();
              el('.map-plane').dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true }));
              await tick();
              return new DOMMatrix(getComputedStyle(el('.map-compass svg')).transform);
            };
            el('[data-look=top]').click();
            if (Math.abs((await turnKey('q')).b - Math.sin(Math.PI / 12)) > 1e-5)
              return 'Q should turn the near side left by 15 degrees';
            if (Math.abs((await turnKey('e')).a - 1) > 1e-5) return 'E should undo Q';
            el('[data-look=side]').click();
            // Near edge-on, yaw projects north almost horizontally. Screen roll would only tilt it 15 degrees.
            if ((await turnKey('e')).b > -0.95) return 'E should turn the near side right around world Z';
            if (Math.abs((await turnKey('q')).a - 1) > 1e-5) return 'Q should undo E in side view';
            if (el('.map-plane canvas').getContext('webgl2')?.getError()) return 'WebGL error drawing buildings';
            return '';
          })()`);
          if (buildings) errors.push(buildings);
        }
        if (ready && name === 'contracts') {
          if (requests.some(url => url.includes('/contracts/views/'))) errors.push('Eager contract close-up');
          if (new Set(requests.filter(url => url.includes('/contracts/story-art/'))).size > 1) errors.push('Eager contract banners');
          if (requests.some(url => /\/contracts\/comms\/.*\.(mp4|m4a)/.test(url))) errors.push('Eager contract media');
          const issue = await evaluate(`(async () => {
            const el = selector => document.querySelector(selector);
            const click = selector => el(selector).click();
            if (el('.site-navigation [aria-current="page"]').pathname !== '/contracts/') return 'Missing active contracts link';
            if (document.querySelectorAll('.ct-factions button').length !== 6) return 'Missing faction switcher';
            if (!el('[data-replay=intro]') || !el('[data-replay=complete]') || el('[data-replay=accept]')) return 'Wrong first contact';
            click('.ct-step[data-step="1"]');
            if (document.querySelectorAll('.ct-map [data-pin]').length !== 3) return 'Missing lock panels';
            click('.ct-map [data-pin="2"]');
            if (!el('.ct-links a').href.includes('/map/perimeter/?site=ct-1996-')) return 'Wrong contract map link';
            const pin = el('.ct-map button[aria-pressed=true]');
            if (pin.offsetWidth !== pin.offsetHeight) return 'Skewed map marker';
            click('[data-view=point]');
            const panel = el('.ct-camera img');
            await panel.decode();
            if (!panel.src.includes('/contracts/views/perimeter/m-' + el('.ct-links a').href.split('ct-1996-')[1]) ||
                panel.naturalWidth !== 912 || el('.ct-map')) return 'Wrong panel close-up';
            click('.ct-mapbar [aria-label="下一处"]');
            await el('.ct-camera img').decode();
            if (panel.src === el('.ct-camera img').src || el('[data-site]').value !== '0') return 'Stale close-up';
            click('.ct-camera');
            const photo = el('.ct-enlarged[open]');
            if (!photo || photo.scrollWidth > photo.clientWidth + 1) return 'Close-up dialog overflow';
            click('[data-reticle]');
            click('[data-magnify]');
            const viewport = el('.ct-viewport');
            if (!el('.ct-unmarked') || viewport.scrollLeft < 1 || viewport.scrollTop < 1) return 'Close-up zoom failed';
            click('[data-dismiss]');
            click('[data-view=group]');
            if (photo.open || document.querySelectorAll('.ct-map [data-pin]').length !== 3 ||
                !el('.ct-map [data-pin="0"][aria-pressed=true]')) return 'Lost selected location';
            const q = el('#ct-query');
            click('[data-type=vip]');
            if (el('[data-replay]')) return 'Stale contract transmission';
            if (location.hash !== '#010FBCDF' || !el('#ct-header').textContent.includes('VIP合约每周重置') ||
                !el('.ct-links a') || !el('#ct-rewards .ct-rep')) return 'Missing weekly contract details';
            click('[data-faction=nv]');
            if (!el('[data-type=vip][aria-pressed=true]') || document.querySelectorAll('.ct-rows a').length !== 5 ||
                location.hash !== '#47484682') return 'VIP selection lost when switching factions';
            q.value = 'VIP 合约';
            q.dispatchEvent(new Event('input'));
            if (document.querySelectorAll('.ct-rows a').length !== 30) return 'Weekly contracts missing from search';
            q.value = '';
            q.dispatchEvent(new Event('input'));
            click('[data-type=standard]');
            click('.ct-levels button:last-child');
            if (el('.ct-heading h2').textContent !== '纳米指数III' || el('.ct-art') ||
                !el('#ct-rewards').textContent.includes('随机豪华护盾植入物') ||
                !el('.ct-links a').href.includes('/map/outpost/')) return 'Wrong standard contract tier';
            q.value = '伟大循环不可或缺';
            q.dispatchEvent(new Event('input'));
            click('.ct-rows a');
            const story = el('#ct-header .ct-story p');
            if (location.hash !== '#EFD844CD' || !story?.offsetHeight || !story.innerText.includes('带着目的去杀戮') ||
                !el('#ct-header').innerText.includes('合约剧情') || !el('#ct-header').innerText.includes('使用终结技'))
              return 'Contract story search, visibility or description failed';
            const banner = el('.ct-story .ct-art img');
            await banner.decode();
            if (!banner.src.includes('/contracts/story-art/80ACC15F.webp') || !banner.offsetWidth ||
                banner.naturalWidth !== 944 || banner.naturalHeight !== 340 ||
                banner.getBoundingClientRect().bottom > story.getBoundingClientRect().top) return 'Wrong story banner';
            click('.ct-art');
            const preview = el('.ct-art-view[open]');
            if (preview?.querySelector('img')?.src !== banner.src || preview.querySelector('[data-reticle]'))
              return 'Wrong story preview';
            click('.ct-art-view [data-magnify]');
            if (!preview.querySelector('.ct-magnified')) return 'Story zoom failed';
            click('.ct-art-view [data-dismiss]');
            if (preview.open) return 'Story preview still open';
            banner.dispatchEvent(new Event('error'));
            if (el('.ct-art') || !story.offsetHeight) return 'Missing banner hid story';
            q.value = '火焰测试';
            q.dispatchEvent(new Event('input'));
            click('.ct-rows a');
            if (!el('[data-faction=sekiguchi][aria-pressed=true]') ||
                document.querySelectorAll('.ct-map [data-pin]').length !== 6) return 'Cross-faction search failed';
            click('.ct-step[data-step="2"]');
            if (!el('.ct-layers').textContent.includes('DCON')) return 'Missing delivery layer';
            await el('.ct-map img').decode();
            click('[data-view=point]');
            if (!el('.ct-camera img')?.src.includes('/m-')) return 'Missing delivery close-up';
            el('.ct-camera img').dispatchEvent(new Event('error'));
            if (!el('.ct-map [data-pin="0"]') || el('.ct-camera')) return 'Failed close-up did not restore the map';
            const visit = hash => {
              history.replaceState(null, '', '#' + hash);
              dispatchEvent(new PopStateEvent('popstate'));
              click('[data-view=point]');
            };
            for (const hash of ['A90C8648', 'AEC3FED9/2']) {
              visit(hash);
              if (!el('.ct-map [data-pin]') || el('.ct-camera')) return 'Area or nearby clue shown as exact target';
            }
            for (const [hash, id, device] of [
              ['ACDE84FE', 'ct-933-80b700bc-48', '提取机'],
              ['ACDE84FE/2', 'ct-934-80b6d2cb-48', '材料合成仪'],
              ['48D13221/2', 'ct-2002-80aecc88-48', '样本分析仪'],
              ['47484687', 'ct-746-80b7002f-48', '焚烧炉'],
            ]) {
              visit(hash);
              if (el('[data-view=point]').textContent !== '游戏内位置' ||
                  !el('.ct-layers').textContent.includes(device) || !el('.ct-links a').href.endsWith('?site=' + id) ||
                  !el('.ct-camera img')?.src.endsWith('m-' + id.split('-').slice(2).join('-') + '.webp'))
                return 'Wrong interaction point for ' + hash;
              await el('.ct-camera img').decode();
            }
            click('[aria-label="下一处"]');
            const night = el('.ct-layers select');
            night.value = 'dire-marsh-night';
            night.dispatchEvent(new Event('change', {bubbles: true}));
            if (!el('.ct-camera img')?.src.endsWith('dire-marsh-night/m-80b7003f-48.webp'))
              return 'Switching to night lost the selected incinerator';
            visit('47484687/2');
            if (!el('.ct-links a').href.endsWith('ct-747-80b6ffc5-48')) return 'Smoke sample is not at the exhaust';
            visit('B16F946E/2');
            if (!el('.ct-camera img')?.src.endsWith('m-80b2e501-48.webp')) return 'Wrong synthesis station';
            click('[data-layer="合成丝绸提取设备"]');
            if (!el('.ct-camera img')?.src.endsWith('m-80b2e506-48.webp')) return 'Wrong extraction station';
            visit('F86CF5B3/3');
            if (!el('[data-layer=delivery][aria-pressed=true]') || !el('[data-layer=object]'))
              return 'Missing DCON destination or item source';
            click('[data-layer=object]');
            if (!el('.ct-links a').href.endsWith('ct-759-80aede81-48')) return 'Wrong DCON item source';
            visit('010FBCDD');
            const zones = el('.ct-layers select');
            zones.value = 'dire-marsh-night';
            zones.dispatchEvent(new Event('change', {bubbles: true}));
            await el('.ct-camera img').decode();
            if (!el('.ct-camera img').src.includes('/views/dire-marsh-night/')) return 'Wrong close-up time of day';
            click('[data-faction=arachne]');
            click('[data-type=target]');
            if (!el('#ct-sheet').hidden || !el('.ct-rows').textContent.includes('未列出')) return 'Empty pool shows stale data';
            click('[data-type=priority]');
            if (el('#ct-sheet').hidden || document.documentElement.scrollWidth > innerWidth + 1) return 'Contract layout overflow';
            return '';
          })()`);
          if (issue) errors.push(issue);
          if (!issue) {
            await client.send('Runtime.evaluate', { userGesture: true, expression: `
              document.querySelector('[data-id="EFD844CE"]').click();
              document.querySelector('[data-replay=accept]').click();
            ` });
            if (!await waitFor(`document.querySelector('.ct-player[open] audio')?.currentTime > 0 &&
                document.querySelector('.ct-player video').videoWidth > 0`)) errors.push('Contract playback failed');
            const result = await evaluate(`(() => {
              const el = selector => document.querySelector(selector);
              const dialog = el('.ct-player');
              const fits = dialog.scrollWidth <= dialog.clientWidth + 1;
              el('#ct-play').click();
              el('.ct-script summary').click();
              el('.ct-script button:last-child').click();
              const jumped = el('.ct-player audio').currentTime > 1 && el('.ct-caption').textContent.length > 0;
              el('#ct-close').click();
              return fits && jumped && !dialog.open && !el('.ct-player [src]') && el('.ct-player audio').paused;
            })()`);
            if (!result) errors.push('Contract player layout, transcript seeking or closing failed');
            // The same line starts at 27.004s in Chinese and 27.925s in English.
            await client.send('Runtime.evaluate', { userGesture: true, expression: `
              history.replaceState(null, '', '#24126DC2');
              dispatchEvent(new PopStateEvent('popstate'));
              document.querySelector('.ct-transmissions [data-voice=en]').click();
              document.querySelector('[data-replay=accept]').click();
            ` });
            if (!await waitFor(`document.querySelector('.ct-player audio[lang=en]')?.currentTime > 0 &&
                document.querySelector('#ct-end').textContent === '0:38'`)) errors.push('English briefing failed');
            await evaluate(`(() => {
              const audio = document.querySelector('.ct-player audio');
              audio.pause();
              audio.currentTime = 29;
              document.querySelector('.ct-player [data-voice=zh]').click();
            })()`);
            if (!await waitFor(`(() => {
              const el = s => document.querySelector(s);
              const audio = el('.ct-player audio');
              return audio.lang === 'zh' && audio.paused && !audio.seeking && !el('#ct-seek').disabled &&
                Math.abs(audio.currentTime - 28.032) < .1 && el('.ct-caption').textContent.includes('可食用植物') &&
                el('.ct-script button:last-child b').textContent.startsWith('0:33') &&
                el('[data-replay=accept] time').textContent === '0:37';
            })()`)) errors.push('Voice change lost the paused line or transcript clock');
            await client.send('Runtime.evaluate', { userGesture: true, expression: `
              document.querySelector('#ct-close').click();
              history.replaceState(null, '', '#3D0BF738');
              dispatchEvent(new PopStateEvent('popstate'));
              document.querySelector('[data-replay=complete]').click();
            ` });
            if (!await waitFor(`document.querySelector('.ct-player audio[lang=zh]')?.currentTime > 0`))
              errors.push('Chinese debrief failed');
            await evaluate(`(() => {
              document.querySelector('.ct-player audio').currentTime = 8;
              document.querySelector('.ct-player [data-voice=en]').click();
            })()`);
            if (!await waitFor(`(() => {
              const el = s => document.querySelector(s);
              const audio = el('.ct-player audio');
              return audio.lang === 'en' && !audio.paused && audio.currentTime > 8 &&
                el('.ct-player video').currentSrc.includes('/contracts/comms/uesc.mp4') &&
                el('.ct-caption').textContent.includes('严禁进入');
            })()`)) errors.push('English debrief lost the UESC speaker or Chinese captions');
            await evaluate(`document.querySelector('#ct-close').click(); document.querySelector('.ct-transmissions [data-voice=zh]').click()`);
          }
        }
        if (ready && name === 'factions') {
          await client.send('Emulation.setFocusEmulationEnabled', { enabled: true });
          const issue = await evaluate(`(async () => {
            const el = selector => document.querySelector(selector);
            const all = selector => [...document.querySelectorAll(selector)];
            const open = id => el('.fac-board [data-node="' + id + '"]').click();
            if (el('.site-navigation [aria-current="page"]').pathname !== '/factions/') return 'Missing active navigation';
            el('#fac-names').click();
            if (!el('.fac-board.show-names') || el('#fac-names').getAttribute('aria-pressed') !== 'true') return 'Missing name toggle';
            let total = 0;
            for (const button of all('.fac-tabs button')) {
              button.click();
              const nodes = all('.fac-board button');
              total += nodes.length;
              if (all('.fac-cap').length !== 6 || all('.fac-slot.override').length !== 8) return 'Missing nodes';
              const shortcuts = all('.fac-mini button').map(el => el.dataset.node);
              if (shortcuts.length !== 8 || all('.fac-slot.override button').some(el => !shortcuts.includes(el.dataset.node))) {
                return 'Override quick links do not match the board';
              }
              if (nodes.some(n => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1)) {
                return 'Clipped ' + button.textContent.trim() + ' nodes';
              }
              if (el('.fac-board').getBoundingClientRect().right > innerWidth) return 'Clipped tree';
              await Promise.all(all('.fac img').map(image => image.decode()));
              if (button.querySelector('img').src !== el('.fac-emblem').src || !el('.fac-emblem').src.endsWith('.svg')) return 'Mismatched faction emblem';
              const boxes = all('.fac-label').map(label => label.getBoundingClientRect());
              if (boxes.some(box => box.width < 1 || box.left < 0 || box.right > innerWidth ||
                boxes.some(other => box !== other && box.left < other.right && box.right > other.left &&
                  box.top < other.bottom && box.bottom > other.top))) return 'Overlapping labels in ' + button.textContent.trim();
            }
            el('#fac-names').click();
            if (total !== 137) return 'Wrong node count';
            const key = (key, extra) => window.dispatchEvent(new KeyboardEvent('keydown', { key, ...extra }));
            el('.fac-tabs [data-faction="cyac"]').click();
            open('DA05F8B1');
            if (!el('.fac-rewards img[src="/equipment/models/80AB701C-small.webp"]')) return 'Missing catalog weapon reward';
            open('7EB0935C');
            const items = all('.fac-rewards img');
            await Promise.all(items.map(image => image.decode()));
            if (items.length !== 2 || items.some(image => image.naturalWidth !== 128 || image.clientHeight < 24) ||
                items[0].src === items[1].src) return 'Missing or mismatched medical rewards';
            open('1C3410A6');
            if (all('.fac-rewards li').length !== 2 || el('.fac-rewards li:first-child img') ||
                !el('.fac-rewards li:last-child img')) return 'Mixed bonus and item reward failed';
            key('s');
            if (!el('.fac-tabs [data-faction="nv"][aria-pressed="true"]')) return 'Faction shortcut failed';
            el('.fac-mini [data-node="187387ED"]').click();
            key('a');
            if (location.hash !== '#nv/187387ED/4' || !el('.fac-node.gated[aria-pressed="true"]') ||
                !el('#fac-info').textContent.includes('10,000') || el('#fac-rank').textContent !== 'VIP 9 级' ||
                !el('.fac-rewards img[src="/factions/rewards/810E7E7A.webp"]') ||
                !el('#fac-info .fac-thumb img[src="/factions/data/A5997E86.webp"]') ||
                !el('#fac-info .fac-thumb img[src="/factions/data/7CF7C6E9.webp"]')) return 'Wrong NuCaloric override';
            key('r', { ctrlKey: true });
            if (el('#fac-total').textContent !== '0') return 'Browser shortcut intercepted';
            key('r');
            if (!el('.fac-node.tracked') || !el('.fac-levels button.tracked')) return 'Tracking indicator failed';
            key('d');
            if (!el('#fac-info .fac-thumb img[src="/factions/data/6CC11BC1.webp"]')) return 'Missing UESC Echo Transmitter image';
            el('#fac-track').click();
            el('#fac-tracked').click();
            key('w');
            if (!el('#fac-list').open || el('#fac-total').textContent !== '2' ||
                !el('#fac-totals').textContent.includes('10,100') || !el('#fac-totals').textContent.includes('外壳ID') ||
                location.hash !== '#nv/187387ED/1') return 'Tracked material totals or dialog focus failed';
            el('#fac-pins button').click();
            if (el('#fac-list').open || location.hash !== '#nv/187387ED/4') return 'Tracked tier did not reopen';
            key('r');
            key('d');
            el('#fac-track').click();
            if (el('.fac-node.tracked') || el('#fac-total').textContent !== '0') return 'Untracking failed';
            open('A69C94B4');
            if (!el('#fac-info .fac-thumb img[src="/factions/data/B3F488D3.webp"]')) return 'Missing Dermachem Pack image';
            el('#fac-track').click();
            el('#fac-tracked').click();
            if (!el('#fac-totals .fac-thumb img[src="/factions/data/B3F488D3.webp"]')) return 'Missing tracked Dermachem Pack image';
            await Promise.all(all('#fac-totals img').map(img => img.decode()));
            el('#fac-list').close();
            el('#fac-track').click();
            el('.fac-tabs [data-faction="telrax"]').click();
            const prior = location.hash;
            el('.fac-node[data-node="9D6A904F"]').focus({preventScroll:true});
            if (location.hash !== prior || all('.fac-edge.in-path').length !== 2) return 'Focus did not preview both branches';
            open('9D6A904F');
            if (all('.fac-gates button').length !== 2 || !el('.fac-bypass.in-path') ||
                el('#fac-info').textContent.includes('×0')) return 'Incorrect Traxus branch';
            el('.fac-tabs [data-faction="cyac"]').click();
            const top = el('.fac-grid').getBoundingClientRect().top;
            open('A25B9120');
            if (!el('#fac-info').textContent.includes('4,000') || all('.fac-levels button').length !== 5) return 'Wrong expansion costs';
            el('.fac-levels button:last-child').click();
            if (location.hash !== '#cyac/A25B9120/5' || !el('#fac-info').textContent.includes('神经绝缘体') ||
                el('.fac-grid').getBoundingClientRect().top !== top) return 'Tier link or scroll changed';
            open('DA05F8B1');
            el('.fac-levels button:last-child').click();
            if (!el('#fac-info').textContent.includes('VIP 1') || !el('.fac-gates button')) return 'Missing VIP gate';
            el('.fac-gates button').click();
            if (!el('#fac-info').textContent.includes('28 次')) return 'Final capstone not reached';
            el('#fac-search').click();
            const query = el('#fac-query');
            query.value = '编译者神经节';
            query.dispatchEvent(new Event('input'));
            if (all('#fac-results button').length !== 6) return 'Material lookup failed';
            el('#fac-results button').click();
            if (el('#fac-picker').open || !el('#fac-info').textContent.includes('编译者神经节')) return 'Material link failed';
            open('B945E42F');
            if (!el('.fac-discount')?.textContent.includes('75')) return 'Missing cross-faction discount';
            return '';
          })()`);
          if (issue) errors.push(issue);
        }
        if (ready && name === 'equipment-looks') {
          await checkImageShare('[data-share-image]');
          const failure = await evaluate(`(async () => {
            const el = selector => document.querySelector(selector);
            const stats = el('.kit-stats').innerText;
            for (const [slot, style] of [['shell', '0B9256A5'], ['0', '227879B0'], ['1', 'EE39D6F6']]) {
              el('[data-look="' + slot + '"]').click();
              const first = el('.kit-style'), next = el('.kit-style:nth-child(4)');
              if (first.querySelector('small').getBoundingClientRect().bottom > next.getBoundingClientRect().top) {
                return 'Overlapping appearance labels';
              }
              if (slot === 'shell') {
                const search = el('.kit-search input');
                search.value = '伏尔甘';
                search.dispatchEvent(new Event('input', { bubbles: true }));
                if (document.querySelectorAll('.kit-style:not([hidden])').length !== 1) return 'Shell search failed';
              }
              el('[data-style="' + style + '"]').click();
            }
            await Promise.all([...document.querySelectorAll('.kit-body, .kit-gun > .kit-slot img')].map(i => i.decode()));
            if (!location.hash.endsWith('&styles=0B9256A5,227879B0,EE39D6F6') ||
                !el('.kit-body').src.endsWith('80A84BA2.webp') || !el('[data-slot="weapon-1"] img').src.endsWith('EE39D6F6.webp') ||
                !el('.kit-gun [data-preset]') || el('.kit-stats').innerText !== stats) return 'Appearance selection mismatch';
            el('[data-swap]').click();
            if (!location.hash.endsWith('&styles=0B9256A5,EE39D6F6,227879B0')) return 'Gun swap lost styles';
            if (el('[data-slot="weapon-0"][data-tier="标准"] em')?.textContent !== '标准' ||
                !el('[data-slot="weapon-1"][data-tier="尊享"]')) return 'Weapon tier did not follow swap';
            el('[data-shell="triage"]').click();
            if (!location.hash.endsWith('&styles=,EE39D6F6,227879B0')) return 'Incompatible shell style retained';
            el('[data-look="0"]').click();
            el('[data-style=""]').click();
            if (!location.hash.endsWith('&styles=,,227879B0')) return 'Default style did not reset';
          })()`);
          if (failure) errors.push(failure);
        }
        if (ready && name === 'equipment') {
          const problem = await evaluate(`(() => {
            const el = selector => document.querySelector(selector);
            const change = (selector, value) => {
              const control = el(selector);
              control.value = value;
              control.dispatchEvent(new Event(control.matches('input') ? 'input' : 'change', { bubbles: true }));
            };
            const back = () => { if (innerWidth <= 760) el('[data-back]').click(); };
            const fits = () => document.documentElement.scrollWidth <= innerWidth + 1;
            if (el('.site-navigation [aria-current=page]').pathname !== '/equipment/' ||
                !el('#gear-tabs a[href="/flash-boosts/"]') ||
                document.querySelectorAll('.gear-row').length !== 99 || el('#gear-status') || el('#gear-sort')) return 'Wrong equipment catalog';
            const results = () => [...document.querySelectorAll('.gear-row')];
            if (results().slice(0, 3).map(row => row.dataset.id).join() !== '6F95AD10,D2E6F970,DF4263CA' ||
                document.querySelectorAll('.gear-series-start').length !== 34) return 'Weapon family order failed';
            if ([...document.querySelectorAll('.gear-links .gear-tag[data-id]')].slice(0, 3).map(a => a.dataset.id).join() !==
                '6F95AD10,D2E6F970,DF4263CA') return 'Related family order failed';
            change('#gear-tier', '独特武器');
            if (document.querySelectorAll('.gear-row').length !== 60 ||
                el('.gear-row').dataset.tier !== '豪华') return 'Wrong unique weapon grade';
            change('#gear-tier', '卓越');
            if (results().length !== 13 || !el('.gear-row[data-id="BA191C63"][data-tier="卓越"]')) return 'Weapon rarity filter failed';
            change('#gear-tier', '尊享');
            if (results().length !== 16 || el('.gear-row[data-id="BA191C63"]')) return 'Wrong gold weapon selection';
            el('#gear-reset').click();
            change('#gear-query', '团队死斗');
            if (document.querySelectorAll('.gear-row').length !== 4) return 'Weapon mode filter failed';
            el('.gear-row').click();
            if (!el('.gear-eyebrow').textContent.includes('团队死斗') || !fits()) return 'Missing weapon mode';
            back();
            change('#gear-query', '堆叠溢出');
            if (document.querySelectorAll('.gear-row').length !== 1 ||
                el('.gear-row').dataset.id !== '758D5CC3') return 'Unique-only chip mapped to wrong weapon';
            change('#gear-query', '双芯片');
            if (document.querySelectorAll('.gear-row').length !== 9) return 'Built-in effects search failed';
            el('.gear-row').click();
            if (!el('#gear-details').textContent.includes('毒素复制器') || !fits()) return 'Missing built-in effect';
            back();
            el('#gear-reset').click();
            const directory = el('#gear-list');
            const picked = results()[17];
            if (innerWidth <= 760) {
              window.scrollTo(0, picked.getBoundingClientRect().top + scrollY - 120);
            } else {
              window.scrollTo(0, directory.getBoundingClientRect().top + scrollY - 80);
              directory.scrollTop = picked.offsetTop - 60;
            }
            const before = [directory.scrollTop, scrollY, picked.getBoundingClientRect().top];
            picked.click();
            if (location.hash !== '#' + picked.dataset.id) return 'Clicked item did not open';
            back();
            const after = [directory.scrollTop, scrollY, picked.getBoundingClientRect().top];
            if (after.some((v, i) => Math.abs(v - before[i]) > 1)) return 'Directory jumped on item selection: ' + before + ' -> ' + after;
            window.scrollTo(0, 0);
            el('#gear-reset').click();
            el('.gear-row').click();
            if (!el('#gear-details').offsetWidth || !fits()) return 'Equipment detail not visible';
            if (!el('.gear-panel').textContent.includes('450RPM') ||
                !el('.gear-photo').src.includes('/equipment/models/80AB705C.webp')) return 'Weapon preview mismatch';
            el('[data-zoom]').click();
            if (!el('#gear-viewer').open || !fits()) return 'Model viewer failed';
            el('#gear-viewer button').click();
            if (!el('[data-model]').textContent.includes('（69）')) return 'Weapon link counts individual tiers';
            el('[data-model]').click();
            if (el('#gear-model').value !== 'M77突击步枪' || results().length !== 69 || !fits()) return 'Model filter failed';
            change('#gear-query', '空心子弹');
            const tierNames = () => [...document.querySelectorAll('.gear-tiers a')].map(a => a.textContent).join();
            if (results().length !== 1 || el('.gear-row').dataset.variants !== '5899D3E1 5899D3E0 5899D3E3' ||
                el('.gear-price').textContent !== '345–3,105' || document.querySelectorAll('.gear-strip i').length !== 3) return 'Unmerged mod row';
            el('.gear-row').click();
            if (tierNames() !== '强化,豪华,卓越' || el('#gear-preview-model').value !== '6F95AD10') return 'Wrong mod tier or model';
            change('#gear-preview-model', '6F95AD13');
            el('.gear-tiers a:last-child').click();
            if (location.hash !== '#5899D3E3' || el('#gear-preview-model').value !== '6F95AD13' ||
                !el('#gear-changes').textContent.includes('48米') || el('.gear-value strong').textContent !== '3,105' ||
                el('.gear-row[aria-current]')?.dataset.id !== '5899D3E3' || !fits()) return 'Mod comparison lost when changing tier';
            back();
            change('#gear-tier', '豪华');
            if (results().length !== 1 || el('.gear-price').textContent !== '1,035' || el('.gear-strip')) return 'Mod tier filter failed';
            el('.gear-row').click();
            el('.gear-tiers a:first-child').click();
            if (el('#gear-query').value !== '空心子弹' || el('#gear-tier').value !== '强化' ||
                el('#gear-model').value !== 'M77突击步枪' || location.hash !== '#5899D3E1') return 'Mod filters lost';
            back();
            history.pushState(null, '', '#A61755F1');
            dispatchEvent(new PopStateEvent('popstate'));
            if (results().length !== 190 || el('[data-kind=mod] span').textContent !== '190' ||
                !el('#gear-count').textContent.includes('190 款') || el('.gear-tiers [aria-current]')?.textContent !== '卓越' ||
                !el('.gear-row[aria-current] img').src.includes('A61755F1-small.webp')) return 'Wrong mod count or linked tier';
            el('.gear-tiers a:first-child').click();
            if (!el('.gear-photo').src.includes('04B4658E.webp') ||
                !el('.gear-row[aria-current] img').src.includes('04B4658E-small.webp')) return 'Mod art does not match tier';
            back();
            change('#gear-query', '稳固枪管');
            if (results().length !== 1 || el('.gear-row').dataset.variants !== '34510FAE 34510FAF 34510FAC') return 'Barrel tiers split';
            el('.gear-row').click();
            const statNames = () => [...document.querySelectorAll('.gear-stats:not(.gear-panel) dt')].map(dt => dt.textContent).join();
            if (statNames() !== '稳定性') return 'Wrong base barrel effects';
            el('.gear-tiers a:last-child').click();
            if (statNames() !== '稳定性,操控性,移动精准度' || location.hash !== '#34510FAC') return 'New barrel effects missing';
            el('.gear-tiers a:nth-child(2)').click();
            if (statNames() !== '稳定性,操控性' || location.hash !== '#34510FAF') return 'Higher-grade attributes leaked';
            back();
            change('#gear-query', '速填弹匣');
            if (results().length !== 1 || el('.gear-label strong').textContent !== '速填弹匣' ||
                el('.gear-row').dataset.variants !== '904E3962 904E3963 904E3960') return 'Numbered magazines split';
            change('#gear-query', '速填弹匣Ⅱ');
            if (el('.gear-row').dataset.id !== '904E3963' || el('.gear-strip')) return 'Roman grade search failed';
            el('.gear-row').click();
            if (tierNames() !== 'I · 强化,II · 豪华,III · 卓越' || !el('#gear-changes').textContent.includes('弹匣') ||
                !fits()) return 'Numbered tier picker or preview missing';
            el('.gear-tiers a:first-child').click();
            if (el('#gear-query').value !== '速填弹匣' || el('.gear-title h2').textContent !== '速填弹匣I' ||
                statNames() !== '填装' || el('#gear-changes').textContent.includes('弹匣')) return 'Stale magazine grade';
            back();
            change('#gear-query', 'Rangefinder Optic 1.3x II');
            if (results().length !== 1 || el('.gear-row').dataset.id !== '29B6E7A7' || el('.gear-strip')) return 'English grade lookup failed';
            el('#gear-reset').click();
            change('#gear-query', 'A4F11D4E');
            el('.gear-row').click();
            change('#gear-preview-model', 'B29BAD61');
            if (!el('#gear-changes').textContent.includes('66米') || !fits()) return 'Single-mod preview failed';
            back();
            el('#gear-reset').click();
            change('#gear-query', '矢量弹 零重力弹膛');
            if (results().length !== 1 || el('.gear-row').dataset.id !== '10C37628') return 'Trait search matched the wrong tier';
            el('.gear-row').click();
            if (!el('.gear-extra')?.textContent.includes('矢量弹')) return 'Attachment trait missing';
            el('.gear-tiers a').click();
            if (location.hash !== '#10C37629' || el('.gear-extra')) return 'Trait leaked to a lower tier';
            back();
            el('#gear-reset').click();
            change('#gear-type', '芯片');
            if (document.querySelectorAll('.gear-row').length !== 60) return 'Wrong chip count';
            change('#gear-query', '堆叠溢出');
            if (!el('.gear-empty')) return 'Unique-only chip listed as independent';
            change('#gear-query', '5BB8598D');
            if (!el('.gear-empty')) return 'Removed chip still searchable';
            change('#gear-query', '后台进程');
            if (document.querySelectorAll('.gear-row').length !== 1 ||
                el('.gear-row').dataset.tier !== '标准') return 'Duplicate chip grades';
            el('.gear-row').click();
            if (location.hash !== '#A4E12C47') return 'Current chip reference failed';
            back();
            el('[data-kind=implant]').click();
            if (results().length !== 103 || el('[data-kind=implant] span').textContent !== '103' ||
                !el('#gear-count').textContent.includes('103 款')) return 'Unmerged implant count';
            change('#gear-type', '护盾');
            if (document.querySelectorAll('.gear-row').length !== 6 || el('#gear-list').textContent.includes('抗性')) return 'Unreleased shield shown';
            change('#gear-query', '伏特抗性');
            if (!el('.gear-empty')) return 'Resistance shield found';
            change('#gear-type', '头部');
            if (results().length !== 1 || document.querySelectorAll('.gear-strip i').length !== 5) return 'Head implants missing';
            for (const [name, id, grades] of [['明目张胆', 'C0E4A76F', '豪华,卓越,尊享'], ['末班外训', '625C72C6', '标准,强化,豪华,卓越,尊享']]) {
              change('#gear-query', name);
              if (results().length !== 1) return 'Missing implant ' + name;
              el('.gear-row').click();
              if (location.hash !== '#' + id || tierNames() !== grades || !el('.gear-photo').src.includes('/item-models/')) return 'Invalid implant ' + name;
              back();
            }
            el('#gear-reset').click();
            change('#gear-query', '弹道抗性');
            el('.gear-row').click();
            if (el('.gear-original').open || el('.gear-body > .gear-effect').textContent !== '减少弹道武器造成的UESC伤害。') return 'Unexpected Simplified Chinese resistance text';
            el('.gear-original summary').click();
            if (el('.gear-original [lang=en]').innerText !== 'Reduces incoming UESC damage from ballistic weapons.' || !fits()) return 'Wrong English resistance text';
            back();
            el('#gear-reset').click();
            change('#gear-query', 'Tox Injectors');
            if (results().length !== 1 || el('.gear-price').textContent !== '125–12,000' || !fits()) return 'Implant price range failed';
            el('.gear-row').click();
            if (location.hash !== '#7ED391CE' || tierNames() !== '标准,强化,豪华,卓越,尊享') return 'Implant default tier failed';
            const toxin = [...document.querySelectorAll('.gear-effect .term-trigger')].find(t => t.textContent === '毒素');
            toxin?.click();
            if (!toxin || el('#term-card').hidden || !el('#term-description').textContent.includes('护盾') ||
                el('.term-actions a')?.getAttribute('href') !== '/marathon-lore/#marathon-lore/loot/combat_tools/consumables/mechanical_package' ||
                location.hash !== '#7ED391CE') return 'Incorrect implant term card';
            el('.term-head button').click();
            if (!el('#term-card').hidden || document.activeElement !== toxin) return 'Closing a term lost focus';
            if (!el('.gear-photo').src.includes('/item-models/')) return 'Implant model missing';
            el('[data-zoom]').click();
            if (!el('#gear-viewer').open || el('#gear-viewer img').src !== el('.gear-photo').src ||
                el('#gear-view-title').textContent !== '毒素注射') return 'Implant viewer mismatch';
            el('#gear-viewer button').click();
            el('.gear-tiers a:last-child').click();
            if (location.hash !== '#7ED391CA' || !el('.gear-stats').textContent.includes('+50') ||
                el('.gear-row[aria-current]')?.dataset.id !== '7ED391CA' || !fits()) return 'Implant tier failed';
            back();
            change('#gear-tier', '豪华');
            if (results().length !== 1 || el('.gear-row').dataset.id !== '7ED391CC') return 'Implant grade filter failed';
            el('.gear-row').click();
            el('.gear-tiers a:last-child').click();
            if (el('#gear-query').value !== 'Tox Injectors' || el('#gear-tier').value !== '尊享' ||
                el('.gear-value strong').textContent !== '12,000') return 'Implant filter lost on grade change';
            back();
            change('#gear-tier', '');
            change('#gear-query', 'Tox Injectors 防火墙');
            if (results().length !== 1 || el('.gear-row').dataset.id !== '7ED391CE' ||
                el('.gear-price').textContent !== '125–12,000') return 'Implant attribute search failed';
            history.pushState(null, '', '#7ED391CC');
            dispatchEvent(new PopStateEvent('popstate'));
            if (results().length !== 103 || el('.gear-row[aria-current]')?.dataset.id !== '7ED391CC' ||
                el('.gear-tiers [aria-current]')?.textContent !== '豪华' || !el('.gear-stats').textContent.includes('+35')) return 'Implant deep link failed';
            back();
            el('[data-kind=core]').click();
            change('#gear-query', '散射弹头');
            el('.gear-row').click();
            if (location.hash !== '#5294DA67' || !el('.gear-eyebrow').textContent.includes('侦察') || !fits()) return 'Core assignment failed';
            back();
            change('#gear-query', 'no_results_expected');
            if (!el('.gear-empty')) return 'Missing empty state';
            el('[data-clear]').click();
            if (document.querySelectorAll('.gear-row').length !== 90) return 'Filter reset failed';
            change('#gear-query', '溢流恢复');
            el('.gear-row').click();
            if (location.hash !== '#DDFE26F5' || !el('.effect-values')?.textContent.includes('60 秒') ||
                !el('.effect-values').textContent.includes('护盾电池 · 防火墙') || !fits()) return 'Universal core data missing';
            back();
            el('[data-kind=weapon]').click();
            history.pushState(null, '', '#6DEE2549');
            dispatchEvent(new PopStateEvent('popstate'));
            if (location.hash || el('[data-id="6DEE2549"]') || el('#gear-details').textContent.includes('伏特抗性V1')) {
              return 'Retired shield URL still resolves';
            }
            return '';
          })()`);
          if (problem) errors.push(problem);
          if (width === 390 || width === 1440) {
            await evaluate(`history.pushState(null, '', '#loadout=vandal&w1=6F95AD10,,244177BC,02C8A91C&w2=DF4263CA&cores=EEA159B8,D124CDAD&build=thermal-energizer,stimpak:2');
              dispatchEvent(new PopStateEvent('popstate'))`);
            if (!await waitFor("document.querySelectorAll('.kit-stats dl > div').length === 13")) {
              errors.push('Loadout did not restore its shell attributes');
            } else {
              const issue = await evaluate(`(() => {
                const el = selector => document.querySelector(selector);
                const count = selector => document.querySelectorAll(selector).length;
                if (count('.kit-shells button') !== 8 || count('.kit-gun .kit-part[data-slot]') !== 3 ||
                  count('.kit-gun [data-preset]') !== 3 || count('.kit-flash .filled') !== 2 ||
                  !el('.kit-inspect dl').textContent.includes('60.0')) return 'Loadout weapons or boosts incorrect';
                const gun = () => el('[data-slot="weapon-0"]');
                const rated = tier => gun().dataset.tier === tier && gun().querySelector('em').textContent === tier;
                const exposed = () => Array.from(document.querySelectorAll('.kit-gun, #gear-picker[open]'))
                  .some(node => /门槛|还差|品质分|[0-9]+ *(?:分(?!钟)|pts)/.test(node.innerHTML));
                if (!rated('卓越') || exposed() || el('.kit-thresholds, .kit-next')) return 'Incorrect restored weapon label';
                const hash = location.hash;
                gun().click();
                if (!el('#gear-picker[open] .kit-choice') || exposed()) return 'Unexpected weapon picker rating';
                el('#gear-picker [data-close]').click();
                el('.kit-gun [data-preset="8E4C08BC"]').click();
                if (el('#gear-picker[open] .kit-preset h3')?.textContent !== '间隔弹匣' ||
                  !el('.kit-preset').textContent.includes('间隔联结') || !el('.kit-preset .gear-stats').textContent.includes('+60') ||
                  exposed() || el('#gear-picker [data-remove]')) return 'Incorrect read-only preset details';
                el('#gear-picker [data-preset="9F62D6DB"]').click();
                if (el('.kit-preset h3').textContent !== '群体指令' || el('.kit-preset .gear-stats')) return 'Incorrect preset chip';
                el('#gear-picker [data-close]').click();
                if (location.hash !== hash || el('#gear-loadout').hidden) return 'Inspecting preset left loadout';
                el('[data-slot="mod-0-1"]').click();
                const active = el('.kit-choice[aria-pressed="true"] .kit-changes');
                if (!active?.textContent.includes('后坐力 -24%') || !active.querySelector('.gain') ||
                    !active.textContent.includes('相对空槽')) return 'Missing active mod delta';
                el('#gear-picker [data-filter="尊享"]').click();
                const details = el('.kit-mod-details');
                if (details.open || !el('.kit-changes').textContent.includes('替换当前配件') ||
                    el('.kit-choice').textContent.includes('模组属性点')) return 'Incorrect change summary';
                details.querySelector('summary').click();
                if (!details.open || !details.textContent.includes('模组属性点') || !details.textContent.includes('→') ||
                    location.hash !== hash || !el('#gear-picker[open]')) return 'Inline mod detail changed the build';
                if (el('.kit-preview [data-tier="尊享"]')?.textContent !== '尊享' || exposed() ||
                    gun().dataset.tier !== '卓越' || location.hash !== hash) return 'Mod preview should replace only its own slot';
                el('.kit-choice').click();
                if (!rated('尊享') || exposed()) return 'Mod upgrade failed';
                el('[data-slot="mod-0-1"]').click();
                el('#gear-picker [data-remove]').click();
                if (!rated('强化') || exposed() ||
                    !el('[data-slot="weapon-1"][data-tier="尊享"]')) return 'Incorrect weapon tier after mod removal';
                el('[data-slot="implant-3"]').click();
                el('.kit-choice').click();
                if (!location.hash.includes('A0F202E5') || !el('.kit-stats dd').textContent.includes('-5')) return 'Shield failed to update shell stats';
                el('[data-slot="implant-0"]').click();
                if (count('.kit-choice') !== 33) return 'Implant variants not grouped in loadout';
                el('.kit-ranks button:last-child').click();
                const name = el('.kit-choice strong').textContent, rank = el('.kit-choice').dataset.tier;
                el('.kit-choice').click();
                const head = el('[data-slot="implant-0"]');
                if (!head.textContent.includes(name) || head.dataset.tier !== rank) return 'Loadout quality lost on equip';
                el('[data-shell="sentinel"]').click();
                el('#gear-picker [data-action]').click();
                if (count('.kit-cores .filled') !== 1 || count('.kit-flash .filled') !== 1 ||
                  !location.hash.includes('stimpak:2') || !location.hash.includes('D124CDAD') ||
                  !location.hash.includes('w2=DF4263CA')) return 'Shell change removed compatible gear';
                return '';
              })()`);
              if (issue) errors.push(issue);
            }
          }
        }
        if (ready && name === 'flash-boosts') {
          const search = (value) => evaluate(`(() => {
            const input = document.querySelector('#boost-search');
            input.value = ${JSON.stringify(value)};
            input.dispatchEvent(new Event('input', { bubbles: true }));
          })()`);
          if (!await evaluate(`document.querySelectorAll('.boost-card').length === 82 &&
            document.querySelector('.site-navigation [aria-current=page]').pathname === '/equipment/' &&
            document.querySelector('#gear-tabs [aria-current=page] #boost-total')?.textContent === '82' &&
            document.querySelectorAll('#gear-tabs a[href^="/equipment/"]').length === 4`)) {
            errors.push('Flash Boosts initial catalog or active navigation is wrong');
          }
          if (width === 390 || width === 1440) {
            const readyImages = await evaluate(`(async () => {
              const images = [...document.querySelectorAll('.boost-card img.boost-art')];
              await Promise.all(images.map(img => { img.loading = 'eager'; return img.decode(); }));
              return new Set(images.map(img => img.src)).size === 82 &&
                images.every(img => img.naturalWidth === 128 && img.naturalHeight === 128 && img.offsetWidth >= 60);
            })()`);
            if (!readyImages) errors.push('Flash Boosts catalog thumbnails failed to load');
          }
          await search('轻型子弹');
          if (!await evaluate("document.querySelector('.boost-effect .term-trigger')?.textContent === '轻型弹药'")) {
            errors.push('Light Rounds alias did not match the localized ammo name');
          }
          await search('急救能量针');
          const termError = await evaluate(`(() => {
            const el = selector => document.querySelector(selector);
            const battery = el('.boost-effect .term-trigger');
            if (battery?.textContent !== '护盾电池') return 'Shield Charge term missing';
            battery.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
            if (el('#term-card').hidden || el('.term-actions a')?.getAttribute('href') !==
                '/marathon-lore/#marathon-lore/loot/combat_tools/consumables/shield_battery') return 'Incorrect Shield Charge destination';
            battery.click();
            if (el('#term-card').hidden || el('#boost-build-count').textContent !== '0 / 6') return 'Term click changed the build';
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            if (!el('#term-card').hidden) return 'Escape did not dismiss the definition';
            return '';
          })()`);
          if (termError) errors.push(termError);
          await search('撕裂弹药');
          if (!await evaluate("document.querySelectorAll('.boost-card').length === 1 && document.querySelector('.boost-card h3').textContent === '裂片弹'")) {
            errors.push('Flash Boosts search omitted the original translation alias');
          }
          await evaluate("document.querySelector('.boost-tier-button[data-add=shredder-rounds][data-tier=\"3\"]').click()");
          if (!await evaluate("document.querySelector('#boost-transfer').hash === '#loadout&build=shredder-rounds:3'")) {
            errors.push('Flash Boost transfer lost the chosen tier');
          }
          if (!await evaluate("document.querySelector('#boost-build-count').textContent === '1 / 6' && location.hash.includes('build=shredder-rounds:3') && document.querySelector('.boost-effect-summary dd').textContent === '11%'")) {
            errors.push('Clicking a tier did not add a boost at that tier');
          }
          if (width === 390 || width === 1440) {
            await evaluate("document.querySelector('.site-find').click()");
            await client.send('Input.insertText', { text: '急救能量针' });
            const link = '.site-results a[href="/flash-boosts/#boost=stimpak"]';
            if (await waitFor(`Boolean(document.querySelector('${link}'))`)) {
              await evaluate(`document.querySelector('${link}').click()`);
              if (!await waitFor("document.querySelector('#boost-search').value === '急救能量针' && location.hash.includes('build=shredder-rounds:3') && location.hash.includes('boost=stimpak')")) {
                errors.push('Searching for a boost lost the active loadout or search target');
              }
              await evaluate("document.querySelector('#boost-reset').click()");
            } else errors.push('Missing Flash Boosts search destination');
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
            await checkImageShare('[data-boost-image]');
            await checkImageShare('#boost-share-image');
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
              const artMatches = await evaluate(`(() => {
                const slots = document.querySelectorAll('.boost-slots .boost-art');
                const rows = [...document.querySelectorAll('.boost-installed li')];
                const effects = [...document.querySelectorAll('.boost-effect-summary')];
                return slots.length === 6 && rows.length === 6 && rows.every((row, i) => {
                  const name = row.querySelector('strong').textContent;
                  const card = [...document.querySelectorAll('.boost-card')].find(c => c.querySelector('h3').textContent === name);
                  const summary = effects.find(e => e.querySelector('strong').textContent === name);
                  return [row, card, summary].every(el => el?.querySelector('img')?.src === slots[i].src);
                });
              })()`);
              if (!artMatches) errors.push('Flash Boosts shared build images do not match the selected items');
              const groups = await evaluate("[...document.querySelectorAll('.boost-effect-group')].map(group => [group.querySelector('h4').textContent, group.querySelectorAll('li').length])");
              if (JSON.stringify(groups) !== JSON.stringify([['重型弹药', 2], ['MIPS弹药', 2], ['伏特电池', 2]])) {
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
            if (!await waitFor("document.querySelector('.boost-effect-summary > small')?.textContent.includes('暴徒') && document.querySelector('.boost-effect-summary .effect-values')?.textContent.includes('30 秒') && !document.querySelector('.boost-effect-summary > dl')")) {
              errors.push('Missing shell requirement or extended duration cap for Thermal Energizer');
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
  try {
    if (cdp) {
      const version = await fetch(`${cdp}/json/version`).then(response => response.json());
      const browser = await connect(version.webSocketDebuggerUrl);
      await browser.send('Browser.close').catch(() => {});
      browser.close();
    } else if (child.pid && child.exitCode === null) {
      child.kill();
    }
  } finally {
    await cleanupProfile();
  }
}
