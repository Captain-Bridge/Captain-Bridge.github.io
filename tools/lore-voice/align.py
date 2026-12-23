"""Match both recordings to the published text, then emit paired time ranges."""

import json
import re
from functools import lru_cache
from pathlib import Path

import numpy as np
from pypinyin import lazy_pinyin
from rapidfuzz.distance import Levenshtein

ROOT = Path("artifacts/lore-sync")
CACHE = ROOT / "tokens"


def entries():
    def visit(item):
        if isinstance(item, list):
            for child in item:
                yield from visit(child)
        if isinstance(item, dict):
            if item.get("audio") and item["audio"]["src"] != item["audio"]["en"]:
                yield item
            for child in item.values():
                yield from visit(child)

    for f in sorted(Path("source/marathon-lore/content/modules").glob("*.json")):
        yield from visit(json.loads(f.read_bytes()))


EN_TEXT = json.loads(Path("locales/en/logs.json").read_bytes())
SPEAKER = re.compile(
    r"^(?=\[|[A-Z]+\]?[：:]|全体)\[?([A-Z0-9_]+|群声|全体)\]?(?:[,、] *\[([A-Z0-9_]+)\])?[\s.;：:]+"
)
EFFECT = re.compile(r"\[[^\]]*?\]")
SENTENCE = re.compile(
    r"[。!?？！]+|(?<!\bDr)(?<!\bMr)(?<!\bMrs)(?<!\bMs)(?<!\bSt)(?<!\bLt)(?<!\bGen)(?<!\bCapt)(?<!\.)\.(?![.\w])|[；;]|(?:……|…|\.{3})\s*(?=[A-Z])"
)
CLAUSE = re.compile(r"[,，:：、]|——|—|…+")


def rows(text):
    parts = re.split(r"(?m)^\s*(?:-{3,}|={3,})\s*$", text)
    assert len(parts) == 3
    return [line.strip() for line in parts[1].splitlines() if line.strip()]


def clean(text):
    return "".join(c for c in EFFECT.sub("", text).lower() if c.isalnum())


def body(text):
    return SPEAKER.sub("", text)


def boundaries(line, pattern):
    # Offsets refer to unmodified UTF-16 lines, including speaker labels.
    pos = len(line) - len(body(line))
    masked = EFFECT.sub(lambda m: " " * len(m[0]), line[pos:])
    for match in pattern.finditer(masked):
        end = match.end() + pos
        while end < len(line) and line[end] in '”’」』）)"':
            end += 1
        while end < len(line) and line[end].isspace():
            end += 1
        if clean(line[pos:end]) and clean(line[end:]):
            yield end


def pair_splits(z, e, pattern, clock=None):
    bounds = []
    for text in (z, e):
        total = len(clean(body(text)))
        offsets = [(j, len(clean(body(text[:j]))) / total) for j in boundaries(text, pattern)]
        bounds.append(offsets)
    zh, en = bounds

    @lru_cache(None)
    def dp(i, j):
        if i >= len(zh) or j >= len(en):
            return 0, []
        a, x = zh[i]
        b, y = en[j]
        score, tail = dp(i + 1, j + 1)
        value = 0.30 - abs(x - y) if pattern == SENTENCE else 0.15 - abs(x - y)
        if clock:
            # The next spoken words give an independent estimate of which
            # punctuation marks correspond when a translation rephrases a list.
            t, u = clock[0].get(a), clock[1].get(b)
            if t is not None and u is not None:
                value -= min(0.42, abs(t - u) / 7200)
        return max(dp(i + 1, j), dp(i, j + 1), (score + value, [(a, b)] + tail), key=lambda p: p[0])

    return dp(0, 0)[1]


def clocks(texts, data, lang):
    parts = [normalize(clean(body(line)), lang) for line in texts]
    match = match_tokens(lang, parts, data["tokens"])
    out = []
    k = 0
    for line, p in zip(texts, parts):
        times = match[k : k + len(p)]
        k += len(p)
        offsets = {}
        out.append(offsets)
        valid = times[times >= 0]
        if not len(valid) or len(valid) / len(times) < 0.7:
            continue
        for j in boundaries(line, SENTENCE):
            pos = len(normalize(clean(body(line[:j])), lang))
            next_hit = times[pos : pos + (3 if lang == "zh" else 7)]
            next_hit = next_hit[next_hit >= 0]
            if len(next_hit):
                offsets[j] = next_hit[0] - valid[0]
    return out


# Sentence starts which the two localizations phrase in different orders.
SPLITS = {
    ("V_record_log1", 1): [("既然", "Since"), ("天啊", "God,")],
    ("V_record_log1", 4): [("我思", "Cogito"), ("这个“我”", "Me is…")],
    ("health_records_01", 25): [("我们所做", "The decisions"), ("采取行动", "The actions")],
    ("record_general_reed_log1", 5): [
        ("自然与", "standard natural"),
        ("气候的", "Fluctuating"),
        ("目前本地", "and so far"),
    ],
    ("welcome_pack_log4", 3): [("这四个字", "That's P-A-S-T"), ("“防”代表", "P is pressure")],
    ("encrypted_bulletin_log4", 18): [("我无法思考", "I cannot reason"), ("我只是", "I am only")],
}

