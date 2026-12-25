import { escapeHtml as esc } from '../js/archive-markdown.mjs';
import { effectValues } from '../js/effect-values.mjs';
import { shareLoadout } from '../js/build-share.mjs';
import { buildValue, MAX_BOOSTS, statValue } from '../flash-boosts/boost-data.mjs';
import { encodeLoadout, fitsShell, isLoadout, loadoutRules, panelChanges, weaponSlot } from './loadout-data.mjs';

const storageKey = 'marathon.gear.loadout.v1';
const version = new URL(import.meta.url).search;
const glyphs = {
  weapon: 'M2 9h7l2-2h5v2h6v2h-7v3h-3v-3h-2l-2 6H5l1-6-4 2zM13 6V4h3',
  head: 'M5 13V7l4-4h6l4 4v6l-3 6-4 2-4-2zM5 10h14M8 10l2 4h4l2-4M12 17v4',
  torso: 'M4 5l5-2 3 3 3-3 5 2-2 7 1 7-7 2-7-2 1-7zM6 12l6 2 6-2M12 6v8',
  legs: 'M5 3h14l-1 9 1 8-4 1-3-13-3 13-4-1 1-8zM6 6h12',
  shield: 'M4 4l8-2 8 2v9l-8 8-8-8zM7 7h10v5l-5 5-5-5z',
  core: 'M12 2l9 5v10l-9 5-9-5V7zM12 7l4 2.5v5L12 17l-4-2.5v-5zM12 2v5m9 10-5-3M3 17l5-3',
  flash: 'M14 2H7l-3 11h6l-1 9L20 9h-8z',
};
const icon = type => `<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.5"><path d="${glyphs[type]}"/></svg>`;
const signed = n => n > 0 ? '+' + n : String(n);
const lowerIsBetter = new Set(['腰射散布', '瞄准散布', '移动失准', '装备速度', '瞄准速度', '重量', '后坐力', '填装速度', '伏特消耗', '充能时间', '散布角度',
  'Hipfire Spread', 'ADS Spread', 'Moving Inaccuracy', 'Equip Speed', 'ADS Speed', 'Weight', 'Recoil', 'Reload Speed', 'Volt Drain', 'Charge Time', 'Spread Angle']);
const neutral = new Set(['缩放', 'Zoom', '蹲伏散布加成', 'Crouch Spread Bonus']);
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[\s-]/g, '');

