import { traditionalReader } from './traditional.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { writeSnapshot } from '../android/export.mjs';
import { localizePage } from './english.mjs';

const icons = [192, 512].map(size => ({
  src: '/app/icon-' + size + '.png', type: 'image/png', sizes: size + 'x' + size,
  purpose: size === 512 ? 'any maskable' : 'any'
}));

export function webAppHead(english, traditional = false) {
  return [
    '<link rel="manifest" href="/app/' + (traditional ? 'zh-hant' : english ? 'en' : 'zh') + '.webmanifest">',
    '<link rel="apple-touch-icon" sizes="180x180" href="/app/icon-180.png">',
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-title" content="' + (traditional ? '馬拉松資料站' : english ? 'Marathon' : '马拉松资料站') + '">',
    '<meta name="theme-color" content="#0a091b">'
  ].join('\n');
}

export async function buildWebApp(root, dir) {
  for (const lang of ['zh', 'en', 'zh-hant']) {
    const english = lang === 'en', traditional = lang === 'zh-hant';
    const manifest = {
      id: '/', start_url: traditional ? '/zh-hant/' : english ? '/en/' : '/', scope: '/', display: 'standalone',
      lang: traditional ? 'zh-Hant' : english ? 'en' : 'zh-CN', name: traditional ? '失落星船：馬拉松資料站' : english ? 'Marathon Archive' : '失落星船：马拉松资料站',
      short_name: traditional ? '馬拉松資料站' : english ? 'Marathon' : '马拉松资料站',
      theme_color: '#0a091b', background_color: '#0a091b', icons
    };
    await fs.writeFile(path.join(dir, 'app', lang + '.webmanifest'), JSON.stringify(manifest));
  }

  const reader = path.join(root, 'android/offline');
  const out = path.join(dir, 'offline');
  await fs.mkdir(out, { recursive: true });
  const html = (await fs.readFile(path.join(reader, 'index.html'), 'utf8'))
    .replace('href="reader.css"', 'href="/offline/reader.css"')
    .replace('src="reader.js"', 'src="/offline/reader.js"')
    .replace('</head>', '<meta name="robots" content="noindex">\n<script src="/app/install.js" defer></script>\n</head>')
    .replace('</head>', '<link rel="icon" href="/app/icon-180.png"></head>')
    .replace('<body>', '<body><div class="web-bar"><a href="/">← 网站首页</a><small id="offline-status" role="status"></small><!-- language-switch --></div>');
  for (const lang of ['', 'en', 'zh-hant']) {
    const english = lang === 'en', traditional = lang === 'zh-hant';
    const folder = path.join(dir, lang, 'offline');
    await fs.mkdir(folder, { recursive: true });
    const canonical = lang ? '' : '<link rel="canonical" href="https://marathon.uesc.top/offline/">';
    const page = localizePage(html, '/offline/', english, traditional)
      .replace('src="/offline/reader.js"', traditional ? 'src="/zh-hant/offline/reader.js"' : 'src="/offline/reader.js"')
      .replace('<link rel="stylesheet" href="/css/english.css">', '')
      .replace('</head>', webAppHead(english, traditional) + canonical + '\n</head>');
    await fs.writeFile(path.join(folder, 'index.html'), page);
  }
  // Keep the web reader self-contained, including its variant menu when offline.
  for (const ext of ['css', 'js']) {
    const file = 'reader.' + ext;
    const source = await fs.readFile(path.join(reader, file), 'utf8');
    const choices = await fs.readFile(path.join(dir, ext, 'choices.' + ext), 'utf8');
    await fs.writeFile(path.join(out, file), source + '\n' + choices);
  }
  await fs.copyFile(path.join(dir, 'fonts/Maratype.otf'), path.join(out, 'maratype.otf'));

  const { revision } = writeSnapshot(out, dir);

  await traditionalReader(dir, out);
  const files = ['/zh-hant/offline/', '/zh-hant/offline/reader.js', '/zh-hant/offline/rows.json',
    '/app/zh-hant.webmanifest', '/zh-hant/app/install.js', '/offline/', '/en/offline/', '/offline/reader.js', '/offline/reader.css', '/offline/maratype.otf',
    '/app/install.js', '/app/icon-180.png', '/app/zh.webmanifest', '/app/en.webmanifest'];
  const worker = (await fs.readFile(path.join(root, 'scripts/library-worker.js'), 'utf8')) + '\n' +
    await fs.readFile(path.join(root, 'scripts/offline-worker.js'), 'utf8');
  const hash = createHash('sha256').update(worker);
  for (const url of files) hash.update(await fs.readFile(path.join(dir, url.endsWith('/') ? url + 'index.html' : url)));
  await fs.writeFile(path.join(dir, 'sw.js'), worker.replace('__VERSION__', hash.digest('hex').slice(0, 16))
    .replace('__REVISION__', revision).replace('__FILES__', JSON.stringify(files)));
}
