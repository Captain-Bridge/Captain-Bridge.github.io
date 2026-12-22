"""Build the expedition entry dialogue catalogue from read-only snapshots."""
import argparse
import json
import subprocess
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

from contract_tables import BUILD, SOURCE, Snapshot, check, localized, q, rows, tag, u

# Event IDs in each solo_player_vo_exp.es entity. The day and night events share a script.
EVENTS = {
    'common': ('80B881D2', '856CDDDF', None),
    'perimeter': ('80B8853A', '574C65CE', '80BB07C5'),
    'dire-marsh': ('80B8831A', '1760EB1B', '80B737F5'),
    'dire-marsh-night': ('80B88380', '6BE8899C', '80B737F5'),
    'outpost': ('80B8877E', '5C07B931', '80B103B2'),
    'cryo-archive': ('80B88863', '7FE79D39', '80B34DFD'),
}
CONDITIONS = {
    '811C9DC5': 'common', 'F11BEFB5': 'perimeter', '6CCF5EC9': 'dire-marsh',
    '6F721BA2': 'outpost', '3EC4A12A': 'challenge',
}
NAMES = {
    'common': '通用', 'challenge': '挑战目标', 'perimeter': '外围区域', 'dire-marsh': '恐怖沼泽',
    'dire-marsh-night': '恐怖沼泽（夜间）', 'outpost': '前哨', 'cryo-archive': '低温档案室',
}
SPEAKER_TABLE = '80A5AF31'


class Intros:
    def __init__(self, root):
        self.root = root
        self.geo = Snapshot(root / 'geo')
        self.voice = Snapshot(root / 'voice')
        self.extra = Snapshot(root / 'voice2')
        self.sources = {}
        names = self.geo(SPEAKER_TABLE)
        self.speakers = {
            lang: localized(names, self.geo(tag(names, offset)))
            for lang, offset in (('zh', 60), ('en', 24))
        }

    @lru_cache(None)
    def strings(self, table_id, lang):
        table = self.voice(table_id)
        block = tag(table, lang)
        return localized(table, (self.voice if block in self.voice.idx else self.extra)(block))

    def parse(self, d, at, event):
        kind = tag(d, at-4)
        check(tag(d, at+8) == event, f'事件编号不匹配 {event}')
        if kind == '8080AA3F':
            # +148 may be the PA channel, while +152 identifies the actual voice.
            speaker = u(d, at+152)
            name = self.speakers['zh'][speaker]
            english = self.speakers['en'][speaker]
            check(name and english, f'缺少角色名 {speaker:08X}')
            sound = self.voice(self.voice.handles[q(d, at+40)])
            entry, = rows(sound, 32, 4, 0x0014)
            clip = tag(sound, entry)
            table, index = tag(d, at+48), u(d, at+64)
            zh = self.strings(table, 60)[index]
            en = self.strings(table, 24)[index]
            check(zh and en and clip not in self.sources, f'未知语音片段 {clip}')
            self.sources[clip] = [event, table, f'{index:08X}']
            line = dict(clip=clip, speaker=name, zh=zh, en=en)
            if english != name:
                line['speakerEn'] = english
            return line
        if kind == '8080AA38':
            return {'sequence': [self.parse(d, p+32+u(d, p+32), event)
                                 for p in rows(d, at+40, 40, 0xAA3B)]}
        check(kind == '8080AA35', kind)
        return {'choices': [self.parse(d, p+64+u(d, p+64), event)
                            for p in rows(d, at+48, 72, 0xAA3A)]}

    def catalogue(self):
        for scope, (bank, event, script) in EVENTS.items():
            if script:
                script_data = self.geo(script)
                check(b'solo_player_vo_exp.es' in script_data, script)
                for key in (event, EVENTS['common'][1]):
                    check(bytes.fromhex(key)[::-1] in script_data, key)
            data = (self.root / 'voice/files' / (bank+'.bin')).read_bytes()
            top, = [p+8+u(data, p+8) for p in rows(data, 88, 16, 0xAA34) if tag(data, p) == event]
            check(tag(data, top-4) == '8080AA35' and tag(data, top+8) == event, event)
            for p in rows(data, top+48, 72, 0xAA3A):
                condition = CONDITIONS[tag(data, p+36)]
                check(scope == 'common' or condition == 'common', scope)
                group = condition if scope == 'common' else scope
                line = self.parse(data, p+64+u(data, p+64), event)
                if 'sequence' in line:
                    opening, reply = line['sequence']
                    if 'choices' in reply:
                        check(opening['zh'] == '异常信号覆盖…' and len(reply['choices']) == 4, scope)
                        yield dict(group=group, override=reply['choices'], lines=[opening])
                        continue
                    yield dict(group=group, lines=[opening, reply])
                else:
                    yield dict(group=group, lines=[line])