async function fetchData(path) {
  const response = await fetch(path + version);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

export function setupLoadout({ catalog, directory, app, modelImage, symbol, grade, unit, explain, closeTerm, language }) {
  const en = language === 'en';
  const traditional = document.documentElement.lang === 'zh-Hant';
  const boostLanguage = traditional ? 'tw' : language;
  const t = (zh, english) => en ? english : zh;
  const host = document.getElementById('gear-loadout');
  const toggle = document.getElementById('gear-mode');
  const dialog = document.getElementById('gear-picker');
  const title = document.querySelector('.gear-head h1');
  const original = title.textContent;
  const flashPage = en ? '/en/flash-boosts/' : '/flash-boosts/';
  const rarities = Object.keys(catalog.colors);
  const shellName = shell => shell.name[Number(en)];
  const weaponName = i => t('武器 ', 'Weapon ') + (i + 1);
  const coreName = i => t('核心 ', 'Core ') + (i + 1);
  const boostName = t('远征闪刷', 'Flash Boosts');
  const nameOf = item => item.slug ? item.name[boostLanguage] : item.name;
  const tier = item => item.rarity || item.tier;
  const image = item => item.slug ? item.image : modelImage(item, true) || symbol(item);
  const labels = ['head', 'torso', 'legs', 'shield'];
  const back = t('返回图鉴', 'Catalog');
  const weapons = directory.categories.get('weapon').filter(weaponSlot);
  const families = new Map();
  for (const group of [directory.implants, directory.mods]) {
    for (const variants of group.values()) {
      for (const item of variants) families.set(item, variants);
    }
  }
  let rules, plan, loading, lastHash = '', picker, page = 0;

  function load() {
    if (!loading) {
      loading = Promise.all([fetchData('/equipment/loadout.json'), fetchData('/flash-boosts/boosts.json'),
        fetchData('/equipment/appearances.json')])
        .then(([data, boosts, appearances]) => {
          if (appearances.build !== catalog.build) throw new Error('Appearance build mismatch');
          rules = loadoutRules(catalog, data, boosts, language, appearances.styles);
        }).catch(error => {
          loading = null;
          throw error;
        });
    }
    return loading;
  }

  function saved() {
    try { return localStorage.getItem(storageKey) || ''; } catch { return ''; }
  }

  // Following someone else's link leaves the local draft alone until an edit.
  function commit(message = '', focus) {
    const hash = encodeLoadout(plan);
    let stored = true;
    try { localStorage.setItem(storageKey, hash); } catch { stored = false; }
    history.replaceState(history.state, '', hash);
    render(message || (stored ? '' : t('浏览器未允许本地保存，请复制配装链接。', 'Storage unavailable. Copy the link to keep this loadout.')));
    if (focus) host.querySelector(focus)?.focus({ preventScroll: true });
  }

  function sync() {
    const active = isLoadout();
    const request = ++page;
    closeTerm();
    if (dialog.open) dialog.close();
    app.hidden = active;
    host.hidden = !active;
    toggle.textContent = active ? '← ' + back : t('配装模拟', 'Loadout');
    toggle.setAttribute('aria-expanded', String(active));
    title.textContent = active ? t('配装模拟', 'Loadout') : original;
    if (!active) return false;
    host.innerHTML = `<p role="status">${t('正在读取外壳数据…', 'Loading shells…')}</p>`;
    load().then(() => {
      if (page !== request) return;
      const hash = location.hash;
      const incoming = new URLSearchParams(hash.slice(1));
      let message = '';
      if (!incoming.get('loadout') && incoming.has('build')) {
        const result = rules.transfer(hash, plan ? encodeLoadout(plan) : saved());
        plan = result.plan;
        message = t('已带入闪刷', 'Flash Boosts imported');
        if (result.removed.length) message += t('，外壳不符，已略过 ', '. Skipped incompatible items — ') + result.removed.map(nameOf).join(' / ');
      } else if (incoming.get('loadout') || !plan) {
        plan = rules.decode(incoming.get('loadout') ? hash : saved());
      }
      history.replaceState(history.state, '', encodeLoadout(plan));
      render(message);
    }).catch(error => {
      console.error(error);
      if (page === request) host.innerHTML = `<button class="gear-text" data-retry>${t('配装数据加载失败，点击重试', 'Could not load data. Retry')}</button>`;
    });
    return true;
  }

  function enter(item) {
    lastHash = location.hash;
    history.pushState(null, '', '#loadout');
    sync();
    window.scrollTo(0, 0);
    if (item) {
      const request = page;
      loading.then(() => { if (page === request) offer(item); }, () => {});
    }
  }

  const styleName = slot => slot === 'shell' ? t('外壳外观', 'Shell style') : t('武器外观', 'Weapon style');
  const standard = t('默认外观', 'Default');

  function styleButton(slot, key, style) {
    if (!rules.looks.has(key)) return '';
    return `<button type="button" class="kit-look" data-look="${slot}" aria-haspopup="dialog">
      <span>${styleName(slot)}</span><strong>${esc(style?.title || standard)}</strong><b aria-hidden="true">⌄</b></button>`;
  }

  function chooseStyle(slot) {
    const shell = slot === 'shell';
    const gun = shell ? null : plan.weapons[Number(slot)];
    const target = shell ? rules.shells.get(plan.shell) : rules.index.get(gun.id);
    const options = rules.looks.get(shell ? target.id : target.frame);
    const selected = shell ? plan.shellStyle : gun.style;
    const name = shell ? shellName(target) : target.name;
    const base = { code: '', title: standard, origin: name, iconImage: shell ? target.image : image(target) };
    picker = { slot, options };
    const cards = [base, ...options.values()].map(item => `
      <button type="button" class="kit-style${item.shellArt ? ' has-art' : ''}" data-style="${item.code}"
        aria-pressed="${item.code === selected}">
        <img loading="lazy" src="${item.iconImage}" alt="">
        <strong>${esc(item.title)}</strong><small>${esc(item.origin)}</small>
      </button>`).join('');
    const prompt = t('搜索外观或来源', 'Search styles or sources');
    openDialog(styleName(slot) + ' / ' + name,
      `<div class="kit-search"><input type="search" aria-label="${prompt}" placeholder="${prompt}">
        <span class="kit-found" role="status"></span></div><div class="kit-styles">${cards}</div>`);
    filterStyles();
    dialog.querySelector('.kit-style[aria-pressed="true"]').scrollIntoView({ block: 'nearest' });
    if (matchMedia('(pointer: fine)').matches) dialog.querySelector('input').focus({ preventScroll: true });
  }

  function filterStyles() {
    const terms = dialog.querySelector('input').value.trim().split(/\s+/).map(normalize);
    let matches = 0;
    for (const card of dialog.querySelectorAll('.kit-style')) {
      const text = normalize(card.textContent);
      card.hidden = !terms.every(term => text.includes(term));
      if (!card.hidden) matches++;
    }
    dialog.querySelector('.kit-found').textContent = matches ? matches + ' / ' + (picker.options.size + 1) : t('无匹配结果', 'No matches');
  }

  function shellArt(shell) {
    const style = rules.styleFor(shell.id, plan.shellStyle);
    return `<section class="kit-portrait${style?.shellArt ? ' has-art' : ''}">
      <div class="kit-ident"><span>RUNNER  //  ${shell.id.toUpperCase()}</span>
        <h2>${esc(shellName(shell))}</h2></div>
      <img class="kit-watermark" src="${symbol({ shell: shell.id })}" alt="">
      <img class="kit-body" src="${style?.detailImage || shell.image}" alt="${esc(style?.title || shellName(shell))}">
      ${styleButton('shell', shell.id, style)}
      <a href="${en ? '/en' : traditional ? '/zh-hant' : ''}/marathon-lore/#marathon-lore/runner/${shell.id}/welcome_center/${shell.id}_extraction">${t('外壳档案', 'Shell dossier')} ↗</a>
      <button class="kit-jump" data-jump=".kit-stats">${t('属性', 'Stats')} ↓</button>
    </section>`;
  }

  function attributes() {
    const rows = rules.stats(plan);
    const scale = Math.max(50, ...rows.map(row => row.total));
    return `<section class="kit-stats"><div class="kit-label"><h2>${t('外壳属性', 'Shell stats')}</h2>
        <span>${t('基础 / 加成 / 合计', 'Base / Mod / Total')}</span></div>
      <dl>${rows.map(({ name, base, delta, total }) => `<div>
        <dt>${explain(name)}</dt>
        <dd><span>${base}</span><span class="${delta < 0 ? 'loss' : delta ? 'gain' : ''}">${delta ? signed(delta) : '·'}</span><b>${total}</b></dd>
        <i aria-hidden="true" style="--base:${base/scale*100}%;--total:${Math.max(total, 0)/scale*100}%" class="${delta < 0 ? 'loss' : ''}"></i>
      </div>`).join('')}</dl>
      <p>${t('合计为基础点数与植入物、护盾加减点之和。未计入摇篮、触发效果和实战上下限。',
        'Raw points from the shell, implants and shield. Excludes Cradle, triggered effects and in-game caps.')}</p>
      ${plan.implants.map(id => rules.index.get(id)?.note).filter(Boolean).map(note => `<p class="loss">${esc(note)}</p>`).join('')}
      <button class="kit-jump" data-jump=".kit-bays">${t('返回装备', 'Back to gear')} ↑</button>
    </section>`;
  }

  function slot(key, name, type, item, { copies, style, weapon } = {}) {
    const quality = weapon?.tier || (item?.slug ? rarities[item.tiers[copies - 1] - 1] : item && tier(item));
    const label = weapon && quality !== item.tier ? name + ' · ' + item.tier : name;
    const description = item ? nameOf(item) : t('选择', 'Select');
    return `<button class="kit-slot ${item ? 'filled' : ''}" data-slot="${key}" data-tier="${esc(quality)}"
      aria-label="${esc([label, description, quality].filter(Boolean).join(' · '))}" aria-haspopup="dialog">
      ${item ? `<img src="${style?.detailImage || image(item)}" alt="">` : icon(type)}
      <span><small>${esc(label)}</small>${item ? `<strong>${esc(description)}</strong><em>${esc(quality)}</em>` : ''}</span>
      ${item ? '' : '<b aria-hidden="true">＋</b>'}
    </button>`;
  }

  function modLabel(pool) {
    const types = new Set(catalog.pools[pool].map(id => rules.index.get(id).type));
    return [...types].join(' / ');
  }

  function presetButtons(weapon, i, active) {
    return (weapon.preset || []).map(id => {
      const mod = rules.index.get(id);
      return `<button type="button" class="kit-part" data-gun="${i}" data-preset="${id}" data-tier="${esc(mod.tier)}"
        ${active ? `aria-pressed="${active === id}"` : 'aria-haspopup="dialog"'}>
        <img src="${image(mod)}" alt="">${esc(mod.name)}</button>`;
    }).join('');
  }

  function inspectPreset({ gun, preset }) {
    const weapon = rules.index.get(plan.weapons[gun].id);
    const mod = rules.index.get(preset);
    const stats = Object.entries(mod.stats || {});
    const switching = dialog.open;
    openDialog(weapon.name + ' · ' + t('固定配件', 'Fixed mods'), `
      ${weapon.preset.length > 1 ? `<div class="kit-parts" role="group" aria-label="${t('查看预装配件', 'Inspect preset mods')}">
        ${presetButtons(weapon, gun, preset)}</div>` : ''}
      <article class="kit-preset" data-tier="${esc(mod.tier)}">
        <header><img src="${modelImage(mod) || symbol(mod)}" alt="">
          <div><small>${esc(mod.tier)} · ${esc(mod.type)}</small><h3>${esc(mod.name)}</h3></div>
        </header>
        <p>${esc(mod.effect)}</p>
        ${stats.length ? `<dl class="gear-stats">${stats.map(([name, value]) =>
          `<div><dt>${esc(name)}</dt><dd class="${value < 0 ? 'loss' : 'gain'}">${signed(value)}</dd></div>`).join('')}</dl>` : ''}
        ${(mod.traits || []).map(({ name, effect }) => `<section><strong>${esc(name)}</strong><p>${esc(effect)}</p></section>`).join('')}
        <footer>${t('固定预装，无法更换。属性点已计入武器面板。', 'Fixed mod. Its stat points are already included in the weapon panel.')}</footer>
      </article>`);
    if (switching) dialog.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
  }

  function deltaTag({ name, delta }) {
    const tone = neutral.has(name) ? '' : (delta < 0) === lowerIsBetter.has(name) ? 'gain' : 'loss';
    return `<b class="kit-delta ${tone}">${signed(delta)}${esc(unit(name))}</b>`;
  }

  function gun(current, i) {
    const item = rules.index.get(current?.id);
    const style = rules.styleFor(item?.frame, current?.style);
    const weapon = rules.weaponQuality(current);
    const button = slot('weapon-' + i, weaponName(i), 'weapon', item, { style, weapon });
    if (!item) return `<div class="kit-gun">${button}</div>`;
    const mods = (item.pools || []).map((pool, j) => {
      const part = rules.index.get(current.mods[j]);
      return `<button class="kit-part" data-slot="mod-${i}-${j}" data-tier="${esc(part?.tier)}" aria-haspopup="dialog"
        title="${esc(part ? part.type + ' · ' + part.tier : modLabel(pool))}">${part ? `<img src="${image(part)}" alt="">${esc(part.name)}` : '＋ ' + esc(modLabel(pool))}</button>`;
    });
    const values = rules.panel(current);
    const differences = new Map(panelChanges(item.panel, values).map(change => [change.name, change]));
    const panel = Object.entries(values).map(([key, value]) => {
      const change = differences.get(key);
      return `<div><dt>${explain(key)}</dt><dd>${esc(value)}<small>${esc(unit(key))}</small>${change ? ' ' + deltaTag(change) : ''}</dd></div>`;
    });
    return `<div class="kit-gun">${button}
      ${styleButton(i, item.frame, style)}
      <div class="kit-parts">${mods.length ? mods.join('') : `<span>${t('固定配置', 'Fixed')}</span>${presetButtons(item, i)}`}</div>
      <details class="kit-inspect" data-fold="gun${i}"><summary>${t('武器面板', 'Weapon stats')} · ${esc(item.ammo || item.type)}</summary>
        <div class="kit-links"><a href="#${item.id}">${esc(item.name)} ↗</a>${item.pools ? t('变化量相对原装', 'Changes from stock') : t('已计入固定预装', 'Includes presets')}</div>
        <dl class="gear-stats gear-panel">${panel.join('')}</dl>
        ${item.missing ? `<p>${t('缺少静态值', 'Unavailable')} · ${esc(item.missing.join(' / '))}</p>` : ''}
      </details></div>`;
  }

  function boostStats(boost, copies) {
    return boost.stats.filter(stat => stat.values[copies-1] != null)
      .map(stat => esc(stat.label[boostLanguage] + ' ' + statValue(stat, copies-1, boostLanguage))).join(' · ');
  }

  function effects(items, boosts) {
    const entries = [...new Set(items), ...boosts];
    if (!entries.length) return '';
    return `<section class="kit-effects"><h2>${t('装备与闪刷效果', 'Gear and boost effects')}</h2>
      <div>${entries.map(item => {
        const copies = plan.boosts.get(item.slug);
        const link = copies ? flashPage + '#boost=' + item.slug + '&build=' + buildValue(plan.boosts) : '#' + item.id;
        const extra = [...(item.traits || []), ...(item.builtIn || []).flatMap(parts => parts.map(([name, effect]) => ({ name, effect })))];
        return `<article><a href="${link}"><img src="${image(item)}" alt="">${esc(nameOf(item))} ↗</a>
          <p>${explain(copies ? item.effect[boostLanguage] : item.effect || '')}</p>
          ${copies ? `<strong>${boostStats(item, copies)}</strong>` : ''}
          ${item.note ? `<p>${esc(item.note)}</p>` : ''}
          ${extra.map(({name, effect}) => `<p><strong>${esc(name)}</strong>　${explain(effect)}</p>`).join('')}
          ${effectValues(item.slug || item.id, language, copies ? copies - 1 : undefined)}</article>`;
      }).join('')}</div></section>`;
  }

  function render(message = '') {
    closeTerm();
    const open = new Set(Array.from(host.querySelectorAll('details[open]'), el => el.dataset.fold));
    const items = rules.equipped(plan);
    const shell = rules.shells.get(plan.shell);
    const boosts = [...plan.boosts.keys()].map(key => rules.flash.get(key));
    const total = items.reduce((sum, item) => sum + item.credits, 0);
    const share = t('复制配装链接', 'Copy loadout link');
    host.innerHTML = `<div class="kit-shells" role="group" aria-label="${t('选择外壳','Select shell')}">
        ${[...rules.shells.values()].map(row => `<button data-shell="${row.id}" aria-pressed="${shell === row}">
          <img src="${symbol({ shell: row.id })}" alt="">${esc(shellName(row))}</button>`).join('')}
      </div>
      <div class="kit-actions"><span>${t('装备基础价值', 'Gear value')} <b>${total.toLocaleString('en-US')}</b> CR</span>
        <button data-clear ${!items.length && !boosts.length && !plan.shellStyle ? 'disabled' : ''}>${t('清空', 'Clear')}</button>
        <button data-share>${share} ↗</button>
        <button data-share-image aria-haspopup="dialog">${t('分享图片', 'Share image')} ↗</button>
      </div>
      <p role="status" class="kit-message">${esc(message)}</p>
      <div class="kit-grid">
        ${shellArt(shell)}
        <div class="kit-bays">
          <section><div class="kit-label"><h2>${t('武器与配件', 'Weapons & mods')}</h2>
            <button data-swap ${plan.weapons.some(Boolean) ? '' : 'disabled'}>⇅ ${t('交换', 'Swap')}</button></div>
            ${plan.weapons.map(gun).join('')}
          </section>
          <section><div class="kit-label"><h2>${t('植入物与护盾', 'Implants & shield')}</h2><span>${plan.implants.filter(Boolean).length} / 4</span></div>
            <div class="kit-implants">${plan.implants.map((id, i) => slot('implant-' + i, rules.parts[i], labels[i], rules.index.get(id))).join('')}</div>
          </section>
          <section><div class="kit-label"><h2>${t('核心', 'Cores')}</h2><span>${esc(shellName(shell))} / ${t('通用', 'Universal')}</span></div>
            <div class="kit-cores">${plan.cores.map((id, i) => slot('core-' + i, coreName(i), 'core', rules.index.get(id))).join('')}</div>
          </section>
          <section><div class="kit-label"><h2>${boostName}</h2>
            <a href="${flashPage}#build=${buildValue(plan.boosts)}">${boosts.length} / ${MAX_BOOSTS} · ${t('闪刷目录', 'Boosts')} ↗</a></div>
            <div class="kit-flash">${Array.from({ length: MAX_BOOSTS }, (_, i) => slot('boost-' + i, boostName + ' ' + (i + 1), 'flash',
              boosts[i], { copies: plan.boosts.get(boosts[i]?.slug) })).join('')}</div>
          </section>
        </div>
        ${attributes()}
      </div>
      <p class="kit-note">${t('选择槽位装配或更换。鲁克无法带入自选装备。预装配件已包含在整枪价值中，闪刷按远征中获得的阶数预览。',
        'Select a slot to equip or replace an item. Rook cannot bring a custom loadout. Fixed mods are included in weapon value. Boosts preview Expedition ranks.')}</p>
      ${effects(items, boosts)}`;
    for (const el of host.querySelectorAll('[data-fold]')) el.open = open.has(el.dataset.fold);
  }

  function openDialog(heading, body) {
    closeTerm();
    dialog.innerHTML = `<div class="kit-dialog-title"><h2 id="picker-heading">${esc(heading)}</h2>
      <button type="button" data-close autofocus aria-label="${t('关闭', 'Close')}">×</button></div>${body}`;
    if (!dialog.open) dialog.showModal();
  }

  function choose(title, text, actions) {
    picker = { actions };
    openDialog(title, `<div class="kit-confirm"><p>${esc(text)}</p>${actions.map(([label], i) =>
      `<button type="button" data-action="${i}">${esc(label)}</button>`).join('')}</div>`);
  }

  function changeShell(id) {
    const affected = rules.conflicts(plan, id);
    const apply = () => {
      plan = rules.decode(encodeLoadout({ ...plan, shell: id }));
      commit('', '[data-shell="' + id + '"]');
    };
    if (affected.length) choose(t('切换外壳', 'Change shell'),
      t('将卸下不兼容的装备和闪刷　', 'Incompatible gear and boosts will be removed — ') + affected.map(nameOf).join(' / '),
      [[t('切换到', 'Switch to ') + shellName(rules.shells.get(id)), apply]]);
    else apply();
  }

  function boostOption(item, level) {
    const copies = level + 1;
    return {
      item, copies, id: item.slug, grade: rarities[item.tiers[level] - 1],
      description: item.effect[boostLanguage], info: boostStats(item, copies),
    };
  }

  function gearOption(item, current, j) {
    let info = '', label = grade(item), quality = tier(item), preview;
    if (item.kind === 'weapon') {
      quality = rules.weaponQuality(current?.id === item.id ? current : rules.weapon(item.id)).tier;
      label = quality === item.tier ? quality : item.tier + ' · ' + quality;
      info = [catalog.frames[item.frame]?.name, item.ammo, item.pools ?
        item.pools.length + t(' 个配件槽', ' mod slots') : t('固定配置', 'Fixed')].filter(Boolean).join(' · ');
    } else if (item.kind === 'mod' && current) {
      preview = rules.previewMod(current, j, item.id);
      info = preview.changes.map(row => row.name + ' ' + signed(row.delta) + unit(row.name)).join(' · ');
    }
    if (!preview && !info && item.stats) info = Object.entries(item.stats).map(([key, value]) => key + ' ' + signed(value)).join(' · ');
    return { item, id: item.id, grade: quality, label, preview, description: item.effect, info };
  }

  function previewGrade([before, after]) {
    return `<span class="kit-preview">${t('整枪', 'Weapon')}
      ${before !== after ? `<span>${esc(before)}</span> →` : ''}
      <span data-tier="${esc(after)}">${esc(after)}</span></span>`;
  }

  function modSummary({ changes, replacing, grades }) {
    const basis = replacing ? t('替换当前配件', 'Replacing current mod') : t('相对空槽', 'From empty slot');
    return `${previewGrade(grades)}<span class="kit-changes"><small>${basis}</small>${changes.length
      ? changes.map(change => `<span>${esc(change.name)} ${deltaTag(change)}</span>`).join('')
      : t('常驻面板无变化', 'No persistent stat change')}</span>`;
  }

  function modDetails({ item, preview, description }) {
    const stats = Object.entries(item.stats || {});
    const traits = (item.traits || []).filter(row => row.effect && row.effect !== description);
    return `<details class="kit-mod-details"><summary>${t('配件详情', 'Mod details')}<span>${esc(item.name)} · ${esc(item.tier)}</span></summary>
      ${description ? `<p>${esc(description)}</p>` : ''}
      ${traits.map(row => `<p><strong>${esc(row.name)}</strong>　${esc(row.effect)}</p>`).join('')}
      ${preview.changes.length ? `<strong>${t('装配前后', 'Before and after')}</strong>
        <dl>${preview.changes.map(({ name, before, after }) =>
          `<div><dt>${esc(name)}</dt><dd>${esc(before)} → ${esc(after)}${esc(unit(name))}</dd></div>`).join('')}</dl>` : ''}
      ${preview.changes.some(row => unit(row.name) === '%') ? `<p>${t('百分比属性的变化量按百分点计算。', 'Changes to percentage stats are in percentage points.')}</p>` : ''}
      ${stats.length ? `<strong>${t('模组属性点', 'Mod stat points')}</strong><dl>${stats.map(([name, value]) =>
        `<div><dt>${esc(name)}</dt><dd>${signed(value)}</dd></div>`).join('')}</dl>` : ''}
    </details>`;
  }

  function choiceRow(variants, option) {
    const { item, description, info, copies, selected, preview } = option;
    const hint = item.slug ? (item.shell && shellName(rules.shells.get(plan.shell))) : item.type;
    const variantButtons = variants.length < 2 ? '' : `<div class="kit-ranks" role="group" aria-label="${t('预览品质', 'Preview tier')}">
      ${variants.map(row => `<button type="button" data-rank="${row.index}" data-tier="${esc(row.grade)}"
        aria-pressed="${row === option}">${esc(row.grade)}${row.selected ? ' ✓' : ''}</button>`).join('')}</div>`;
    return `<button class="kit-choice" type="button" data-choice="${option.index}" data-tier="${esc(option.grade)}"
      aria-pressed="${selected}"><img loading="lazy" src="${image(item)}" alt="">
      <span><small>${esc(option.label || option.grade)}${hint ? ' · ' + esc(hint) : ''}
      ${item.unlock ? ' · ' + esc(item.unlock) : ''}${copies ? '' : ' · ' + item.credits.toLocaleString('en-US') + ' CR'}</small>
      <strong>${esc(nameOf(item))}</strong>
      ${preview ? modSummary(preview) : ''}
      ${description && (!preview || !preview.changes.length) ? `<span>${esc(description)}</span>` : ''}
      ${!preview && info ? `<b>${esc(info)}</b>` : ''}
      ${item.note ? `<span class="loss">${esc(item.note)}</span>` : ''}
      </span><em>${selected ? '✓' : t('装配','Equip')}</em></button>${variantButtons}${preview ? modDetails(option) : ''}`;
  }

  function showOptions() {
    const text = dialog.querySelector('input').value;
    const terms = text.trim().split(/\s+/).map(normalize);
    const visible = picker.options.filter(option => (!picker.filter || picker.filter === option.group) &&
      terms.every(term => option.keywords.includes(term)));
    const box = dialog.querySelector('.kit-choices');
    const groups = new Map();
    for (const option of visible) {
      if (!groups.has(option.family)) groups.set(option.family, []);
      groups.get(option.family).push(option);
    }
    picker.groups = groups;
    dialog.querySelector('.kit-found').textContent = groups.size + ' / ' + picker.count;
    box.innerHTML = [...groups.values()].map(variants => {
      const active = variants.find(row => row.selected) || variants[0];
      return `<div>${choiceRow(variants, active)}</div>`;
    }).join('') || `<p>${t('没有匹配项，试试其他关键词或品质。','No matches. Try a different search or filter.')}</p>`;
    box.scrollTop = 0;
  }

  function pick(title, options, selected, apply, focus) {
    const groups = new Set();
    for (const [i, option] of options.entries()) {
      const { item, id, info, description, copies } = option;
      option.index = i;
      option.family = families.get(item) || item;
      option.selected = id === selected && (!copies || plan.boosts.get(id) === copies);
      option.group = item.kind === 'weapon' || item.kind === 'core' ? item.type : option.grade;
      groups.add(option.group);
      option.keywords = normalize([nameOf(item), item.alias, item.en, item.type, id,
        item.slug ? Object.values(item.name).join(' ') : option.label, item.unlock,
        description, info, ...Object.keys(item.stats || {}), ...(item.aliases || []), ...(item.traits || []).map(trait => trait.name)].join(' '));
    }
    picker = { options, apply, focus, count: new Set(options.map(row => row.family)).size };
    const sorted = [...groups].sort((a,b) => rarities.indexOf(a) - rarities.indexOf(b));
    const filter = ['', ...sorted].map(group => `<button data-filter="${esc(group)}" aria-pressed="${!group}">${esc(group || t('全部','All'))}</button>`).join('');
    openDialog(title, `<div class="kit-search"><input type="search" placeholder="${t('搜索名称、效果或属性', 'Search names, effects or stats')}"
        aria-label="${t('搜索可用装备', 'Search compatible gear')}"><span class="kit-found" role="status"></span>
        ${selected ? `<button type="button" data-remove>${t('卸下', 'Remove')}</button>` : ''}</div>
      ${groups.size > 1 ? `<div class="kit-filters">${filter}</div>` : ''}
      <div class="kit-choices"></div>`);
    showOptions();
    if (matchMedia('(pointer: fine)').matches) dialog.querySelector('input').focus({ preventScroll: true });
    dialog.querySelector('[aria-pressed="true"].kit-choice')?.scrollIntoView({ block: 'nearest' });
  }

  function edit(slotId) {
    const [type, first, second] = slotId.split('-');
    const i = Number(first), j = Number(second);
    const installed = plan.weapons[i];
    const change = (title, items, selected, apply) =>
      pick(title, items.map(item => gearOption(item, installed, j)), selected, apply, slotId);
    if (type === 'weapon') {
      change(weaponName(i), weapons, installed?.id, id => {
        if (id !== installed?.id) plan.weapons[i] = rules.weapon(id, [], installed?.style);
      });
    } else if (type === 'mod') {
      const pool = rules.index.get(installed.id).pools[j];
      const parts = directory.categories.get('mod').filter(item => rules.eligible(item.id, pool));
      change(rules.index.get(installed.id).name + ' / ' + modLabel(pool), parts, installed.mods[j],
        id => { installed.mods[j] = id; });
    } else if (type === 'implant') {
      const implants = directory.categories.get('implant').filter(item => rules.partIndex(item) === i);
      change(rules.parts[i], implants, plan.implants[i], id => { plan.implants[i] = id; });
    } else if (type === 'core') {
      const cores = directory.categories.get('core').filter(item => fitsShell(item, plan.shell) && item.id !== plan.cores[1-i]);
      change(shellName(rules.shells.get(plan.shell)) + ' / ' + coreName(i), cores, plan.cores[i], id => { plan.cores[i] = id; });
    } else if (type === 'boost') {
      const entries = [...plan.boosts];
      const selected = entries[i]?.[0];
      const eligible = [...rules.flash.values()].filter(item => fitsShell(item, plan.shell) &&
        (selected === item.slug || !plan.boosts.has(item.slug)));
      eligible.sort((a, b) => Number(!!b.shell) - Number(!!a.shell));
      const options = eligible.flatMap(item => item.tiers.map((_, level) => boostOption(item, level)));
      pick(boostName + ' / ' + shellName(rules.shells.get(plan.shell)), options, selected, (slug, copies) => {
        if (slug) entries.splice(i, 1, [slug, copies]);
        else entries.splice(i, 1);
        plan.boosts = new Map(entries);
      }, slotId);
    }
  }

  // From an item detail, offer an explicit destination before overwriting an occupied slot.
  function offer(item) {
    const target = t('选择装配位置', 'Choose a slot');
    const finish = (id, apply) => {
      apply();
      commit('', '[data-slot="' + id + '"]');
    };
    const label = (slot, id) => slot + '  /  ' + (rules.index.get(id)?.name || t('空', 'Empty'));
    let actions, note = '';
    if (item.kind === 'implant') {
      const i = rules.partIndex(item);
      actions = [[label(rules.parts[i], plan.implants[i]), () => finish('implant-' + i, () => { plan.implants[i] = item.id; })]];
    } else if (item.kind === 'core') {
      if (!fitsShell(item, plan.shell)) {
        const affected = rules.conflicts(plan, item.shell);
        note = t('将切换到', 'Will switch to ') + shellName(rules.shells.get(item.shell));
        if (affected.length) note += t('，同时卸下 ', ' and remove ') + affected.map(nameOf).join(' / ');
      }
      actions = plan.cores.map((id, i) => [label(coreName(i), id), () => finish('core-' + i, () => {
        plan.cores[i] = item.id;
        plan = rules.decode(encodeLoadout({ ...plan, shell: item.shell || plan.shell }));
      })]).filter((_, i) => plan.cores[1-i] !== item.id);
    } else {
      const poolIndex = weapon => weapon?.pools?.findIndex(pool => rules.eligible(item.id, pool)) ?? -1;
      actions = plan.weapons.map((slot, i) => {
        const name = label(weaponName(i), slot?.id);
        const key = 'weapon-' + i;
        if (item.kind === 'weapon') return [name, () => finish(key, () => {
          if (item.id !== slot?.id) plan.weapons[i] = rules.weapon(item.id, [], slot?.style);
        })];
        const j = poolIndex(rules.index.get(slot?.id));
        if (j >= 0) return [name, () => finish(key, () => { slot.mods[j] = item.id; })];
        return [name + t(' → 选择适配武器', ' → Choose compatible gun'), () => {
          const withMod = id => {
            const weapon = rules.weapon(id, [], slot?.style);
            weapon.mods[poolIndex(rules.index.get(id))] = item.id;
            return weapon;
          };
          const options = weapons.filter(w => poolIndex(w) >= 0).map(w => gearOption(w, withMod(w.id)));
          pick(weaponName(i) + ' / ' + item.name, options, null, id => { plan.weapons[i] = withMod(id); }, key);
        }];
      });
    }
    choose(item.name, note || target, actions);
  }

  async function share(button) {
    const url = location.href;
    try {
      await navigator.clipboard.writeText(url);
      const old = button.textContent;
      button.textContent = t('已复制', 'Copied');
      setTimeout(() => { button.textContent = old; }, 1700);
    } catch { window.prompt(t('复制配装链接', 'Copy loadout link'), url); }
  }

  dialog.addEventListener('input', () => picker.slot !== undefined ? filterStyles() : showOptions());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) return dialog.close();
    const button = event.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (data.preset) return inspectPreset(data);
    if ('rank' in data) {
      const option = picker.options[data.rank];
      const row = button.closest('.kit-choices > div');
      row.innerHTML = choiceRow(picker.groups.get(option.family), option);
      row.querySelector('[data-rank="' + data.rank + '"]').focus({ preventScroll: true });
      return;
    }
    if ('filter' in data) {
      picker.filter = data.filter;
      for (const tab of dialog.querySelectorAll('[data-filter]')) tab.setAttribute('aria-pressed', String(button === tab));
      return showOptions();
    }
    dialog.close();
    if ('style' in data) {
      const code = picker.options.get(data.style)?.code || '';
      if (picker.slot === 'shell') plan.shellStyle = code;
      else plan.weapons[Number(picker.slot)].style = code;
      return commit('', '[data-look="' + picker.slot + '"]');
    }
    if ('action' in data) return picker.actions[data.action][1]();
    if ('choice' in data || 'remove' in data) {
      const option = picker.options[data.choice];
      picker.apply(option?.id || '', option?.copies);
      commit('', '[data-slot="' + picker.focus + '"]');
    }
  });
  host.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const data = button.dataset;
    if (data.slot) edit(data.slot);
    else if ('look' in data) chooseStyle(data.look);
    else if (data.preset) inspectPreset(data);
    else if (data.jump) host.querySelector(data.jump).scrollIntoView({ block: 'start' });
    else if (data.shell) changeShell(data.shell);
    else if ('swap' in data) {
      plan.weapons.reverse();
      commit('', '[data-swap]');
    } else if ('share' in data) share(button);
    else if ('shareImage' in data) {
      closeTerm();
      shareLoadout({ plan, rules, language: boostLanguage, rarities, image: item => modelImage(item) || symbol(item) });
    }
    else if ('clear' in data) choose(t('清空配装', 'Clear loadout'), t('保留当前外壳，恢复默认外观并卸下所有装备与闪刷。', 'Keep this shell, restore its default look and remove all gear and boosts.'),
      [[t('确认清空', 'Clear all'), () => { plan = rules.decode('#loadout=' + plan.shell); commit(); }]]);
    else if ('retry' in data) sync();
  });
  toggle.hidden = false;
  toggle.onclick = () => {
    if (isLoadout()) location.hash = lastHash;
    else enter();
  };
  return { sync, add: enter };
}
