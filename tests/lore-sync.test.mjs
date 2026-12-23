import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { collectLoreEntries } from '../source/js/archive-data.mjs';
import { markdownToParagraphs } from '../source/js/archive-markdown.mjs';
import { otherVoiceTime, positionAt } from '../source/js/lore-sync.mjs';

const read = file => fs.readFile(new URL('../public' + file, import.meta.url), 'utf8');
const data = async file => JSON.parse(await read(file));

test('dubs follow the current sentence and gaps despite different speech rates', () => {
  const cues = [[500, 1000, 1200, 4000], [1800, 2400, 5000, 5800]];
  assert.equal(otherVoiceTime(cues, 250, 'zh'), 600);
  assert.equal(otherVoiceTime(cues, 750, 'zh'), 2600);
  assert.equal(otherVoiceTime(cues, 2600, 'en'), 750);
  assert.deepEqual(positionAt(cues, 1000, 'zh').active, []);
  assert.equal(otherVoiceTime(cues, 1400, 'zh'), 4500);
  assert.equal(positionAt(cues, 5000, 'en').current, 1);
  assert.equal(otherVoiceTime(cues, 6300, 'en'), 2900);
});

test('overlapping speakers highlight together and switch using the newest utterance', () => {
  const cues = [[100, 600, 200, 400], [50, 150, 50, 250]];
  const state = positionAt(cues, 125, 'zh');
  assert.deepEqual(state.active, [0, 1]);
  assert.equal(state.current, 0);
  assert.equal(state.boundary, 150);
  assert.equal(otherVoiceTime(cues, 125, 'zh'), 210);
});

test('only the transcript is timed and each slice remains ordinary escaped text', () => {
  const md = 'INFO\n---\n[A]: <one> & two.\n[wind]\n[B]: Hi.\n---\nTAGS';
  const cues = [[0, 11, 0, 300, 0, 200], [0, 17, 300, 500, 200, 400], [2, 8, 900, 1200, 800, 1100]];
  const html = markdownToParagraphs(md, cues).join('');
  assert.match(html, /<span data-voice-cue="0,300,0,200">\[A\]: &lt;one&gt; <\/span>/);
  assert.match(html, /<br>\[wind\]<br><span data-voice-cue="900,1200,800,1100">/);
  assert.equal(html.replace(/<\/?span[^>]*>/g, ''), markdownToParagraphs(md).join(''));
  assert.doesNotMatch(html, /button|tabindex|onclick/);
});

async function opusDuration(src) {
  const buf = await fs.readFile(new URL('../public' + src, import.meta.url));
  const header = buf.indexOf('OpusHead');
  assert.ok(header >= 0, src);
  assert.equal(buf[header + 9], 2, src);
  assert.equal(buf.readUInt32LE(header + 12), 48000, src);
  const skip = buf.readUInt16LE(header + 10);
  return (Number(buf.readBigUInt64LE(buf.lastIndexOf('OggS') + 6)) - skip) / 48;
}

test('every spoken log matches the two published Opus tracks and both reading views', async () => {
  const source = JSON.parse(await fs.readFile(new URL('../tools/lore-voice/cues.json', import.meta.url)));
  const records = new Set();
  for (const { module } of await data('/marathon-lore/content/index.json')) {
    const zh = await data(module), en = await data('/en' + module);
    for (const { entry, url } of collectLoreEntries(zh)) {
      const logs = (entry.logs || []).filter(log => log.audio);
      if (!logs.length) continue;
      const expected = [];
      for (const { id, audio, bodyFile } of logs) {
        const record = audio.record;
        if (audio.en === audio.src) {
          assert.ok(await opusDuration(audio.src) > 0, id);
          assert.equal(zh.voiceCues[record], undefined);
          assert.equal(en.voiceCues[record], undefined);
          continue;
        }
        records.add(record);
        const cues = source[record];
        assert.ok(cues?.length, id);
        const [cnLength, enLength] = await Promise.all([audio.src, audio.en].map(opusDuration));
        for (const [row, zhEnd, enEnd, start, end, from, to] of cues) {
          assert.ok(row >= 0 && zhEnd > 0 && enEnd > 0, id);
          assert.ok(0 <= start && start < end && end <= cnLength + 1, id);
          assert.ok(0 <= from && from < to && to <= enLength + 1, id);
          expected.push([start, end, from, to].join(','));
        }
        for (const [category, prefix, column] of [[zh, '', 1], [en, '/en', 2]]) {
          const actual = category.voiceCues[record];
          assert.deepEqual(actual, cues.map(cue => [cue[0], cue[column], ...cue.slice(3)]), id);
          const md = await read(prefix + bodyFile);
          const html = markdownToParagraphs(md, actual).join('');
          assert.equal((html.match(/data-voice-cue=/g) || []).length, cues.length, id);
          assert.equal(html.replace(/<span data-voice-cue="[^"]+">([^]*?)<\/span>/g, '$1'),
            markdownToParagraphs(md.replace(/^={3,}\s*$/gm, '---')).join(''), id);
        }
      }
      for (const prefix of ['', '/en']) {
        const article = await read(prefix + decodeURIComponent(url) + 'index.html');
        const shown = [...article.matchAll(/data-voice-cue="([^"]+)"/g)].map(match => match[1]);
        assert.deepEqual(shown, expected, url);
      }
    }
  }
  assert.deepEqual(records, new Set(Object.keys(source)));
  assert.equal(records.size, 109);
});
