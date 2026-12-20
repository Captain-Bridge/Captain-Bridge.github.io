import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { snapshot } from '../android/export.mjs';

const read = path => readFile(new URL('../' + path, import.meta.url));

test('两个首页直接下载同一个带签名的 Android 安装包', async () => {
  const apk = await read('source/downloads/marathon.apk');
  assert.deepEqual(await read('public/downloads/marathon.apk'), apk);
  // The release build runs apksigner verify. Here we check that Pages copied the binary, not a placeholder.
  assert.equal(apk.readUInt32LE(), 0x04034b50);
  for (const entry of ['AndroidManifest.xml', 'classes.dex', 'assets/index.json', 'assets/index.html',
    'assets/reader.js', 'assets/reader.css', 'assets/version.json', 'APK Sig Block 42']) {
    assert.ok(apk.includes(entry), entry);
  }
  for (const file of ['public/index.html', 'public/en/index.html']) {
    const page = (await read(file)).toString();
    assert.match(page, /href="\/downloads\/marathon\.apk" download="marathon\.apk"/);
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
