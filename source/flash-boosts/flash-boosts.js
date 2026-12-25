import { createGlossary } from '/js/term-cards.mjs';
import { gameTerms } from '/js/game-terms.mjs';
import { effectValues } from '/js/effect-values.mjs';
import { shareBoosts } from '/js/build-share.mjs';
import { MAX_BOOSTS, buildValue, parseBuild, statValue } from './boost-data.mjs';

const glossary = createGlossary(gameTerms);
const closeTerm = glossary.bind(document.getElementById('boost-workspace'));

const LANGS = {
  cn: {
    locale: 'zh-CN', title: '远征闪刷加成', intro: '查效果、看升阶数值，提前规划远征配装。',
    search: '搜索加成', placeholder: '名称、效果、外壳或阵营', focus: '专精', rarity: '初始稀有度',
    shell: '适用外壳', catalog: '加成目录', reset: '重置筛选', all: '全部', universal: '仅通用',
    build: '配装预览', preview: '叠加同款加成可升阶。此预览最多可加入 6 项。',
    effects: '配装效果', viewEffects: '查看配装效果',
    empty: '从目录添加加成，开始规划你的配装。', noMatch: '没有符合条件的加成。试试其他关键词或重置筛选。',
    add: '加入配装', added: '查看已加入的加成', full: '配装预览已满，请先移除一项。', count: (found, total) => `${found} / ${total} 项`,
    chooseTier: '点击品质加入或切换', termHint: '悬停或点按虚线词条查看说明', shellTarget: (shell) => `${shell}外壳`,
    conflict: '配装包含不同外壳的专属加成。游戏中只有与你当前外壳相符的加成才会生效。',
    slot: '槽位', rankUp: '升一阶', rankDown: '降一阶', remove: '移除',
    share: '复制配装链接', shareImage: '分享图片', copied: '链接已复制', manual: '请复制下方的配装链接。', clear: '清空',
    loading: '正在加载加成…', failed: '加成加载失败。', retry: '重试',
    guide: '机制说明与数据来源',
    rules: '在远征中搜刮、击败强敌或完成目标可获得闪刷加成。叠加同款可提高稀有度和效果。1.3.0 中，连续完成两场疾行后可进入挑战疾行。',
    dataNote: '条目基于 TauCeti.GG 的 1.0 数据，简繁中文名称、效果和分级数值已按游戏内文本校对。闪刷图片使用游戏内模型、贴图和对应图案离线渲染。',
    deepDive: '远征模式开发者介绍', patch: '1.3.0 更新说明',
    requiresShell: (shell) => `需要${shell}外壳`, unlock: (faction) => `需 ${faction} 阵营声望`,
    tiers: { 1: '标准', 2: '强化', 3: '豪华', 4: '卓越', 6: '秘藏' },
    tags: { ability: '技能', ammo: '弹药', eliminations: '击杀', defence: '生存', equipment: '装备', melee: '近战', movement: '移动', shell: '外壳专属', status: '状态效果', weapons: '武器' },
    shells: { Assassin: '刺客', Bishop: '毕肖', Destroyer: '毁灭者', Recon: '侦察', Sentinel: '哨兵', Thief: '盗贼', Triage: '救援', Vandal: '暴徒' },
    factions: { CyberAcme: '赛博艾克米', Arachne: '阿拉克尼', Traxus: '特莱克斯', MIDA: '米达', Sekiguchi: '关口', NuCaloric: '纽卡洛里' },
  },
  tw: {
    locale: 'zh-TW', title: '遠征閃現增幅', intro: '查效果、看升階數值，提前規劃遠征配裝。',
    search: '搜尋加成', placeholder: '名稱、效果、軀殼或陣營', focus: '專精', rarity: '初始稀有度',
    shell: '適用軀殼', catalog: '加成目錄', reset: '重設篩選', all: '全部', universal: '僅通用',
    build: '配裝預覽', preview: '疊加同款加成可升階。此預覽最多可加入 6 項。',
    effects: '配裝效果', viewEffects: '查看配裝效果',
    empty: '從目錄加入加成，開始規劃你的配裝。', noMatch: '找不到符合條件的加成。請試試其他關鍵字或重設篩選。',
    add: '加入配裝', added: '查看已加入的加成', full: '配裝預覽已滿，請先移除一項。', count: (found, total) => `${found} / ${total} 項`,
    chooseTier: '點選品質加入或切換', termHint: '將游標移到虛線詞條上或點按以查看說明', shellTarget: (shell) => `${shell}軀殼`,
    conflict: '配裝包含不同軀殼的專屬加成。遊戲中只有符合目前軀殼的加成才會生效。',
    slot: '欄位', rankUp: '升一階', rankDown: '降一階', remove: '移除',
    share: '複製配裝連結', shareImage: '分享圖片', copied: '連結已複製', manual: '請複製下方的配裝連結。', clear: '清空',
    loading: '正在載入加成…', failed: '加成載入失敗。', retry: '重試',
    guide: '機制說明與資料來源',
    rules: '在遠征中搜刮、擊敗強敵或完成目標可獲得閃現增幅。疊加同款可提高稀有度和效果。1.3.0 中，連續完成兩場疾行後可進入挑戰疾行。',
    dataNote: '條目以 TauCeti.GG 的 1.0 資料為基礎，簡繁中文名稱、效果和各階數值已依遊戲內文字校對。圖片使用遊戲內模型、貼圖和對應圖案離線渲染。',
    deepDive: '遠征模式開發者介紹', patch: '1.3.0 更新說明',
    requiresShell: (shell) => `需要${shell}軀殼`, unlock: (faction) => `需 ${faction} 陣營聲望`,
    tiers: { 1: '標準', 2: '進階', 3: '高級', 4: '優越', 6: '走私品' },
    tags: { ability: '技能', ammo: '彈藥', eliminations: '擊殺', defence: '生存', equipment: '裝備', melee: '近戰', movement: '移動', shell: '軀殼專屬', status: '狀態效果', weapons: '武器' },
    shells: { Assassin: '刺客', Bishop: '主教', Destroyer: '毀滅者', Recon: '偵察', Sentinel: '哨衛', Thief: '盜賊', Triage: '檢傷', Vandal: '破壞者' },
    factions: { CyberAcme: '賽博艾克彌', Arachne: '阿剌克涅', Traxus: '特拉克薩斯', MIDA: 'MIDA', Sekiguchi: 'Sekiguchi', NuCaloric: '紐卡路里' },
  },
  en: {
    locale: 'en', title: 'Expedition Flash Boosts', intro: 'Look up effects, compare tiers, and plan your Expedition build.',
    search: 'Search boosts', placeholder: 'Name, effect, shell, or faction', focus: 'Focus', rarity: 'Starting rarity',
    shell: 'Compatible shell', catalog: 'Boost catalog', reset: 'Reset filters', all: 'All', universal: 'Universal only',
    build: 'Build preview', preview: 'Stack copies to upgrade a boost. Preview up to six boosts.',
    effects: 'Build effects', viewEffects: 'View build effects',
    empty: 'Add a boost from the catalog to start your build.', noMatch: 'No boosts match. Try a different search or reset the filters.',
    add: 'Add to build', added: 'View in build', full: 'The build is full. Remove a boost first.', count: (found, total) => `${found} / ${total} boosts`,
    chooseTier: 'Select a tier to add or switch', termHint: 'Hover over or tap an underlined term for details', shellTarget: (shell) => `${shell} shell`,
    conflict: 'This build includes boosts for different shells. Only boosts compatible with your current shell take effect in-game.',
    slot: 'Slot', rankUp: 'Increase tier', rankDown: 'Decrease tier', remove: 'Remove',
    share: 'Copy build link', shareImage: 'Share image', copied: 'Link copied', manual: 'Copy the build link below.', clear: 'Clear',
    loading: 'Loading boosts…', failed: 'Unable to load boosts.', retry: 'Retry',
    guide: 'How boosts work and data sources',
    rules: 'Find Flash Boosts while looting, defeating tough enemies, or completing objectives in Expedition. Stack copies to increase their rarity and effect. In 1.3.0, completing two consecutive runs unlocks a Challenge Run.',
    dataNote: 'Entries use TauCeti.GG’s 1.0 data. Both Chinese localizations and tier values were checked against in-game text. Images are rendered offline from each boost’s in-game model, textures and symbol.',
    deepDive: 'Expedition developer deep dive', patch: 'Update 1.3.0 notes',
    requiresShell: (shell) => `Requires ${shell} shell`, unlock: (faction) => `Requires ${faction} faction rank`,
    tiers: { 1: 'Standard', 2: 'Enhanced', 3: 'Deluxe', 4: 'Superior', 6: 'Contraband' },
    tags: { ability: 'Abilities', ammo: 'Ammo', eliminations: 'Eliminations', defence: 'Survival', equipment: 'Equipment', melee: 'Melee', movement: 'Movement', shell: 'Shell-specific', status: 'Status effects', weapons: 'Weapons' },
    shells: { Assassin: 'Assassin', Bishop: 'Bishop', Destroyer: 'Destroyer', Recon: 'Recon', Sentinel: 'Sentinel', Thief: 'Thief', Triage: 'Triage', Vandal: 'Vandal' },
    factions: { CyberAcme: 'CyberAcme', Arachne: 'Arachne', Traxus: 'Traxus', MIDA: 'MIDA', Sekiguchi: 'Sekiguchi', NuCaloric: 'NuCaloric' },
  },
};

