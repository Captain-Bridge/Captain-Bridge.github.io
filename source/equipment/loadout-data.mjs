import { buildValue, parseBuild } from '../flash-boosts/boost-data.mjs';

export const fitsShell = (item, shell) => !item.shell || item.shell.toLowerCase() === shell;
export const weaponSlot = item => item.kind === 'weapon' && item.panel && !item.mode;
export const isLoadout = () => /^#loadout(?:=|&|$)/.test(location.hash);

// Subtract displayed values, not raw stat points or independently rounded
// mod effects. Percentage fields are differences in percentage points.
export function panelChanges(before, after) {
  const changes = [];
  for (const [name, value] of Object.entries(after)) {
    const delta = Math.round((Number(value) - Number(before[name])) * 100) / 100;
    if (Number.isFinite(delta) && delta) changes.push({ name, before: before[name], after: value, delta });
  }
  return changes;
}

// Only inventory IDs, slot positions and boost ranks cross the URL / storage boundary.
export function encodeLoadout(plan) {
  const parts = ['loadout=' + plan.shell];
  plan.weapons.forEach((weapon, i) => {
    if (weapon) parts.push('w' + (i + 1) + '=' + [weapon.id, ...weapon.mods].join(',').replace(/,+$/, ''));
  });
  const styles = [plan.shellStyle, ...plan.weapons.map(slot => slot?.style)];
  if (styles.some(Boolean)) parts.push('styles=' + styles.join(',').replace(/,+$/, ''));
  for (const group of ['implants', 'cores']) {
    if (plan[group].some(Boolean)) parts.push(group + '=' + plan[group].join(',').replace(/,+$/, ''));
  }
  if (plan.boosts.size) parts.push('build=' + buildValue(plan.boosts));
  return '#' + parts.join('&');
}

