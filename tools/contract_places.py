"""从合约进度事件、场景放置表和互动地图生成逐目标位置。"""
import gzip
import json
import math
import struct
from collections import Counter, defaultdict
from functools import lru_cache
from itertools import product

from contract_interactions import interaction_lookup
from contract_tables import CATEGORIES, SOURCE, ZONES, check, q, rows, tag, u

ATLAS = SOURCE / "map" / "atlas"
SCENES = {"perimeter": (3,), "t4_marsh": (4, 5), "outpost": (6,), "marathon_deck_001": (7,)}
# 击杀、掉落、移动单位的共享进度事件不代表其刷新坐标。
DYNAMIC = {986, 1007, 798}
FUNGUS = {968, 969}
# 拾取与后续使用会共享一个事件。配对已按任务的顺序和具体地点核对。
FOLLOW_UP = {714: 715, 836: 837, 842: 843, 860: 861, 874: 875, 963: 964}


def event_keys(reader, tracks):
    events, flags = defaultdict(set), defaultdict(set)
    data, states = reader.events, reader.inv("80A841BB")
    for track in tracks:
        r = u(reader.steps, reader.tracks[track] + 4)
        p = 48 + 208 * r
        for j in rows(data, p + 64, 40, 0x6A4D):
            if tag(data, j + 24) == "E4B4A36A":
                events[u(data, j)].add(track)
        for j in rows(data, p + 48, 4, 0x96FF):
            key = u(data, j)
            if key < u(states, 8):
                flags[u(states, 64 + 12 * key)].add(track)
    return events, flags