def audio(work, player, output, clip):
    source = work / 'files' / (clip+'.bin')
    dest = output / (clip+'.m4a')
    if dest.exists() and dest.stat().st_mtime > source.stat().st_mtime:
        return
    wave = work / (clip+'.wav')
    temporary = work / (clip+'.m4a')
    wem = work / (clip+'.wem')
    wem.write_bytes(source.read_bytes())
    subprocess.run([player, '-i', '-o', wave, wem], check=True, stdout=subprocess.DEVNULL)
    wem.unlink()
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-xerror', '-i', wave, '-vn', '-ac', '1',
                    '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', temporary], check=True)
    temporary.replace(dest)
    wave.unlink()


def transcript(entries):
    yield '# 疾行开局通讯\n'
    yield f'游戏版本 {BUILD} · {len(entries)} 组 · 简体中文。按开局事件与条件整理。收录候选台词，实际播放取决于当局。'
    yield 'ONI 报告异常信号覆盖后，杜兰德尔会接着说其中一句。'
    for group, label in NAMES.items():
        matches = [row for row in entries if row['group'] == group]
        yield f'\n## {label} · {len(matches)} 组\n'
        for i, row in enumerate(matches, 1):
            yield f"{i}. " + ' '.join(f"{t['speaker']}　{t['zh']}" for t in row['lines'])
            for follow in row.get('override', []):
                yield f"    - {follow['speaker']}　{follow['zh']}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path)
    parser.add_argument('--list-clips', action='store_true')
    parser.add_argument('--decoder', default='vgmstream-cli')
    parser.add_argument('--voice', choices=('zh', 'en', 'both'), default='zh')
    args = parser.parse_args()
    source = Intros(args.root)
    entries = list(source.catalogue())
    check(BUILD == '27320986' and len(entries) == 294 and len(source.sources) == 303, '请重新核对开局事件')
    check(Counter(t['speaker'] for row in entries for t in row['lines']) == {'ONI': 295}
          and Counter(t['speaker'] for row in entries for t in row.get('override', [])) == {'杜兰德尔': 8},
          '请重新核对开局通讯角色')
    if args.list_clips:
        print(' '.join(sorted(source.sources)))
        return
    work = args.root / 'intro'
    assets = SOURCE / 'map/atlas'
    # The same clip tag selects different recordings in the two voice packages.
    # Keep their source files and decoder scratch files in separate directories.
    jobs = []
    for lang in ('zh', 'en'):
        if args.voice not in (lang, 'both'):
            continue
        folder = work if lang == 'zh' else work / 'english'
        output = assets / 'intro' if lang == 'zh' else assets / 'intro/en'
        output.mkdir(exist_ok=True, parents=True)
        for clip in source.sources:
            file = folder / 'files' / (clip + '.bin')
            check(file.is_file() and file.read_bytes()[:4] == b'RIFF', f'缺少游戏内语音 {lang} {clip}')
            jobs.append((folder, args.decoder, output, clip))
    (work / 'sources.json').write_text(json.dumps(source.sources, indent=2), encoding='utf8')
    (work / '开局台词.md').write_text('\n'.join(transcript(entries)) + '\n', encoding='utf8')
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda job: audio(*job), jobs))
    (assets / 'intros.json').write_text(json.dumps(entries, ensure_ascii=False, indent=1) + '\n',
                                        encoding='utf8', newline='\n')
    print(Counter(row['group'] for row in entries), len(jobs), args.voice)


if __name__ == '__main__':
    main()
