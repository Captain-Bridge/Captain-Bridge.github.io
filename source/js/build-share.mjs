import { escapeHtml as esc } from './archive-markdown.mjs';
import { openImageShare } from './lore-share.mjs';
import { effectValues } from './effect-values.mjs';
import { MAX_BOOSTS, statValue } from '../flash-boosts/boost-data.mjs';

const art = src => src ? `<img src="${esc(src)}" alt="">` : '';
const accent = tier => `data-panel data-accent data-grade="${tier || 0}"`;
const heading = (label, count = '') => `<div class="bs-heading"><b>${esc(label)}</b><span>${esc(count)}</span></div>`;

// Snapshot the plan, independent of the mobile drawer, filters and collapsed panels.
function sheet({ code, title, subtitle, caption, image, cover, body, lang }) {
  const el = document.createElement('div');
  el.className = 'lore-sheet build-sheet';
  el.lang = lang === 'cn' ? 'zh-CN' : lang === 'tw' ? 'zh-TW' : 'en';
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<div class="ls-top"><div class="ls-brand">MARATHON</div><div>${code}</div></div>
    <div class="ls-head">
      <div class="ls-caption"><div class="ls-path">${esc(subtitle)}</div>
        <div class="ls-title">${esc(title)}</div><div class="bs-caption">${esc(caption)}</div></div>
      ${image ? `<div class="bs-portrait${cover ? ' cover' : ''}">${art(image)}</div>` : ''}
    </div>
    <div class="ls-body">${body}</div>
    <div class="ls-bottom"><div>MARATHON.UESC.TOP</div><div>UESC  //  ${code.split(' ')[0]}</div></div>`;
  document.body.append(el);
  return el;
}

function boostStats(boost, level, lang) {
  return boost.stats.filter(stat => stat.values[level] != null)
    .map(stat => `${stat.label[lang]} ${statValue(stat, level, lang)}`).join('   /   ');
}

export function shareBoosts(entries, lang, copy, requirements, single = false) {
  if (!entries.length) return;
  const first = entries[0].boost;
  const title = single ? first.name[lang] : copy.title;
  const name = single ? title : title + ' · ' + copy.build;
  return openImageShare(name, () => {
    const body = entries.map(({ boost, copies }) => {
      const level = copies - 1;
      const tier = boost.tiers[level];
      const stats = single ? boost.tiers.map((value, index) =>
        `<div class="bs-level" ${accent(value)}><b>${esc(copy.tiers[value])}</b>
          <span>${esc(boostStats(boost, index, lang))}</span></div>`).join('')
        : `<div class="bs-values">${esc(boostStats(boost, level, lang))}</div>`;
      return `<div class="bs-effect" ${accent(single ? boost.rarity : tier)}>
        ${single ? '' : `<div class="bs-row">${art(boost.image)}<strong>${esc(boost.name[lang])}</strong>
          <b>${esc(copy.tiers[tier])}</b></div>`}
        <div class="bs-copy">${esc(boost.effect[lang])}</div>
        ${stats}${effectValues(boost.slug, lang, single ? undefined : level)}
        <div class="bs-note">${esc(requirements(boost, copy).join(' · '))}</div>
      </div>`;
    }).join('');
    return sheet({ code: single ? 'FLASH  //  BOOST' : 'FLASH  //  BUILD', title, lang,
      subtitle: single ? copy.title : copy.build, image: single && first.image,
      caption: single ? copy.tags[first.tag] : entries.length + ' / ' + MAX_BOOSTS, body });
  }, lang);
}

