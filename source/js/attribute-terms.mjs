// Game build 27320986, perk attributes 80A84139 and inspect panel 80A84137.
const panel = [
  ["火力", "Firepower", "显示每发射击的伤害量。", "Indicates the amount of damage per shot."],
  ["腰射散布", "Hipfire Spread", "显示腰射时的弹道散布范围。", "Indicates the cone of fire when shooting from the hip."],
  ["蹲伏散布加成", "Crouch Spread Bonus", "蹲伏时射击可减少弹道散布。", "Firing while crouched decreases spread."],
  ["移动失准", "Moving Inaccuracy", "显示移动时散布的增加幅度。", "Indicates how much spread will increase while moving."],
  ["装备速度", "Equip Speed", "显示装备武器所需的时间。", "Indicates how long it takes to equip the weapon."],
  ["重量", "Weight", "显示装备该武器后降低的速度。", "Indicates how much equipping this weapon slows you down."],
  ["后坐力", "Recoil", "显示武器在射击时的垂直偏移幅度。", "Indicates how far the weapon kicks vertically while firing."],
  ["填装速度", "Reload Speed", "显示填装所需的时间。", "Indicates how long it takes to reload."],
  ["武器弹药储备", "Weapon Reserves", "显示武器本身可携带且不占用背包空间的弹药数量。", "Indicates the amount of ammo a weapon can carry without taking up space in your Backpack."],
  ["单发射弹数", "Shots per Fire", "显示每次扣动扳机发射的子弹数。", "Indicates the number of projectiles fired per trigger pull."],
  ["爆炸范围", "Blast Radius", "显示爆炸的规模。", "Indicates size of detonation."],
  ["制造质量", "Build Quality", "显示武器的整体性能。", "Indicates the weapon's overall performance abilities."],
  ["伏特消耗", "Volt Drain", "显示每发射击的伏特消耗。", "Indicates volt drain per shot."],
  ["散布角度", "Spread Angle", "显示霰弹枪的弹道散布范围。", "Indicates the cone of fire for shotguns."],
];

const mod = [
  ["伤害", "Damage", "显示武器的基础伤害。", "Indicates base damage for the weapon."],
  ["精准伤害", "Precision", "精准伤害倍数。", "Precision damage multiplier."],
  ["射速", "Rate of Fire", "显示武器每分钟发射的子弹数。", "Indicates the rounds per minute the weapon will fire."],
  ["瞄准散布", "ADS Spread", "显示瞄准时射击的弹道散布范围。", "Indicates the cone of fire while aiming down sights."],
  ["瞄准速度", "ADS Speed", "显示瞄准所需的时间。", "Indicates how long it takes to aim down sights."],
  ["瞄准辅助", "Aim Assist", "针对精准度调节射击角度。", "Accuracy-regulation cone angle."],
  ["射程", "Range", "显示武器的有效射程。", "Indicates the effective range of the weapon."],
  ["弹匣", "Magazine", "显示一次填装后可射击的子弹数量。", "Indicates the number of bullets you can fire before needing to reload."],
  ["缩放", "Zoom", "显示瞄准缩放系数。", "Indicates the ADS zoom factor."],
  ["稳定性", "Stability", "显示武器开火时的冲击力。", "Indicates how much the weapon kicks when you fire it."],
  ["精准度", "Accuracy", "显示武器弹药精准度与目标锁定能力。", "Indicates weapon bullet accuracy and target acquisition."],
  ["填装", "Reload", "显示武器的填装时间。", "Indicates the weapon's reload time."],
  ["重量减少", "Weight Reduction", "减少因装备武器造成移动速度降低。", "Reduces the movement speed penalty of a weapon."],
  ["操控性", "Handling", "显示武器装备/收起的速度以及瞄准时间。", "Indicates speed that the weapon is equipped/stowed, plus ADS time."],
  ["后坐力控制", "Recoil Direction", "显示武器后坐力的垂直偏移幅度。", "Indicates the verticality of a weapon's recoil."],
  ["充能时间", "Charge Time", "显示武器充能所需的时间。", "Indicates how long it takes to charge the weapon."],
  ["枪口初速", "Muzzle Velocity", "显示子弹从武器的枪口射出时的速度。", "Indicates the speed of projectile exiting the muzzle of the weapon."],
  ["蹲伏精准度", "Crouch Accuracy", "显示蹲伏时提升的精准度。", "Indicates how much accuracy is increased while crouched."],
  ["移动精准度", "Moving Accuracy", "显示移动时降低的精准度。", "Indicates how much accuracy is reduced while moving."],
];