const EFFECT_TARGETS = {
  lightRounds: { cn: '轻型弹药', tw: '輕型子彈', en: 'Light Rounds' },
  heavyRounds: { cn: '重型弹药', tw: '重型子彈', en: 'Heavy Rounds' },
  mipsRounds: { cn: 'MIPS弹药', tw: 'MIPS子彈', en: 'MIPS Rounds' },
  voltBattery: { cn: '伏特电池', tw: '電流輕電池', en: 'Volt Batteries' },
  voltCell: { cn: '伏特电芯', tw: '電流電池', en: 'Volt Cells' },
  ballisticWeapons: { cn: '实弹武器', tw: '實彈武器', en: 'Ballistic weapons' },
  voltWeapons: { cn: '伏特武器', tw: '伏特武器', en: 'Volt weapons' },
  pistols: { cn: '手枪', tw: '手槍', en: 'Pistols' },
  smgsAndRifles: { cn: '冲锋枪与突击步枪', tw: '衝鋒槍與突擊步槍', en: 'SMGs and assault rifles' },
  lmgs: { cn: '轻机枪', tw: '輕機槍', en: 'LMGs' },
  sniperRifles: { cn: '狙击步枪', tw: '狙擊槍', en: 'Sniper rifles' },
  precisionRifles: { cn: '精密步枪', tw: '精確步槍', en: 'Precision rifles' },
  railguns: { cn: '电磁炮', tw: '電磁槍', en: 'Railguns' },
  shotguns: { cn: '霰弹枪', tw: '霰彈槍', en: 'Shotguns' },
  explosives: { cn: '爆炸装备', tw: '爆炸裝備', en: 'Explosive equipment' },
};

