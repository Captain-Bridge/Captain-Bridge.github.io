"""Recover byte-identical media for a shallow build. Only the build contacts GitHub."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from urllib.request import urlopen
import zipfile

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / 'tools/media-packs.json'
RELEASES = 'https://github.com/Captain-Bridge/Captain-Bridge.github.io/releases/download/'
GROUPS = {
    'lore-zh': 'source/marathon-lore/assets/audio/*.opus',
    'lore-en': 'source/marathon-lore/assets/audio/en/*.opus',
    'intro-zh': 'source/map/atlas/intro/*.m4a',
    'intro-en': 'source/map/atlas/intro/en/*.m4a',
    'contracts-zh': 'source/contracts/comms/*.m4a',
    'contracts-en': 'locales/en/contracts/comms/*.m4a',
    'video': 'source/contracts/comms/*.mp4',
}


def digest(path):
    h = sha256()
    with path.open('rb') as f:
        for data in iter(lambda: f.read(1024 * 1024), b''):
            h.update(data)
    return h.hexdigest()


def checked(root, group, name):
    folder, pattern = GROUPS[group].rsplit('/', 1)
    if not re.fullmatch(r'[a-zA-Z0-9_.-]+', name) or not name.endswith(pattern[1:]):
        raise ValueError(name)
    dest = root / folder / name
    if dest.is_symlink() or not dest.resolve().is_relative_to(root.resolve()):
        raise ValueError(dest)
    return dest


def pack(output, tag, commit):
    catalog = {}
    output.mkdir(parents=True, exist_ok=True)
    for group, pattern in GROUPS.items():
        file = output / (group + '.zip')
        files = {}
        with zipfile.ZipFile(file, 'w') as archive:
            for p in sorted(ROOT.glob(pattern)):
                data = checked(ROOT, group, p.name).read_bytes()
                files[p.name] = sha256(data).hexdigest()
                archive.writestr(zipfile.ZipInfo(p.name), data)
        if not files:
            raise ValueError(group)
        catalog[group] = dict(sha256=digest(file), files=files)
    data = dict(tag=tag, commit=commit, groups=catalog)
    (output / MANIFEST.name).write_text(json.dumps(data, indent=2) + '\n', encoding='utf8', newline='\n')


def download(tag, group, sha, dest):
    url = RELEASES + tag + '/' + group + '.zip'
    for n in range(3):
        try:
            with urlopen(url, timeout=100) as response, dest.open('wb') as out:
                shutil.copyfileobj(response, out, 1024 * 1024)
            if digest(dest) != sha:
                raise ValueError('Invalid release digest for ' + group)
            return
        except (OSError, ValueError) as error:
            if n == 2:
                raise
            print('Retry', group, type(error).__name__, flush=True)
            time.sleep(2 ** n)


def restore(root=ROOT, from_history=True):
    meta = json.loads(MANIFEST.read_bytes())
    commit, tag = meta['commit'], meta['tag']
    if not re.fullmatch('[a-f0-9]{40}', commit) or not re.fullmatch('media-[a-z0-9.-]+', tag):
        raise ValueError('Invalid media revision')
    if set(meta['groups']) != set(GROUPS):
        raise ValueError('Missing media group')
    local = from_history and shutil.which('git') and subprocess.run(
        ['git', 'cat-file', '-e', commit + ':source/marathon-lore/assets/audio'], cwd=ROOT, stderr=subprocess.DEVNULL).returncode == 0

    def prepare(group):
        spec = meta['groups'][group]
        targets = {k: checked(root, group, k) for k in spec['files']}
        missing = {k: p for k, p in targets.items() if not p.exists()}
        if not missing:
            return
        folder = GROUPS[group].rsplit('/', 1)[0] + '/'
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'media.zip'
            if local:
                # Older full clones can recover even without network access.
                subprocess.run(['git', 'archive', '--format=zip', '-0', '-o', str(file),
                                commit + ':' + folder.rstrip('/'), '--', *missing], cwd=ROOT, check=True)
            else:
                download(tag, group, spec['sha256'], file)
            with zipfile.ZipFile(file) as archive:
                for name, p in missing.items():
                    data = archive.read(name)
                    if sha256(data).hexdigest() != spec['files'][name]:
                        raise ValueError('Invalid media digest: ' + name)
                    p.parent.mkdir(parents=True, exist_ok=True)
                    # Never overwrite an editor's local export.
                    with p.open('xb') as out:
                        out.write(data)
        print('Restored', group, len(missing), flush=True)

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(prepare, GROUPS))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--pack', type=Path, help='Create release candidates outside source/')
    parser.add_argument('--tag')
    parser.add_argument('--commit')
    opts = parser.parse_args()
    if opts.pack:
        if not opts.tag or not opts.commit:
            parser.error('supply --tag and --commit')
        pack(opts.pack, opts.tag, opts.commit)
    else:
        restore()
