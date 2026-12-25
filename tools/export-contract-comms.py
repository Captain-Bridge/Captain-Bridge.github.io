"""从与合约目录同版本的离线快照生成通讯回放。原始游戏文件不进入站点。"""
import argparse
import json
import struct
import subprocess
import tempfile
import wave
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

from contract_tables import BUILD, CATEGORIES, SOURCE, Snapshot, check, h, localized, q, rows, tag, u
from voice_audio import PCM, RATE, decode, encode

# 台词的发言人索引、视频原名、阵营首次联络序列。首次联络没有合约外键。
SPEAKERS = {
    8: ("cyac", "cyberacme_comms_talking", 120),
    10: ("mida", "mida_comms_talking", 122),
    12: ("sekiguchi", "sekiguchi_comms_talking", 126),
    14: ("telrax", "traxus_comms_talking", 128),
    16: ("arachne", "arachne_comms_talking", 118),
    18: ("nv", "nucaloric_comms_talking", 124),
    20: ("uesc", "uesc_comm_talking", None),
}
EMPTY = 0xFFFF


def seconds(d, p):
    value = struct.unpack_from("<f", d, p)[0]
    check(0 <= value <= 3, f"异常停顿 {value}")
    return round(value * RATE)


def lookup(d):
    return {u(d, p): q(d, p + 16) for p in rows(d, 8, 24, 0xA7C9)}


