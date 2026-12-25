import fs from 'node:fs/promises';
import path from 'node:path';
import { collectLoreEntries, interactiveLoreUrl, normalizeTagList } from '../source/js/archive-data.mjs';

// Only index titles with a direct destination. The client loads these records on demand.
export async function buildSearch(publicDir, translate, traditional = false) {
  const read = async file => JSON.parse(await fs.readFile(path.join(publicDir, file), 'utf8'));
  // Keep the equipment tool above the seasonal Codex goal with the same name.
  const rows = [
    [traditional ? '瀏覽全部百科條目' : '浏览全部百科条目', '百科', '/marathon-lore/entries/'],
    [traditional ? '閃現增幅' : translate ? translate('闪刷加成') : '闪刷加成', '装备图鉴', '/flash-boosts/', '远征闪刷加成 Flash Boosts'],
  ];
  for (const category of await read('marathon-lore/content/index.json')) {
    for (const { entry, section, url, viewUrl } of collectLoreEntries(await read(category.module))) {
      rows.push([entry.title, `百科 · ${category.title} / ${section.title}`, viewUrl]);
      for (const [i, log] of (entry.logs || []).entries()) {
        const order = entry.logs.length > 1 ? ` · ${i + 1}/${entry.logs.length}` : '';
        const group = translate ? 'Codex log' : '百科日志';
        rows.push([log.title, `${group} · ${section.title} / ${entry.title}${order}`,
          interactiveLoreUrl(url, log.id), normalizeTagList(log.meta).join(' ')]);
      }
    }
  }
  for (const item of (await read('news/data/news-index.json')).items) {
    rows.push([item.title, '最近消息', item.localPath]);
  }
  for (const zone of (await read('map/atlas/zones.json')).zones) {
    rows.push([zone.name, '互动地图', `/map/${zone.slug}/`, zone.en]);
  }
  rows.push([traditional ? 'ONI · 疾行開局通訊' : translate ? 'ONI · Run intros' : 'ONI · 疾行开局通讯', '互动地图', '/map/intros/', '开场语音 开局播报 台词 广播']);
  rows.push([traditional ? '杜蘭德爾 · 異常訊號覆蓋' : translate ? 'Durandal · Signal overrides' : '杜兰德尔 · 异常信号覆盖', '互动地图', '/map/intros/?group=override', 'Durandal 开局通讯 开局播报 语音']);
  for (const item of (await read('equipment/equipment.json')).items) {
    // site-ui restores the shared label from the URL, keeping every tier searchable.
    rows.push([item.name, item.tier, '/equipment/#' + item.id, item.en]);
  }
  for (const faction of (await read('factions/data.json')).factions) {
    for (const node of faction.nodes) {
      rows.push([node.levels[0].title, `阵营升级 · ${faction.name}`, `/factions/#${faction.id}/${node.id}/1`, faction.en]);
    }
  }
  for (const faction of (await read('contracts/data.json')).factions) {
    for (const type of ['priority', 'standard', 'target', 'vip']) {
      for (const contract of faction[type].flat()) {
        // As with equipment tiers, site-ui supplies the common label once.
        rows.push([contract.name, faction.name, '/contracts/#' + contract.id, contract.en]);
      }
    }
  }
  for (const boost of await read(translate || traditional ? '../flash-boosts/boosts.json' : 'flash-boosts/boosts.json')) {
    rows.push([traditional ? boost.name.tw : translate ? boost.name.en : boost.name.cn, '远征闪刷加成', '/flash-boosts/#boost=' + boost.slug, boost.name.en + ' ' + boost.name.tw]);
  }
  for (const item of (await read('store/content/modules/store.json')).items) {
    if (item.availability !== 'archive') {
      const label = item.category.replace('武器挂件', '武器挂坠');
      const keywords = [item.origin, label !== item.category && item.category].filter(Boolean).join(' ');
      rows.push([item.title, '外观 · ' + label, '/store/#catalog/' + encodeURIComponent(item.id), keywords]);
    }
  }
  if (translate) {
    const chinese = JSON.parse(await fs.readFile(path.join(publicDir, '../site-search.json'), 'utf8'));
    const names = new Map(chinese.map(row => [row[2], row[0]]));
    for (const row of rows) {
      row[1] = translate(row[1]);
      const url = row[2].replace(/^\/en\//, '/');
      if (!names.has(url)) throw new Error('Unpaired search link: ' + url);
      row[2] = '/en' + url;
      row[3] = url.includes('/__variant_a/') || url.startsWith('/store/')
        ? [names.get(url), row[3]].filter(Boolean).join(' ') : names.get(url);
    }
    rows[0][0] = translate(rows[0][0]);
  }
  await fs.writeFile(path.join(publicDir, 'site-search.json'), JSON.stringify(rows));
}