const RARITIES = ['1', '2', '6'];
const filters = ['focus', 'rarity', 'shell'];
const get = (id) => document.getElementById(`boost-${id}`);
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]
));
const normalize = (value) => value.normalize('NFKC').toLowerCase();
const traditional = document.documentElement.lang === 'zh-Hant';
const defaultLanguage = traditional ? 'tw' : document.documentElement.lang === 'en' ? 'en' : 'cn';
const state = { lang: defaultLanguage, focus: 'all', rarity: 'all', shell: 'all', query: '', boost: '', build: new Map() };
let boosts = [];
let bySlug = new Map();
let searchIndex = new Map();
let ready = false;
let failed = false;

function locationParams() {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of new URLSearchParams(window.location.hash.slice(1))) params.set(key, value);
  return params;
}

function readLocation() {
  const params = locationParams();
  let savedLanguage;
  try { savedLanguage = localStorage.getItem('fb_lang'); } catch {}
  const language = params.get('lang') || (defaultLanguage === 'cn' ? savedLanguage || defaultLanguage : defaultLanguage);
  if (Object.hasOwn(LANGS, language)) state.lang = language;
  const focus = params.get('focus');
  const rarity = params.get('rarity');
  const shell = params.get('shell');
  state.focus = Object.hasOwn(LANGS.en.tags, focus) ? focus : 'all';
  state.rarity = RARITIES.includes(rarity) ? rarity : 'all';
  state.shell = shell === 'universal' || Object.hasOwn(LANGS.en.shells, shell) ? shell : 'all';
  // A search jump filters the catalogue without replacing the user's active loadout.
  const target = bySlug.get(params.get('boost'));
  if (target || state.boost) {
    state.boost = target?.slug || '';
    state.query = get('search').value = target?.name[state.lang] || '';
  }
  if (target && !params.has('build')) {
    if (state.build.size) writeLocation();
    return;
  }
  state.build = parseBuild(params.get('build'), bySlug);
}

