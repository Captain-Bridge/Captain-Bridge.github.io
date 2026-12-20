// Build a searchable snapshot from the same public records and previews as the website.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { collectLoreEntries } from '../source/js/archive-data.mjs';
import { effectValues } from '../source/js/effect-values.mjs';
import { equipmentDirectory, directoryRows, modName } from '../source/equipment/archive-equipment.mjs';
import { itemModels } from '../source/equipment/item-models.mjs';

const source = fileURLToPath(new URL('../source/', import.meta.url));
const read = file => readFileSync(join(source, file), 'utf8');
const data = file => JSON.parse(read(file));
const lines = (...parts) => parts.filter(Boolean).join('\n');
const label = (...parts) => parts.filter(Boolean).join(' · ');
const items = list => list?.map(i => i.name + (i.count > 1 ? ' ×' + i.count : '')).join('、');
const text = value => value?.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, '')
  .replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1').replace(/^(?:#{1,6} |---+$)/gm, '')
  .replace(/\*\*/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
const parameters = id => text(effectValues(id, 'cn').replaceAll('</dt>', '  ').replaceAll('</dd>', '\n')
  .replaceAll('</strong>', '\n').replace(/^\s+/gm, ''));
const body = file => file ? text(read(file)) : '';

export function snapshot() {
  const rows = [];
  const add = (group, title, meta, variants) => rows.push({ group, title, meta, variants });
  const gear = data('equipment/equipment.json');
  const kinds = { weapon: '武器', implant: '植入物', core: '核心', mod: '武器配件' };
  for (const [kind, entries] of equipmentDirectory(gear.items).categories) {
    for (const group of directoryRows(kind, entries)) {
      const first = group[0];
      add(kinds[kind], kind === 'mod' ? modName(first) : first.name, first.type, group.map(i => {
        const frame = gear.frames[i.frame];
        const model = frame?.model || itemModels[i.id];
        const stats = i.panel ? Object.entries(i.panel).map(([k,v]) =>
          k + '  ' + v + (k === '精准伤害' ? '×' : gear.units[k] || '')) :
          Object.entries(i.stats || {}).map(([k,v]) => k + '  ' + (v > 0 ? '+' : '') + v);
        return {
          name: i.name, en: i.en, tag: label(i.tier, i.rarity),
          image: model && (frame ? 'equipment/models/' : 'item-models/') + model + '-small.webp',
          link: '/equipment/#' + i.id,
          sections: [lines(i.effect, i.note, i.ammo, i.credits != null && '基础价值  ' + i.credits + ' 信用点'),
            parameters(i.id), stats.length ? lines(i.panel ? '武器面板' : '属性变化（点）', ...stats) : '']
        };
      }));
    }
  }
  for (const b of data('flash-boosts/boosts.json')) {
    const stats = b.stats.map(s => s.label.cn + '  ' + s.values.map(v => v == null ? '—' :
      (s.valuePrefix?.cn ?? s.prefix) + v + s.unit.cn + s.suffix.cn).join(' / '));
    add('闪刷', b.name.cn, '', [{ en: b.name.en, image: b.image?.replace(/^\//, ''),
      link: '/flash-boosts/#boost=' + b.slug, sections: [b.effect.cn, lines(...stats), parameters(b.slug)] }]);
  }
  const contracts = data('contracts/data.json');
  const types = { priority: '优先', standard: '标准', target: '目标', vip: 'VIP' };
  const xp = { listed: '有奖励，点数未标明', rule: '奖励规则含经验，点数未标明', unlisted: '未列出' };
  for (const f of contracts.factions) {
    for (const [type, category] of Object.entries(types)) {
      for (const group of f[type]) {
        add('合约', group[0].name, label(f.name, category), group.map(c => {
          const rep = c.objectives.reduce((sum, o) => sum + (o.reputation || 0), c.reputation || 0);
          const rewards = items(c.rewards.map(r => ({ ...r, name: r.name || contracts.items[r.item].name })));
          return { name: c.name, en: c.en, tag: c.level, link: '/contracts/#' + c.id,
            sections: [c.brief, c.description, ...c.objectives.map((o, i) =>
              lines((i + 1) + '. ' + o.text + (o.count > 1 ? ' ×' + o.count : ''),
                (o.suggested || o.zones)?.map(z => contracts.maps[z].name).join(' / '),
                o.tip, ...(o.hints || []).filter(h => h !== o.text && h !== o.tip))),
              lines('合约奖励', rewards, f.name + '声望  ' + (rep ? '+' + rep : '未标明'), '摇篮经验值  ' + xp[c.cradle])] };
        }));
      }
    }
  }
  for (const f of data('factions/data.json').factions) {
    for (const n of f.nodes) {
      add('阵营升级', n.levels[0].title, label(f.name, n.type), n.levels.map((l, i) => ({
        name: l.title, tag: '第 ' + (i + 1) + ' 档', link: '/factions/#' + f.id + '/' + n.id + '/' + (i + 1),
        sections: [l.summary, l.required ? '永久升级 ' + l.required + ' 次' : (l.vip ? 'VIP ' : '') + l.rank + ' 级',
          l.costs?.length && lines('升级消耗', items(l.costs)), l.rewards?.length && lines('解锁奖励', items(l.rewards))]
      })));
    }
  }
  for (const ref of data('marathon-lore/content/index.json')) {
    for (const { entry: e, section, nodePath, url } of collectLoreEntries(data(ref.module))) {
      const context = label(ref.title, section.title);
      const logs = e.logs || [];
      const description = [e.summary, e.note, body(e.bodyFile)].filter(Boolean);
      if (description.length) add('百科', e.title, context, [{ link: url, sections: description }]);
      for (const log of logs) {
        const path = [ref.id, section.id, ...nodePath, '__variant_a', log.id].map(encodeURIComponent).join('/');
        add('日志', log.title, label(context, e.title), [{ link: '/marathon-lore/#marathon-lore/' + path,
          sections: [log.meta?.join('　'), body(log.bodyFile)] }]);
      }
    }
  }
  for (const row of rows) {
    for (const v of row.variants) {
      v.sections = v.sections.filter(Boolean);
      if (!row.title || !v.sections.length || v.sections.some(s => typeof s !== 'string' || /undefined|\[object Object\]/.test(s)))
        throw Error('Invalid snapshot entry ' + v.link);
    }
  }
  return rows;
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Rebuilding unchanged data on another day must not trigger a download.
export function encodeSnapshot(rows, previews, date) {
  const schema = 1;
  const revision = sha256(JSON.stringify({ schema, rows, previews }));
  const bytes = Buffer.from(JSON.stringify({ schema, revision, date, rows, previews }));
  if (!rows.length || bytes.length > 16 * 1024 * 1024) throw Error('Invalid offline snapshot size');
  const version = { schema, revision, size: bytes.length, sha256: sha256(bytes) };
  return { bytes, version };
}

export function writeSnapshot(out, assets = source) {
  const rows = snapshot();
  const previews = {};
  for (const { variants } of rows) for (const { image } of variants) {
    if (!image || Object.hasOwn(previews, image)) continue;
    if (!/^(equipment\/models|item-models|flash-boosts\/images|factions\/rewards)\/[\w-]+\.webp$/.test(image))
      throw Error('Unexpected offline preview: ' + image);
    previews[image] = 'data:image/webp;base64,' + readFileSync(join(assets, image), 'base64');
  }
  const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const { bytes, version } = encodeSnapshot(rows, previews, date);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'index.json'), bytes);
  writeFileSync(join(out, 'version.json'), JSON.stringify(version));
  console.log(rows.length + ' rows, ' + Object.keys(previews).length + ' previews, revision ' + version.revision.slice(0, 12));
  return version;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = resolve(process.argv[2]);
  writeSnapshot(out);
  copyFileSync(join(source, 'fonts/Maratype.otf'), join(out, 'maratype.otf'));
}
