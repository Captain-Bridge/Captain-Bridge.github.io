"""只读游戏快照 → 合约目录。输入和版本约束见 source/contracts/README.md。"""
import argparse
import collections
import json
import re
from functools import lru_cache
from pathlib import Path

from contract_tables import BUILD, CATEGORIES, NONE, SOURCE, ZONES, Snapshot, check, h, localized, q, rows, tag, u

FACTIONS = {117: "cyac", 119: "nv", 128: "telrax", 118: "mida", 116: "arachne", 127: "sekiguchi"}
KINDS = {111: "priority", 103: "priority", 112: "standard", 109: "target"}
QUALITY = ("标准", "强化", "豪华", "卓越", "尊享")
LIAISONS = (82, 90, 99, 108, 120, 129)


def codes(d, p):
    return [h(d, j) for j in rows(d, p, 2, 0xB189)]


def terms(d, p):
    return [(u(d, j), u(d, j + 4)) for j in rows(d, p, 8, 0x975A)]


class Contracts:
    def __init__(self, root):
        self.inv, self.geo = Snapshot(root / "inv"), Snapshot(root / "geo")
        read = self.inv
        self.locale, self.items, self.config = map(read, ("80A84123", "80A8416A", "80A8420D"))
        self.pool_ui, self.pools, self.ui, self.rules = map(
            read, ("80A8414D", "80A841E4", "80A8414E", "80A841E5"))
        self.labels, self.steps, self.details, self.events = map(
            read, ("80A8415B", "80A841F7", "80A8415C", "80A841F8"))
        self.dirs = rows(self.pools, 8, 360, 0x8A53)
        self.cards = rows(self.ui, 8, 1496, 0x21F2)
        self.logic = rows(self.rules, 8, 480, 0x7623)
        self.tracks = rows(self.steps, 8, 128, 0x8F57)
        self.desc = rows(self.details, 8, 56, 0x6A48)
        check(len(self.cards) == len(self.logic) == 460 and len(self.dirs) == 19, "合约版本不匹配")
        self.things, self.excluded = {}, {}
        self.fac = json.loads((SOURCE / "factions/data.json").read_text("utf8"))
        check(str(self.fac["build"]) == BUILD, "请同步更新阵营数据")
        self.images = {p.stem for p in (SOURCE / "item-models").glob("*.webp")}
        eq = json.loads((SOURCE / "equipment/equipment.json").read_text("utf8"))
        check(str(eq["build"]) == BUILD, "请同步更新装备数据")
        self.weapons = {a["id"]: eq["frames"][str(a["frame"])]["model"]
                        for a in eq["items"] if a["kind"] == "weapon" and
                        eq["frames"][str(a["frame"])].get("model")}

    @lru_cache(None)
    def strings(self, group, en):
        handle = q(self.locale, 64 + 24 * group)
        src = self.inv if handle in self.inv.handles else self.geo
        table = src(src.handles[handle])
        block = src(tag(table, 24 if en else 60))
        return localized(table, block)

    def text(self, d, pos, en=False):
        group = u(d, pos)
        return "" if group == 65535 else self.strings(group, en).get(u(d, pos + 4), "")

    def item(self, i):
        p = 48 + 32 * i
        code = tag(self.items, p)
        check(code == tag(self.config, p + 16), f"物品表错位 {code}")
        if code not in self.things:
            name = self.text(self.inv(tag(self.items, p + 16)), 196)
            check(name, f"物品名称缺失 {code}")
            info = {"name": name}
            image = self.fac["rewardImages"].get(code) or self.fac["materials"].get(name)
            if not image and code in self.weapons:
                image = f"/equipment/models/{self.weapons[code]}-small.webp"
            if not image and code in self.images:
                image = f"/item-models/{code}.webp"
            if image:
                info["image"] = image
            self.things[code] = info
        return code

    def objective(self, track, override=NONE):
        s, o = self.steps, self.details
        a = self.tracks[track]
        r = u(s, a + 4)
        b = self.desc[r]
        label = 48 + track * 64
        check(tag(s, a) == tag(self.labels, label) and tag(o, b) == tag(self.events, 48 + 208*r + 200),
              f"目标引用错位 {track}")
        title = self.text(self.labels, label + 28) or self.text(o, b + 16)
        count = u(s, a + 72) if override == NONE else override
        check(title and 0 < count < NONE, f"目标不完整 {track}")
        result = {"track": track, "text": title, "count": count}
        places = [ZONES[s[j]] for j in rows(s, a + 112, 1, 0xA2A6)]
        if places:
            result["zones"] = places
        hints, examples = [], []
        for j in rows(o, b + 40, 64, 0x26E0):
            if text := self.text(o, j + 12):
                hints.append(text)
            if h(o, j) != 65535:
                examples.append(self.item(h(o, j)))
        if hints:
            result["hints"] = list(dict.fromkeys(hints))
        if examples:
            result["examples"] = list(dict.fromkeys(examples))
        return result

    def objectives(self, pos, card):
        objectives = []
        b, a = self.rules, self.ui
        fixed = rows(b, pos + 24, 40, 0x8F4E)
        reward = rows(a, card + 1456, 88, 0x301D)
        check(len(fixed) == len(reward), f"目标与声望数目不一致 {tag(b, pos)}")
        for p, j in zip(fixed, reward):
            step = self.objective(u(b, p + 4), u(b, p + 12))
            step["reputation"] = u(a, j + 36)
            check(terms(a, j + 72) == [(11, step["reputation"])], "目标声望需重新求值")
            objectives.append(step)
        # 死斗在接取时从池里抽取一项，不能把所有武器/外壳写成并列要求。
        for j in rows(b, pos + 40, 96, 0x3387):
            pool, = codes(b, j + 64)
            options = [self.objective(i) for i, p in enumerate(self.tracks) if pool in codes(self.steps, p + 80)]
            check(pool in (998, 999) and len(options) in (8, 11) and all(o["count"] == 10 for o in options), pool)
            objectives.append({"text": "在死斗中消灭疾行者", "count": 10,
                               "options": [o["text"] for o in options]})
        return objectives

    def contract(self, pos, card):
        b, a, pools = self.rules, self.ui, self.pools
        code, group = tag(b, pos), b[pos + 4]
        check(code == tag(a, card), f"合约哈希不匹配 {code}")
        name = self.text(a, card + 8)
        if b[pos + 7] == 1:
            check(not name and not u(b, pos + 24) and not u(b, pos + 40), "疑似占位行发生变化")
            self.excluded[code] = "无名占位"
            return
        tags = set(codes(b, pos + 368))
        pool = self.dirs[group]
        check(tag(pools, pool) == tag(self.pool_ui, 48 + 1416 * group), f"合约池错位 {group}")
        slot, = [p for p in rows(pools, pool + 136, 96, 0x352B) if set(codes(pools, p + 64)) <= tags]
        if all(terms(pools, slot + j) == [(11, 0)] for j in (0, 16, 32)):
            self.excluded[code] = "合约池条件恒零"
            return
        faction, = tags & FACTIONS.keys()
        kind, = tags & KINDS.keys()
        data = dict(id=code, name=name, en=self.text(a, card + 8, True),
                    description=self.text(a, card + 16), brief=self.text(a, card + 24),
                    objectives=self.objectives(pos, card))
        check(all(data.values()) and u(b, pos + 104) == 1, f"未完成的合约 {code}")
        if kind == 103:
            data["special"] = "阵营介绍"
        if group == 6:
            data["special"] = "低温档案室"
        if group == 2:
            data["special"] = "死斗"
            data["level"] = "每日首次" if "每天首次" in data["description"] else "常规"
        if 101 in tags:
            # VIP 同时带有优先合约标签，目录只按 VIP 收录一次。
            check(kind == 111 and "VIP合约每周重置" in data["description"], f"请复核 VIP 合约 {code}")
            data["special"] = "VIP"
        if kind == 112 and (match := re.search("I+$", name)):
            data["level"] = match[0]
        data["rewards"] = []
        xp = [terms(b, j + 8) for j in rows(b, pos + 88, 32, 0x9672) if u(b, j) == 13]
        check(all(term == [(11, 0)] for term in xp), f"发现新的经验值表达式 {code}")
        ui_xp = False
        for n in range(u(a, card + 40)):
            p = card + 48 + n * 88
            i, count = h(a, p + 40), u(a, p + 36)
            if i == 13:
                ui_xp = True
                check(count == NONE, "发现固定摇篮经验值，请复核")
                continue
            reward = {"item": self.item(i)}
            # 有些随机包用一件具体物品作图标，显示名称和内容说明以合约行覆盖项为准。
            if label := self.text(a, p + 4):
                reward.update(name=label, note=self.text(a, p + 12))
            if (tier := u(a, p + 28)) != 255:
                reward["tier"] = QUALITY[tier]
            if count != NONE:
                reward["count"] = count
            data["rewards"].append(reward)
        data["cradle"] = "listed" if ui_xp else "rule" if xp else "unlisted"
        base = u(a, card + 1404)
        if base != NONE:
            check(terms(a, card + 1440) == [(11, base)], f"结算声望需重新求值 {name}")
            data["reputation"] = base
        return FACTIONS[faction], "vip" if 101 in tags else KINDS[kind], data

    def add_archive(self, by_faction):
        # 阵营的通讯记录明确写出代理姓名。用岗前培训表中的显示形式核对署名。
        names = self.strings(847, False).values()
        agents = {}
        for group in LIAISONS:
            line = self.strings(group, False)[0x17D58E8D]
            faction, agent = re.fullmatch("建立链接至(.+)代理：_?(.+)。", line).groups()
            check(agent in names, line)
            agents[faction] = agent
        sections = json.loads((SOURCE / "marathon-lore/content/modules/force.json").read_text("utf8"))["sections"]
        for fac in by_faction.values():
            section, = (s for s in sections if s["title"] == fac["name"])
            fac["agent"] = agents[fac["name"]]
            links = {}
            for node in section["nodes"]:
                if node["title"] not in ("通讯", "合约", "目标合约"):
                    continue
                for child in node["children"]:
                    if not child.get("logs"):
                        continue
                    url = (f"/marathon-lore/#marathon-lore/force/{section['id']}/{node['id']}/{child['id']}"
                           f"/__variant_a/{child['logs'][0]['id']}")
                    if node["title"] == "通讯":
                        fac["contact"] = url
                    else:
                        links[child["title"]] = url
            for kind in ("priority", "target", "vip"):
                for group in fac[kind]:
                    for c in group:
                        if c["name"] in links:
                            c["log"] = links[c["name"]]

    def export(self):
        by_faction = {x["id"]: {k: x[k] for k in ("id", "name", "en", "icon")} for x in self.fac["factions"]}
        groups = collections.defaultdict(dict)
        for p, j in zip(self.logic, self.cards):
            row = self.contract(p, j)
            if not row:
                continue
            fac, kind, c = row
            # 两组纽卡洛里翻译在各等级不同，三级同一列的名称键、任务链和材料一致。
            key = c["id"]
            if kind == "standard":
                key = re.sub(r" I+$", "", c["en"])
                if fac == "nv" and tag(self.ui, j + 12) == "1483C389":
                    check(key in ("Growth Mindset", "Emergent Growth"), c["name"])
                    key = "Growth Mindset"
            groups[fac, kind].setdefault(key, []).append(c)
        order = ["I", "II", "III", "每日首次", "常规"]
        for fac, info in by_faction.items():
            for kind in CATEGORIES:
                info[kind] = []
                for variants in groups[fac, kind].values():
                    if len(variants) > 1:
                        check(len({v["level"] for v in variants}) == len(variants), "重复等级")
                        variants.sort(key=lambda v: order.index(v["level"]))
                    info[kind].append(variants)
        self.add_archive(by_faction)
        return dict(build=BUILD, factions=list(by_faction.values()), items=self.things)

    def english_variants(self):
        # Different ranks can share Chinese copy while referencing distinct English strings.
        catalog = json.loads((SOURCE.parent / "locales/en/catalog.json").read_text("utf8"))
        variants = {}
        for card in self.cards:
            code = tag(self.ui, card)
            if code in self.excluded:
                continue
            for field, offset in (("description", 16), ("brief", 24)):
                zh = self.text(self.ui, card + offset)
                en = self.text(self.ui, card + offset, True)
                check(zh in catalog and en, f"缺少合约中英文本 {code} {field}")
                if catalog[zh] != en:
                    variants.setdefault(code, {})[field] = en
        return variants


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--output", type=Path, default=SOURCE / "contracts")
    parser.add_argument("--catalog-only", action="store_true")
    parser.add_argument("--list-art", action="store_true", help="列出离线快照中尚未提取的剧情配图资源标签")
    parser.add_argument("--english-variants", type=Path, help="导出按合约编号区分的英文剧情与任务描述")
    args = parser.parse_args()
    reader = Contracts(args.snapshot)
    dataset = reader.export()
    if args.list_art or not args.catalog_only:
        from contract_art import export_art
        export_art(reader, dataset, args.snapshot, None if args.list_art else args.output)
        if args.list_art:
            return
    if args.english_variants:
        variants = reader.english_variants()
        args.english_variants.write_text(json.dumps(variants, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
                                         encoding="utf8", newline="\n")
    print("排除", collections.Counter(reader.excluded.values()))
    print("各阵营的目录行数和合约记录数", CATEGORIES)
    for faction in dataset["factions"]:
        print(faction["name"], [(len(faction[t]), sum(map(len, faction[t])))
                                for t in CATEGORIES])
    if not args.catalog_only:
        from contract_places import add_guides
        add_guides(reader, dataset)
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "data.json").write_text(json.dumps(dataset, ensure_ascii=False, separators=(",", ":")) + "\n",
                                         encoding="utf8", newline="\n")


if __name__ == "__main__":
    main()
