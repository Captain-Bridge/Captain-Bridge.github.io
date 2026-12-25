import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { snapshot } from '../android/export.mjs';

const read = path => readFile(new URL('../' + path, import.meta.url));

test('安装包只在 GitHub Releases 发布，网站首页不再推广安装', async () => {
  const files = await readdir(new URL('../public/', import.meta.url), { recursive: true });
  assert.deepEqual(files.filter(file => /\.apk$/i.test(file)), []);
  for (const file of ['public/index.html', 'public/en/index.html']) {
    const page = (await read(file)).toString();
    assert.doesNotMatch(page, /\.apk\b|app-download|ios-install|ios-guide|github\.io\/releases/i);
    assert.match(page, /class="app-links installed-links" hidden/);
    assert.match(page, /id="cache-open"/);
  }
});

test('离线速查保留装备品质、各级合约和日志的独立目标地址', async () => {
  const rows = snapshot();
  const entries = rows.flatMap(r => r.variants);
  const urls = new Set(entries.map(v => v.link));
  assert.equal(urls.size, entries.length);
  assert.ok(entries.every(v => /^\/[^/]/.test(v.link) && v.sections.length));
  const gear = JSON.parse(await read('source/equipment/equipment.json'));
  for (const item of gear.items) assert.ok(urls.has('/equipment/#' + item.id), item.name);
  const contracts = JSON.parse(await read('source/contracts/data.json'));
  for (const faction of contracts.factions) {
    for (const type of ['priority', 'standard', 'target', 'vip']) {
      for (const c of faction[type].flat()) assert.ok(urls.has('/contracts/#' + c.id), c.name);
    }
  }
  const logs = rows.filter(r => r.group === '日志');
  assert.ok(logs.length >= 486);
  assert.ok(logs.every(r => r.variants[0].link.includes('/__variant_a/')));
  const boost = entries.find(v => v.link === '/flash-boosts/#boost=stopping-power');
  assert.match(boost.sections.join('\n'), /近距离判定/);
});
