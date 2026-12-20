import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { snapshot } from '../android/export.mjs';
import { localizePage } from './english.mjs';

const icons = [192, 512].map(size => ({
  src: '/app/icon-' + size + '.png', type: 'image/png', sizes: size + 'x' + size,
  purpose: size === 512 ? 'any maskable' : 'any'
}));

export function webAppHead(english) {
  return [
    '<link rel="manifest" href="/app/' + (english ? 'en' : 'zh') + '.webmanifest">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/app/icon-180.png">',
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-title" content="' + (english ? 'Marathon' : '马拉松资料站') + '">',
    '<meta name="theme-color" content="#0a091b">'
  ].join('\n');
}

export async function buildWebApp(root, dir) {
  for (const lang of ['zh', 'en']) {
    const english = lang === 'en';
    const manifest = {
      id: '/', start_url: english ? '/en/' : '/', scope: '/', display: 'standalone',
      lang: english ? 'en' : 'zh-CN', name: english ? 'Marathon Archive' : '失落星船：马拉松资料站',
      short_name: english ? 'Marathon' : '马拉松资料站',
      theme_color: '#0a091b', background_color: '#0a091b', icons
    };
    await fs.writeFile(path.join(dir, 'app', lang + '.webmanifest'), JSON.stringify(manifest));
  }

  const reader = path.join(root, 'android/offline');
  const out = path.join(dir, 'offline');
  await fs.mkdir(out, { recursive: true });
  const html = (await fs.readFile(path.join(reader, 'index.html'), 'utf8'))
    .replace("default-src 'self';", "default-src 'self'; img-src 'self' data:;")
    .replace('href="reader.css"', 'href="/offline/reader.css"')
    .replace('src="reader.js"', 'src="/offline/reader.js"')
    .replace('</head>', '<meta name="robots" content="noindex">\n<script src="/app/install.js" defer></script>\n</head>')
    .replace('<body>', '<body><div class="web-bar"><a href="/">← 网站首页</a><small id="offline-status" role="status"></small><!-- language-switch --></div>');
  for (const english of [false, true]) {
    const folder = english ? path.join(dir, 'en/offline') : out;
    await fs.mkdir(folder, { recursive: true });
    const canonical = english ? '' : '<link rel="canonical" href="https://marathon.uesc.top/offline/">';
    const page = localizePage(html, '/offline/', english)
      .replace('<link rel="stylesheet" href="/css/english.css">', '')
      .replace('</head>', webAppHead(english) + canonical + '\n</head>');
    await fs.writeFile(path.join(folder, 'index.html'), page);
  }
  for (const file of ['reader.css', 'reader.js']) {
    await fs.copyFile(path.join(reader, file), path.join(out, file));
  }
  await fs.copyFile(path.join(dir, 'fonts/Maratype.otf'), path.join(out, 'maratype.otf'));

  // One transfer instead of hundreds of tiny requests. Each shared thumbnail occurs once.
  const rows = snapshot();
  const images = [...new Set(rows.flatMap(r => r.variants.map(v => v.image)).filter(Boolean))];
  const previews = {};
  for (const image of images) {
    if (!/^(equipment\/models|item-models|flash-boosts\/images|factions\/rewards)\/[\w-]+\.webp$/.test(image))
      throw Error('Unexpected offline preview: ' + image);
    previews[image] = 'data:image/webp;base64,' + await fs.readFile(path.join(dir, image), 'base64');
  }
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  await fs.writeFile(path.join(out, 'index.json'), JSON.stringify({ date, rows, previews }));

  const files = ['/offline/', '/en/offline/', '/offline/reader.js', '/offline/reader.css', '/offline/maratype.otf',
    '/offline/index.json', '/app/install.js', '/app/icon-180.png', '/app/zh.webmanifest', '/app/en.webmanifest'];
  const worker = await fs.readFile(path.join(root, 'scripts/offline-worker.js'), 'utf8');
  const hash = createHash('sha256').update(worker);
  for (const url of files) hash.update(await fs.readFile(path.join(dir, url.endsWith('/') ? url + 'index.html' : url)));
  await fs.writeFile(path.join(dir, 'sw.js'), worker.replace('__VERSION__', hash.digest('hex').slice(0, 16))
    .replace('__FILES__', JSON.stringify(files)));
}