function writeLocation() {
  const url = new URL(window.location.href);
  const params = new URLSearchParams();
  for (const field of ['lang', 'focus', 'rarity', 'shell', 'build', 'boost']) url.searchParams.delete(field);
  if (state.boost) params.set('boost', state.boost);
  if (state.lang !== defaultLanguage) params.set('lang', state.lang);
  for (const field of filters) {
    if (state[field] !== 'all') params.set(field, state[field]);
  }
  if (state.build.size) {
    params.set('build', buildValue(state.build));
  }
  url.hash = params.toString().replaceAll('%2C', ',').replaceAll('%3A', ':');
  window.history.replaceState(null, '', url);
}

function renderChrome() {
  const copy = LANGS[state.lang];
  document.querySelector('main').lang = copy.locale;
  document.querySelectorAll('[data-copy]').forEach((element) => {
    element.textContent = copy[element.dataset.copy];
  });
  document.querySelectorAll('[data-lang]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.lang === state.lang));
  });
  get('search').placeholder = copy.placeholder;
  get('loading').textContent = failed ? copy.failed : copy.loading;
  const options = {
    focus: Object.entries(copy.tags),
    rarity: RARITIES.map((tier) => [tier, copy.tiers[tier]]),
    shell: [['universal', copy.universal], ...Object.entries(copy.shells)],
  };
  for (const field of filters) {
    const select = get(field);
    select.replaceChildren(...[['all', copy.all], ...options[field]].map(([value, label]) => new Option(label, value)));
    select.value = state[field];
  }
}

function boostRequirements(boost, copy) {
  return [
    boost.shell && copy.requiresShell(copy.shells[boost.shell]),
    boost.unlock && copy.unlock(copy.factions[boost.unlock]),
  ].filter(Boolean);
}

function boostImage(boost, lazy = false) {
  return boost.image
    ? `<img class="boost-art" src="${escape(boost.image)}" alt="" width="128" height="128" decoding="async"${lazy ? ' loading="lazy"' : ''}>`
    : '';
}