# Source row, then consecutive zh and en ranges (ms). Two conversations
# play on top of one another in the Seed Vault and surveillance recordings.
REVIEWED = {
    ("seed_bank", 9): [(31270, 32530, 30840, 32340), (32910, 33830, 32600, 33740)],
    ("seed_bank", 10): [
        (29450, 30610, 29300, 30520),
        (32530, 33750, 32440, 33960),
        (33750, 35150, 33960, 35160),
    ],
    ("monitor_device_log2", 12): [
        (62510, 63630, 62900, 64160),
        (63730, 65130, 64280, 65780),
        (65330, 66510, 65800, 66920),
    ],
    ("monitor_device_log2", 13): [(63470, 67930, 64000, 68400)],
    ("monitor_device_log2", 14): [(69170, 70230, 69700, 70800), (70830, 72590, 71300, 73200)],
    ("monitor_device_log2", 15): [(66510, 68910, 66920, 69160), (68910, 74250, 69160, 74460)],
    ("B_Anomaly_log2", 2): [(24430, 24930, 24600, 25080), (25830, 26530, 26000, 26700)],
    ("B_Anomaly_log2", 3): [(27910, 28710, 28000, 28840)],
    ("health_records_02", 0): [(1150, 1750, 1010, 1710)],
    ("health_records_02", 1): [(1750, 2870, 1710, 2710)],
    ("health_records_03", 2): [(5340, 5840, 5470, 5860), (6780, 7380, 6740, 7210)],
    ("encrypted_bulletin_log4", 18): [
        (152980, 153580, 150860, 151700),
        (156340, 160360, 154120, 158380),
        (162080, 165420, 159730, 163000),
    ],
}


def lines(log, takes):
    path = log["bodyFile"]
    zh = rows((Path("source") / path.lstrip("/")).read_text(encoding="utf-8-sig"))
    en = rows(EN_TEXT[path]["body"])
    clock_z = clocks(zh, takes[0], "zh")
    clock_e = clocks(en, takes[1], "en")
    result = []
    for index, (z, e) in enumerate(zip(zh, en, strict=True)):
        if not clean(body(z)) and not clean(body(e)):
            continue
        assert clean(body(z)) and clean(body(e)), (log["id"], index, z, e)
        assert len(z.encode("utf-16-le")) == len(z) * 2 and len(e.encode("utf-16-le")) == len(e) * 2
        i = j = 0
        key = log["id"], index
        if key in SPLITS:
            starts = [(z.index(x), e.index(y)) for x, y in SPLITS[key]]
        else:
            starts = pair_splits(z, e, SENTENCE, (clock_z[index], clock_e[index]))
        for a, b in starts + [(len(z), len(e))]:
            part_z, part_e = z[i:a], e[j:b]
            inside = []
            if key not in SPLITS and (len(clean(body(part_z))) > 38 or len(clean(body(part_e))) > 110):
                inside = pair_splits(part_z, part_e, CLAUSE)
            for u, v in [(i + x, j + y) for x, y in inside] + [(a, b)]:
                if u != a and min(len(clean(body(z[i:u]))), len(clean(z[u:a]))) < 10:
                    continue
                if u != a and min(len(clean(body(e[j:v]))), len(clean(e[v:b]))) < 23:
                    continue
                result.append((index, u, v, clean(body(z[i:u])), clean(body(e[j:v]))))
                i, j = u, v
    return result


def recognized(lang, text):
    if lang == "en":
        return text
    text = text.translate(str.maketrans("0123456789幺", "零一二三四五六七八九一"))
    return lazy_pinyin(text, errors=list)


def normalize(text, lang):
    if lang == "zh":
        return text
    numbers = "zero one two three four five six seven eight nine".split()
    return re.sub(r"\d", lambda m: numbers[int(m[0])], text)


def match_tokens(lang, parts, tokens):
    # Keep the in-game text even for names that the recognizer mishears.
    truth = recognized(lang, "".join(parts))
    times = [t for t, word in tokens for char in normalize(clean(word), lang)]
    hypothesis = recognized(lang, "".join(normalize(clean(word), lang) for t, word in tokens))
    assert len(truth) == sum(map(len, parts)) and len(hypothesis) == len(times)
    matched = np.full(len(truth), -1)
    for tag, a, b, c, d in Levenshtein.opcodes(truth, hypothesis):
        if tag == "equal":
            matched[a:b] = times[c:d]
    return matched


