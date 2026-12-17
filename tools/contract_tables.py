"""合约快照只读解析与结构校验。"""
import mmap
import struct
from pathlib import Path

SOURCE = Path(__file__).resolve().parents[1] / "source"
BUILD = "27320986"
CATEGORIES = ("priority", "standard", "target", "vip")
NONE = 0xFFFFFFFF
# 地区关联表 A2A6 采用单字节索引。只在界面显示时合并沼泽日夜。
ZONES = {3: "perimeter", 4: "dire-marsh", 5: "dire-marsh-night", 6: "outpost", 7: "cryo-archive"}


def check(valid, message):
    if not valid:
        raise ValueError(message)


def u(d, p=0):
    return struct.unpack_from("<I", d, p)[0]


def h(d, p):
    return struct.unpack_from("<H", d, p)[0]


def q(d, p):
    return struct.unpack_from("<Q", d, p)[0]


def tag(d, p=0):
    return f"{u(d, p):08X}"


def localized(table, block):
    result = {}
    for i in range(u(block, 56)):
        record = 80 + q(block, 64) + 16 * i
        delta, parts = struct.unpack_from("<qQ", block, record)
        chunks = []
        for part in range(record + delta, record + delta + 32 * parts, 32):
            a = part + 8 + struct.unpack_from("<q", block, part + 8)[0]
            chunks.append(block[a:a + h(block, part + 20)].decode("utf8"))
        result[u(table, 112 + i * 4)] = "".join(chunks).replace("\uef36", "").replace("\r", "").strip()
    return result


def rows(d, p, stride, schema):
    n = u(d, p)
    if not n:
        return range(0)
    a = p + 24 + u(d, p + 8)
    check(u(d, a - 16) == n and u(d, a - 8) == 0x80800000 + schema
          and a + stride * n <= len(d), f"表结构不符 {schema:04X} @ {p}")
    return range(a, a + stride * n, stride)


class Snapshot:
    def __init__(self, folder):
        with (folder / "assets.bin").open("rb") as f:
            self.data = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
        with (folder / "hash.tsv").open() as f:
            self.handles = {int(a, 16): b for a, b in (line.split() for line in f)}
        with (folder / "index.tsv").open() as f:
            self.idx = {a: (b, int(n), int(p), group.rsplit("_", 1)[0])
                        for a, b, typ, _, n, group, p in (line.split() for line in f)
                        if typ == "8" and int(p) >= 0}

    def __call__(self, key):
        _, n, p, _ = self.idx[key]
        return self.data[p:p+n]