class Comms:
    def __init__(self, root, subtitle_field=60):
        self.root = root
        self.subtitle_field = subtitle_field
        self.inv = Snapshot(root / "inv")
        self.voice = Snapshot(root / "voice")
        self.extra = Snapshot(root / "voice2")
        self.media = Snapshot(root / "media")
        self.geo = Snapshot(root / "geo")
        self.movies = lookup(self.geo("80A9203E"))
        self.entities = lookup(self.inv("80A86000"))
        self.sounds = self.inv("80A8412D")
        self.sound_rows = rows(self.sounds, 8, 72, 0x6CB0)
        self.sequences = self.inv("80A84163")
        self.dialogue = self.inv("80A84164")
        self.scenes = rows(self.sequences, 8, 96, 0x2213)
        self.lines = rows(self.dialogue, 8, 36, 0x2987)
        self.videos = {}
        self.clips = set()

    def assignments(self, catalog):
        cards, rules = self.inv("80A8414E"), self.inv("80A841E5")
        ui, logic = rows(cards, 8, 1496, 0x21F2), rows(rules, 8, 480, 0x7623)
        check(str(catalog["build"]) == BUILD and len(ui) == len(logic) == 460, "合约版本不匹配")
        published = {c["id"] for f in catalog["factions"] for kind in CATEGORIES
                     for group in f[kind] for c in group}
        for i, a in enumerate(ui):
            b = logic[i]
            check(tag(cards, a) == tag(rules, b), "合约哈希不一致")
            scene = h(cards, a + 1488)
            if scene == EMPTY:
                continue
            if rules[b + 7] == 1:
                # 无标题的前置通讯显式发放下一份合约，不能按记录相邻或同名推断。
                targets = rows(rules, b + 232, 4, 0x8E7C)
                check(len(targets) == 1 and not u(rules, b + 24), f"前置合约结构有变 {i}")
                owner, phase = tag(cards, ui[u(rules, targets[0])]), "accept"
            else:
                owner, phase = tag(cards, a), "complete"
            check(owner in published, f"通讯引用未收录的合约 {owner}")
            yield owner, phase, scene
        for name, _, scene in SPEAKERS.values():
            if scene is not None:
                yield name, "intro", scene

    def raw(self, folder, key):
        return self.root / folder / "files" / (key + ".bin")

    def video(self, p):
        d = self.dialogue
        name, filename, _ = SPEAKERS[h(d, p + 28)]
        handle = self.media.handles[self.movies[u(d, p + 24)]]
        if name in self.videos:
            check(self.videos[name][0] == handle, f"{name} 存在多段讲话视频")
            return name
        info = self.media(tag(self.raw("media", handle).read_bytes(), 8))
        path = self.raw("media", tag(info, 24))
        with path.open("rb") as f:
            head = f.read(2048)
        check(head.startswith(b"CRID") and (filename + ".usm").encode() in head,
              f"发言人与视频不一致 {name} {path}")
        self.videos[name] = (handle, path, u(info, 16))
        return name

    @lru_cache(None)
    def subtitles(self, key):
        table = self.voice(key)
        block = tag(table, self.subtitle_field)
        data = self.voice if block in self.voice.idx else self.extra
        return localized(table, data(block))

    @lru_cache(None)
    def bank(self, key):
        bank = self.raw("voice", key).read_bytes()
        events = {u(bank, p): p + 8 + u(bank, p + 8) for p in rows(bank, 88, 16, 0xAA34)}
        return bank, events

    def fragments(self, p):
        d = self.dialogue
        speaker = self.video(p)
        sound = self.sound_rows[h(d, p + 20)]
        entity = self.inv(self.inv.handles[self.entities[u(self.sounds, sound + 8)]])
        parts = rows(entity, 8, 4, 0xBAA2)
        check(len(parts) == 1, "通讯实体不唯一")
        part = self.inv(tag(entity, parts[0]))
        event = u(part, 2760)
        bank, events = self.bank(self.voice.handles[q(part, 2776)])
        if event not in events:
            # 三次未授权信号覆盖仅在显示表中有文本，没有人声事件。
            check(u(d, p + 32) == 256 and h(d, p + 20) in (127, 164, 236), "缺少语音事件")
            locale = self.inv("80A84123")
            handle = q(locale, 64 + 24 * u(d, p + 4))
            src = self.inv if handle in self.inv.handles else self.geo
            strings = src(src.handles[handle])
            text = localized(strings, src(tag(strings, self.subtitle_field)))[u(d, p + 8)]
            yield (0, speaker, text, None, 0)
            return
        ev = events[event]
        check(tag(bank, ev - 4) == "8080AA38" and u(bank, ev + 8) == event, "事件不匹配")
        # 使用播放列表指针顺序。字幕跟随简中语音片段，不能按字幕哈希排序。
        delay = seconds(bank, ev + 20)
        for entry in rows(bank, ev + 40, 40, 0xAA3B):
            line = entry + 32 + u(bank, entry + 32)
            check(tag(bank, line - 4) == "8080AA3F" and u(bank, line + 8) == event, "语音顺序异常")
            sound = self.voice(self.voice.handles[q(bank, line + 40)])
            sources = rows(sound, 32, 4, 0x0014)
            check(len(sources) == 1, "语音引用不唯一")
            clip = tag(sound, sources[0])
            text = self.subtitles(tag(bank, line + 48))[u(bank, line + 64)]
            check(text, f"缺少字幕 {clip}")
            self.clips.add(clip)
            yield (delay, speaker, text, clip, seconds(bank, line + 24))
            delay = 0

    def sequence(self, i):
        p = self.scenes[i]
        count = u(self.sequences, p + 4)
        check(0 < count <= 24, f"台词数异常 {i}")
        result = []
        for j in range(count):
            line = self.lines[h(self.sequences, p + 8 + j * 2)]
            result.extend(self.fragments(line))
        return tag(self.sequences, p), result


def ffmpeg(source, target, *options):
    subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-y", "-i", source, *options,
                    "-movflags", "+faststart", target], check=True)


def encode_video(movie, frames, target):
    # 直接取 USM 的图像包，跳过元数据、空音轨和末尾的 CONTENTS END 标记。
    with tempfile.TemporaryDirectory() as work:
        stream = Path(work) / "loop.m1v"
        count = 0
        with movie.open("rb") as src, stream.open("wb") as video:
            while header := src.read(8):
                kind, size = struct.unpack(">4sI", header)
                block = src.read(size)
                check(len(block) == size, f"视频包不完整 {movie}")
                if kind == b"@SFV" and block[7] == 0:
                    padding = struct.unpack_from(">H", block, 2)[0]
                    video.write(block[block[1]:size - padding])
                    count += 1
        check(count == frames, f"帧数不符 {movie}")
        ffmpeg(stream, target, "-an", "-vf", "scale=1280:720:flags=lanczos,setsar=1",
               "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "23",
               "-maxrate", "2000k", "-bufsize", "4000k", "-g", "60")