function renderCard(boost, copy, lazy) {
  const { lang } = state;
  const copies = state.build.get(boost.slug);
  const name = boost.name[lang];
  const requirements = boostRequirements(boost, copy);
  const picker = boost.tiers.map((tier, index) => {
    const stats = boost.stats.map((stat) => ({ label: stat.label[lang], value: statValue(stat, index, lang) }));
    const buttonLabel = [name, copy.tiers[tier], ...stats.map(({ label, value }) => `${label} ${value}`)].join(' · ');
    return `<button class="boost-tier-button" type="button" data-add="${boost.slug}" data-copies="${index + 1}"
      data-tier="${tier}" aria-pressed="${copies === index + 1}" aria-label="${escape(buttonLabel)}">
      <span class="boost-tier">${copy.tiers[tier]}</span>
      ${stats.map(({ label, value }) => `<span class="boost-tier-stat">
        ${stats.length > 1 ? `<span class="boost-tier-stat-label">${escape(label)}</span>` : ''}
        <span class="boost-tier-value">${escape(value)}</span>
      </span>`).join('')}
    </button>`;
  }).join('');
  return `
    <article class="boost-card${copies ? ' is-installed' : ''}" data-tier="${boost.rarity}">
      <div class="boost-card-head">
        <div>
          <div class="boost-card-meta">
            <span class="boost-tier">${copy.tiers[boost.rarity]}</span><span>${copy.tags[boost.tag]}</span>
          </div>
          <h3>${escape(name)}</h3>
          ${lang !== 'en' ? `<p class="boost-original" lang="en">${escape(boost.name.en)}</p>` : ''}
        </div>
        ${boostImage(boost, lazy)}
      </div>
      <p class="boost-effect">${glossary.annotate(boost.effect[lang], lang)}</p>
      ${effectValues(boost.slug, lang, copies ? copies - 1 : undefined)}
      ${requirements.length ? `<p class="boost-requirements">${requirements.map(escape).join(' · ')}</p>` : ''}
      <div class="boost-tier-picker" role="group" aria-label="${escape(`${copy.chooseTier} · ${name}`)}">
        ${boost.stats.length === 1 ? `<span class="boost-stat-label">${escape(boost.stats[0].label[lang])}</span>` : ''}
        <div class="boost-tier-grid" style="--tier-count:${boost.tiers.length}">${picker}</div>
      </div>
      <div class="boost-card-actions">
        <button class="boost-button" type="button" data-add="${boost.slug}" aria-label="${escape(`${copies ? copy.added : copy.add} · ${name}`)}">
          ${copies ? copy.added : copy.add}
        </button>
        <button class="boost-button" type="button" data-boost-image="${boost.slug}" aria-haspopup="dialog"
          aria-label="${escape(copy.shareImage + ' · ' + name)}" title="${copy.shareImage}">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 4H3v17h18V11M12 2h10v10M22 2 11 13M4 18l4-4 6 6"/></svg>
        </button>
      </div>
    </article>`;
}

function renderCatalog() {
  closeTerm();
  const copy = LANGS[state.lang];
  const words = normalize(state.query).trim().split(/\s+/).filter(Boolean);
  const matches = boosts.filter((boost) => {
    if (state.focus !== 'all' && state.focus !== boost.tag) return false;
    if (state.rarity !== 'all' && state.rarity !== String(boost.rarity)) return false;
    if (boost.shell && state.shell !== 'all' && state.shell !== boost.shell) return false;
    return words.every((word) => searchIndex.get(boost.slug).includes(word));
  });
  get('count').textContent = copy.count(matches.length, boosts.length);
  get('tier-hint').hidden = matches.length === 0;
  get('reset').hidden = !state.query && filters.every((field) => state[field] === 'all');
  get('results').innerHTML = matches.length
    ? matches.map((boost, index) => renderCard(boost, copy, index >= 4)).join('')
    : `<p class="boost-message">${copy.noMatch}</p>`;
}

