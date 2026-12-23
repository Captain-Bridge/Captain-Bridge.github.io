"""Master 48 kHz game dialogue from PCM and verify the decoded release files."""
import argparse
import math
import re
import struct
import subprocess
import tempfile
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

TARGET = -18.0
TOLERANCE = 0.1
MAX_PEAK = -1.3
RATE = 48000
PCM = (2, 2, RATE, 0, 'NONE', '')
FADE_FRAMES = RATE * 5 // 1000
FORMATS = {
    '.m4a': ['-c:a', 'aac', '-b:a', '112k', '-movflags', '+faststart'],
    '.opus': ['-c:a', 'libopus', '-b:a', '80k', '-vbr', 'on', '-compression_level', '10'],
}


def decode(source, player, folder):
    wem = folder / 'clip.wem'
    wav = folder / 'clip.wav'
    content = source.read_bytes()
    if not content.startswith(b'RIFF'):
        raise ValueError(f'Not a game recording: {source}')
    wem.write_bytes(content)
    subprocess.run([player, '-i', '-o', wav, wem], check=True, stdout=subprocess.DEVNULL)
    with wave.open(str(wav), 'rb') as track:
        frames = track.getnframes()
        if track.getparams()[:3] != PCM[:3] or frames < 2 * FADE_FRAMES:
            raise ValueError(f'Expected 48 kHz stereo PCM: {source}')
        samples = bytearray(track.readframes(frames))
    if len(samples) != frames * 4:
        raise ValueError(f'Truncated recording: {source}')
    for index in range(FADE_FRAMES):
        gain = 0.5 - 0.5 * math.cos(math.pi * index / (FADE_FRAMES - 1))
        for offset in (4 * index, 4 * (frames - index - 1)):
            left, right = struct.unpack_from('<hh', samples, offset)
            struct.pack_into('<hh', samples, offset, round(left * gain), round(right * gain))
    return samples


def ffmpeg(source, *args):
    result = subprocess.run(
        ['ffmpeg', '-nostdin', '-hide_banner', '-nostats', '-xerror', '-y', '-threads', '1',
         '-filter_threads', '1', '-i', source, *args], stderr=subprocess.PIPE)
    if result.returncode:
        raise RuntimeError(f"{source}: {result.stderr.decode(errors='replace')}")
    return result.stderr


def levels(path):
    output = ffmpeg(path, '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-')
    match = re.search(rb'\bI:\s*(-?[\d.]+) LUFS.*?Peak:\s*(-?[\d.]+) dBFS', output, re.S)
    if not match:
        raise ValueError(f'Cannot measure loudness and true peak: {path}')
    return tuple(map(float, match.groups()))


def in_range(loudness, peak):
    return TARGET - TOLERANCE <= loudness <= TARGET + TOLERANCE and peak <= MAX_PEAK


def encode(wav, target):
    loudness, peak = levels(wav)
    gain = TARGET - loudness
    ceiling = -2.0
    limit = peak + gain > MAX_PEAK
    with tempfile.TemporaryDirectory(dir=target.parent) as work:
        output = Path(work) / target.name
        for _ in range(6):
            filters = [f'volume={gain:.2f}dB:precision=double']
            if limit:
                filters.extend(['aresample=192000',
                                f'alimiter=limit={10 ** (ceiling / 20):.6f}:attack=5:release=80:level=0:latency=1',
                                'aresample=48000'])
            ffmpeg(wav, '-map_metadata', '-1', '-af', ','.join(filters),
                   *FORMATS[target.suffix], '-fflags', '+bitexact', output)
            actual, true_peak = levels(output)
            if in_range(actual, true_peak):
                output.replace(target)
                return
            gain += TARGET - actual
            if true_peak > MAX_PEAK and limit:
                ceiling -= true_peak - MAX_PEAK + 0.4
            limit = limit or true_peak > MAX_PEAK or peak + gain > MAX_PEAK
    raise ValueError(f'{target}: {actual} LUFS, {true_peak} dBTP')


def export_clip(source, player, target):
    with tempfile.TemporaryDirectory() as work:
        folder = Path(work)
        wav = folder / 'track.wav'
        with wave.open(str(wav), 'wb') as track:
            track.setparams(PCM)
            track.writeframes(decode(source, player, folder))
        encode(wav, target)


def verify(root):
    tracks = sorted(path for path in root.rglob('*') if path.suffix in FORMATS)
    if not tracks:
        raise ValueError(f'No recordings in {root}')
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(levels, tracks))
    errors = [f'{path}: {loudness} LUFS, {peak} dBTP'
              for path, (loudness, peak) in zip(tracks, results) if not in_range(loudness, peak)]
    loudness, peaks = zip(*results)
    print(f'{len(tracks)} recordings: {min(loudness)} to {max(loudness)} LUFS, max {max(peaks)} dBTP')
    if errors:
        raise SystemExit('\n'.join(errors))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path, nargs='?', default=Path('public'))
    verify(parser.parse_args().folder)