def encode_voice(files, player, fragments, target, temp, expected=None):
    # 全程使用采样点计时，避免用表内的估算字幕时长累积误差。
    track = temp / "track.wav"
    cues = []
    with wave.open(str(track), "wb") as out:
        out.setparams(PCM)
        for lead, speaker, text, clip, tail in fragments:
            out.writeframesraw(bytes(lead * 4))
            cues.append([round(out.tell() * 1000 / RATE), speaker, text])
            if not clip:
                continue
            out.writeframesraw(decode(files / (clip + ".bin"), player, temp))
            out.writeframesraw(bytes(tail * 4))
        duration = round(out.tell() * 1000 / RATE)
    if expected is not None:
        check(duration == expected["duration"] and
              [cue[:2] for cue in cues] == [cue[:2] for cue in expected["cues"]],
              f"通讯时长或对白时间不匹配 {target}")
    encode(track, target)
    return duration, cues


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--decoder", default="vgmstream-cli")
    parser.add_argument("--output", type=Path, default=SOURCE / "contracts")
    parser.add_argument("--list-clips", action="store_true", help="仅输出需提取的简中语音标签")
    parser.add_argument("--audio-only", type=Path, metavar="FILES", help="从指定语言的原声目录更新已有通讯音轨，校验原字幕时间")
    args = parser.parse_args()
    catalog_dir = SOURCE / "contracts" if args.audio_only else args.output
    catalog = json.loads((catalog_dir / "data.json").read_text("utf8"))
    comms = Comms(args.root)
    assignments = list(comms.assignments(catalog))
    sequences = {i: comms.sequence(i) for _, _, i in assignments}
    check(len(sequences) == len(assignments) == 120 and len(comms.clips) == 662, "通讯数量异常")
    if args.list_clips:
        print(" ".join(sorted(comms.clips)))
        return
    dest = args.output / "comms"
    dest.mkdir(exist_ok=True)
    if args.audio_only:
        index = json.loads((args.output / "comms.json").read_bytes())
        check(index["build"] == BUILD, "通讯版本不匹配")

        def refresh(assignment):
            owner, phase, scene = assignment
            expected = index["intro"][owner] if phase == "intro" else index["contracts"][owner][phase]
            key, fragments = sequences[scene]
            check(key == expected["id"], f"通讯片段不匹配 {key}")
            with tempfile.TemporaryDirectory() as work:
                encode_voice(args.audio_only, args.decoder, fragments, dest / (key + ".m4a"), Path(work), expected)

        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(refresh, assignments))
        print(f"{len(assignments)} 段通讯已更新：{dest}")
        return
    result = {"build": BUILD, "intro": {}, "contracts": {}}
    with tempfile.TemporaryDirectory() as work:
        for owner, phase, i in assignments:
            key, fragments = sequences[i]
            duration, cues = encode_voice(args.root / "voice/files", args.decoder, fragments,
                                          dest / (key + ".m4a"), Path(work))
            bucket = result["intro"] if phase == "intro" else result["contracts"].setdefault(owner, {})
            slot = owner if phase == "intro" else phase
            check(slot not in bucket, f"重复通讯 {owner} {phase}")
            bucket[slot] = {"id": key, "duration": duration, "cues": cues}
    for speaker, (_, movie, frames) in comms.videos.items():
        print(f"转码 {speaker} {movie.name}", flush=True)
        encode_video(movie, frames, dest / (speaker + ".mp4"))
    payload = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    (args.output / "comms.json").write_text(payload + "\n", "utf8", newline="\n")
    print(f"{len(result['contracts'])} 份合约，{len(sequences)} 段通讯，{len(comms.videos)} 段视频")


if __name__ == "__main__":
    main()
