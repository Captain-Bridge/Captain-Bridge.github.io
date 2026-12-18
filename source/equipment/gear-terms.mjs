import { ability, entry, gameTerms, term } from '../js/game-terms.mjs';

// Gear is bilingual. The second locale slot is only used by Flash Boosts.
const pair = (cn, en) => [cn, null, en];
const skill = (shell, cn, en, zhText, enText, node) =>
  ability(pair(cn, en), pair(zhText, enText), shell, node);
const gearTerms = [
  term('item', pair('信号干扰器|信号干扰效果', 'Signal Jammer'), pair(
    '暂时扰乱外壳的视觉信号，使敌方疾行者、UESC 和传感器难以辨认你的外貌。',
    'Temporarily scrambles your appearance to other Runners, UESC and sensors.',
  ), [entry('loot/combat_tools/consumables/singal_jam')]),
  term('item', pair('杀毒包', 'Anti-Virus Pack'), pair(
    '增加抵御恶意数据损坏的缓冲。',
    'Adds a buffer against malicious data corruption.',
  ), [entry('loot/combat_tools/consumables/antivirus_package')], '/factions/rewards/A0434CFA.webp'),
  term('item', pair('医疗消耗品|治疗消耗品', 'Medical consumables|Healing consumables|Medical consumable|Healing consumable'), pair(
    '用于恢复生命值或护盾的消耗品，例如修补包、护盾电池。自我修复速度影响这类物品的恢复速度。',
    'Consumables such as Patch Kits and Shield Charges restore health or shields. Self-Repair Speed affects how quickly they work.',
  ), [entry('loot/combat_tools/consumables/repair_kit', pair('修补包', 'Patch Kit')),
    entry('loot/combat_tools/consumables/shield_battery', pair('护盾电池', 'Shield Charge'))]),
  term('ammo', pair('拟菌凝胶', 'Hyphatic Gel'), pair(
    '可以自行打印成多种形态的智能铁磁流体。生物毒素分离注射器用它进行榴弹或光束射击。',
    'A smart ferrofluid that prints itself into different forms. The Biotoxic Disinjector uses it for grenade and beam fire.',
  ), [entry('loot/weapon/secret_collection/biotoxic_disinjector')]),
  term('ammo', pair('弹药受限', 'Ammo Restricted'), pair(
    '该版本的武器无法重新填装。留意武器当前的剩余弹药。',
    'This variant cannot be reloaded. Keep track of its remaining ammunition.',
  )),
  term('weapon', pair('独特武器', 'Unique Weapon'), pair(
    '带有固定升级的武器，模组栏已锁定。可在详情下方查看该变体的专属效果和预装模组。',
    'This weapon has fixed upgrades and locked mod slots. Its built-in effects and preset mods appear below.',
  )),
  term('effect', pair('护盾栏', 'Shield Slot|Shield Slots'), pair(
    '护盾可容纳的额外分段。护盾电池能为已耗尽的护盾充能。',
    'Adds capacity to your shield. A Shield Charge recharges depleted shields.',
  ), [entry('loot/combat_tools/consumables/shield_battery', pair('护盾电池', 'Shield Charge'))]),
  term('effect', pair('加固护盾栏|加固护盾|加固后的护盾', 'Reinforced Shield Slot|Reinforced Shield Slots|Reinforced Shields'), pair(
    '加固部分的护盾受到的伤害减半。是否增加额外护盾栏取决于当前植入物。',
    'Reinforced shields take half damage. Check the implant for any extra shield slots.',
  )),
  term('effect', pair('终结技', 'Finisher|Finishers'), pair(
    '对倒地的疾行者执行近距离处决。终结虹吸会提高处决后获得的护盾充能。',
    'A close-range execution of a downed Runner. Finisher Siphon increases the shield charge you receive afterward.',
  )),
  term('effect', pair('武器过热', 'Weapon Overheat|Overheats the weapon'), pair(
    'V75 SCAR 持续射击会使枪身过热，射速随之降低。',
    'Sustained fire heats up the V75 SCAR and slows its rate of fire.',
  )),
  term('effect', pair('热量', 'Heat'), pair(
    '冲刺、滑行和部分移动技能会产生热量。提高耐热性可以让你在过热前执行更多移动动作。',
    'Sprinting, sliding and some movement abilities build heat. Heat Capacity lets you perform more of these actions before overheating.',
  ), [{ href: lang => '/equipment/?stat=' + encodeURIComponent(lang === 'en' ? 'Heat Capacity' : '耐热性'), title: pair('耐热性植入物', 'Heat Capacity implants') }]),
  term('item', pair('数据卡', 'Data card|Data cards'), pair(
    '在区域内找到数据卡后，信用点会立即转入账户，即使撤离失败也能保留。',
    'Data cards immediately deposit credits in your account. You keep those credits even if extraction fails.',
  )),
  term('item', pair('信用点', 'Credits'), pair(
    '可在军械库中购买武器、装备和补给的货币。',
    'Currency used to buy weapons, gear and supplies in the Armory.',
  )),
  term('item', pair('目标锁定装置|UESC目标锁定装置|TAD', 'Target Acquisition Device|TAD|TADs|UESC TADs'), pair(
    '激活后会发出探测脉冲，标记周围的敌对目标。部分装置需要凭证。',
    'An activated TAD emits pulses that ping nearby hostiles. Some devices require credentials.',
  )),
  term('effect', pair('技能回复速度|技能充能速度', 'Ability regeneration|Ability recharge rate'), pair(
    '影响技能能量恢复的快慢。主要技能恢复和战术技能恢复分别缩短相应技能的冷却时间。',
    'How quickly ability energy returns. Prime and Tactical Recovery reduce their respective cooldowns.',
  )),
  term('effect', pair('冲刺速度', 'Sprint speed|Sprinting speed'), pair(
    '外壳冲刺时的移动速度。冲刺会积累热量，耐热性影响过热前能连续冲刺多久。',
    'How quickly your shell moves while sprinting. Sprinting builds heat and Heat Capacity affects how long you can sprint.',
  )),
  term('weapon', pair('近战武器|匕首', 'Melee weapons|Melee weapon|Knife'), pair(
    '多功能匕首用于近身攻击。近战伤害属性也能提高匕首攻击造成的伤害。',
    'The Utility Knife is a close-quarters weapon. The Melee Damage stat also increases knife attack damage.',
  ), [entry('loot/weapon/melee/knife')]),
  term('enemy', pair('异常部队', 'Anomalous forces'), pair(
    '包括异常巨壳、异常余响和异常禁卫军等敌对单位。',
    'This enemy group includes anomalous Husks, Reverbs and Praetorians.',
  ), [entry('world/threats/unknown_source/anomaly_shell', pair('异常巨壳', 'Anomalous Husk'))]),
  term('enemy', pair('虱虫尖啸', 'Tick screech'), pair(
    '命中时在弹着点发出虱虫的叫声。此特性说明只提到声音效果。',
    'The impact produces a tick’s screech. The trait specifies a sound effect.',
  ), [entry('world/threats/Tauceti_animal/louse_lair', pair('虱虫', 'Tick'))]),
  term('effect', pair('精准命中', 'Precision hit|Precision hits'), pair(
    '命中目标的弱点即可触发，无需完成消灭。',
    'Hit a weak point to trigger this effect. A finishing blow is not required.',
  )),
  term('effect', pair('腰射', 'Hip fire|Hipfire|Hip-firing|Firing from the hip'), pair(
    '不开镜直接射击。腰射散布决定这一状态下的弹道散布范围。',
    'Firing without aiming down sights. Hipfire Spread describes the cone of fire in this stance.',
  )),
  term('effect', pair('弹道散布范围|弹道散布', 'Cone of fire|Bullet spread'), pair(
    '弹丸相对瞄准方向散开的范围。散布越小，落点越集中。',
    'How widely shots disperse around the aiming point. Smaller spread produces a tighter group.',
  )),
  term('effect', pair('溅射伤害', 'Splash damage'), pair(
    '爆炸对命中点附近的目标造成的范围伤害。',
    'Damage dealt to targets near an explosion’s point of impact.',
  )),
  term('effect', pair('独头弹', 'Slug|Slugs'), pair(
    '每发射出一枚高伤害弹丸，火力集中在单个落点。',
    'A single high-damage projectile concentrates the shot on one point.',
  )),

  skill('vandal', '动力滑行', 'Power Slide|Power Sliding',
    '暴徒的强化滑行，使用时会产生额外热量。',
    'Vandal performs a boosted slide that generates extra heat.'),
  skill('vandal', '微型喷射器', 'Microjets',
    '暴徒在空中使用喷射器进行额外跳跃，同时产生热量。',
    'Vandal uses jets for an additional midair jump at the cost of heat.'),
  skill('triage', '医疗无人机', 'Med-Drone',
    '救援部署的无人机可附着在队员身上，恢复生命值或护盾，并防止倒地队员流血致死。',
    'Triage attaches a drone to an ally to restore health or shields and prevent bleedout while downed.', 'tatical_triage'),
  skill('triage', '共享.exe', 'Shareware.exe',
    '救援可与附着了医疗无人机的队员共享医疗消耗品的效果。',
    'Triage shares medical consumable effects with allies carrying a Med-Drone.', 'tatical_triage'),
  skill('destroyer', '防暴路障', 'Riot Barricade',
    '毁灭者展开挡伤的能量屏障。维持屏障会消耗战术技能能量，挡住伤害时有额外消耗。',
    'Destroyer deploys a barrier that drains Tactical energy while active and consumes more when blocking damage.', 'tatical_destroyer'),
  skill('destroyer', '推进器', 'Thruster|Thrusters',
    '毁灭者在空中启动推进器，向当前移动方向快速冲刺。',
    'Destroyer activates thrusters in midair to dash in the direction of movement.'),
  skill('assassin', '主动迷彩', 'Active Camo',
    '刺客开启迷彩系统进入隐身。攻击、受伤、使用技能或消耗品会短暂打破隐身。',
    'Assassin cloaks. Attacks, incoming damage, abilities and consumables briefly interrupt concealment.', 'tatical_assassin'),
  skill('assassin', '暗影俯冲', 'Shadow Dive',
    '刺客在空中向下投掷烟雾圆盘，落地后制造烟雾地带。',
    'Assassin dives from the air and deploys a smoke field on impact.', 'mainly_assassin'),
  skill('assassin', '隐蔽', 'Shroud',
    '刺客进入烟雾后自动隐身，离开烟雾后仍会短暂保持隐身。',
    'Assassin automatically cloaks in smoke and stays cloaked briefly after leaving it.', 'mainly_assassin'),
  skill('thief', '抓钩装置', 'Grapple Device',
    '盗贼向瞄准方向发射抓钩，将自己快速牵引过去。',
    'Thief fires a grapple and pulls toward the targeted point.', 'tatical_thief'),
  skill('thief', '多多益善', 'The Finer Things',
    '盗贼背包里的物品越多，武器操控性越强，抓钩装置充能越快。',
    'More items in Thief’s backpack improve weapon handling and speed up Grapple Device recharge.'),
  skill('recon', '讯问', 'Interrogation',
    '侦察被敌人标记时收到警报。对疾行者使用终结技时，会标记对方团队。',
    'Recon is warned when pinged. Finishing a Runner pings their crew.'),
  skill('recon', '追踪协议', 'Stalker Protocol',
    '护盾被击破的目标会短暂留下一道可供侦察追踪的全息轨迹。',
    'Targets whose shields break briefly leave a holographic trail that Recon can follow.'),
  skill('sentinel', '陷阱地雷', 'Snare Mine',
    '哨兵放置静止地雷，敌人靠近时地雷齐射固化子弹。',
    'Sentinel places a mine that fires a volley of immobilizing rounds when a hostile approaches.', 'tatical_sentinel'),
  skill('sentinel', '运动追踪器', 'Motion Tracker',
    '哨兵开启运动追踪器后，可看到视线方向上正在移动的敌对目标位置。',
    'Sentinel reveals moving hostiles in the direction of view.'),
  skill('bishop', '骇入苦无|苦无', 'Hack Kunai|Kunai',
    '毕肖投掷电磁苦无，命中目标时施加骇入。',
    'Bishop throws an electromagnetic kunai that hacks targets on hit.', 'bishop_tatical'),
  skill('bishop', '穿刺', 'Skewer',
    '毕肖用天顶之刃快速突刺，提升前冲距离和近战伤害。',
    'Bishop stabs with Zenith Blade for increased lunge distance and melee damage.', 'mainly_bishop'),
];

export function equipmentTerms(weapons) {
  const models = weapons.map(item => term('weapon', pair(item.alias || item.name, item.en),
    pair(item.effect, item.effectEn || item.effect),
    [{ href: '/equipment/#' + item.id, title: pair('查看武器', 'View weapon') }], item.image));
  return [...gameTerms, ...gearTerms, ...models];
}
