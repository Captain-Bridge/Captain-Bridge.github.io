import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { armoryOrder, schemaPages } from '../cloud/schema-save/stage.mjs';
import catalog from '../cloud/schema-save/catalog.json' with { type:'json' };
import armory from '../cloud/schema-save/armory.json' with { type:'json' };

test('Armory display order keeps every unlock, card, alias and original item category',()=>{
  const original = new Map(catalog.list.map(item=>[item.id,item]));
  const list = armoryOrder(catalog.list,armory);
  assert.deepEqual([...new Set(list.map(item=>item.tab))],['武器','护盾/背包','消耗品','植入物','核心']);
  assert.equal(armory.shelves.length,25);
  assert.equal(list.length,449);
  assert.equal(new Set(list.map(i=>i.family)).size,308);
  assert.deepEqual(list.filter(i=>i.unlisted).map(i=>i.title),['仁心包']);
  assert.deepEqual(list.filter(i=>!i.unlisted).map(i=>i.id),armory.shelves.flatMap(s=>s.ids));
  for (const {tab,shelf,unlisted,...item} of list) {
    assert.deepEqual(item,original.get(item.id));
    assert.ok(original.delete(item.id));
  }
  assert.equal(original.size,0);
  const names = shelf => list.filter(item=>item.shelf===shelf).map(item=>item.title);
  assert.deepEqual(names('武器').slice(0,4),['冲击重型突击步枪','征服轻机枪','爆破重机枪','连击者重型精密步枪']);
  assert.deepEqual(names('钥匙').slice(0,3),['AI上行系统钥匙','机场钥匙','藻池办公室钥匙']);
  assert.deepEqual(names('消耗品').slice(-2),['杀毒包','仁心包']);
  assert.deepEqual(armory.shelves.filter(s=>s.tab==='核心').map(s=>s.name),
    ['盗贼核心','侦察核心','暴徒核心','毁灭者核心','救援核心','刺客核心','哨兵核心','毕肖核心']);
  assert.deepEqual(list.filter(item=>item.title==='悬臂枪托').map(item=>item.tier),['豪华','卓越']);
  assert.deepEqual(list.filter(item=>item.title==='根基护盾').flatMap(item=>item.aliases||[]),['5078F4FA','5078F4F9']);
  assert.throws(()=>armoryOrder(catalog.list,{...armory,unlisted:[]}),/Incomplete/);
  assert.throws(()=>armoryOrder(catalog.list,{...armory,shelves:armory.shelves.concat(armory.shelves[0])}),/repeated/);
});

test('the installed app serves the same ordered and CSP-protected schema page as the Worker',async()=>{
  const read = file => readFile(new URL('../public/app/'+file, import.meta.url));
  const { html } = await schemaPages();
  const code = html.match(/<script>([\s\S]+?)<\/script>/)[1];
  assert.ok(html.includes("script-src 'sha256-"+createHash('sha256').update(code).digest('base64')+"'"));
  const { groups } = JSON.parse(await read('library.json'));
  const [hash,,files,encoding] = groups.find(g=>g.id==='base').parts.find(([,,f])=>
    Array.isArray(f) && f.some(([url])=>url==='/schemas/'));
  const data = await read('packs/'+hash+'.bin');
  const bytes = encoding==='gzip'?gunzipSync(data):data;
  const row = files.findIndex(([url])=>url==='/schemas/');
  const start = files.slice(0,row).reduce((total,[,n])=>total+n,0);
  const expected = html.replace('href="方案核对.html"','href="./audit/"');
  assert.equal(createHash('sha256').update(bytes.subarray(start,start+files[row][1])).digest('hex'),
    createHash('sha256').update(expected).digest('hex'));
});
