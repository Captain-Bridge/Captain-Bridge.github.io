"""Resolve Codex recordings through the game's log, sound and event records."""
import argparse
import json
import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

from contract_tables import SOURCE, Snapshot, check, h, q, rows, tag, u

AUDIO = "/marathon-lore/assets/audio/"


def recordings(node):
    if isinstance(node, list):
        for child in node:
            yield from recordings(child)
    elif isinstance(node, dict):
        if "audio" in node:
            yield node["audio"]
        for child in node.values():
            yield from recordings(child)


def clips(root):
    inv, voice = Snapshot(root / "inv"), Snapshot(root / "voice")
    table = inv("80A84157")
    records = {tag(table, i): i for i in rows(table, 8, 24, 0x29AA)}
    sounds = inv("80A8412D")
    sound_rows = rows(sounds, 8, 72, 0x6CB0)
    refs = inv("80A86000")
    entities = {u(refs, p): q(refs, p + 16) for p in rows(refs, 8, 24, 0xA7C9)}

    @lru_cache(None)
    def bank(key):
        data = (root / "voice/files" / (key + ".bin")).read_bytes()
        return data, {u(data, p): p + 8 + u(data, p + 8) for p in rows(data, 88, 16, 0xAA34)}

    def resolve(record):
        pointers = rows(table, records[record] + 8, 8, 0x28EB)
        component, = [p + u(table, p) for p in pointers if tag(table, p + u(table, p) - 4) == "808023C0"]
        # The first two bytes of the sole sound reference are the sound index.
        sound, = rows(table, component, 4, 0x23C2)
        offset = sound_rows[h(table, sound)]
        check(tag(sounds, offset) == record, f"日志与声音记录不匹配 {record}")
        entity = inv(inv.handles[entities[u(sounds, offset + 8)]])
        part, = rows(entity, 8, 4, 0xBAA2)
        script = inv(tag(entity, part))
        event = u(script, 2760)
        data, events = bank(voice.handles[q(script, 2776)])
        p = events[event]
        # Codex entries can wrap a single clip in a choice or a sequence.
        # Refuse to silently drop lines if a future event contains more.
        for _ in range(8):
            check(u(data, p + 8) == event, f"语音事件不符 {record}")
            kind = tag(data, p - 4)
            if kind == "8080AA3F":
                handle = voice(voice.handles[q(data, p + 40)])
                clip, = rows(handle, 32, 4, 0x0014)
                return tag(handle, clip)
            if kind == "8080AA38":
                item, = rows(data, p + 40, 40, 0xAA3B)
                ptr = item + 32
            elif kind == "8080AA35":
                item, = rows(data, p + 48, 72, 0xAA3A)
                ptr = item + 64
            else:
                raise ValueError(f"未知语音事件 {record} / {kind}")
            p = ptr + u(data, ptr)
        raise ValueError(f"语音事件嵌套过深 {record}")

    result = {}
    for path in sorted((SOURCE / "marathon-lore/content/modules").glob("*.json")):
        for audio in recordings(json.loads(path.read_bytes())):
            clip = resolve(audio["record"])
            check(clip not in result and audio["src"].startswith(AUDIO), clip)
            check(audio["en"] in (audio["src"], f"{AUDIO}en/{clip}.opus"), clip)
            result[clip] = audio
    return result


def loudness(file):
    proc = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-nostats", "-i", file,
                           "-af", "ebur128=framelog=verbose", "-f", "null", "-"],
                          stderr=subprocess.PIPE, check=True)
    return float(re.search(rb"\bI:\s*(-?[0-9.]+) LUFS", proc.stderr)[1])


def export(folder, clip, audio):
    original = (folder / "english/files" / (clip + ".bin")).read_bytes()
    reference = (folder / "chinese/files" / (clip + ".bin")).read_bytes()
    shared = audio["src"] == audio["en"]
    check(original.startswith(b"RIFF") and reference.startswith(b"RIFF"), clip)
    check(shared == (original == reference), f"中英共用音轨状态变化 {clip}")
    dest = SOURCE / audio["en"].lstrip("/")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        wem, wave, opus = [Path(temp) / (clip + ext) for ext in (".wem", ".wav", ".opus")]
        wem.write_bytes(original)
        subprocess.run(["vgmstream-cli", "-i", "-o", wave, wem], check=True, stdout=subprocess.DEVNULL)
        # Match each existing recording. Shared effects have no separate
        # counterpart, so use the median of the original Chinese library.
        target = -38.8 if shared else loudness(SOURCE / audio["src"].lstrip("/"))
        gain = min(0, target - loudness(wave))
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-i", wave,
                        "-map_metadata", "-1", "-af", f"volume={gain:.1f}dB", "-c:a", "libopus",
                        "-b:a", "64k", "-vbr", "on", "-fflags", "+bitexact", opus], check=True)
        opus.replace(dest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="包含 inv 和 voice 的只读快照目录")
    parser.add_argument("--media", type=Path, help="包含 english/files 和 chinese/files 的离线音频目录")
    args = parser.parse_args()
    tracks = clips(args.root)
    if not args.media:
        print(" ".join(sorted(tracks)))
    else:
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda key: export(args.media, key, tracks[key]), tracks))
        print(f"{len(tracks)} recordings, {sum(a['src'] == a['en'] for a in tracks.values())} shared.")
