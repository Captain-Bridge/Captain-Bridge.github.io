import { effects } from './effect-data.mjs';

// Numerals in points are stat modifiers. Only explicitly fractional fields use %.
const labels = {
  title: ['效果参数', '效果參數', 'Effect values'],
  near: ['近距离判定', '近距離判定', 'Close range'],
  radius: ['作用半径', '作用半徑', 'Radius'],
  damage: ['伤害加成', '傷害加成', 'Damage bonus'],
  multiplier: ['伤害倍率', '傷害倍率', 'Damage multiplier'],
  maxDamage: ['伤害加成上限', '傷害加成上限', 'Max damage bonus'],
  resist: ['UESC 对应伤害减免', 'UESC 對應傷害減免', 'Matching UESC damage reduction'],
  dropRate: ['配置掉落几率', '設定掉落機率', 'Configured drop chance'],
  hackInput: ['骇入时间参数', '駭入時間參數', 'Hack time parameter'],
  doubleChance: ['效果翻倍几率', '效果翻倍機率', 'Double effect chance'],
  newRoll: ['获得增益的单次判定', '獲得增益的單次判定', 'Chance per new buff roll'],
  extendRoll: ['延长增益的单次判定', '延長增益的單次判定', 'Chance per extension roll'],
  duration: ['持续时间', '持續時間', 'Duration'],
  invisible: ['隐身时间', '隱身時間', 'Invisibility'],
  extend: ['每次延长', '每次延長', 'Time added'],
  cap: ['时长上限', '時長上限', 'Duration cap'],
  window: ['触发窗口', '觸發窗口', 'Trigger window'],
  timer: ['触发计时', '觸發計時', 'Trigger timer'],
  aimCheck: ['瞄准判定计时', '瞄準判定計時', 'Aim check timer'],
  sprintCheck: ['冲刺判定计时', '衝刺判定計時', 'Sprint check timer'],
  refill: ['弹匣填装比例', '彈匣填裝比例', 'Magazine refill'],
  prime: ['主要技能能量', '主要技能能量', 'Prime energy'],
  tactical: ['战术技能能量', '戰術技能能量', 'Tactical energy'],
  smallTactical: ['小型效果战术能量', '小型效果戰術能量', 'Small variant tactical energy'],
  finishTactical: ['终结技 · 战术能量', '終結技 · 戰術能量', 'Finisher · Tactical energy'],
  finishPrime: ['终结技 · 主要能量', '終結技 · 主要能量', 'Finisher · Prime energy'],
  hotTactical: ['消灭过热目标 · 战术能量', '消滅過熱目標 · 戰術能量', 'Overheated kill · Tactical energy'],
  hotPrime: ['消灭过热目标 · 主要能量', '消滅過熱目標 · 主要能量', 'Overheated kill · Prime energy'],
  visor: ['面甲能量返还参数', '面甲能量返還參數', 'Visor energy return parameter'],
  agility: ['敏捷', '敏捷', 'Agility'],
  heat: ['耐热性', '耐熱性', 'Heat capacity'],
  melee: ['近战伤害', '近戰傷害', 'Melee damage'],
  repair: ['自我修复速度', '自我修復速度', 'Self-repair speed'],
  weapon: ['对应武器属性', '對應武器屬性', 'Affected weapon stats'],
  ready: ['武器准备速度', '武器準備速度', 'Weapon ready speed'],
  reload: ['武器填装速度', '武器填裝速度', 'Reload speed'],
  loot: ['掠夺速度', '掠奪速度', 'Loot speed'],
  accuracy: ['精准度与稳定性', '精準度與穩定性', 'Accuracy and stability'],
  handling: ['武器操控性', '武器操控性', 'Weapon handling'],
  stackHandling: ['每层填装与操控', '每層填裝與操控', 'Reload and handling per stack'],
  stackHeat: ['每层耐热性', '每層耐熱性', 'Heat capacity per stack'],
  stackAgility: ['每层敏捷', '每層敏捷', 'Agility per stack'],
  hardware: ['修补包 · 硬件', '修補包 · 硬體', 'Patch Kit · Hardware'],
  firewall: ['护盾电池 · 防火墙', '護盾電池 · 防火牆', 'Shield Charge · Firewall'],
  stackMelee: ['每层近战伤害', '每層近戰傷害', 'Melee damage per stack'],
  stackDefence: ['每层硬件与防火墙', '每層硬體與防火牆', 'Hardware and firewall per stack'],
  stackReload: ['每层填装速度', '每層填裝速度', 'Reload per stack'],
  stackWeapon: ['每层武器属性', '每層武器屬性', 'Weapon stats per stack'],
  mismatch: ['游戏说明与效果配置不同。品质数值保留游戏原文，实战数值待验证。', '遊戲說明與效果設定不同。品質數值保留遊戲原文，實戰數值待驗證。', 'The game tooltip and effect configuration differ. Tier values follow the tooltip. Live values are unverified.'],
  timing: ['计时取自触发条件，实际冷却时间待验证。', '計時取自觸發條件，實際冷卻時間待驗證。', 'Trigger timing only. Actual cooldown is unverified.'],
};

const seconds = new Set(['duration', 'window', 'timer', 'aimCheck', 'sprintCheck', 'invisible', 'extend', 'cap', 'hackInput']);
const percent = new Set(['damage', 'maxDamage', 'resist', 'dropRate', 'doubleChance', 'refill', 'prime', 'tactical',
  'smallTactical', 'newRoll', 'extendRoll', 'finishTactical', 'finishPrime', 'hotTactical', 'hotPrime', 'visor']);

export function effectValues(id, lang, tier) {
  const data = Object.hasOwn(effects, id) && effects[id];
  if (!data) return '';
  const column = lang === 'en' ? 2 : lang === 'tw' ? 1 : 0;
  const text = key => labels[key][column];
  function format(key, raw) {
    const value = Array.isArray(raw) ? (tier == null ? raw.join(' / ') : raw[tier]) : raw;
    if (seconds.has(key)) return value + (column === 2 ? ' s' : ' 秒');
    if (percent.has(key)) return value + '%';
    if (key === 'multiplier') return '×' + value;
    if (key === 'radius' || key === 'near') return (key === 'near' ? '0–' : '') + value + [' 米', ' 公尺', ' m'][column];
    return '+' + value + [' 点', ' 點', ' pts'][column];
  }
  const note = data.hackInput || data.dropRate ? 'mismatch' : data.timer || data.aimCheck || data.sprintCheck ? 'timing' : '';
  return `<div class="effect-values">
    <strong>${text('title')}</strong>
    <dl>${Object.entries(data).map(([key, value]) =>
      `<div><dt>${text(key)}</dt><dd>${format(key, value)}</dd></div>`).join('')}</dl>
    ${note ? `<small class="${note}">${text(note)}</small>` : ''}
  </div>`;
}
