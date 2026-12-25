"""Read only the shipped text tables from the existing offline Marathon snapshots."""
import argparse
import collections
import json
import re
import runpy
from pathlib import Path

from contract_tables import Snapshot, localized, tag

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'source'
OUTPUT = ROOT / 'locales/zh-Hant'


def read(p):
    return json.loads(p.read_text('utf-8-sig'))


def write(name, rows):
    OUTPUT.mkdir(exist_ok=True)
    (OUTPUT / name).write_text(json.dumps(rows, sort_keys=True, ensure_ascii=False, indent=2)
                               + '\n', encoding='utf8', newline='\n')


def clean(s):
    return re.sub('[\ue000-\uf8ff]', '', s.replace('\uef91', '▲ ').replace('\uef92', '▼ ')).strip()


def key(s):
    return re.sub(r'[\s\u200b]', '', clean(s)).translate(str.maketrans('：；，。', ':;,.'))


def log_key(s):
    return key(re.sub(r'<[^>\n]+>|[-=]{3,}|\*\*', '', s))


def tables(root):
    # The four snapshots split subtitle indices and localized text blocks across packages.
    sources = [Snapshot(root / name) for name in ('inv', 'geo', 'voice', 'voice2')]
    blocks = {file: source for source in sources for file in source.idx}
    for file, source in blocks.items():
        if source.idx[file][0] != '8080B9B8':
            continue
        table = source(file)
        keys = [tag(table, offset) for offset in (60, 56, 24)]
        if not all(k in blocks for k in keys[:2]):
            continue
        zh, tw, en = [localized(table, blocks[k](k)) if k in blocks else {} for k in keys]
        yield file, {k: (clean(v), clean(tw[k]), clean(en.get(k, ''))) for k, v in zh.items() if tw.get(k)}


def strings(o):
    if isinstance(o, str):
        if re.search('[一-鿿]', o) and not o.startswith('/'):
            yield o
    elif isinstance(o, dict):
        for k, v in o.items():
            yield from strings(k)
            yield from strings(v)
    elif isinstance(o, list):
        for v in o:
            yield from strings(v)


def wanted():
    files = ['map/atlas/zones.json', 'map/atlas/intros.json', 'contracts/comms.json', 'contracts/data.json',
             'factions/data.json', 'equipment/equipment.json', 'equipment/loadout.json',
             'store/content/modules/store.json', 'marathon-lore/content/index.json']
    for file in [SOURCE / p for p in files] + list((SOURCE / 'marathon-lore/content/modules').glob('*.json')):
        yield from strings(read(file))
    for file in read(ROOT / 'locales/en/descriptions.json'):
        for line in (SOURCE / file.lstrip('/')).read_text('utf-8-sig').splitlines():
            yield line.lstrip('# ').strip()
    for file in ('tags', 'interface'):
        yield from read(ROOT / f'locales/en/{file}.json')


def main(root):
    source = dict(tables(root))
    en_logs = read(ROOT / 'locales/en/logs.json')
    logs = {}
    catalog = collections.defaultdict(collections.Counter)
    pairs = collections.defaultdict(set)
    for rows in source.values():
        for cn, tw, en in rows.values():
            if cn:
                k = key(cn)
                catalog[k][tw] += 1
                pairs[k, key(en).lower()].add(tw)

    # Preserve the verified table and row numbers. Several different entries
    # share the same English title and transcript but have different zh-Hant.
    references = read(OUTPUT / 'records.json')
    for path, item in en_logs.items():
        file, ti, bi = references[path]
        rows = list(source[file].values())
        _, title, en = rows[ti]
        _, text, en_body = rows[bi]
        if key(en) != key(item['title']) or log_key(en_body) != log_key(item['body']):
            raise ValueError(f'Stale title/body reference for {path}')
        text = re.sub(r'(?m)^[^\S\n]*={5,}[^\S\n]*$', '---', text)
        text = re.sub(r'(?m)^(rnnrqterm\.cdx\.access|疾行者指南)[ \t]{4,}([^\n]+)$',
                      r'<span class="manifest-inline-row">\1 <span class="manifest-inline-right">\2</span></span>', text)
        logs[path] = dict(title=title, body=text.strip() + '\n')
    write('logs.json', logs)
    english = read(ROOT / 'locales/en/catalog.json')
    result = {}
    for text in set(wanted()):
        k = key(text)
        if not k or k not in catalog:
            continue
        options = pairs[k, key(english.get(text, '')).lower()]
        if len(options) == 1:
            result[text] = next(iter(options))
        elif len(catalog[k]) == 1:
            result[text] = next(iter(catalog[k]))
    # Match each subtitle through its event, independent of the recording language.
    reader = runpy.run_path(str(ROOT / 'tools/export-contract-comms.py'))['Comms'](root, 56)
    published = read(SOURCE / 'contracts/comms.json')
    subtitles = {}
    for owner, phase, idx in reader.assignments(read(SOURCE / 'contracts/data.json')):
        scene = published['intro'][owner] if phase == 'intro' else published['contracts'][owner][phase]
        identity, fragments = reader.sequence(idx)
        if identity != scene['id'] or len(fragments) != len(scene['cues']):
            raise ValueError(identity)
        subtitles[identity] = [f[2] for f in fragments]
        for cue, item in zip(scene['cues'], fragments):
            if item[1] != cue[1] or not item[2]:
                raise ValueError(identity)
            result.pop(cue[2], None)
    write('subtitles.json', subtitles)
    write('game.json', result)
    print(f'{len(logs)} game logs, {len(result)} text pairs')
    print(len(subtitles), 'scenes,', sum(map(len, subtitles.values())), 'subtitle lines')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('snapshot', type=Path)
    main(parser.parse_args().snapshot)