export function loadoutRules(catalog, data, boosts, lang, appearances = []) {
  if (data.build !== catalog.build) throw new Error('Equipment build mismatch');
  const en = lang === 'en';
  const parts = en ? ['Head', 'Torso', 'Legs', 'Shield'] : ['头部', '躯干', '腿部', '护盾'];
  const shells = new Map(data.shells.map(shell => [shell.id, shell]));
  const index = new Map(catalog.items.map(item => [item.id, item]));
  const rarities = Object.keys(catalog.colors);
  const modPoints = mod => data.rarity?.points[rarities.indexOf(mod.tier)];
  const flash = new Map(boosts.map(item => [item.slug, item]));
  // Shell IDs are strings and weapon frames are numbers. Never match by display name.
  const looks = new Map();
  for (const item of appearances) {
    const key = item.shell ?? item.frame;
    if (key == null || item.availability === 'archive') continue;
    if (!looks.has(key)) looks.set(key, new Map());
    looks.get(key).set(item.code, { ...item, title: item.title[Number(en)], origin: item.origin[Number(en)] });
  }
  const styleFor = (key, code) => looks.get(key)?.get(code);
  const eligible = (id, pool) => catalog.pools[pool].includes(id);
  const partIndex = item => parts.indexOf(item.type);

  function weapon(id, mods = [], style = '') {
    const item = index.get(id);
    if (!item || !weaponSlot(item)) return null;
    return { id, style: styleFor(item.frame, style)?.code || '',
      mods: (item.pools || []).map((pool, i) => eligible(mods[i], pool) ? mods[i] : '') };
  }

  // Recompute per slot, even when both weapons use the same catalog entry.
  // A unique weapon can have fixed mods that aren't listed in its visible preset.
  function weaponQuality(slot) {
    if (!slot) return null;
    const item = index.get(slot.id);
    const thresholds = data.rarity?.thresholds[slot.id];
    if (!thresholds) return { tier: item.rarity || item.tier, score: data.rarity?.fixed[slot.id] };
    const score = slot.mods.reduce((total, id) => total + (id ? modPoints(index.get(id)) : 0), 0);
    const level = thresholds.filter(min => score >= min).length;
    return { tier: rarities[level], score };
  }

  function decode(hash) {
    const fields = new URLSearchParams(hash.replace(/^#/, ''));
    const shell = shells.get(fields.get('loadout'))?.id || data.shells[0].id;
    const ids = key => (fields.get(key) || '').split(',').map(id => id.toUpperCase());
    const implants = ids('implants'), cores = ids('cores');
    const styles = ids('styles');
    const build = parseBuild(fields.get('build'), flash);
    return {
      shell,
      shellStyle: styleFor(shell, styles[0])?.code || '',
      weapons: ['w1', 'w2'].map((key, i) => {
        const [id, ...mods] = ids(key);
        return weapon(id, mods, styles[i + 1]);
      }),
      implants: parts.map((part, i) => {
        const item = index.get(implants[i]);
        return item?.kind === 'implant' && item.type === part ? item.id : '';
      }),
      cores: [0, 1].map(i => {
        const item = index.get(cores[i]);
        return item?.kind === 'core' && fitsShell(item, shell) && cores.indexOf(item.id) === i ? item.id : '';
      }),
      boosts: new Map([...build].filter(([slug]) => fitsShell(flash.get(slug), shell))),
    };
  }

  // The panel export indexes localized columns in their original display order.
  // Combine raw points before applying each curve. Rounded previews aren't additive.
  function panel(slot) {
    const base = index.get(slot.id).panel;
    const result = { ...base };
    const names = Object.keys(base);
    for (const [column, stats, curve] of data.panels[slot.id] || []) {
      const key = stats.map(stat => slot.mods.reduce((sum, id) =>
        sum + (data.deltas[id]?.[stat] || 0), 0)).join(',');
      if (Object.hasOwn(curve, key)) result[names[column]] = curve[key];
    }
    return result;
  }

  function previewMod(slot, position, id) {
    const mods = slot.mods.slice();
    mods[position] = id;
    const candidate = { id: slot.id, mods };
    const equipped = slot.mods[position] === id;
    // Inspecting the installed part shows what it contributes in this build.
    // A replacement compares against what the player is actually using.
    const baseline = equipped ? { id: slot.id, mods: slot.mods.map((mod, i) => i === position ? '' : mod) } : slot;
    return {
      changes: panelChanges(panel(baseline), panel(candidate)),
      replacing: !!slot.mods[position] && !equipped,
      grades: [weaponQuality(baseline).tier, weaponQuality(candidate).tier],
    };
  }

  function stats(plan) {
    const shell = shells.get(plan.shell);
    return data.attributes.map((names, i) => {
      const name = names[Number(en)], base = shell.points[i];
      const delta = plan.implants.reduce((n, id) => n + (index.get(id)?.stats?.[name] || 0), 0);
      return { name, base, delta, total: base + delta };
    });
  }

  function equipped(plan) {
    return [...plan.weapons.flatMap(slot => slot ? [slot.id, ...slot.mods] : []),
      ...plan.implants, ...plan.cores].filter(Boolean).map(id => index.get(id));
  }

  function conflicts(plan, shell) {
    return [...plan.cores.filter(Boolean).map(id => index.get(id)), ...[...plan.boosts.keys()].map(id => flash.get(id))]
      .filter(item => !fitsShell(item, shell));
  }

  function transfer(hash, saved) {
    const plan = decode(saved);
    const requested = parseBuild(new URLSearchParams(hash.slice(1)).get('build'), flash);
    const required = [...new Set([...requested.keys()].map(key => flash.get(key).shell?.toLowerCase()).filter(Boolean))];
    if (required.length && !required.includes(plan.shell) && shells.has(required[0])) plan.shell = required[0];
    plan.boosts = requested;
    return { plan: decode(encodeLoadout(plan)), removed: conflicts(plan, plan.shell) };
  }

  return { parts, index, shells, flash, looks, styleFor, eligible, partIndex, decode, weapon, weaponQuality, modPoints,
    panel, previewMod, stats, equipped, conflicts, transfer };
}
