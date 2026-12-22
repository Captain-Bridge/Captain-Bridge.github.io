import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { escapeHtml } from '../source/js/archive-markdown.mjs';
import { createGlossary } from '../source/js/term-cards.mjs';
import { gameTerms } from '../source/js/game-terms.mjs';
import { equipmentTerms } from '../source/equipment/gear-terms.mjs';
import { equipmentDirectory } from '../source/equipment/archive-equipment.mjs';

const read = name => fs.readFile(new URL('../public/' + name, import.meta.url), 'utf8').then(JSON.parse);
const boosts = await read('flash-boosts/boosts.json');
const gear = { cn: await read('equipment/equipment.json'), en: await read('en/equipment/equipment.json') };
const models = items => [...equipmentDirectory(items).weapons.values()].map(([base]) => base);
const terms = equipmentTerms(models(gear.cn.items));
const glossary = createGlossary(terms);
const names = (text, lang = 'cn') => [...glossary.annotate(text, lang).matchAll(/data-term="(\d+)"/g)]
  .map(match => terms[match[1]].names[0].split('|')[0]);

test('term matching preserves spelling and distinguishes supplies, conditions and gear', () => {
  assert.deepEqual(names('护盾电池或修补包，轻型子弹、轻型弹药'), ['护盾电池', '修补包', '轻型弹药', '轻型弹药']);
  assert.deepEqual(names('机械或操作系统状态效果'), ['机械状态效果', '操作系统状态效果']);
  assert.deepEqual(names('清除机械包或操作系统状态效果'), ['机械状态效果', '操作系统状态效果']);
  assert.deepEqual(names('机械包或操作系统调试'), ['机械包', '操作系统调试']);
  assert.deepEqual(names('过热和武器过热，骇入和骇入苦无，电磁脉冲手雷'), ['过热', '武器过热', '骇入', '骇入苦无', '电磁脉冲手雷']);
  assert.deepEqual(names('重启+，共享.exe，能量增幅，增幅'), ['重启+', '共享.exe', '能量增幅', '增幅']);
  assert.deepEqual(names('伏特电池与伏特电芯'), ['伏特电池', '伏特电芯']);
  assert.deepEqual(names('電流輕電池和電流電池，癱瘓', 'tw'), ['伏特电池', '伏特电芯', '固化']);
  assert.deepEqual(names('empty, EMP, Hacked, Hackathon, Reboot+, MCH or OS status effects', 'en'),
    ['电磁脉冲', '骇入', '重启+', '机械状态效果', '操作系统状态效果']);
  assert.ok(glossary.keywords('使用轻型弹药', 'cn').includes('轻型子弹'));
  assert.ok(!glossary.annotate('<img src=x onerror="过热">', 'cn').includes('<img'));
});

function checkText(renderer, text, lang) {
  const html = renderer.annotate(text, lang);
  assert.equal(html.replace(/<\/?button\b[^>]*>/g, ''), escapeHtml(text));
  return html;
}

test('every boost has definitions in all three languages without changing the effect', () => {
  const renderer = createGlossary(gameTerms);
  for (const boost of boosts) {
    for (const lang of ['cn', 'tw', 'en']) {
      assert.match(checkText(renderer, boost.effect[lang], lang), /class="term-trigger"/, boost.slug);
    }
  }
});

test('gear descriptions, traits and named attributes keep their game wording', () => {
  for (const [lang, { items }] of Object.entries(gear)) {
    const renderer = createGlossary(equipmentTerms(models(items)));
    for (const item of items) {
      const text = [item.effect, item.lore, item.ammo, ...(item.traits || []).map(row => row.effect),
        ...(item.builtIn || []).flatMap(parts => parts.map(([, effect]) => effect))];
      for (const field of text.filter(Boolean)) checkText(renderer, field, lang);
      if (item.effectEn) checkText(renderer, item.effectEn, 'en');
      for (const name of Object.keys(item.panel || item.stats || {})) {
        const html = checkText(renderer, name, lang);
        if (/^(?:参数|Parameter) \d+$/.test(name)) assert.equal(html, name);
        else assert.match(html, /class="term-trigger"/, name);
      }
    }
  }
});

test('card translations, file references and localized filter destinations resolve', async () => {
  const files = new Set((await fs.readdir(new URL('../public/', import.meta.url), { recursive: true }))
    .map(name => name.replaceAll('\\', '/')));
  for (const t of terms) {
    if (t.image) assert.ok(files.has(t.image.slice(1)), t.image);
    for (const [index, lang] of ['cn', 'tw', 'en'].entries()) {
      if (!t.names[index]) continue;
      assert.ok(t.description[index], t.names[index]);
      for (const link of t.links) {
        assert.ok(link.title[index]);
        const path = typeof link.href === 'function' ? link.href(lang) : link.href;
        if (path.startsWith('https://')) continue;
        const url = new URL(path, 'https://example.org');
        assert.ok(files.has((lang === 'en' ? 'en/' : '') + url.pathname.slice(1) + 'index.html'), path);
        const items = gear[lang === 'tw' ? 'cn' : lang].items;
        if (url.pathname === '/marathon-lore/') {
          assert.ok(url.hash.startsWith('#marathon-lore/'), path);
          assert.ok(files.has(url.hash.slice(1).replace('marathon-lore/', 'marathon-lore/entry/') + '/index.html'), path);
        } else if (url.hash) assert.ok(items.some(it => it.id === url.hash.slice(1)), path);
        for (const [key, value] of url.searchParams) {
          const found = items.some(item => key === 'stat' ? ['mod', 'implant'].includes(item.kind)
            && Object.hasOwn(item.stats || {}, value) : item.kind === 'weapon' && item[key] === value);
          assert.ok(found, decodeURIComponent(path));
        }
      }
    }
  }
});