function renderEffectSummary({ boost, copies, tier, name }, copy) {
  const { lang } = state;
  const requirements = boostRequirements(boost, copy);
  const stats = boost.stats.filter((stat) => stat.values[copies - 1] != null);
  return `<li class="boost-effect-summary" data-tier="${tier}">
      <div class="boost-effect-heading">${boostImage(boost)}<strong>${escape(name)}</strong><span class="boost-tier">${copy.tiers[tier]}</span></div>
      <p>${glossary.annotate(boost.effect[lang], lang)}</p>
      ${effectValues(boost.slug, lang, copies - 1)}
      ${stats.length ? `<dl>${stats.map((stat) => `<div><dt>${escape(stat.label[lang])}</dt><dd>${escape(statValue(stat, copies - 1, lang))}</dd></div>`).join('')}</dl>` : ''}
      ${requirements.length ? `<small>${requirements.map(escape).join(' · ')}</small>` : ''}
    </li>`;
}

function renderBuildEffects(entries, copy) {
  get('effects').hidden = get('effects-jump').hidden = entries.length === 0;
  const groups = new Map();
  for (const entry of entries) {
    const { boost } = entry;
    const key = boost.appliesTo || boost.shell || boost.tag;
    if (!groups.has(key)) {
      const title = EFFECT_TARGETS[key]?.[state.lang] || (
        boost.shell ? copy.shellTarget(copy.shells[boost.shell]) : copy.tags[boost.tag]
      );
      groups.set(key, { title, entries: [] });
    }
    groups.get(key).entries.push(entry);
  }
  get('effect-list').innerHTML = [...groups.values()].map(({ title, entries: members }) => `
    <section class="boost-effect-group">
      <h4>${glossary.annotate(title, state.lang)}</h4>
      <ul>${members.map((entry) => renderEffectSummary(entry, copy)).join('')}</ul>
    </section>`).join('');
}

function selectedBoosts() {
  return [...state.build].map(([slug, copies]) => {
    const boost = bySlug.get(slug);
    return { boost, copies, tier: boost.tiers[copies - 1], name: boost.name[state.lang] };
  });
}

function renderBuild() {
  const copy = LANGS[state.lang];
  const size = state.build.size;
  get('build-count').textContent = get('mobile-count').textContent = `${size} / ${MAX_BOOSTS}`;
  get('empty').hidden = size > 0;
  get('full').hidden = true;
  get('clear').disabled = get('share').disabled = get('share-image').disabled = size === 0;
  get('share').textContent = copy.share;
  get('share-fallback').hidden = true;
  const transfer = get('transfer');
  transfer.hidden = !size;
  transfer.textContent = { en: 'Use in loadout ↗', cn: '带入装备配装 ↗', tw: '帶入裝備配裝 ↗' }[state.lang];
  transfer.href = (state.lang === 'en' ? '/en' : traditional ? '/zh-hant' : '') + '/equipment/#loadout&build=' + buildValue(state.build);

  const entries = selectedBoosts();
  get('slots').innerHTML = Array.from({ length: MAX_BOOSTS }, (_, index) => {
    const entry = entries[index];
    const number = index + 1;
    const label = entry ? `${entry.name} · ${copy.tiers[entry.tier]}` : `${copy.slot} ${number}`;
    const art = entry && boostImage(entry.boost);
    return `<li${entry ? ` class="is-filled" data-tier="${entry.tier}"` : ''} title="${escape(label)}">
      ${art || `<span aria-hidden="true">${number}</span>`}<span class="boost-visually-hidden">${escape(label)}</span>
    </li>`;
  }).join('');
  get('installed').innerHTML = entries.map(({ boost, copies, tier, name }) => {
    const action = (key, label, icon, disabled = false) => `<button class="boost-button" type="button" data-build-action="${key}" aria-label="${escape(`${label} · ${name}`)}" title="${escape(label)}"${disabled ? ' disabled' : ''}>${icon}</button>`;
    return `<li data-tier="${tier}" data-build-slug="${boost.slug}">
      <div class="boost-installed-label">${boostImage(boost)}<div><strong>${escape(name)}</strong><small>${copy.tiers[tier]}</small></div></div>
      <div class="boost-slot-actions">
        ${boost.tiers.length > 1 ? action('down', copy.rankDown, '−', copies === 1) + action('up', copy.rankUp, '+', copies === boost.tiers.length) : ''}
        ${action('remove', copy.remove, '×')}
      </div>
    </li>`;
  }).join('');
  get('conflict').textContent = copy.conflict;
  get('conflict').hidden = new Set(entries.map(({ boost }) => boost.shell).filter(Boolean)).size < 2;
  renderBuildEffects(entries, copy);
}

