import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { effects } from '../source/js/effect-data.mjs';
import { effectValues } from '../source/js/effect-values.mjs';

const read = async path => JSON.parse(await readFile(new URL('../source/' + path, import.meta.url)));
const boosts = await read('flash-boosts/boosts.json');
const { items } = await read('equipment/equipment.json');

test('effect values resolve to published items and a value for every selectable tier', () => {
  const ids = new Map([...boosts.map(b => [b.slug, b]), ...items.map(i => [i.id, i])]);
  const count = { boost: 0, implant: 0, core: 0 };
  for (const [id, fields] of Object.entries(effects)) {
    const item = ids.get(id);
    assert.ok(item, id);
    count[item.kind || 'boost']++;
    for (const value of Object.values(fields)) {
      if (Array.isArray(value)) {
        assert.equal(value.length, item.tiers.length);
        assert.ok(value.every(Number.isFinite));
      } else assert.ok(Number.isFinite(value));
    }
    for (const lang of ['cn', 'tw', 'en']) {
      for (let tier = 0; tier < (item.tiers?.length || 1); tier++) {
        const html = effectValues(id, lang, tier);
        assert.doesNotMatch(html, /undefined|NaN/);
        if (lang === 'en') assert.doesNotMatch(html, /[\u3400-\u9fff]/u);
      }
    }
  }
  assert.deepEqual(count, { boost: 23, implant: 165, core: 33 });
  assert.equal(effectValues('not-in-catalog', 'cn'), '');
});

test('separate trigger checks, stat points, condition-specific bonuses and duration', () => {
  assert.deepEqual(effects['crowd-controller'], { damage: 30 });
  for (const item of items.filter(i => i.kind === 'implant' && i.name === '群体控制')) {
    assert.equal(effects[item.id]?.damage, undefined);
  }
  assert.deepEqual(effects['stopping-power'], { near: 15, damage: 15 });
  assert.match(effectValues('stopping-power', 'cn'), /0–15 米.*15%/);
  assert.equal(effects['40B17B31'].duration, 15);
  assert.equal(effects['40B17B31'].timer, 3);
  assert.match(effectValues('40B17B31', 'cn'), /敏捷.*\+50 点/);
  assert.deepEqual(effects.A57AB18B, { stackAgility: 1 });
  assert.deepEqual(effects.DDFE26F5, { duration: 60, hardware: 100, firewall: 100 });
  assert.match(effectValues('DDFE26F5', 'cn'), /修补包 · 硬件.*\+100 点.*护盾电池 · 防火墙.*\+100 点/);
  assert.deepEqual(effects['5294DA69'], { finishTactical: 20, finishPrime: 20, hotTactical: 8, hotPrime: 6 });
  for (const item of items.filter(i => i.kind === 'implant' && ['伏特抗性','弹道抗性','爆炸和近战抗性'].includes(i.name))) {
    assert.equal(effects[item.id].resist, item.name === '爆炸和近战抗性' ? 15 : 10);
  }
});

test('cards keep conflicting game text separate and the build uses only the selected tier', () => {
  for (const [id, raw, config] of [
    ['thermal-resupply', [25, 50, 75, 100], [10, 20, 30, 40]],
    ['crash-cascade', [5, 6, 7, 8], [5, 7, 9, 11]],
  ]) {
    assert.deepEqual(boosts.find(b => b.slug === id).stats[0].values, raw);
    assert.match(effectValues(id, 'cn'), /实战数值待验证/);
    assert.ok(effectValues(id, 'cn').includes(config.join(' / ')));
    for (const [tier, value] of config.entries()) {
      assert.ok(effectValues(id, 'cn', tier).includes('<dd>' + value));
      assert.ok(!effectValues(id, 'cn', tier).includes(' / '));
    }
  }
});
