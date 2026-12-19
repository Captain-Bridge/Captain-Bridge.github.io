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


def player(rows, sources):
    def read(name):
        return (PLAYER / name).read_text(encoding='utf8')

    # Inline the same player and styles as the website. Opening a file: URL
    # cannot rely on fetch() or module imports, even from a sibling folder.
    page = re.sub(r'<a class="tx-map".+?</a>', '', read('index.html'))
    first, _, script = read('archive.mjs').partition('\n')
    check(first == "import { filterIntros, introGroups } from './catalog.mjs';", '请核对播放器引用')
    data = json.dumps(dict(rows=rows, audioFiles=sources), ensure_ascii=False).replace('<', r'\u003c')
    page = page.replace('<link rel="stylesheet" href="/map/intros/archive.css">',
                        '<style>\n' + read('archive.css') + '</style>')
    page = page.replace('<script type="module" src="/map/intros/archive.mjs"></script>',
                        '<script id="tx-offline" type="application/json">' + data + '</script>\n'
                        '<script type="module">\n' + read('catalog.mjs') + script + '</script>')
    check('/map/intros/' not in page and 'id="tx-offline"' in page, '请核对离线模板')
    return page


def main():
    rows = json.loads((ATLAS / 'intros.json').read_text(encoding='utf8'))
    check({r['group'] for r in rows} == set(NAMES), '通讯分类变动')
    DEST.mkdir(exist_ok=True, parents=True)
    files, embedded, playlist = {}, {}, ['#EXTM3U']
    transcript = [
        '# 疾行开局通讯 · 中英对照\n',
        f'游戏构建 {BUILD} · 简中原声 · 简中与英文字幕。按开局事件归类，实际播放取决于当局条件。\n',
        '连续台词按序播放。异常信号覆盖后每次只接续一条回复，发言人身份未确认。以下收录所有候选回复。\n',
    ]
    for index, (key, label) in enumerate(NAMES.items(), 1):
        group = [r for r in rows if r['group'] == key]
        transcript.append(f'## {label} · {len(group)} 组\n')
        for n, row in enumerate(group, 1):
            transcript.append(f'### {label} {n:02d}\n')
            for part, item in enumerate(row['lines'] + row.get('override', []), 1):
                clip, zh, en = item['clip'], item['zh'], item['en']
                check(re.fullmatch('[0-9A-F]{8}', clip) and clip not in files and zh and en, clip)
                data = (ATLAS / 'intro' / (clip + '.m4a')).read_bytes()
                check(data[4:8] == b'ftyp', clip)
                speaker = '未识别信号' if part > len(row['lines']) else 'ONI'
                title = re.sub(r'[^\w\u4e00-\u9fff]+', '', zh)[:16]
                num = f'{len(files) + 1:03d}'
                name = f'简中语音/{index:02d} {label}/{num}-{speaker}-{title}-{clip}.m4a'
                files[clip] = name
                embedded[clip] = 'data:audio/mp4;base64,' + base64.b64encode(data).decode('ascii')
                playlist.extend([f'#EXTINF:-1,{num} {label} · {speaker} · {zh}', name])
                transcript.extend([f'[{num}　{speaker}　{clip}](<{name}>)\n', escape(zh) + '  ', escape(en) + '\n'])
    check(len(files) == 303 and len(rows) == 294, '请核对开局通讯版本')
    transcript.insert(1, f'{len(rows)} 组通讯，共 {len(files)} 段语音。\n')
    text = '\n'.join(transcript)
    local = text
    for clip, name in files.items():
        local = local.replace(f'(<{name}>)', f'(../../../source/map/atlas/intro/{clip}.m4a)')
    (DEST / '开局通讯中英对照.md').write_text(local, encoding='utf8')
    (DEST / '开局通讯.html').write_text(player(rows, embedded), encoding='utf8')
    archive = DEST / '开局通讯.zip'
    with ZipFile(archive, 'w') as output:
        output.writestr('开局通讯/开局通讯.html', player(rows, {key: quote(name) for key, name in files.items()}))
        output.writestr('开局通讯/开局通讯中英对照.md', text)
        output.writestr('开局通讯/全部语音.m3u8', '\n'.join(playlist) + '\n')
        for clip, name in files.items():
            output.write(ATLAS / 'intro' / (clip + '.m4a'), '开局通讯/' + name)
    with ZipFile(archive) as result:
        check(result.testzip() is None, '语音包校验失败')
    print(f'{len(rows)} 组通讯，{len(files)} 段语音。已输出到 {DEST}')


if __name__ == '__main__':
    main()