export function shareLoadout({ plan, rules, language, image, rarities }) {
  const en = language === 'en';
  const t = (zh, english) => en ? english : zh;
  const shell = rules.shells.get(plan.shell);
  const shellName = shell.name[Number(en)];
  const title = t('配装模拟', 'Loadout');
  return openImageShare(shellName + ' · ' + title, () => {
    const style = rules.styleFor(shell.id, plan.shellStyle);
    const quality = item => item.rarity || item.tier;
    const rank = item => rarities.indexOf(quality(item)) + 1;
    const total = rules.equipped(plan).reduce((sum, item) => sum + item.credits, 0);
    const empty = t('未装备', 'Empty');
    const guns = plan.weapons.map((slot, i) => {
      const gun = rules.index.get(slot?.id);
      const label = t('武器 ', 'Weapon ') + (i + 1);
      if (!gun) return `<div class="bs-empty" data-panel>${label}　/　${empty}</div>`;
      const look = rules.styleFor(gun.frame, slot.style);
      const parts = (gun.preset || slot.mods).map(id => rules.index.get(id)).filter(Boolean);
      const { tier, score } = rules.weaponQuality(slot);
      const detail = [label, gun.tier, tier !== gun.tier && tier,
        score != null && score + t(' 分', ' pts'), look?.title].filter(Boolean).join(' · ');
      return `<div class="bs-gun" ${accent(rarities.indexOf(tier) + 1)}>
        <div class="bs-row">${art(look?.detailImage || image(gun))}
          <div><b>${esc(detail)}</b><strong>${esc(gun.name)}</strong></div></div>
        ${parts.length ? `<div class="bs-parts">${parts.map(part =>
          `<div ${accent(rank(part))}>${art(image(part))}<div>${esc(part.name)}<b>${esc(quality(part))}</b></div></div>`).join('')}</div>` : ''}
      </div>`;
    }).join('');
    const equipment = (ids, names) => `<div class="bs-grid">${ids.map((id, i) => {
      const item = rules.index.get(id);
      return item ? `<div class="bs-slot" ${accent(rank(item))}>${art(image(item))}
          <div><b>${esc(names[i])} · ${esc(quality(item))}</b><strong>${esc(item.name)}</strong></div></div>`
        : `<div class="bs-empty" data-panel>${esc(names[i])}　/　${empty}</div>`;
    }).join('')}</div>`;
    const boosts = [...plan.boosts].map(([slug, copies]) => {
      const boost = rules.flash.get(slug);
      const tier = boost.tiers[copies - 1];
      const value = boostStats(boost, copies - 1, language);
      return `<div class="bs-slot" ${accent(tier)}>${art(boost.image)}
        <div><b>${esc(rarities[tier - 1])}</b><strong>${esc(boost.name[language])}</strong>
        ${value ? `<div class="bs-note">${esc(value)}</div>` : ''}</div></div>`;
    });
    const stats = rules.stats(plan).map(row =>
      `<div data-panel><span>${esc(row.name)}</span><b>${row.delta ? (row.delta > 0 ? '+' : '') + row.delta : ''}</b><strong>${row.total}</strong></div>`);
    const body = heading(t('武器与配件', 'Weapons & mods'), '01') + guns +
      heading(t('植入物与护盾', 'Implants & shield'), '02') + equipment(plan.implants, rules.parts) +
      heading(t('核心', 'Cores'), '03') + equipment(plan.cores, plan.cores.map((_, i) => t('核心 ', 'Core ') + (i + 1))) +
      (boosts.length ? heading(t('远征闪刷', 'Flash Boosts'), boosts.length + ' / ' + MAX_BOOSTS) +
        `<div class="bs-grid">${boosts.join('')}</div>` : '') +
      heading(t('外壳属性', 'Shell stats'), t('加成 / 合计', 'Mod / Total')) +
      `<div class="bs-stats">${stats.join('')}</div>
       <div class="bs-note">${t('仅计入外壳基础点数、植入物和护盾。', 'Includes base shell points, implants and shield only.')}</div>`;
    return sheet({ code: 'RUNNER  //  LOADOUT', title: shellName, lang: language,
      subtitle: [title, style?.title].filter(Boolean).join('  /  '), image: style?.detailImage || shell.image,
      cover: style?.shellArt, caption: t('装备基础价值', 'Gear value') + '  ' + total.toLocaleString('en-US') + ' CR', body });
  }, language);
}