def anchors(parts, lang, data):
    parts = [normalize(x, lang) for x in parts]
    matched = match_tokens(lang, parts, data["tokens"])
    result = []
    rate = 183 if lang == "zh" else 63
    offset = 0
    for text in parts:
        hits = matched[offset : offset + len(text)]
        offset += len(text)
        (idx,) = np.where(hits >= 0)
        # Discard a stray prefix/suffix (e.g. the I of the next
        # sentence), often misaligned across a long sound effect.
        if len(idx) >= 3:
            breaks = np.where(np.diff(hits[idx]) > 1750)[0] + 1
            if len(breaks):
                groups = np.split(idx, breaks)
                while len(groups) > 1 and len(groups[0]) <= 1:
                    groups.pop(0)
                while len(groups) > 1 and len(groups[-1]) <= 1:
                    groups.pop()
                idx = np.concatenate(groups)
        if not len(idx) or len(idx) < 0.28 * len(text):
            result.append((np.nan, np.nan, 0))
            continue
        first = hits[idx[0]] - min(idx[0] * rate, 700)
        last = hits[idx[-1]] + min((len(text) - idx[-1] - 1) * rate, 700)
        result.append((first, last, len(idx) / len(text)))
    return np.array(result)


def interpolate(own, other, duration):
    # When interference obscures a line, transfer its anchors from the
    # other dub using nearby lines as landmarks. Fill any remaining gaps
    # between the nearest recognized words in the original take.
    a, b = (x[:, :2].flatten() for x in [own, other])
    index = np.arange(len(a))
    good = np.isfinite(a) & np.isfinite(b)
    missing = np.isnan(a) & np.isfinite(b)
    if good.any():
        a[missing] = b[missing] + np.interp(index[missing], index[good], (a - b)[good])
    known = np.isfinite(a)
    a = np.interp(index, [-1, *index[known], len(a)], [0, *a[known], duration])
    return a.reshape(-1, 2)


def refine(spans, lang, data):
    power = np.asarray(data["power"])
    duration = data["duration"]
    start = spans[:, 0] - (65 if lang == "zh" else 115)
    end = spans[:, 1] + (315 if lang == "zh" else 305)
    # Extend final voiced syllables into their decay, but leave audible
    # breaks and sound effects unhighlighted.
    threshold = max(-45, np.percentile(power, 82) - 13)
    for i, t in enumerate(end):
        k = int(t // 20)
        while k + 4 < len(power) and k >= 0 and k * 20 < t + 230 and np.max(power[k : k + 4]) >= threshold:
            k += 1
        end[i] = max(end[i], k * 20)
    for i in range(1, len(start)):
        if start[i] - end[i - 1] < 300:
            boundary = max((spans[i, 0] + spans[i - 1, 1]) / 2, start[i])
            start[i] = boundary
            end[i - 1] = boundary
    intervals = np.stack((start, end), axis=1).flatten()
    intervals = np.round(intervals / 10).astype(int) * 10
    # Leave each cue at least 200 ms. Only the explicitly reviewed
    # simultaneous conversations below can overlap.
    margin = np.repeat(np.arange(len(start) + 1) * 200, 2)[1:-1]
    intervals = np.maximum.accumulate(np.maximum(0, intervals - margin))
    intervals = np.minimum(duration - 200 * len(start), intervals) + margin
    return intervals.reshape(-1, 2).tolist()


def align(log):
    takes = [json.loads((CACHE / f"{log['id']}.{lang}.json").read_bytes()) for lang in ("zh", "en")]
    ls = lines(log, takes)
    hits = [anchors([c[3 + i] for c in ls], lang, takes[i]) for i, lang in enumerate(("zh", "en"))]
    # Reject weak matches displaced by many seconds (e.g. repeated words
    # during radio interference), using local offsets from the clean lines.
    reliable = (hits[0][:, 2] >= 0.65) & (hits[1][:, 2] >= 0.65)
    if reliable.any():
        diff = hits[1][:, :2] - hits[0][:, :2]
        delta = np.nanmedian(diff[reliable])
        for i in range(2):
            own, other = hits[i], hits[1 - i]
            bad = (own[:, 2] < 0.72) & (other[:, 2] > 0.7) & (np.max(np.abs(diff - delta), axis=1) > 1350)
            own[bad, :2] = np.nan
    spans = [interpolate(hits[i], hits[1 - i], takes[i]["duration"]) for i in range(2)]
    times = [refine(spans[i], lang, takes[i]) for i, lang in enumerate(("zh", "en"))]
    result = [[*line[:3], *z, *e] for line, z, e in zip(ls, *times)]
    for (name, row), ranges in REVIEWED.items():
        if log["id"] == name:
            matching = [cue for cue in result if cue[0] == row]
            for cue, times in zip(matching, ranges, strict=True):
                cue[3:] = times
    for i, (row, _, _, text, _) in enumerate(ls):
        if (log["id"], row) not in REVIEWED and all(not np.isfinite(track[i, 0]) for track in hits):
            print(f"Check {log['id']} row {row}: {text} {result[i][3:]}")
    return result


if __name__ == "__main__":
    output = {}
    for log in entries():
        output[log["audio"]["record"]] = align(log)
    print(f"{len(output)} logs, {sum(map(len, output.values()))} paired cues")
    (ROOT / "cues.json").write_text(
        "{\n"
        + ",\n".join(
            '  "' + k + '": ' + json.dumps(v, separators=(",", ":")) for k, v in sorted(output.items())
        )
        + "\n}\n",
        encoding="utf8",
        newline="\n",
    )
