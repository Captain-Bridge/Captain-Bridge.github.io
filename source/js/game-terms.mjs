import { attributeTerms } from './attribute-terms.mjs';

// Titles precede their aliases. Keep the original spelling in the source text.
// Item and shell descriptions summarize the 27320986 inventory and ability strings.
export const term = (type, names, description, links = [], image) => ({ type, names, description, links, image });
export const entry = (path, title = ['查看百科', '查看百科', 'Read archive']) =>
  ({ href: '/marathon-lore/#marathon-lore/' + path, title });
const supplies = 'loot/combat_tools/consumables/';
const tools = 'loot/combat_tools/equipment/';
const item = (names, text, destination, image) => term('item', names, text, destination ? [entry(destination)] : [],
  image && '/factions/rewards/' + image + '.webp');
const statusGuide = {
  href: 'https://help.marathonthegame.com/hc/en-us/articles/56349643280404--9-Status-Effects',
  title: ['官方说明', '官方說明', 'Official guide'],
};
const mechanical = [entry(supplies + 'mechanical_package', ['机械包', '機械包', "Mechanic’s Kit"]), statusGuide];
const system = [entry(supplies + 'operating_system_debugging', ['操作系统调试', 'OS 偵錯', 'OS Debug']), statusGuide];
const ammo = (names, text) => term('ammo', names, text, [{
  href: lang => '/equipment/?ammo=' + encodeURIComponent(names[lang === 'en' ? 2 : 0].split('|')[0]),
  title: ['查看适用武器', '查看適用武器', 'Compatible weapons'],
}]);
const weapon = (names, text, types) => term('weapon', names, text, [{
  href: lang => '/equipment/?type=' + encodeURIComponent(types[lang === 'en' ? 1 : 0]),
  title: ['查看此类武器', '查看此類武器', 'Browse weapons'],
}]);
export const ability = (names, text, shell, node) => term('skill', names, text,
  node ? [entry('runner/' + shell + '/welcome_center/' + node)] : [],
  '/marathon-lore/assets/images/icons/' + shell + '.svg');

