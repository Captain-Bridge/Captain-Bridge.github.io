const rarityOrder = ['基础型', '标准', '强化', '豪华', '卓越', '尊享', '秘藏'];

export const quality = item => item.rarity || item.tier;
export const implantKey = item => item.type + '/' + item.name;

// 仅去除武器配件名末尾的等级。保留瞄具倍率、英文单词和型号中的数字。
const levelSuffix = /(?<![A-Za-z])(?:I{1,3}|[ⅠⅡⅢ])$/u;
const withoutLevel = name => name.replace(levelSuffix, '').trimEnd();
export const modLevel = item => item.kind === 'mod' ? item.name.match(levelSuffix)?.[0] || '' : '';
export const modName = item => withoutLevel(item.name);
export const modKey = item => JSON.stringify([item.type, modName(item), withoutLevel(item.en)]);

function rank(item) {
  const position = rarityOrder.indexOf(quality(item));
  // 弹药受限等没有常规品质的版本放在同系列末尾。
  return position < 0 ? rarityOrder.length : position;
}

function byRarity(a, b) {
  return rank(a) - rank(b);
}

// Map 保留各系列首次出现的顺序，品质相同时沿用游戏内的排列。
function group(items, key) {
  const groups = new Map();
  for (const item of items) {
    const id = key(item);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(item);
  }
  return groups;
}

export function equipmentDirectory(items) {
  const categories = group(items, item => item.kind);
  const weapons = group(categories.get('weapon'), item => item.frame);
  const implants = group(categories.get('implant'), implantKey);
  const mods = group(categories.get('mod'), modKey);
  for (const [kind, series] of [['weapon', weapons], ['implant', implants], ['mod', mods]]) {
    for (const variants of series.values()) variants.sort(byRarity);
    categories.set(kind, [...series.values()].flat());
  }
  return { categories, weapons, implants, mods };
}

// 按具体品质筛选后再合并目录行，默认打开匹配的最低品质。
export function directoryRows(kind, matches) {
  const key = kind === 'implant' ? implantKey : kind === 'mod' ? modKey : null;
  return key ? [...group(matches, key).values()] : matches.map(item => [item]);
}
