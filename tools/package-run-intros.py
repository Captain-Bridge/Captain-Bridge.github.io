"""Build the offline ONI player and grouped M4A archive from published source assets."""
import base64
import importlib
import json
import re
from html import escape
from urllib.parse import quote
from zipfile import ZipFile

from contract_tables import BUILD, SOURCE, check

NAMES = importlib.import_module('export-run-intros').NAMES
ATLAS = SOURCE / 'map/atlas'
PLAYER = SOURCE / 'map/intros'
DEST = SOURCE.parent / 'artifacts/contracts/intro'
VOICES = {'zh': '简中', 'en': '英文'}


def recording(lang, clip):
    return ATLAS / 'intro' / ('en' if lang == 'en' else '') / (clip + '.m4a')


def player(rows, sources):
    def read(name):
        return (PLAYER / name).read_text(encoding='utf8')

    # Inline the same player and styles as the website. Opening a file: URL
    # cannot rely on fetch() or module imports, even from a sibling folder.
    page = re.sub(r'<a class="tx-map".+?</a>', '', read('index.html'))
    imports, script = read('archive.mjs').split('\n\n', 1)
    check(re.findall(r"from '\./(\w+\.mjs)'", imports) == ['catalog.mjs', 'voice.mjs'], '请核对播放器引用')
    script = '\n'.join([read('catalog.mjs'), read('voice.mjs'), script])
    data = json.dumps(dict(rows=rows, audioFiles=sources), ensure_ascii=False).replace('<', r'\u003c')
    for sheet in ('archive.css', 'voice.css'):
        page = page.replace(f'<link rel="stylesheet" href="/map/intros/{sheet}">',
                            '<style>\n' + read(sheet) + '</style>')
    page = page.replace('<script type="module" src="/map/intros/archive.mjs"></script>',
                        '<script id="tx-offline" type="application/json">' + data + '</script>\n'
                        '<script type="module">\n' + script + '</script>')
    check('/map/intros/' not in page and 'id="tx-offline"' in page, '请核对离线模板')
    return page


def main():
    rows = json.loads((ATLAS / 'intros.json').read_text(encoding='utf8'))
    check({r['group'] for r in rows} == set(NAMES), '通讯分类变动')
    DEST.mkdir(exist_ok=True, parents=True)
    files = {lang: {} for lang in VOICES}
    embedded = {lang: {} for lang in VOICES}
    playlist = {lang: ['#EXTM3U'] for lang in VOICES}
    transcript = [
        '# 疾行开局通讯 · 中英对照\n',
        f'游戏构建 {BUILD} · 中英文原声与字幕。按开局事件归类，实际播放取决于当局条件。\n',
        '连续台词按序播放。ONI 报告异常信号覆盖后，杜兰德尔会接着说其中一句。以下收录全部候选回复。\n',
    ]
    for index, (key, label) in enumerate(NAMES.items(), 1):
        group = [r for r in rows if r['group'] == key]
        transcript.append(f'## {label} · {len(group)} 组\n')
        for n, row in enumerate(group, 1):
            transcript.append(f'### {label} {n:02d}\n')
            for item in row['lines'] + row.get('override', []):
                clip, zh, en = item['clip'], item['zh'], item['en']
                check(re.fullmatch('[0-9A-F]{8}', clip) and clip not in files['zh'] and zh and en, clip)
                num = f'{len(files["zh"]) + 1:03d}'
                links = [num, item['speaker'], clip]
                for lang, language in VOICES.items():
                    data = recording(lang, clip).read_bytes()
                    check(data[4:8] == b'ftyp', clip)
                    speaker = item.get('speakerEn', item['speaker']) if lang == 'en' else item['speaker']
                    title = re.sub(r'[^\w]+', '', item[lang])[:16]
                    name = f'{language}语音/{index:02d} {label}/{num}-{speaker}-{title}-{clip}.m4a'
                    files[lang][clip] = name
                    embedded[lang][clip] = 'data:audio/mp4;base64,' + base64.b64encode(data).decode('ascii')
                    playlist[lang].extend([f'#EXTINF:-1,{num} {label} · {speaker} · {item[lang]}', name])
                    links.append(f'[{language}](<{name}>)')
                transcript.extend(['　'.join(links) + '\n', escape(zh) + '  ', escape(en) + '\n'])
    check(len(files['zh']) == 303 and len(rows) == 294, '请核对开局通讯版本')
    summary = f'{len(rows)} 组通讯，中英文各 {len(files["zh"])} 段语音。'
    transcript.insert(1, summary + '\n')
    text = '\n'.join(transcript)
    local = text
    for lang, tracks in files.items():
        for clip, name in tracks.items():
            path = recording(lang, clip).relative_to(SOURCE).as_posix()
            local = local.replace(f'(<{name}>)', f'(../../../source/{path})')
    (DEST / '开局通讯中英对照.md').write_text(local, encoding='utf8')
    (DEST / '开局通讯.html').write_text(player(rows, embedded), encoding='utf8')
    archive = DEST / '开局通讯.zip'
    with ZipFile(archive, 'w') as output:
        urls = {lang: {clip: quote(name) for clip, name in tracks.items()} for lang, tracks in files.items()}
        output.writestr('开局通讯/开局通讯.html', player(rows, urls))
        output.writestr('开局通讯/开局通讯中英对照.md', text)
        for lang, tracks in files.items():
            output.writestr(f'开局通讯/{VOICES[lang]}语音.m3u8', '\n'.join(playlist[lang]) + '\n')
            for clip, name in tracks.items():
                output.write(recording(lang, clip), '开局通讯/' + name)
    with ZipFile(archive) as result:
        check(result.testzip() is None, '语音包校验失败')
    print(f'{summary}已输出到 {DEST}')


if __name__ == '__main__':
    main()