def placements(reader, tracks):
    geo = reader.geo
    events, flags = event_keys(reader, tracks - DYNAMIC)
    interactions = interaction_lookup(geo)

    @lru_cache(None)
    def matches(resource):
        kind, length, *_ = geo.idx.get(resource, (None, 0))
        if kind != '8080BADB' or length < 168:
            return ()
        blob = geo(resource)
        subtype = tag(blob, 164)
        if subtype not in ('80805C6A', '808054CC', '80805C1E', '80805C3A'):
            return ()
        hits = set()
        for (word,) in struct.iter_unpack('<I', memoryview(blob)[:length // 4 * 4]):
            if subtype in ('80805C6A', '808054CC') and word in events:
                hits.update(events[word])
            if subtype != '808054CC' and word in flags:
                hits.update(flags[word])
        # 破坏通用场景物件也会记事件。这里仅采用真菌目标专用的破坏事件。
        return hits & FUNGUS if subtype == '808054CC' else hits

    @lru_cache(None)
    def entity_tracks(handle):
        entity = geo.handles.get(handle)
        if geo.idx.get(entity, (None,))[0] != '8080BAAD':
            return ()
        data = geo(entity)
        return frozenset(t for p in rows(data, 8, 12, 0xBAA2) for t in matches(tag(data, p)))

    results = defaultdict(lambda: defaultdict(dict))
    for resource, (kind, _, _, scene) in geo.idx.items():
        if kind != '8080B1A7' or scene not in SCENES:
            continue
        data = geo(resource)
        for p in rows(data, 8, 144, 0xB3F5):
            variant = u(data, p + 120)
            if variant and tag(data, p + 116 + variant) != '8080402E':
                continue
            handle = q(data, p + 48)
            relevant = entity_tracks(handle)
            devices = interactions(geo.handles.get(handle), q(data, p + 112))
            if not relevant and not devices:
                continue
            xyz = [round(a, 2) for a in struct.unpack_from("<fff", data, p + 16)]
            if not all(map(math.isfinite, xyz)) or not any(xyz[:2]):
                continue
            for t in set(relevant).union(devices) & tracks:
                for z in SCENES[scene]:
                    results[ZONES[z]][t][f"ct-{t}-{resource.lower()}-{p}"] = (xyz, devices.get(t))
    return results


def navigation(slug):
    """与地图相同的 TCIV 导航顶点。按八米方格索引，避免把场景外的模板当作点位。"""
    data = gzip.decompress((ATLAS / f"{slug}.nav.bin").read_bytes())
    count, _, scale = struct.unpack_from("<III", data, 4)
    check(data[:4] == b"TCIV" and scale, "导航格式变更")
    cells = defaultdict(list)
    p, xyz = 16, [0, 0, 0]
    for _ in range(count):
        for k in range(3):
            v = shift = 0
            while True:
                b = data[p]
                p += 1
                v |= (b & 127) << shift
                if b < 128:
                    break
                shift += 7
            xyz[k] += (v >> 1) ^ -(v & 1)
        pos = tuple(v / scale for v in xyz)
        cells[tuple(math.floor(v / 8) for v in pos)].append(pos)

    def close(xyz):
        parts = [range(math.floor(v / 8) - 1, math.floor(v / 8) + 2) for v in xyz]
        return any(math.dist(xyz, pt) <= 8 for key in product(*parts) for pt in cells.get(key, ()))
    return close


def mapped_objects(reader, steps, maps):
    raw = placements(reader, set(steps))
    objects = defaultdict(dict)
    for slug, zone in maps.items():
        close = navigation(slug)
        for t, candidates in raw[slug].items():
            step = steps[t]
            if slug not in permitted(step):
                continue
            chosen = {}
            later = {key.split("-", 2)[2] for key in raw[slug].get(FOLLOW_UP.get(t), {})}
            for key, (xyz, device) in sorted(candidates.items()):
                if key.split("-", 2)[2] in later:
                    continue
                if not close(xyz) or any(p.get("device") == device and math.dist(xyz, p["xyz"]) < 0.75
                                         for p in chosen.values()):
                    continue
                nearest = min((p for p in zone["points"] if p["kind"] == "poi" or
                               (p["kind"] == "area" and p["name"] in step["text"])),
                              key=lambda p: math.dist(xyz[:2], p["xyz"][:2]))
                chosen[key] = dict(name=step["text"], xyz=xyz, near=nearest["name"])
                if device:
                    chosen[key]["device"] = device
            if chosen:
                objects[t][slug] = chosen
    return objects


def permitted(step):
    if step.get("track") == 959:  # 本阶段原文明列白天或夜间，后两个阶段才限定夜间
        return ["dire-marsh", "dire-marsh-night"]
    return step.get("zones", list(ZONES.values()))


def viewpoints(dataset):
    """只使用有固定坐标的图层。同一实体可被多个合约进度事件引用。"""
    sites = {zone: {} for zone in dataset["maps"]}
    layers = (layer for f in dataset["factions"] for kind in CATEGORIES for group in f[kind]
              for card in group for step in card["objectives"] for layer in step.get("locations", ()))
    for layer in layers:
        if layer["type"] not in ("interaction", "object", "facility", "delivery", "exit"):
            continue
        zone = layer["zone"]
        for key in layer["ids"]:
            ref = "-".join(key.split("-")[-2:])
            point = dataset["maps"][zone]["points"][key]
            entries = sites[zone].setdefault(ref, {})
            if entries:
                check(next(iter(entries.values()))["xyz"] == point["xyz"], key)
            entries[key] = point
    return sites


def add_views(dataset):
    for zone, sites in viewpoints(dataset).items():
        folder = SOURCE / "contracts" / "views" / zone
        files = {f.name for f in folder.glob("*.webp")}
        for ref, entries in sites.items():
            for prefix in ("m-", "p-"):
                filename = prefix + ref + ".webp"
                if filename in files:
                    for point in entries.values():
                        point["view"] = filename
                    break


def add_guides(reader, dataset):
    maps = {z["slug"]: z for z in json.loads((ATLAS / "zones.json").read_text("utf8"))["zones"]
            if z["slug"] in ZONES.values()}
    dataset["maps"] = {s: dict(name=z["name"], bounds=z["bounds"], points={}) for s, z in maps.items()}
    contracts = [c for f in dataset["factions"] for ty in CATEGORIES
                 for group in f[ty] for c in group]
    steps = {a["track"]: a for c in contracts for a in c["objectives"] if "track" in a}
    objects = mapped_objects(reader, steps, maps)
    stats = Counter()
    for card in contracts:
        for step in card["objectives"]:
            guide(card, step, objects, maps, dataset["maps"])
            stats[step.get("locations", [{}])[0].get("type", "无固定点")] += 1
    add_views(dataset)
    print("任务目标", stats, "点位", {s: len(m["points"]) for s, m in dataset["maps"].items()})


# 仅用于攻略，不改游戏内的描述、目标、计数或阵营台词。
ADVICE = {
    5: "带有攻击效果的战术技能尽量朝敌人释放。命中造成伤害可加快进度。",
    20: "先用枪压低血量，留技能打出最后一击。只用技能命中后再开枪击杀可能不计入。",
    36: "优先去外围区域的数据墙一带找巢穴。清除后靠近搜刮，核对下一目标要带走的样本。",
    37: "在外围区域沿数据墙周围找活跃巢穴，直接摧毁巢体。若还有样本目标，记得搜刮。",
    38: "先查藻池下方，再查生物研究所或 AI 上行系统的地下室。清除巢体后再离开。",
    52: "先收集 3 个 UESC 认证，再前往任一座信号塔。爬到塔顶，使用网络终端完成骇入。",
    82: "先击倒敌方疾行者，靠近倒地者使用终结技，避免队友提前补枪。",
    129: "优先前往恐怖沼泽的综合设施控制区击败 UESC。这里有额外进度，其他区域也可以累积。",
    185: "用武器打出最后一击。可与同一份合约的指定武器或击败 UESC 目标一起推进。",
    189: "选自动步枪、机枪或冲锋枪击败敌人。切换武器时留意另一项目标的枪种。",
    197: "出发前在武器面板确认弹药类型为伏特电池，带足电池，用这把武器完成击杀。",
    201: "装备使用弹道弹药的武器并用它击败敌人。出发前检查弹药类型和储备。",
    208: "按合约描述选射手步枪、狙击步枪或电磁炮，用所选枪种击败敌人。",
    216: "把敌人打到低血量后用爆炸装备击败。敌方疾行者提供额外进度。",
    323: "在地图上选一处锁箱，趁尚未被其他队伍开启时解锁并搜刮。已开过的箱子不计入。",
    324: "带好钥匙或通行凭证，优先开锁进入房间搜刮。也可以打开仍上锁的容器。",
    376: "保留本局取得的信用点，在撤离前核对目标数值，避免提前花掉。",
    379: "在搜刮途中留意数据卡。拾取即入账，另外确认同一合约的击杀目标。",
    381: "在同一次疾行中连续搜集数据卡，查看合约上的累计价值，达到目标再结束本局。",
    423: "清理虱虫巢穴，核对掉落物名称为壳质样本，留在背包中并成功撤离。",
    425: "在虱虫巢穴附近搜刮无名器官。与壳质样本分开计数，携带所需数量撤离。",
    538: "选择一处目标锁定装置，到设备旁交互并确认激活。若还有限时击杀条件，先找好附近敌人。",
    546: "先查当局开放的活动，选择就近的补给投放或毒素清除并完成。图上只列部分可选设施，TAD 激活时的进度较少。",
    708: "去水源淡化厂搜寻被真菌覆盖的打印舱。可先选离入场位置较近的一处，按提示扫描。",
    709: "从两个中继站中任选一座。到北站就上主楼二层，到南站就找最北侧建筑，操作终端完成下载。",
    710: "在藻池先上二层，再向建筑北侧找终端。下载收获日志后，下一步前往 AI 上行系统。",
    711: "沿连接 AI 上行系统东西两侧的栈桥走一遍。三处数据存储库在同一高度，沿桥逐个骇入。",
    712: "需要骇入两处。北站东西两侧和南站南北两侧各有候选位置，先在同一座中继站沿外墙找两端。",
    713: "进入拖运站建筑南侧的机房，上二楼操作终端下载维护协议。看不到终端时先核对所在楼层。",
    714: "进入 AI 上行系统地下室，先清理周围的虱虫，再检查没有活动迹象的指挥官并取走模块。破译设备在另一处建筑。",
    735: "出发前先对照下一步的 DCON 确认交付位置。上生物研究所二楼后直奔西北角，拿到样本就去交付。",
    736: "留意样本失效倒计时。直接前往当局可用的 DCON，放入样本并确认交付，途中避免停留搜刮。",
    741: "先给活跃巢穴安装毒素雾化器，等装置就位再摧毁巢体，避免提前清掉目标。",
    742: "回到刚才安装雾化器的巢穴，确认巢体已被摧毁，再与装置交互取回数据。",
    744: "把壳质样本和无名器官一起带到生物研究所西楼二层，打开提取机，放入两种材料并转化。",
    748: "先在生物储存区或保存区找解冻食品罐，带到图中的冷冻柜，放入后取走冷冻食品罐。",
    765: "按发电机分组查找开关。每台要操作附近的两个开关，一共三台。图中只标出已关联的物件，不能用标记数代替开关数。",
    766: "先清除妨碍进入实验室的真菌。进入后查看白板，按当局线索选出三个样本，在分析仪上组合。",
    769: "拿到数据驱动就会面临时间限制。先查好可用 DCON，再去拖运站拿驱动，取到后直接交付。",
    779: "把爆炸装备留给聚集的 UESC。用爆炸造成伤害后核对进度。",
    784: "在上一步终端旁找安全数据驱动，拿到记录后再去 DCON。",
    796: "在下载安全数据的区域迎战增援，优先辨认穿白色装甲的指挥官。击败后搜查掉落物并拿走凭证。",
    808: "在前哨搜集货品，先找到 DCON 存入并完成交付，再为最终撤离预留时间。",
    809: "提前完成击杀和 DCON 交付。留到最终撤离开放，再按当局信标指引撤出。普通撤离无法满足这一步。",
    814: "去综合设施、灌溉渠或西门，先找能俯视储备的建筑。凭证下载完成后再下到屏障前。",
    822: "在隔离区西侧破坏上一步标记的生物样本分析仪，在原地拾取生物危害样本，检查背包再去交付。",
    836: "在隔离区东侧下到底层，搜索隔离舱旁的杂物箱。拿到信标后再前往交汇点。",
    838: "在交汇点放好信标后，找掩体等增援。击败指挥官，拾取机密凭证，带着凭证撤离。",
    840: "在被破坏的天线附近等待增援。辨认白色装甲的 UESC 指挥官，击败后留在附近搜刮凭证。",
    841: "回到刚才击败指挥官的位置检查掉落物。确认拿到机密凭证后再动身撤离。",
    842: "先在宿舍找隐藏储藏点并取出监控装备，随后分别去机场和飞控设施安装。",
    845: "在宿舍东侧找已经打开的黑白条纹安全箱，取数据驱动。图上标的是候选箱位。",
    860: "先下到处理站货舱的底层，在安全室取出信标。放置信标需要再去机场北端。",
    862: "在机场北端守住信标，等增援抵达后消灭指挥官，取走掉落的凭证并成功撤离。",
    864: "从上一阶段的失事飞船入口进入，在船内搜寻损坏的样本单元。取走前先确认 DCON 的方向。",
    868: "留在上一步的广播终端附近，优先阻止试图切断广播的 UESC。等广播持续满三分钟再离开。",
    874: "进入中心站下方的隧道，先搜储藏箱拿增援信标。下一步再去三处安放地点。",
    876: "每次放置信标后就地迎战指挥官，搜刮凭证。核对三处信标的进度后再带齐凭证撤离。",
    902: "这一版合约还有额外撤离条件。击败编译者后搜集一段神经节，确认在自己的背包里再撤离。",
    903: "优先在控制区清理 UESC，顺便核对下一项控制区击杀的进度。",
    904: "进入低温档案室中央的控制区再开战。若击杀没有计入，先确认当前区域名称。",
    905: "优先寻找身着白色装甲的 UESC 指挥官，清理周围单位后再集中火力击败他。",
    906: "在战斗结束后搜查掉落物，留意名称为安全标签的物品。拿到后检查合约计数。",
    907: "疾行者和看守者都能推进目标。击败后先别离开，下一步还需要搜刮背包。",
    908: "返回击杀位置打开疾行者或看守者留下的背包并搜刮，检查进度后再换下一个目标。",
    910: "遇到可骇入的安全终端时优先完成交互。另一种做法是搜刮安全标签，两种操作均能推进目标。",
    911: "搜集电池后带到需供电的设备旁并插入。只把电池放在背包里不会完成使用目标。",
    912: "找低温冷却剂和可填充的箱子，留意低温填充站。以装满后的目标进度确认是否有效。",
    913: "先查图上标出的候选位置，靠近后寻找可交互的隐藏储藏箱。不同高度的点可以打开三维剖面查看。",
    914: "优先检查扫描站，找到可用的扫描终端并激活。注意查看是否还需要供电或权限。",
    915: "从圆形监狱向下层搜索舱门。地图只标出区域，进入后重点检查脚下的空间。",
    919: "建议依当前位置从最近的终端开始，每到一个新区域就启动一次程序，避免在同一终端重复操作。",
    928: "带 1 份不稳定炮铜到生物研究所最西侧建筑的二层。打开提取机，放入炮铜，取出生物样本。",
    929: "带上生物样本，转到生物研究所东南部的实验室。在材料合成仪制作可注射样本，注射后撤离。",
    933: "带 1 片火花叶到生物研究所最西侧建筑的二层。打开提取机，放入火花叶，取出益生菌样本。",
    934: "带着益生菌样本前往隔离区主建筑西侧的洁净室。在材料合成仪合成拟生体，取出后给自己注射。",
    939: "摧毁虱虫巢穴，带壳质样本到生物研究所最西侧建筑的二层。在提取机中转化样本，取出生物链条。",
    947: "提前选好三个标记。注射后趁拟生体生效依次穿过标记，确认进度再撤离。",
    951: "在出发前记下原配置，将所有织虫群落的能量调到零再入场。任务完成后可恢复。",
    953: "出发前把可用能量分配到上限，确认摇篮属性后进入恐怖沼泽。",
    963: "带上样本，进入保存区和生物储存区之间的秘密实验室。先提取合成丝绸，再合成化合物，最后去下一步的离心机。",
    968: "带热量手雷、热能点火器或火焰放射器，去储水库用燃烧摧毁真菌，搜集残留物。",
    969: "去数据墙逐个找真菌群落，保留燃烧手段完成摧毁。离开前检查残留物数量。",
    970: "回到两处燃烧过的群落旁收集残留物，再去 DCON 交付。可切回前两步核对采集位置。",
    987: "从离你最近的主要区域开始找死亡疾行者的外壳，靠近交互，等上传进度计入。若没有交互提示，切换另一处候选位置。",
    994: "先到机场北侧，进入 UESC 运输舰，在舰内终端下载程序。下一步使用程序的终端位于飞控设施。",
    995: "带着下载的程序上飞控设施屋顶，找到终端后运行程序。不要在机场的下载终端反复操作。",
    996: "在交汇点东北侧进入建筑并上二楼，操作控制台激活程序。确认进度后再寻找敌方疾行者。",
    998: "从 AI 上行系统下方的隧道进入，在隧道内骇入终端。完成下载后再转往东部。",
    999: "回到 AI 上行系统东侧，检查标记处可交互的物体，按提示恢复外壳控制子程序。",
    1000: "进拖运站北侧建筑上二楼。先准备好交战，再激活程序。击倒敌方疾行者后靠近使用终结技。",
    1002: "带机枪进入恐怖沼泽，到温室北侧最高建筑的屋顶操作终端。激活后用机枪击倒或消灭敌方疾行者。",
    1004: "带电磁炮进入前哨，上迎宾中心东北角的屋顶激活程序。下一步让电磁炮完成击倒或消灭。",
    1006: "这一步的终端在交汇点主建筑外。与「宇宙语言」末篇的二楼终端分开定位，激活后要在同一局完成收集和仪式。",
    1007: "留在本局恐怖沼泽，击败敌方疾行者并收集脊柱。核对任务计数，凑齐后再去藻池。",
    1008: "携带刚才收集的脊柱前往藻池中央，寻找地面上的仪式位置，按提示布置神圣符号。",
    1995: "出发时选择刺客外壳。进南中继站中央建筑，先骇入通讯终端，再到建筑外侧处理锁定面板。",
    1996: "按图逐个靠近并手动重置三个不同的面板。确认三处均已计入，再返回中央建筑。",
    1997: "回到南中继站中央建筑，上二楼找到超光速设备，靠近扫描并等待初始化完成。",
    1998: "沿中心站周边检查三处屋顶，依次破坏正在干扰通讯的天线。确认任务栏显示三处均已完成。",
    1999: "回到中心站顶层控制室，找能启动卫星阵列骇入的终端。图中有多处关联设备，完成一次骇入即可。",
    2009: "可去数据墙周边或藻池下方找虱虫。让外壳受到一次虱虫攻击，确认进度后脱离并修复。",
    2001: "先在外围区域选好附近的分析仪所在区域。等孢子雨开始再采样，采完就近提交。",
    2002: "带着刚采集的孢子样本前往图中任意一台样本分析仪，靠近设备提交样本。",
}
for group in ((20, 18, 19), (129, 130, 131), (185, 186, 187), (197, 198, 199), (201, 202, 203),
              (379, 380), (910, 916)):
    for key in group[1:]:
        ADVICE[key] = ADVICE[group[0]]


def advice(step):
    text, t = step["text"], step.get("track")
    if t in ADVICE:
        return ADVICE[t]
    if t in (53, 54, 55):
        return "收集 UESC 认证后，选择当局可用的设备消费。T1、T2、T3 锁箱分别需要 1、3、5 个认证，网络终端需要 3 个，点亮撤离点需要 5 个。"
    if "options" in step:
        return "进入死斗前查看本次抽到的条件。按该条件选好外壳或武器，完成击杀即可，无需轮流完成所有备选项。"
    if "DCON" in text:
        return "拿到要求的物品后，找当局可用的 DCON。放入对应物品并确认交付，离开前检查目标是否更新。"
    if "焚烧炉" in text and t != 747:
        return "带上目标物品，靠近图中的焚烧炉，打开炉门并放入物品，焚烧后核对进度。"
    if "不死亡" in text:
        return "保持存活，尽量在同一条命内完成击杀。先清附近威胁，受伤后脱离交火并恢复再继续。"
    if "携带" in text and "撤离" in text:
        return "留出背包空间，撤离前核对物品名称、品质和目标进度。把要求的物品一直带到成功撤离。"
    if text.startswith("掠夺未开启的容器"):
        return "优先找括号中说明的容器，自行首次打开并搜刮。已经开启的容器不计入。"
    if text == "消灭疾行者":
        return "寻找敌方疾行者。击倒后确认消灭已记入进度，击败 UESC 不计入这个目标。"
    if text in ("撤离", "成功撤离"):
        return "完成前面的要求后，查找当局可用的撤离信标，到达后启动并留在撤离范围内直至成功。"
    return None


def landmarks(zone, lines):
    names = {}
    for p in zone["points"]:
        if p["kind"] in ("area", "poi"):
            names.setdefault(p["name"], []).append(p)
    for s in lines:
        s = s.replace("北或南中继站", "北中继站或南中继站").replace("欢迎中心", "迎宾中心")
        s = s.replace("异常点样本", "样本").replace("异常点裂隙", "裂隙").replace("被异常点影响", "")
        if zone["slug"] == "outpost":
            s = s.replace("风轮", "风轮基地")
        # 短地名嵌在另一处地名中时，只选较具体的一个。
        result = []
        for name in sorted(names, key=len, reverse=True):
            if name in s and name not in ("通道", "基础", "校准", "优化", "部署", "储备", "突破", "大厅", "实验室"):
                result.extend(names[name])
                s = s.replace(name, "")
        if result:
            return result
    return []


# 部分合约只在描述中指定来源地区。它们是攻略推荐，不写回目标的地区限制。
RECOMMEND = {
    "010FBCDD": {23: (4, 5)}, "CD7C6E9D": {497: (3,), 258: (3,)},
    "FE9983A3": {451: (6,), 258: (6,)}, "FE9983AB": {413: (4, 5, 6)},
    "14DA7792": {432: (3,), 414: (4, 5)}, "14DA779D": {473: (4, 5), 414: (4, 5)},
    "14DA779C": {486: (3,), 414: (4, 5)}, "E86E9F82": {416: (3, 6)},
    "E86E9F8B": {469: (6,), 474: (4, 5)}, "E86E9F88": {473: (4, 5), 470: (6,)},
}
for code in ("6245F539", "6EA26D1C", "A0DDF9F7"):
    RECOMMEND[code] = dict.fromkeys((469, 262, 23, 28), (6,))
for code in ("CD7C6E9F", "D7A4B34E", "FE9983A1"):
    RECOMMEND[code] = dict.fromkeys((464, 465, 466, 258), (3,))
for code in ("CD7C6E9E", "D7A4B34F", "FE9983A0", "CD7C6E98", "D7A4B349", "FE9983A6"):
    RECOMMEND[code] = dict.fromkeys((36, 423, 425, 457, 458, 459, 258), (3, 4, 5))


def guide(card, step, objects, maps, output):
    if tip := advice(step):
        step["tip"] = tip
    if "options" in step:
        return
    t, text = step["track"], step["text"]
    locations = []
    zones = permitted(step)
    if t == 959:
        step["suggested"] = zones
    if not step.get("zones") and (choice := RECOMMEND.get(card["id"], {}).get(t)):
        zones = step["suggested"] = [ZONES[z] for z in choice]

    def add(slug, kind, points, title=None):
        if points:
            output[slug]["points"].update(points)
            layer = dict(zone=slug, type=kind, ids=list(points))
            if title:
                layer["title"] = title
            locations.append(layer)

    def atlas(slug, kind, points):
        add(slug, kind, {p["id"]: {k: p[k] for k in ("name", "near", "xyz") if k in p} for p in points})

    for slug, points in objects.get(t, {}).items():
        devices = defaultdict(dict)
        for key, point in points.items():
            devices[point.get("device")][key] = point
        for name, group in devices.items():
            add(slug, "interaction" if name else "object", group, name)
    # 共用位置要保留原目标，不能将相邻物件的坐标当作当前互动点。
    related = {784: 783, 864: 863, 886: 885,
               796: 795, 822: 821, 838: 837, 840: 839, 841: 839, 862: 861, 868: 867, 876: 875}
    if t in related:
        for slug, points in objects.get(related[t], {}).items():
            if slug in zones:
                add(slug, "nearby", points)
    if not locations:
        lines = [text, "\n".join(step.get("hints", []))]
        if t in (36, 37, 423, 425, 2009):
            lines.append("数据墙")
        if t in (36, 38, 423, 425, 742, 743, 2009):
            lines.append("藻池、生物研究所、AI上行系统、隔离区")
        if t == 903:
            lines.append("控制区")
        if t in (464, 465, 466, 473, 486, 817, 888, 927):
            lines.append(card["description"])
        if t in (819, 890):
            lines = lines[1:]  # 指小型异常点裂隙，而非大地图上的异常点
        for slug in zones:
            zone = maps[slug]
            pts = landmarks(zone, lines)
            if not pts:
                target = " ".join(lines) if t in (259, 261) else text
                labels = [s for s in ("生物打印舱", "核心仓储架", "武器柜", "工具车") if s in target]
                pts = [p for p in zone["points"] if p["kind"] == "poi" and
                       any(label in p.get("text", "").split("可能出现")[0] for label in labels)]
            atlas(slug, "area", pts)
    facilities = {52: "网络信号塔", 323: "锁箱", 912: "低温填充站", 914: "扫描站", 952: "看守者位置", 985: "保险库入口"}
    if t in (258, 259, 260, 261, 262):
        for label in ("医疗柜", "军需箱", "武器储藏箱", "锁箱"):
            if any(label in hint for hint in step.get("hints", [])):
                facilities[t] = label
                break
    facility = facilities.get(t)
    if not locations:
        for label in ("网络信号塔", "看守者", "目标锁定装置", "军需箱"):
            if label in text:
                facility = "看守者位置" if label == "看守者" else label
    for slug in zones:
        pts = maps[slug]["points"]
        if facility:
            atlas(slug, "facility", [p for p in pts if p["name"] == facility])
        if t == 324:
            atlas(slug, "facility", [p for p in pts if p["kind"] == "lock" or p["name"] == "锁箱"])
        if t == 546:
            atlas(slug, "facility", [p for p in pts if p["name"] in ("空投补给", "毒素清除")])
        if "DCON" in text:
            atlas(slug, "delivery", [p for p in pts if p["name"] == "DCON"])
        if "撤离" in text and "把守" not in text and "最终撤离" not in text:
            atlas(slug, "exit", [p for p in pts if p["kind"] == "exit"])
    if locations:
        # 同时要求拾取和交付时，默认指向交付设施。物品来源仍可单独选择。
        priority = {"delivery": 0, "网络终端": 1, "材料合成仪": 1, "interaction": 2}
        locations.sort(key=lambda l: priority.get(l.get("title"), priority.get(l["type"], 3)))
        step["locations"] = locations