export const gameTerms = [
  ...attributeTerms,
  item(['护盾电池', '護盾電池', 'Shield Charge|Shield Charges'], [
    '使用后逐渐为护盾充能。要恢复生命值，请使用修补包。',
    '使用後逐漸為護盾充能。要恢復生命值，請使用修補包。',
    'Gradually recharges your shield. Use a Patch Kit to restore health.',
  ], supplies + 'shield_battery', '205AEC66'),
  item(['修补包', '修補包', 'Patch Kit|Patch Kits'], [
    '使用后逐渐恢复外壳的生命值。要为护盾充能，请使用护盾电池。',
    '使用後逐漸恢復軀殼的生命值。要為護盾充能，請使用護盾電池。',
    'Gradually restores your shell’s health. Use a Shield Charge to replenish shields.',
  ], supplies + 'repair_kit', 'F40BFA2D'),
  item(['机械包', '機械包', "Mechanic's Kit|Mechanic’s Kit|Mechanic's Kits|Mechanic’s Kits"], [
    '清除结霜、固化、过热和毒素，并在短时间内将硬件属性提升至上限。',
    '清除結霜、癱瘓、過熱和毒素，並在短時間內將硬體屬性提升至上限。',
    'Clears Frost, Immobilize, Overheat and Toxin and briefly maximizes Hardware.',
  ], supplies + 'mechanical_package'),
  item(['操作系统调试', 'OS 偵錯|作業系統偵錯', 'OS Debug|OS Debugs'], [
    '清除电磁脉冲和骇入，并在短时间内将防火墙属性提升至上限。',
    '清除電磁脈衝和駭入，並在短時間內將防火牆屬性提升至上限。',
    'Clears EMP and Hack and briefly maximizes Firewall.',
  ], supplies + 'operating_system_debugging'),
  item(['自我复活|自我复活包', '自我復活', 'Self-Revive|Self-Revives|Self-Revive Kit'], [
    '倒地后可长按使用，让自己重新站起来。',
    '倒地後可長按使用，讓自己重新站起來。',
    'Hold to revive yourself while downed.',
  ], supplies + 'self_revive'),
  item(['心肺复苏', '有氧促進劑', 'Cardio Kick'], [
    '暂时提升耐热性和敏捷。可连续冲刺或滑行更久，移动更快、跳得更高。',
    '暫時提升耐熱性和敏捷。可連續衝刺或滑行更久，移動更快、跳得更高。',
    'Temporarily boosts Heat Capacity and Agility. Move faster, jump higher and sprint or slide longer before overheating.',
  ], supplies + 'cardiopulmonary_resuscitation', '25D9538B'),
  item(['能量增幅', '能量增幅器', 'Energy Amp'], [
    '加快主要技能和战术技能的充能速度。',
    '加快首要技能和戰術技能的充能速度。',
    'Speeds up the recharge of your Prime and Tactical abilities.',
  ], supplies + 'energy_boost', '09F751F1'),
  item(['万能药工具包', '萬靈藥工具包', 'Panacea Kit'], [
    '完全恢复生命值、充满护盾并清除有害状态效果。',
    '完全恢復生命值、充滿護盾並清除有害狀態效果。',
    'Fully restores health and shields and clears harmful status effects.',
  ], supplies + 'phoniex', '1B62AE2D'),
  item(['弹药箱', '彈藥箱', 'Ammo Crate|Ammo Crates'], [
    '可部署的补给容器，内有少量弹药。',
    '可部署的補給容器，內有少量彈藥。',
    'A deployable container holding a small supply of ammo.',
  ], null, 'A4ECEDA4'),
  item(['破片手雷', '破片手榴彈', 'Frag Grenade|Frag Grenades'], [
    '短引信手雷。爆炸后散射弹片，在小范围内造成大量伤害。',
    '短引信手榴彈。爆炸後散射彈片，在小範圍內造成大量傷害。',
    'A short-fuse grenade that scatters shrapnel for high damage in a small area.',
  ], tools + 'grenade'),
  item(['热量手雷', '熱能手榴彈', 'Heat Grenade|Heat Grenades'], [
    '接触即爆，向外扩散的热浪会使波及的目标过热。',
    '接觸即爆，向外擴散的熱浪會使波及的目標過熱。',
    'Detonates on impact, sending out a heat wave that overheats targets.',
  ]),
  item(['电磁脉冲手雷', '電磁脈衝手榴彈', 'EMP Grenade|EMP Grenades'], [
    '会弹跳的能量手雷，落地后引发持续的电磁爆炸。',
    '會彈跳的能量手榴彈，落地後引發持續的電磁爆炸。',
    'A bouncing grenade that creates a sustained electromagnetic blast.',
  ], null, '7594BBA7'),
  item(['冰霜地雷', '冰霜地雷', 'Frost Mine|Frost Mines'], [
    '部署后可对爆炸范围内的目标造成伤害并施加结霜。',
    '部署後可對爆炸範圍內的目標造成傷害並施加結霜。',
    'A deployable mine that damages targets in its blast and applies Frost.',
  ], tools + 'frost_nade'),
  item(['骇入手雷', '駭入手榴彈', 'Hack Grenade|Hack Grenades'], [
    '爆炸时骇入附近的敌对目标，干扰视野。',
    '爆炸時駭入附近的敵人，干擾視野。',
    'Hacks nearby hostiles on detonation, disrupting their vision.',
  ], tools + 'hack_nade', 'E1C2D684'),

  ammo(['轻型弹药|轻型子弹', '輕型子彈|輕型彈藥', 'Light Rounds'], [
    '多种弹道武器使用的小口径弹药，例如 M77 突击步枪。闪刷按武器使用的弹药种类生效。',
    '多種實彈武器使用的小口徑子彈，例如 M77 突擊步槍。增幅依武器使用的彈藥種類生效。',
    'Small-caliber ammunition used by ballistic weapons such as the M77 Assault Rifle. Ammo-specific boosts apply to weapons using these rounds.',
  ]),
  ammo(['重型弹药|重型子弹', '重型子彈|重型彈藥', 'Heavy Rounds'], [
    '高级弹道武器使用的大口径子弹，可眩晕 UESC 敌对目标。',
    '高階實彈武器使用的大口徑子彈，可擊暈 UESC 敵人。',
    'Large-caliber ammunition for advanced ballistic weapons. Can stun UESC hostiles.',
  ]),
  ammo(['MIPS弹药|MIPS子弹|MIPS 弹药|MIPS 子弹', 'MIPS子彈|MIPS 子彈', 'MIPS Rounds'], [
    '高伤害弹道武器使用的专用弹药，阻击敌对疾行者的能力更强。可用于部分霰弹枪、狙击步枪和电磁炮。',
    '高傷害實彈武器使用的專用子彈，能更有效阻擊敵人。適用於部分霰彈槍、狙擊槍和電磁槍。',
    'Specialized high-damage rounds with extra stopping power against Runners. Used by select shotguns, sniper rifles and railguns.',
  ]),
  ammo(['伏特电池', '電流輕電池', 'Volt Battery|Volt Batteries'], [
    '为伏特武器供能的小型电池。冲刺时缓慢恢复电量，重新填装会清空剩余电量。',
    '為電流武器供能的小型電池。衝刺時緩慢恢復電量，重新裝填會清空剩餘電量。',
    'A small power source for Volt weapons. Sprinting slowly replenishes it. Reloading discards the remaining charge.',
  ]),
  ammo(['伏特电芯', '電流電池', 'Volt Cell|Volt Cells'], [
    '高级伏特武器使用的大容量电芯。命中会让目标积累热量，重新填装会清空剩余电量。',
    '高階電流武器使用的大容量電池。命中會讓目標累積熱量，重新裝填會清空剩餘電量。',
    'High-capacity power source for advanced Volt weapons. Hits build up heat on the target. Reloading discards the remaining charge.',
  ]),

  term('mch', ['机械状态效果|机械状态|机械', 'MCH狀態效果|機械狀態效果|MCH', 'MCH status effects|MCH status effect|Mechanical status effects|Mechanical status effect|MCH'], [
    '影响外壳硬件的负面状态，包括结霜、固化、过热和毒素。机械包可以清除这些效果，硬件属性可缩短持续时间。',
    '影響軀殼硬體的負面狀態，包括結霜、癱瘓、過熱和毒素。機械包可清除這些效果，硬體屬性可縮短持續時間。',
    'Frost, Immobilize, Overheat and Toxin affect your shell’s hardware. Higher Hardware shortens their duration. Use a Mechanic’s Kit to clear them.',
  ], mechanical),
  term('os', ['操作系统状态效果|操作系统状态', 'OS狀態效果|作業系統狀態效果', 'OS status effects|OS status effect|Operating System status effects'], [
    '影响外壳电子系统的负面状态，包括电磁脉冲和骇入。操作系统调试可清除这两种效果，防火墙可缩短持续时间。',
    '影響軀殼電子系統的負面狀態，包括電磁脈衝和駭入。OS 偵錯可清除這兩種效果，防火牆可縮短持續時間。',
    'EMP and Hack disrupt your shell’s electronics. Higher Firewall reduces their duration. Use an OS Debug to clear them.',
  ], system),
  term('os', ['电磁脉冲|EMP', '電磁脈衝|EMP', 'EMP'], [
    '干扰外壳的抬头显示界面，使疾行者暂时无法使用技能。可用操作系统调试清除。',
    '干擾軀殼的抬頭顯示介面，使疾行者暫時無法使用技能。可用 OS 偵錯清除。',
    'Scrambles the HUD and temporarily blocks ability use. Clear it with an OS Debug.',
  ], system),
  term('os', ['骇入', '駭入', 'Hack|Hacked|Hacks|Hacking'], [
    '干扰外壳的视觉系统，遮挡部分周边视野。可用操作系统调试清除。',
    '干擾軀殼的視覺系統，遮擋部分周邊視野。可用 OS 偵錯清除。',
    'Interferes with the shell’s optics, obscuring parts of your peripheral vision. An OS Debug clears it.',
  ], system),
  term('mch', ['固化', '癱瘓', 'Immobilize|Immobilized|Immobilizing'], [
    '移动减慢，无法冲刺或攀越障碍，跳跃高度降低。可用机械包清除。',
    '移動減慢，無法衝刺或攀越障礙，跳躍高度降低。可用機械包清除。',
    'Slows movement, lowers jump height and blocks sprinting and mantling. Clear it with a Mechanic’s Kit.',
  ], mechanical),
  term('mch', ['过热', '過熱', 'Overheat|Overheated|Overheating|Overheats'], [
    '受到过热攻击时，热量升至上限并持续受到伤害。机械包可清除此状态。冲刺和滑行也会积累热量。',
    '受到過熱攻擊時，熱量升至上限並持續受到傷害。機械包可清除此狀態。衝刺和滑行也會累積熱量。',
    'An Overheat attack fills the heat meter and causes damage over time. A Mechanic’s Kit clears it. Sprinting and sliding also build heat.',
  ], mechanical),
  term('mch', ['结霜', '結霜', 'Frost|Frosted'], [
    '移动、准备武器、开镜瞄准和填装都会变慢。可用机械包清除。',
    '移動、準備武器、開鏡瞄準和裝填都會變慢。可用機械包清除。',
    'Slows movement, weapon readying, aiming down sights and reloading. A Mechanic’s Kit clears it.',
  ], mechanical),
  term('mch', ['毒素|中毒', '毒素|中毒', 'Toxin|Toxins|Poisoned'], [
    '绕过护盾直接伤害生命值，即使护盾完好也会受到伤害。可用机械包清除。',
    '穿透護盾直接傷害生命值，即使護盾完好也會受到傷害。可用機械包清除。',
    'Damages health through shields, even at full shield charge. Clear it with a Mechanic’s Kit.',
  ], mechanical),
  term('effect', ['状态效果', '狀態效果', 'Status effect|Status effects'], [
    '负面状态分为机械和操作系统两类，可分别用机械包或操作系统调试清除。',
    '負面狀態分為 MCH 和 OS 兩類，可分別用機械包或 OS 偵錯清除。',
    'Negative effects fall into two groups. A Mechanic’s Kit clears MCH effects and an OS Debug clears OS effects.',
  ], [statusGuide]),

  weapon(['手枪', '手槍', 'Pistols|Pistol'], ['单手短枪，适合近距离交火或切换副武器补枪。', '單手短槍，適合近距離交火或切換副武器補槍。', 'Compact sidearms for close encounters and quick follow-up shots.'], ['手枪', 'Pistols']),
  weapon(['冲锋枪', '衝鋒槍', 'SMGs|SMG|Submachine guns|Submachine gun'], ['射速较快，适合在近距离持续射击。', '射速較快，適合在近距離持續射擊。', 'Fast-firing weapons suited to sustained fire at close range.'], ['冲锋枪', 'Submachine Guns']),
  weapon(['突击步枪', '突擊步槍', 'Assault rifles|Assault rifle'], ['兼顾射程和连续火力，适合中距离交火。', '兼顧射程和連續火力，適合中距離交火。', 'Rifles balancing reach and sustained fire for mid-range combat.'], ['突击步枪', 'Assault Rifles']),
  weapon(['轻机枪|机枪', '輕機槍', 'LMGs|LMG|Machine guns|Machine gun|Light machine guns|Light machine gun'], ['弹匣容量较大，适合持续射击和压制。', '彈匣容量較大，適合持續射擊和壓制。', 'Large magazines allow sustained suppressive fire.'], ['机枪', 'Machine Guns']),
  weapon(['精密步枪', '精確步槍', 'Precision rifles|Precision rifle'], ['适合在中远距离瞄准弱点，连续进行精准射击。', '適合在中遠距離瞄準弱點，連續進行精確射擊。', 'Rifles for repeated, accurate shots at weak points from medium to long range.'], ['精密步枪', 'Precision Rifles']),
  weapon(['狙击步枪', '狙擊槍', 'Sniper rifles|Sniper rifle'], ['适合远距离开镜射击，单发伤害较高。', '適合遠距離開鏡射擊，單發傷害較高。', 'Long-range rifles that deliver high damage per shot.'], ['狙击步枪', 'Sniper Rifles']),
  weapon(['电磁炮', '電磁槍', 'Railguns|Railgun'], ['可在开火前充能的武器。留意充能时间和过充效果。', '可在開火前充能的武器。留意充能時間和超充效果。', 'Weapons that charge before firing. Watch the charge time and overcharge effects.'], ['电磁炮', 'Railguns']),
  weapon(['霰弹枪', '霰彈槍', 'Shotguns|Shotgun'], ['适合近距离爆发射击。距离越近，通常能让更多弹丸命中。', '適合近距離爆發射擊。距離越近，通常能讓更多彈丸命中。', 'High burst damage at close range, where more pellets can hit the target.'], ['霰弹枪', 'Shotguns']),

  term('weapon', ['弹道武器|实弹武器', '實彈武器', 'Ballistic weapons|Ballistic weapon'], [
    '发射实体弹丸的武器。可通过轻型、重型或 MIPS 弹药识别。',
    '發射實體彈丸的武器。可透過輕型、重型或 MIPS 子彈辨識。',
    'Weapons that fire physical projectiles. Look for Light, Heavy or MIPS Rounds.',
  ]),
  term('weapon', ['伏特武器', '電流武器|伏特武器', 'Volt weapons|Volt weapon'], [
    '由伏特电池或伏特电芯供能的武器。更换电池或电芯时会丢弃剩余电量。',
    '使用電流輕電池或電流電池的武器。更換電池會捨棄剩餘電量。',
    'Powered by Volt Batteries or Volt Cells. Reloading discards any unused charge.',
  ]),
  term('effect', ['爆炸装备', '爆炸裝備', 'Explosive equipment'], [
    '通过爆炸影响一定范围的装备，例如破片手雷。要求投掷时，需使用可投掷的爆炸装备。',
    '透過爆炸影響一定範圍的裝備，例如破片手榴彈。若要求投擲，需使用可投擲的爆炸裝備。',
    'Gear that affects an area with a blast, such as a Frag Grenade. Some boosts specifically require thrown explosives.',
  ], [entry(tools + 'grenade', ['破片手雷', '破片手榴彈', 'Frag Grenade'])]),
  term('effect', ['增益效果|增益消耗品', '增益效果|增益消耗品', 'Buff effect|Buff consumable|Buffs|Buff'], [
    '暂时强化外壳的正面效果。例如心肺复苏提升耐热性和敏捷，能量增幅加快技能充能。',
    '暫時強化軀殼的正面效果。例如有氧促進劑提升耐熱性和敏捷，能量增幅器加快技能充能。',
    'A temporary benefit. Cardio Kick improves mobility and heat capacity, while Energy Amp speeds up ability recharge.',
  ], [entry(supplies + 'energy_boost', ['能量增幅', '能量增幅器', 'Energy Amp'])]),
  term('effect', ['飞镖追踪装置', '箭形追蹤彈', 'Flechette seekers|Flechette seeker'], [
    '追踪敌对目标的飞镖。部分武器特性还会在你造成伤害时提供治疗。',
    '追蹤敵人的箭形彈。部分武器特性還會在你造成傷害時提供治療。',
    'Darts that home in on hostiles. Some weapon traits also grant healing when you deal damage.',
  ]),
  term('stat', ['伤害抗性', '傷害抗性', 'Damage resistance'], [
    '降低受到的伤害。若效果注明了伤害来源或触发条件，只在相应条件下生效。',
    '降低受到的傷害。若效果註明傷害來源或觸發條件，只在相應條件下生效。',
    'Reduces incoming damage. Check the effect for restrictions on damage sources and activation conditions.',
  ]),
  term('effect', ['主要技能', '首要技能', 'Prime ability|Prime abilities|Prime energy'], [
    '外壳的标志性主动技能，例如救援的重启+。主要技能能量充满后即可发动。',
    '軀殼的招牌主動技能，例如檢傷的重啟+。首要技能能量充滿後即可發動。',
    'A shell’s signature ability, such as Triage’s Reboot+. Activate it when the Prime meter is full.',
  ], [entry('runner/triage/welcome_center/mainly_triage', ['重启+', '重啟+', 'Reboot+'])]),
  term('effect', ['战术技能', '戰術技能', 'Tactical ability|Tactical abilities'], [
    '外壳可主动使用的技能，例如侦察的追踪无人机。战术技能和主要技能分别充能。',
    '軀殼可主動使用的技能，例如偵察的追蹤無人機。戰術技能和首要技能分別充能。',
    'An active ability, such as Recon’s Tracker Drone. It recharges separately from your Prime ability.',
  ], [entry('runner/recon/welcome_center/tatical_recon', ['追踪无人机', '追蹤無人機', 'Tracker Drone'])]),

  ability(['隐身|隐形', '隱形', 'Invisibility|Invisible'], [
    '外壳进入伪装，使敌人更难看清你。刺客的主动迷彩在攻击、受伤或使用技能和消耗品时会短暂中断。',
    '軀殼進入偽裝，使敵人更難看清你。刺客的主動迷彩在攻擊、受傷或使用技能和消耗品時會短暫中斷。',
    'Camouflage makes you harder to see. Assassin’s Active Camo briefly breaks on attacking, taking damage or using abilities or consumables.',
  ], 'assassin', 'tatical_assassin'),
  ability(['烟雾地带', '煙霧場', 'Smoke fields|Smoke field'], [
    '刺客制造的烟雾掩护。进入烟雾会启动刺客的迷彩系统，离开后隐身仍会短暂持续。',
    '刺客製造的煙霧掩護。進入煙霧會啟動刺客的迷彩系統，離開後隱形仍會短暫持續。',
    'Smoke cover that activates Assassin’s camouflage. Concealment lingers briefly after leaving the smoke.',
  ], 'assassin', 'mainly_assassin'),
  ability(['防御系统', '守衛者系統', 'Defender System'], [
    '哨兵部署的自动防御平台。拦截来袭爆炸物，并提高附近队员的武器稳定性和填装速度。',
    '哨衛部署的自動防禦平台。攔截來襲爆炸物，並提高附近隊友的武器穩定性和裝填速度。',
    'Sentinel deploys a platform that intercepts explosives and improves weapon stability and reload speed for nearby allies.',
  ], 'sentinel', 'mainly_sentinel'),
  { ...ability(['增幅', '增幅', 'Amplified|Amplify'], [
    '暴徒的主要技能。提高移动速度与武器灵活度，减少移动能力产生的热量。',
    '破壞者的首要技能。提高移動速度和武器靈活度，減少移動能力產生的熱量。',
    'Vandal’s Prime ability boosts movement speed and weapon handling while reducing heat from movement abilities.',
  ], 'vandal', 'mainly_vandal'), accept: (text, index, word) => word !== '增幅' || !text.slice(index + 2).startsWith('主要技能') },
  ability(['破坏炮', '破壞彈加農砲', 'Disrupt Cannon'], [
    '暴徒的战术技能。发射能量弹造成伤害并击退目标，长按过充可扩大爆炸范围并提升伤害。',
    '破壞者的戰術技能。發射能量彈造成傷害並擊退目標，長按超充可擴大爆炸範圍並提升傷害。',
    'Vandal fires an energy blast that knocks targets back. Hold to overcharge for more damage and a wider blast.',
  ], 'vandal', 'tatical_vandal'),
  ability(['搜索摧毁', '搜索摧毀', 'Search and Destroy|Search & Destroy'], [
    '毁灭者启动肩载导弹舱。持续对目标造成伤害即可发射追踪导弹，命中时造成伤害并施加固化。',
    '毀滅者啟動肩載飛彈艙。持續對目標造成傷害即可發射追蹤飛彈，命中時造成傷害並使其癱瘓。',
    'Destroyer activates shoulder launchers. Sustained damage triggers homing missiles that damage and immobilize targets.',
  ], 'destroyer', 'mainly_destroyer'),
  ability(['战术冲刺', '戰術衝刺', 'Tactical sprint|Tactical sprinting'], [
    '毁灭者双击冲刺可进一步提速，同时产生额外热量。',
    '毀滅者連按兩下衝刺可進一步提速，同時產生額外熱量。',
    'Double-tap sprint as Destroyer to move faster at the cost of extra heat.',
  ], 'destroyer'),
  ability(['追踪无人机', '追蹤無人機', 'Tracker Drone'], [
    '侦察部署的微型机器人。它会追踪附近的敌人并自爆，使爆炸范围内的目标过热。',
    '偵察部署的微型機器人。它會追蹤附近的敵人並自爆，使範圍內的目標過熱。',
    'Recon deploys a small robot that pursues nearby hostiles and detonates, overheating targets in the blast.',
  ], 'recon', 'tatical_recon'),
  ability(['回声脉冲', '回波脈衝', 'Echo Pulse'], [
    '侦察向瞄准方向释放声呐脉冲，显示敌人位置。被标记的非疾行者目标还会眩晕并短暂失去技能。',
    '偵察向瞄準方向釋放聲納脈衝，顯示敵人位置。被標記的非疾行者目標還會暈眩並短暫失去技能。',
    'Recon sends sonar pulses forward to reveal enemies. Pinged non-Runners are stunned and briefly lose ability use.',
  ], 'recon', 'mainly_recon'),
  ability(['X射线面甲|X 射线面甲', 'X光護目鏡', 'X-Ray Visor'], [
    '盗贼的面甲按物品价值高亮敌人和容器。持续瞄准敌人可以骇入其视觉系统。',
    '盜賊的護目鏡依物品價值標示敵人和容器。持續瞄準敵人可以駭入其視覺系統。',
    'Thief highlights targets and containers by loot value. Keep aiming at an enemy to hack their vision.',
  ], 'thief'),
  ability(['窃贼无人机', '扒手無人機', 'Pickpocket Drone'], [
    '盗贼遥控的飞行无人机。可钩出目标身上价值最高的物品、收集战利品和开门。',
    '盜賊遙控的飛行無人機。可勾出目標身上價值最高的物品、收集戰利品和開門。',
    'Thief pilots a drone that can hook a target’s most valuable item, collect loot and open doors.',
  ], 'thief', 'mainly_thief'),
  ability(['电池过充', '電池超充', 'Battery Overcharge'], [
    '救援将冷却系统的能量转给武器，提升性能并产生额外热量。期间用伏特武器击破护盾可施加电磁脉冲。',
    '檢傷將冷卻系統的能量轉給武器，提升性能並產生額外熱量。期間用電流武器擊破護盾可施加電磁脈衝。',
    'Triage diverts cooling power to weapons, increasing performance and heat. Breaking shields with Volt weapons also applies EMP.',
  ], 'triage'),
  ability(['重启+', '重啟+', 'Reboot+'], [
    '救援的主要技能。锁定目标并发射除颤设备，可复活倒地的队员或向敌人施加电磁脉冲。',
    '檢傷的首要技能。鎖定目標並發射去顫裝置，可復活倒地的隊友或向敵人施加電磁脈衝。',
    'Triage locks on and launches a defibrillator to revive a downed teammate or apply EMP to a hostile.',
  ], 'triage', 'mainly_triage'),
  ability(['垂直发射', '垂直發射', 'Vertical Launch'], [
    '毕肖用推进器腾空并产生额外热量。在空中时，武器稳定性、瞄准辅助和精准度提升。',
    '主教用推進器騰空並產生額外熱量。在空中時，武器穩定性、瞄準輔助和準確度提升。',
    'Bishop launches upward, generating heat. Stability, aim assist and accuracy improve while airborne.',
  ], 'bishop'),
  ability(['天顶之刃', '天頂之刃', 'Zenith Blade'], [
    '毕肖将右臂变成刀刃，向前冲刺并横扫多个目标。长按充能可增加攻击距离和伤害。',
    '主教將右臂變成刀刃，向前衝刺並橫掃多個目標。長按充能可增加攻擊距離和傷害。',
    'Bishop transforms the right arm into a blade and dashes forward to sweep multiple targets. Hold to charge for greater reach and damage.',
  ], 'bishop', 'mainly_bishop'),

  term('enemy', ['UESC新兵|基础UESC单位', 'UESC新兵|基礎UESC單位', 'UESC Recruit|UESC Recruits|Basic UESC units'], [
    '新兵是负责巡逻、防卫和轻型作战的基础型 UESC 机器人士兵。',
    '新兵是負責巡邏、防衛和輕型作戰的基礎型 UESC 機器人士兵。',
    'Recruits are basic UESC robots assigned to patrols, security and light combat.',
  ], [entry('world/threats/UESC/uesc_noobs')]),
  term('enemy', ['精英UESC单位', '精銳UESC單位', 'Elite UESC units'], [
    '比基础单位更强的 UESC 敌人。闪刷将精英抗性与指挥官、看守者的伤害抗性分开计算。',
    '比基礎單位更強的 UESC 敵人。增幅將精銳抗性與指揮官、守衛的傷害抗性分開計算。',
    'A stronger UESC enemy tier. Flash Boosts distinguish resistance to elites from resistance to Commanders and Wardens.',
  ]),
  term('enemy', ['UESC指挥官|UESC 指挥官', 'UESC指揮官', 'UESC Commander|UESC Commanders'], [
    'UESC 部队的指挥单位，有突击、掷雷手、侦察兵等不同型号。',
    'UESC 部隊的指揮單位，有突擊、榴彈兵、偵察兵等不同型號。',
    'Command units with different combat roles, including Assault, Grenadier and Scout variants.',
  ], [entry('world/threats/UESC/uesc_assult_troops_cmd', ['突击指挥官', '突擊指揮官', 'Assault Commander'])]),
  term('enemy', ['看守者|UESC看守者', '守衛|UESC守衛', 'Warden|Wardens|UESC Wardens'], [
    '各区域的强力 UESC 敌人，型号随区域而异。例如前哨有剧毒看守者。',
    '各區域的強力 UESC 敵人，型號隨區域而異。例如前哨有劇毒守衛。',
    'Powerful UESC enemies with zone-specific variants, such as the Tox Warden at Outpost.',
  ], [entry('world/activity/activity_UESC/poison_warden', ['剧毒看守者', '劇毒守衛', 'Tox Warden'])]),
  term('enemy', ['UESC突击部队', 'UESC突擊兵', 'UESC Assault troops|UESC Assault Trooper'], [
    '拥有厚重装甲和内置护盾的突击单位，擅长持续开火并向前推进。',
    '擁有厚重裝甲和內建護盾的突擊單位，擅長持續開火並向前推進。',
    'Heavily armored units that use built-in shields to advance under sustained fire.',
  ], [entry('world/threats/UESC/uesc_assult_troops')]),
  term('enemy', ['UESC掷雷手', 'UESC榴彈兵', 'UESC Grenadier|UESC Grenadiers'], [
    '利用范围爆炸逼迫目标离开掩体的重型单位。',
    '利用範圍爆炸迫使目標離開掩體的重型單位。',
    'Heavy units that use area attacks to force targets out of cover.',
  ], [entry('world/threats/UESC/uesc_grenadier')]),
  term('enemy', ['UESC侦察兵', 'UESC偵察兵', 'UESC Scout|UESC Scouts'], [
    '擅长从远距离侦测和追踪目标的轻型单位。',
    '擅長從遠距離偵測和追蹤目標的輕型單位。',
    'Lightly armored units that detect and track targets at long range.',
  ], [entry('world/threats/UESC/uesc_recon')]),
  term('enemy', ['UESC幽灵', 'UESC密探', 'UESC Ghost|UESC Ghosts'], [
    '使用主动迷彩隐蔽接近的作战单位，发动攻击前很难被发现。',
    '使用主動迷彩隱蔽接近的作戰單位，發動攻擊前很難被發現。',
    'Stealth units that use active camouflage to approach undetected before attacking.',
  ], [entry('world/threats/UESC/uesc_ghost')]),

  term('effect', ['近战命中|徒手近战|近战消灭', '近戰命中|空手近戰|近戰擊殺', 'Melee hit|Melee hits|Unarmed melee|Melee eliminations'], [
    '近距离挥击敌人。要求命中时，击中即可触发。要求消灭时，需用近战完成最后一击。徒手条件限定空手攻击。',
    '近距離揮擊敵人。要求命中時，擊中即可觸發。要求擊殺時，需用近戰完成最後一擊。空手條件限定徒手攻擊。',
    'A hit requires contact. An elimination requires the finishing blow. Unarmed melee specifically requires empty hands.',
  ]),
  term('effect', ['非精准伤害', '非精確傷害', 'Non-precision damage'], [
    '未命中弱点、不获得精准伤害倍率的伤害。',
    '未命中弱點、不獲得精確傷害倍率的傷害。',
    'Damage dealt without the multiplier for hitting a weak point.',
  ]),
  term('effect', ['精准消灭', '精確擊殺', 'Precision elimination|Precision eliminations|Precision kill|Precision kills'], [
    '最后一击需命中敌人的弱点并造成精准伤害。',
    '最後一擊需命中敵人的弱點並造成精確傷害。',
    'Land the finishing shot on a weak point for precision damage.',
  ]),
];
