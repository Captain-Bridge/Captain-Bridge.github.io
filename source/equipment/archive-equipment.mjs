const rarityOrder = ['基础型', '标准', '强化', '豪华', '卓越', '尊享', '秘藏'];

export const quality = item => item.rarity || item.tier;
export const implantKey = item => item.type + '/' + item.name;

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
  for (const series of [weapons, implants]) {
    for (const variants of series.values()) variants.sort(byRarity);
  }
  categories.set('weapon', [...weapons.values()].flat());
  categories.set('implant', [...implants.values()].flat());
  return { categories, weapons, implants };
}

// 按具体品质筛选后再合并目录行，默认打开匹配的最低品质。
export function directoryRows(kind, matches) {
  return kind === 'implant' ? [...group(matches, implantKey).values()] : matches.map(item => [item]);
}