function updateBuild(message) {
  writeLocation();
  renderCatalog();
  renderBuild();
  get('announcement').textContent = message || `${LANGS[state.lang].build} · ${state.build.size} / ${MAX_BOOSTS}`;
}

function openBuild() {
  get('build-toggle').setAttribute('aria-expanded', 'true');
}

async function loadCatalog() {
  failed = false;
  get('retry').hidden = true;
  get('loading').textContent = LANGS[state.lang].loading;
  try {
    const response = await fetch('/flash-boosts/boosts.json' + new URL(import.meta.url).search);
    if (!response.ok) throw new Error(`Flash Boosts request failed: ${response.status}`);
    boosts = await response.json();
    get('total').textContent = boosts.length;
    bySlug = new Map(boosts.map((boost) => [boost.slug, boost]));
    searchIndex = new Map(boosts.map((boost) => {
      const labels = Object.entries(LANGS).flatMap(([lang, copy]) => [
        copy.tags[boost.tag], copy.shells[boost.shell], copy.factions[boost.unlock],
        EFFECT_TARGETS[boost.appliesTo]?.[lang],
        ...boost.tiers.map((tier) => copy.tiers[tier]),
      ]);
      return [boost.slug, normalize([
        ...Object.values(boost.name), ...Object.values(boost.effect), ...(boost.aliases || []),
        boost.slug, boost.id, ...labels, ...glossary.keywords(boost.effect.cn, 'cn'),
      ].join(' '))];
    }));
    readLocation();
    renderChrome();
    renderCatalog();
    renderBuild();
    ready = true;
    get('workspace').hidden = false;
    get('loading').hidden = true;
  } catch (error) {
    console.error(error);
    failed = true;
    get('loading').textContent = LANGS[state.lang].failed;
    get('retry').hidden = false;
  }
}

document.querySelector('.boost-languages').addEventListener('click', ({ target }) => {
  const button = target.closest('[data-lang]');
  if (!button) return;
  state.lang = button.dataset.lang;
  try { localStorage.setItem('fb_lang', state.lang); } catch {}
  if (ready) writeLocation();
  renderChrome();
  if (ready) {
    renderCatalog();
    renderBuild();
  }
});

