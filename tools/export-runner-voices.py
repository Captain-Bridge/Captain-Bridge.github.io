"""Index Runner shell dialogue from offline snapshots. No site assets are modified."""
import argparse
import csv
import hashlib
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

from contract_tables import BUILD, Snapshot, check, localized, q, rows, tag, u
from voice_audio import export_clip

TOOLS = Path(__file__).resolve().parent / 'runner-voices'
RULES = json.loads((TOOLS / 'groups.json').read_text(encoding='utf8'))
CATEGORIES = ['弹药', '消耗品', '装备', '物资与拾取', '位置与指令', '敌情与警告']


def classify(speaker, kind, event):
    role, variant, prime, tactical = RULES['speakers'][speaker]
    if kind == 'E3447B62':
        scene = ['09_选择外壳', '选角语音']
    elif event in ('02F484C4', '74AB074F'):
        primary = event == '02F484C4'
        skill = prime if primary else tactical
        check(skill, f'未核对技能 {speaker} {event}')
        category = '02_治疗与恢复' if role == '鲁克' and primary else '01_使用技能'
        scene = [category, ('主要技能_' if primary else '战术技能_') + skill]
    else:
        check(event in RULES['events'], f'未核对事件 {speaker} {event}')
        scene = RULES['events'][event]
    return [role, variant, *scene]


def leaves(data, pos, event, depth=0):
    check(depth < 16 and tag(data, pos + 8) == event, f'无效事件指针 {event}')
    kind = tag(data, pos - 4)
    if kind == '8080AA3F':
        yield pos
        return
    if kind == '8080AA35':
        choices, offset = rows(data, pos + 48, 72, 0xAA3A), 64
    elif kind == '8080AA38':
        choices, offset = rows(data, pos + 40, 40, 0xAA3B), 32
    else:
        raise ValueError(f'未知事件结构 {kind}')
    for item in choices:
        ptr = item + offset
        yield from leaves(data, ptr + u(data, ptr), event, depth + 1)


def catalogue(root):
    voice = Snapshot(root / 'voice')
    extra = Snapshot(root / 'voice2')

    @lru_cache(None)
    def strings(table_id, language):
        table = voice(table_id)
        block = tag(table, language)
        return localized(table, (voice if block in voice.idx else extra)(block))

    for bank, expected in RULES['banks'].items():
        data = (root / 'voice/files' / (bank + '.bin')).read_bytes()
        count = 0
        for item in rows(data, 88, 16, 0xAA34):
            event = tag(data, item)
            for pos in leaves(data, item + 8 + u(data, item + 8), event):
                # The channel at +148 can be shared across different shells.
                speaker = tag(data, pos + 152)
                if bank == '80B8597C' and speaker == '1BA0E3CA':
                    continue  # Unrelated dialogue sharing the selection bank.
                check(speaker in RULES['speakers'], f'未知说话人 {bank} {speaker}')
                sound = voice(voice.handles[q(data, pos + 40)])
                entry, = rows(sound, 32, 4, 0x0014)
                table, index = tag(data, pos + 48), u(data, pos + 64)
                yield dict(path=classify(speaker, tag(data, pos + 16), event),
                           clip=tag(sound, entry), speaker=speaker, events=[event],
                           banks=[bank], zh=strings(table, 60)[index], en=strings(table, 24)[index])
                count += 1
        check(count == expected, f'{bank} 预期 {expected} 条，实际 {count}')


def unique(lines, files):
    seen = {}
    for line in lines:
        clip = line['clip']
        raw = (files / (clip + '.bin')).read_bytes()
        check(raw.startswith(b'RIFF'), f'缺少中文语音 {clip}')
        key = (line['speaker'], hashlib.sha256(raw).digest())
        if key not in seen:
            seen[key] = line
            continue
        previous = seen[key]
        for field in ('banks', 'events'):
            previous[field] = sorted(set(previous[field] + line[field]))
        check(previous['zh'] == line['zh'], f'同音不同字幕 {clip}')
        if previous['path'] != line['path']:
            check(previous['events'] == ['939713E1', 'B64E12B3'], f'未核对的跨场景复用 {clip}')
            previous['path'][-1] = '通用与破片手雷共用'
    return list(seen.values())


def sort_key(line):
    role, variant, scene, group, *_ = line['path']
    rank = CATEGORIES.index(group) if group in CATEGORIES else len(CATEGORIES)
    return role, not variant.startswith('基础'), variant, scene, rank, line['path'], line['clip']


def write_index(lines, folder):
    folder.mkdir(parents=True, exist_ok=True)
    with (folder / 'catalog.csv').open('w', newline='', encoding='utf-8-sig') as f:
        writer = csv.writer(f)
        writer.writerow(['角色', '语音组', '场景', '大类', '项目', '说话人', '事件', '对话表', '片段', '简中', '英文'])
        for line in lines:
            role, variant, scene, *rest = line['path']
            captions = [line[k] for k in ('zh', 'en')]
            writer.writerow([role, variant, scene, rest[0] if len(rest) == 2 else '', rest[-1],
                             line['speaker'], '|'.join(line['events']), '|'.join(line['banks']),
                             line['clip'], *[("'" + s if s.startswith(('=', '+', '-', '@')) else s)
                                             for s in captions]])
    template = (TOOLS / 'browser.html').read_text(encoding='utf8')
    encoded = json.dumps(lines, ensure_ascii=False, separators=(',', ':')).replace('<', r'\u003c')
    (folder / 'index.html').write_text(template.replace('__CATALOG__', encoded), encoding='utf8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path, help='快照目录')
    parser.add_argument('--list-clips', action='store_true', help='仅列出需要的中文片段 ID')
    parser.add_argument('--audio', action='store_true', help='生成本地 M4A 试听文件')
    parser.add_argument('--decoder', default='vgmstream-cli')
    args = parser.parse_args()
    check(BUILD == RULES['build'], '请复核当前版本的语音表')
    lines = list(catalogue(args.root))
    clips = sorted({line['clip'] for line in lines})
    if args.list_clips:
        print(' '.join(clips))
        return
    folder = args.root / 'runner-voices'
    files = folder / 'files'
    lines = sorted(unique(lines, files), key=sort_key)
    check(len(lines) == 6216, '中文语音去重结果有变化，请核对快照与语言')
    if args.audio:
        audio = folder / 'audio'
        audio.mkdir(exist_ok=True)

        def encode(line):
            clip = line['clip']
            source, dest = files / (clip + '.bin'), audio / (clip + '.m4a')
            if not dest.is_file() or dest.stat().st_mtime <= source.stat().st_mtime:
                export_clip(source, args.decoder, dest)

        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(encode, lines))
    for line in lines:
        line['playable'] = (folder / 'audio' / (line['clip'] + '.m4a')).is_file()
    write_index(lines, folder)
    print(folder / 'index.html', Counter(line['path'][0] for line in lines))


if __name__ == '__main__':
    main()