const implant = [
  ["耐热性", "Heat Capacity", "增加你在过热前可进行的移动动作（冲刺或滑行）。", "Increases the number of movement actions (sprinting, sliding) you can perform before overheating."],
  ["敏捷", "Agility", "提高你的移动速度和跳跃高度。", "Increases your movement speed and jump height."],
  ["战术技能恢复", "Tactical Recovery", "缩短战术和特性技能的冷却时间。", "Reduces the cooldown of your tactical and trait abilities."],
  ["主要技能恢复", "Prime Recovery", "缩短主要技能的冷却时间。", "Reduces the cooldown of your prime ability."],
  ["防火墙", "Firewall", "减少会削弱疾行者电子系统（电磁脉冲、骇入）的状态效果的持续时间。", "Reduces the duration of status effects that degrade your Runner's electronic systems (EMP, Hack)."],
  ["硬件", "Hardware", "减少会削弱你的疾行者的物理架构（固化、过热、毒素、结霜）的状态效果的持续时间。", "Reduces the duration of status effects that debilitate your Runner's physical chassis (Immobilize, Overheat, Toxin, Frost)."],
  ["坠落抗性", "Fall Resistance", "减少坠落后受到的伤害。", "Reduces the amount of damage you take after falling."],
  ["标记持续时间", "Ping Duration", "延长你对敌方目标标记的持续时间。", "Increases how long your pings persist on hostile targets."],
  ["掠夺速度", "Loot Speed", "提升掠夺容器时物品显示的速度。", "Increases how quickly items are revealed when looting containers."],
  ["自我修复速度", "Self-Repair Speed", "提升消耗品恢复生命值或护盾的速度。", "Increases how quickly your consumables restore missing health or shields."],
  ["复活速度", "Revive Speed", "提升你自我复活或复活倒地队员的速度。", "Increases how quickly you can self-revive or revive downed crew members."],
  ["终结虹吸", "Finisher Siphon", "对倒地的疾行者使用终结技后，你的护盾充能能量提升。", "Increases the amount your shields recharge after you perform a finisher on a downed Runner."],
  ["近战伤害", "Melee Damage", "提升近战或匕首攻击造成的伤害。", "Increases the damage of your melee and knife attacks."],
];

// Flash Boosts also offer a Traditional Chinese view. The equipment viewer
// itself has Simplified Chinese and English versions.
const traditional = {
  '填装速度': ['裝填速度', '完成一次裝填所需的時間。'],
  '操控性': ['操控性', '影響裝備、收起武器與開鏡瞄準所需的時間。'],
  '稳定性': ['穩定性', '武器射擊時的震動幅度。'],
  '精准度': ['準確度', '武器射擊的準確程度與鎖定目標的能力。'],
  '精准伤害': ['精確傷害', '命中弱點時套用的傷害倍率。'],
  '瞄准速度': ['瞄準速度', '開鏡瞄準所需的時間。'],
  '射程': ['射程', '武器的有效射程。'],
  '近战伤害': ['近戰傷害', '提高近戰或匕首攻擊的傷害。'],
  '弹匣': ['彈匣', '一次裝填後可以發射的子彈數量。'],
};
const aliases = {
  '装备速度': ['准备速度', 'Ready speed'],
  '精准伤害': ['', 'Precision damage'],
  '瞄准速度': ['开镜速度', 'Aim down sights speed'],
  '精准度': ['瞄准精准度', 'ADS accuracy'],
  '蹲伏精准度': ['蹲伏时的精准度', 'Crouching accuracy'],
  '移动精准度': ['移动时的精准度', 'Accuracy while moving'],
  '缩放': ['缩放倍率', 'Zoom factor'],
  '填装速度': ['装填速度', ''],
};
// Generic words out of context do not necessarily mean a weapon stat.
const labelOnly = new Set(['伤害', '火力', '填装', '弹匣', '重量', '充能时间', '爆炸范围', 'Precision', 'Damage', 'Firepower', 'Reload', 'Magazine', 'Weight', 'Charge Time', 'Blast Radius', '彈匣'].map(word => word.toLowerCase()));
function attribute([zh, en, cnText, enText], targets) {
  const [tw, twText] = traditional[zh] || [];
  const [zhAlias, enAlias] = aliases[zh] || [];
  const names = [zhAlias ? zh + '|' + zhAlias : zh, tw, enAlias ? en + '|' + enAlias : en];
  const links = targets ? [{
    href: lang => '/equipment/?stat=' + encodeURIComponent(lang === 'en' ? en : zh),
    title: targets === implant ? ['相关植入物', '相關植入物', 'Related implants'] : ['相关武器配件', '相關武器配件', 'Related mods'],
  }] : [];
  return {
    type: 'stat', names, description: [cnText, twText, enText], links,
    accept: (text, index, word) => {
      if (text === word) return true;
      if (word.toLowerCase() === 'range' && /(?:close|long|short|mid)[ -]$/i.test(text.slice(0, index))) return false;
      return !labelOnly.has(word.toLowerCase());
    },
  };
}

export const attributeTerms = [
  ...panel.map(row => attribute(row)),
  ...mod.map(row => attribute(row, mod)),
  ...implant.map(row => attribute(row, implant)),
];
