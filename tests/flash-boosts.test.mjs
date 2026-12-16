import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';

const read = path => fs.readFile(new URL('../' + path, import.meta.url));
const catalog = JSON.parse(await read('source/flash-boosts/boosts.json'));

test('each Expedition boost has its own published model and symbol', async () => {
  assert.deepEqual(JSON.parse(await read('public/flash-boosts/boosts.json')), catalog);
  assert.equal(catalog.length, 82);
  const images = new Set();
  const local = new Set();
  for (const { image, slug } of catalog) {
    assert.match(image, /^\/(flash-boosts\/images|factions\/rewards)\/[0-9A-F]{8}\.webp$/, slug);
    const bytes = await read('public' + image);
    assert.deepEqual(bytes, await read('source' + image), slug);
    images.add(createHash('sha256').update(bytes).digest('hex'));
    if (image.startsWith('/flash-boosts/')) local.add(image.split('/').at(-1));
  }
  assert.equal(images.size, catalog.length);
  assert.equal(local.size, 64);
  assert.deepEqual(new Set(await fs.readdir(new URL('../public/flash-boosts/images/', import.meta.url))), local);
});

test('boost items unlocked through faction upgrades reuse the same inventory art', async () => {
  const { factions, rewardImages } = JSON.parse(await read('source/factions/data.json'));
  const rewards = factions.flatMap(f => f.nodes.flatMap(n => n.levels.flatMap(l => l.rewards || [])));
  const shared = catalog.filter(b => b.image.startsWith('/factions/'));
  assert.equal(shared.length, 18);
  for (const { image, name } of shared) {
    const matches = rewards.filter(item => item.name === name.cn);
    assert.ok(matches.length, name.cn);
    for (const item of matches) assert.equal(rewardImages[item.id], image, name.cn);
  }
});
