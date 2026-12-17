"""将物品配方、认证消费和设备实体关联到实际交互的场景实例。"""
import struct
from collections import defaultdict

from contract_tables import check, q, tag, u

# 场景脚本、目标设备的 64 位实例引用偏移、实体、交互名、任务与材料表。
# 同一材料可用于多台机器，不能只凭物品名或任务事件选取地点。
RECIPES = (
    ("80B700B8", 2616, "80B362FC", "提取机", {
        933: (2656, "2F794CAE"),  # 火花叶
        939: (2688, "33119632"),  # 壳质样本
        928: (2720, "D45CB076"),  # 不稳定炮铜
        744: (2752, "33119632", "E8B8EC1E"),  # 壳质样本与无名器官
    }),
    ("80B700AF", 2088, "80B3B3AA", "材料合成仪", {
        929: (2544, "142B2D4D"), 940: (2608, "A35C99EC"),
        946: (2640, "25D9538B"), 949: (2672, "A0434CFA"),
    }),
    ("80B6D2FC", 1208, "80B43566", "材料合成仪", {934: (1408, "3BB2A426")}),
    ("80B0B1B2", 1208, "80B3AC23", "材料合成仪", {943: (1408, "B268D400", "A35C99EC")}),
    ("80B0F37D", 2088, "80B3B3AA", "材料合成仪", {956: (2544, "7072D494", "25D9538B")}),
    ("80B2E486", 2088, "80B3B3AA", "材料合成仪", {963: (2544, "9C0C554D", "E1F623DB")}),
    ("80AED70C", 2088, "80B3B3AA", "材料合成仪", {974: (2544, "786780C6")}),
    ("80B32F63", 2616, "80B45874", "冷冻柜", {748: (2656, "87A97D70")}),
)

# 同一设施在多处放置。最终还要按合约地区、昼夜和导航网格过滤。
DEVICES = {
    "80B3F5D9": ("焚烧炉", (531, 746, 884, 889)),
    "80B44925": ("样本分析仪", (2002,)),
    "80B41BD1": ("网络终端", (52, 53, 54, 55)),
    "80A5E46D": ("虱虫巢穴", (741, 742)),
    "80B3B39B": ("合成丝绸提取设备", (963,)),
    "80B4297B": ("合成丝绸提取设备", (931,)),
}

# 只使用同时引用「消耗认证」进度事件、认证物品和该实例的脚本。
AUTH_COST = {
    "80B41C76": "撤离终端",
    "80B6A033": "T1 锁箱",
    "80B6A02C": "T2 锁箱",
    "80B72ECC": "T3 锁箱",
}


def interaction_lookup(geo):
    recipes = defaultdict(dict)
    for script, offset, entity, name, tasks in RECIPES:
        data = geo(script)
        instance = q(data, offset)
        for track, (pos, *items) in tasks.items():
            check(tag(data, pos - 8) == "80800070" and u(data, pos - 16) == len(items)
                  and [tag(data, pos + i*4) for i in range(len(items))] == items,
                  f"互动配方已变化 {script}/{track}")
            recipes[entity, instance][track] = name

    event, currency = struct.pack("<I", 0x76D2FE34), struct.pack("<I", 0xD5062B2D)
    spending = []
    for resource, (kind, _, _, scene) in geo.idx.items():
        if kind == "8080BADB" and scene == "t4_marsh":
            script = geo(resource)
            if event in script and currency in script:
                spending.append(script)

    def lookup(entity, instance):
        if entity in DEVICES:
            label, tracks = DEVICES[entity]
            return dict.fromkeys(tracks, label)
        if entity in AUTH_COST and instance and any(struct.pack("<Q", instance) in b for b in spending):
            return dict.fromkeys((53, 54, 55), AUTH_COST[entity])
        return recipes.get((entity, instance), {})

    return lookup