for (const field of filters) {
  get(field).addEventListener('change', ({ target }) => {
    state[field] = target.value;
    writeLocation();
    renderCatalog();
  });
}
get('search').addEventListener('input', ({ target }) => {
  if (state.boost) {
    state.boost = '';
    writeLocation();
  }
  state.query = target.value;
  renderCatalog();
});
get('reset').addEventListener('click', () => {
  for (const field of filters) state[field] = 'all';
  state.boost = state.query = get('search').value = '';
  writeLocation();
  renderChrome();
  renderCatalog();
  get('search').focus();
});
get('results').addEventListener('click', ({ target }) => {
  const share = target.closest('[data-boost-image]');
  if (share) {
    closeTerm();
    return shareBoosts([{ boost: bySlug.get(share.dataset.boostImage), copies: 1 }], state.lang, LANGS[state.lang], boostRequirements, true);
  }
  const button = target.closest('[data-add]');
  if (!button) return;
  const { add: slug, copies: selectedTier } = button.dataset;
  const isInstalled = state.build.has(slug);
  if (!selectedTier && isInstalled) {
    openBuild();
    get('installed').querySelector(`[data-build-slug="${slug}"] [data-build-action="remove"]`).focus();
    return;
  }
  if (!isInstalled && state.build.size === MAX_BOOSTS) {
    openBuild();
    const message = LANGS[state.lang].full;
    get('announcement').textContent = message;
    get('full').hidden = false;
    return;
  }
  const copies = Number(selectedTier || 1);
  if (state.build.get(slug) === copies) return;
  const boost = bySlug.get(slug);
  const copy = LANGS[state.lang];
  state.build.set(slug, copies);
  updateBuild(`${boost.name[state.lang]} · ${copy.tiers[boost.tiers[copies - 1]]}`);
  const tierSelector = selectedTier ? `[data-copies="${copies}"]` : ':not([data-copies])';
  get('results').querySelector(`[data-add="${slug}"]${tierSelector}`).focus({ preventScroll: true });
});
get('installed').addEventListener('click', ({ target }) => {
  const button = target.closest('[data-build-action]');
  if (!button) return;
  const action = button.dataset.buildAction;
  const { buildSlug: slug } = button.closest('[data-build-slug]').dataset;
  if (action === 'remove') {
    state.build.delete(slug);
    updateBuild();
    (get('installed').querySelector('[data-build-action="remove"]') ||
      get('results').querySelector(`[data-add="${slug}"]:not([data-copies])`) || get('search')).focus();
    return;
  }
  const copies = state.build.get(slug) + (action === 'up' ? 1 : -1);
  state.build.set(slug, copies);
  const boost = bySlug.get(slug);
  updateBuild(`${boost.name[state.lang]} · ${LANGS[state.lang].tiers[boost.tiers[copies - 1]]}`);
  const row = get('installed').querySelector(`[data-build-slug="${slug}"]`);
  (row.querySelector(`[data-build-action="${action}"]:not(:disabled)`) ||
    row.querySelector('[data-build-action]:not(:disabled)')).focus({ preventScroll: true });
});
get('clear').addEventListener('click', () => {
  state.build.clear();
  updateBuild();
  const toggle = get('build-toggle');
  (toggle.getClientRects().length ? toggle : get('search')).focus();
});
get('share-image').addEventListener('click', () => {
  closeTerm();
  shareBoosts(selectedBoosts(), state.lang, LANGS[state.lang], boostRequirements);
});
get('share').addEventListener('click', async () => {
  const url = window.location.href;
  try {
    await navigator.clipboard.writeText(url);
    get('share').textContent = LANGS[state.lang].copied;
    get('announcement').textContent = LANGS[state.lang].copied;
  } catch {
    const field = get('share-fallback');
    field.value = url;
    field.hidden = false;
    field.focus();
    field.select();
    get('announcement').textContent = LANGS[state.lang].manual;
  }
});
get('build-toggle').addEventListener('click', ({ currentTarget }) => {
  currentTarget.setAttribute('aria-expanded', String(currentTarget.getAttribute('aria-expanded') !== 'true'));
});
get('effects-jump').addEventListener('click', () => {
  const effects = get('effects');
  const scrollArea = effects.closest('.boost-build-body');
  scrollArea.scrollTop += effects.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top - 10;
  get('effects-title').focus({ preventScroll: true });
});
get('workspace').addEventListener('keydown', (event) => {
  const toggle = get('build-toggle');
  if (event.key === 'Escape' && toggle.getClientRects().length && toggle.getAttribute('aria-expanded') === 'true') {
    toggle.setAttribute('aria-expanded', 'false');
    toggle.focus();
  }
});
get('retry').addEventListener('click', loadCatalog);
window.addEventListener('hashchange', () => {
  if (!ready) return;
  readLocation();
  renderChrome();
  renderCatalog();
  renderBuild();
});

readLocation();
renderChrome();
loadCatalog();
