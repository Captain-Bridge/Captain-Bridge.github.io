import { readFileSync } from 'node:fs';
import { escapeHtml as esc } from '../source/js/archive-markdown.mjs';
import { interactiveLoreUrl } from '../source/js/archive-data.mjs';

// A community story is maintained separately from the replaceable Bungie feed.
const slug = 'symbiosis-beginner-guide';
const author = '白枭';
const date = '2026-12-22';
const cover = '/news/assets/covers/930b50be6f648c.webp';
const contracts = JSON.parse(readFileSync(new URL('../source/contracts/data.json', import.meta.url)));
const perimeter = contracts.maps.perimeter;
const reconstruction = contracts.factions.find(f => f.id === 'nv').priority.flat().find(c => c.id === '24126DC2');
const world = JSON.parse(readFileSync(new URL('../source/marathon-lore/content/modules/world.json', import.meta.url)));
const collection = world.sections.find(s => s.id === 'perimeter').nodes.find(n => n.id === 'perimeter_collection');
const catalog = JSON.parse(readFileSync(new URL('../locales/en/catalog.json', import.meta.url)));
const collectiblePath = id => '/marathon-lore/entry/world/perimeter/perimeter_collection/' + id + '/';
const copy = {
  zh: {
    title: '共生版新手攻略 · 第一次踏上天仓五 IV',
    category: '本站攻略',
    subtitle: '从接通第一条通讯线路，到听见殖民者的声音。',
    excerpt: '为什么要一次次回到天仓五？跟着六张点位图完成 ONI 的合约，带着货品撤离，去百科追查殖民地的往事，再计划接下来的五次疾行。',
    preview: '在中心站开完壁式保险箱，先记下拿到的货品叫什么。带着它撤离，听完 ONI 的通讯，再去百科查一查你的战利品背后有什么故事。',
  },
  en: {
    title: 'Symbiosis beginner’s guide · Your first runs on Tau Ceti IV',
    category: 'Community guide',
    subtitle: 'Restore a link to home and hear the voices of a lost colony.',
    excerpt: 'Use six annotated views to finish ONI’s contracts, exfil with Valuables, trace the colony’s past through the Codex and plan your next five runs.',
    preview: 'When you crack the wall safe at Station, remember the names of the Valuables you loot. Exfil, hear ONI’s debrief and look up the stories behind your haul in the Codex.',
  },
};

const shells = [
  ['recon', '侦察', '76E0D59A', '进楼前先探查敌情，报出队友看不到的威胁。', 'Scout before entering a building. Call out threats your crew can’t see.'],
  ['triage', '救援', '61131F6B', '跟在队友能看见的位置，留好治疗和救援的机会。', 'Keep teammates in sight so you can heal them or help them back up.'],
  ['destroyer', '毁灭者', 'DFA89277', '要穿过开阔地时，用防护技能为小队争取时间。', 'Use your shield to buy the crew time when crossing open ground.'],
  ['assassin', '刺客', 'B0EF50FA', '借隐蔽接近终端或脱离交火。动手前先找好退路。', 'Use concealment to approach a terminal or disengage. Pick an escape route first.'],
  ['vandal', '暴徒', '1D8BC1FD', '在高低差之间快速换位，先在屋顶练落点。', 'Change elevation fast. Practice landing where you intended on a rooftop.'],
  ['thief', '盗贼', 'A1FBE855', '喜欢搜刮就用它找物资，顺手练习从高处转移。', 'Locate loot and practice moving between elevated positions.'],
  ['sentinel', '哨兵', 'EB180F9E', '队友操作终端时守住来路，优先照顾狭窄入口。', 'Hold the approach while a teammate hacks. Watch the narrow entrances.'],
  ['bishop', '毕肖', '4EDCE3ED', '先练近身、出手和撤出，再尝试连续追击。', 'Practice closing the gap, striking and escaping before chaining attacks.'],
  ['rook', '鲁克', '3D0EE215', '保险库见底时去拾荒，先弄清哪些物品能保住。', 'Scavenge when your Vault is low. Know what you can keep if you fall.'],
];
export const guideShellThumbnails = shells.map(([, , id]) => '/item-models/' + id + '-small.webp');

const sections = [
  [0, '为什么要疾行', 'Why run?'],
  [1, '两份入门合约', 'ONI’s two contracts'],
  ['codex', '合约、货品与百科', 'Contracts and lore'],
  [2, '选哪种模式', 'Choosing a mode'],
  [3, '九种外壳', 'Nine Runner shells'],
  [4, '出发与撤离', 'Getting out alive'],
  [5, '阵营配装与升级', 'Faction loadouts'],
  [6, '保险库与摇篮', 'Vault and Cradle'],
  [7, '远征连续疾行', 'Expedition series'],
  [8, '地图开放条件', 'Zone access'],
  [9, '五次疾行计划', 'Five-run plan'],
  [10, '常见问题', 'Common questions'],
];
const number = n => String(n).padStart(2, '0');
const sectionMark = id => id === 'codex' ? '＋' : number(id);

function renderBody(lang, prefix) {
  const en = lang === 'en';
  const t = (cn, english) => en ? english : cn;
  const url = href => prefix + (href.startsWith('/marathon-lore/entry/') ? interactiveLoreUrl(href) : href);
  const link = (href, text) => `<a href="${url(href)}">${text} ↗</a>`;
  const anchor = n => lang + '-' + number(n);
  const heading = (id, label) => `<h2 id="${anchor(id)}"><span>${sectionMark(id)}</span>${label}</h2>`;
  const img = (path, alt = '') => `<img src="${path}" alt="${esc(alt)}" loading="lazy" decoding="async">`;
  const note = (title, body) => `<p class="rg-note"><strong>${title}</strong>${body}</p>`;
  const nav = sections.map(([id, cn, english]) =>
    `<a href="#${anchor(id)}"><span>${sectionMark(id)}</span>${t(cn, english)}</a>`).join('');

  // Only m- views show the modeled object. A p- view is its surroundings.
  const step = (n, id, title, tip) => {
    const point = perimeter.points[id];
    const exact = point.view.startsWith('m-');
    const label = exact ? t('交互点', 'Target') : t('周边环境', 'Area');
    return `<li><a class="rg-view" href="${url('/map/perimeter/?site=' + id)}">
      <div class="rg-shot${exact ? ' rg-mark' : ''}">${img('/contracts/views/perimeter/' + point.view, title + ' · ' + label)}
        <small>${label}</small><span>${t('地图定位', 'Map')} ↗</span></div>
      <strong><b>${number(n)}</b>${title}</strong></a><p>${tip}</p></li>`;
  };
  const gear = (src, title, description, href) => `<a class="rg-gear" href="${url(href)}">${img(src)}
    <span><strong>${title} ↗</strong>${description}</span></a>`;
  const checklist = [
    t('外围区域远征。跟队完成一个团队目标，找到能撤离的位置。', 'Start on Perimeter in Expedition. Finish a crew objective and find the exfil.'),
    t('继续远征。换一件装备或闪刷，结算时看清哪些奖励能带走。', 'Continue the series. Change a weapon or boost and check what you keep when you cash out.'),
    t('外围区域撤离。用免费阵营配装，带着一件指定物品活着回来。', 'Try Extraction on Perimeter with a free faction loadout. Bring back one item you picked in advance.'),
    t('选一个永久升级。按缺口追踪材料，声望和资源够了再购买。', 'Pick one permanent upgrade. Track missing salvage and buy the upgrade when you qualify.'),
    t('根据已开放的地图，换一个地标独立完成任务并撤离。', 'Pick a new landmark in an unlocked zone. Complete a task and exfil without a guide.'),
  ];
  return `<div class="rg-layout">
    <nav class="rg-index" aria-label="${t('攻略目录', 'In this guide')}">
      <b>${t('攻略目录', 'In this guide')}</b>${nav}
    </nav>
    <div class="rg-copy">
    ${heading(0, t('为什么要一次次回到天仓五？', 'What brings you back to Tau Ceti IV?'))}
    <p class="rg-lead">${t('马拉松号的乘客在天仓五 IV 建起了新卡斯卡迪亚。如今，通讯塔还立着，殖民者去哪儿了？', 'The UESC Marathon carried settlers from the solar system to Tau Ceti IV. They built New Cascadia. The relay towers are still standing. Where did the people go?')}</p>
    <p>${t('你是一名疾行者，舍弃了原来的肉身，靠能更换的生物机械外壳行动。各个阵营雇你重返这片废墟。赛博艾克米想恢复和太阳系的通讯，纽卡洛里想找回农业报告。跟着不同的雇主重访同一栋楼，你会慢慢看出这里曾经发生过什么。', 'You’re a Runner, a mercenary who traded a human body for interchangeable bio-cybernetic shells. The factions send you back into the ruins for different reasons. CyberAcme wants a working link to the solar system. NuCaloric wants old farming records. Return to the same building on a different job and another piece of its history comes into focus.')}</p>
    <h3>${t('出发前，想好这趟带什么回来', 'Decide what you want to bring home')}</h3>
    <ul>
      <li>${t('<b>第一趟，认一条路。</b>先跟着', '<b>First run, learn a route.</b> Follow ')}<a href="#${anchor(1)}">${t('ONI 的入门合约', 'ONI’s contracts')}</a>${t('去南中继站。找到终端后，打开地图挑一处能撤离的地方。下次再来，你就知道哪边能进楼，哪边能脱身。', ' to South Relay. Once you find the terminal, pick an exfil on the map. Next time you’ll know both a way in and a way out.')}</li>
      <li>${t('<b>接下来几局，攒出一套常用配装。</b>在撤离模式里，带回来的枪可以留在保险库。随身的枪可能丢，但已经买下的', '<b>Over the next few runs, build a kit.</b> Keep a gun you extracted with in your Vault. You can lose it on another run, but a ')}<a href="#${anchor(5)}">${t('阵营永久升级', 'permanent faction upgrade')}</a>${t('不会因为一次阵亡消失。比如给赛博艾克米配装加一把副武器，以后用这套配装就有备用枪了。', ' survives a failed run. Add a sidearm to CyberAcme’s loadout and you’ll have a backup every time you use that kit.')}</li>
      <li>${t('<b>熟悉地图后，挑一件想弄明白的事。</b>殖民者靠什么填饱肚子？从', '<b>Once you know the map, follow a question.</b> How did the colony feed itself? Start with ')}<a href="#${anchor('codex')}">${t('百科里的两段录音', 'two Codex recordings')}</a>${t('听起。更喜欢组队攻坚，就和朋友从外围区域开始，逐步收集', '. If you prefer a crew challenge, start on Perimeter and work toward the ')}<a href="#${anchor(8)}">${t('低温钥匙碎片', 'Cryo-key fragments')}</a>${t('。', '.')}</li>
    </ul>
    <p class="rg-links"><a href="#${anchor(9)}">${t('按五次疾行计划练习', 'Try the five-run plan')} ↓</a><a href="#${anchor(7)}">${t('回归玩家看远征结算', 'Returning? Check Expedition rewards')} ↓</a></p>

    ${heading(1, t('先接 ONI 的两份合约', 'Start with ONI’s two contracts'))}
    <p>${t('在受保护的单人教学里，试一次技能、治疗和撤离。回到大厅后联系赛博艾克米的 ONI，在「合约」里激活《欢迎来到天仓五》。跟着引导做完两份，逐步开放其余菜单。低于 12 级时，符合条件的队列还可以选新手难度。', 'Use the protected solo tutorial to practice an ability, heal and exfil. In the lobby, contact ONI at CyberAcme and activate Welcome to Tau Ceti in Contracts. Finish both parts to open up the remaining menus. Below Runner level 12, look for Novice in eligible queues.')}</p>
    <p>${t('听一听 ONI 的委托，就知道这两趟为什么要连着跑。要把信号送回太阳系，你得先借用 UESC 的设备建立超光速通讯，再去中心站排除干扰。', 'ONI’s briefing ties both jobs together. To get a signal back to the solar system, you’ll need UESC technology for faster-than-light communications and a way to stop the jamming at Station.')}</p>
    <figure class="rg-overview">
      <div>${img('/contracts/perimeter.webp', t('外围区域俯视图，上方为中心站，下方为南中继站', 'Perimeter from above. Station is above South Relay on this map.'))}
        <a href="#${lang}-relay" style="left:69.93%;top:69.12%">01 · ${t('南中继站', 'South Relay')}</a>
        <a href="#${lang}-station" style="left:69.69%;top:35.80%">02 · ${t('中心站', 'Station')}</a>
      </div>
      <figcaption><small>PERIMETER　/　01–02</small>
        <strong>${t('两份合约，两个落脚点', 'Two contracts, two landmarks')}</strong>
        <p>${t('点地名跳到对应步骤。下方配图取自站内三维地图，亮框指向交互物件。标有「周边环境」的图只用来认路。点任一图可在地图上定位。', 'Select a landmark to jump to its steps. The views below come from the 3D map. Brackets mark an object. An “Area” view only shows the surroundings. Open any view to locate it on the map.')}</p>
        ${link('/map/perimeter/', t('打开外围区域地图', 'Explore Perimeter'))}
      </figcaption>
    </figure>
    <h3 id="${lang}-relay">${t('第一份 · 刺客去南中继站', 'Part 1 · Assassin at South Relay')}</h3>
    <ol class="rg-steps">
      ${step(1, 'ct-1995-80ae2686-48', t('骇入通讯中继器', 'Hack the relay'), t('进中央建筑，找大屏旁的白色终端。先完成骇入，再去找面板。', 'Enter the central building. Hack the white terminal by the large display before looking for panels.'))}
      ${step(2, 'ct-1996-80ae2677-48', t('重置三个面板', 'Reset three panels'), t('沿建筑外侧找橙色锁定面板。每重置一个都看一眼计数，满 3/3 再回楼内。', 'Look for orange lockout panels around the building. Watch the counter after each reset. Return inside at 3/3.'))}
      ${step(3, 'ct-1997-80ae2672-48', t('上二楼扫描', 'Scan upstairs'), t('回中央建筑二楼，靠近超光速设备扫描，等初始化结束。', 'Go back to the second floor of the central building. Scan the FTL device and wait for initialization.'))}
    </ol>
    <p class="rg-links">${link('/contracts/#3D0BF738/2', t('查看三个面板的全部位置', 'Locate all three panels'))}</p>
    <p>${t('路过容器时可以顺手打开。百科里的', 'Open containers along the way. The Codex discovery ')}${link('/marathon-lore/entry/world/perimeter/perimeter_explore/south_relay/', t('「发现区域：南中继站」', 'Discover Region · South Relay'))}${t('单独计算这项探索进度，地点记录还解释了为什么要建第二座中继站。', ' tracks this separately. The site record explains why the colony needed a second relay.')}</p>

    <h3 id="${lang}-station">${t('第二份 · 换暴徒去中心站', 'Part 2 · Vandal at Station')}</h3>
    <p>${t('解锁百科（Codex）里的故事，主要靠<b>完成合约</b>和<b>携带货品撤离</b>。赛博艾克米的第二份合约《欢迎来到天仓五[2/2]》正好让你在一趟疾行里做这两件事。开箱前，记得给背包腾点地方。', 'Two of the main ways to unlock stories in the Codex are <b>completing contracts</b> and <b>extracting with Valuables</b>. CyberAcme’s second contract, Welcome to Tau Ceti [2/2], has you do both in one run. Make room in your bag before opening the safe.')}</p>
    <ol class="rg-steps">
      ${step(1, 'ct-1998-80ae6506-48', t('破坏屋顶干扰器', 'Disable the jammers'), t('抬头看周围屋顶，破坏三处通讯天线。还差一个就换个高度找。', 'Check the surrounding rooftops. Destroy three antennas. Change elevation if you can’t see the last one.'))}
      ${step(2, 'ct-1999-80ae6501-48', t('骇入卫星阵列', 'Hack the array'), t('进顶层控制室，用临窗的 UESC 终端完成一次骇入。', 'Use the UESC terminal by the window in the upper control room. One successful hack is enough.'))}
      ${step(3, 'ct-2000-80ae64f2-48', t('携带货品撤离', 'Exfil with Valuables'), t('开壁式保险箱会引来 UESC。拿齐货品，记下名称，确认它们在背包里再撤离。', 'Looting the wall safe draws a UESC response. Take all the Valuables, note their names and check your bag before you exfil.'))}
    </ol>
    <p class="rg-links">${link('/contracts/#3D0BF73B/3', t('定位中心站壁式保险箱', 'Locate the wall safe'))} <a href="#${anchor('cargo')}">${t('已经撤离，去查货品', 'Already out? Look up your loot')} ↓</a></p>
    ${note(t('进度没变？', 'No progress?'), t('先检查激活的合约、外壳和当前步骤。第二份要把货品带出去，开箱后直接离开疾行会丢掉这次进度所需的物品。', 'Check the active contract, shell and step. Part 2 requires exfil with the goods. Quitting after opening the safe will cost you the items you need.'))}

    ${heading('codex', t('<b>从中心站回来，<wbr>打开百科（Codex）</b>', 'Back from Station? Open the Codex'))}
    <p>${t('结算时，保险箱里的货品会自动换成信用点。别急着翻保险库，先去两个地方看看这趟还带回了什么。', 'At exfil, Valuables from the safe turn into credits automatically. Before searching your Vault, check two places to see what else you brought home.')}</p>
    <div class="rg-codex">
      <figure>
        ${img('/marathon-lore/content/docs/forces/cyac/cyac_log.webp', t('赛博艾克米的百科档案', 'CyberAcme in the Codex'))}
        <figcaption>
          <small>01　/　${t('合约 · 赛博艾克米', 'CONTRACT · CYBERACME')}</small>
          <h3>${t('接通太阳系之后，我还要替谁干活？', 'The link to Sol is up. Who do I work for now?')}</h3>
          <p>${t('听一听 ONI 的「完成通讯」。赛博艾克米替你备份意识，这笔账还得你自己还。ONI 建议你去联系地球和火星上的其他阵营。你可以为多个阵营做事。对谁的动机好奇，就从它的优先合约做起，完成后再查有没有对应的百科日志。', 'Listen to ONI’s debrief. CyberAcme backs up your consciousness, and you owe them for it. ONI suggests finding work with factions on Earth and Mars. You can work for several. Pick one whose motives interest you, follow its Priority contracts and check for a matching log after each job.')}</p>
          <div class="rg-links">${link('/contracts/#3D0BF73B', t('回听 ONI 的完成通讯', 'Replay ONI’s debrief'))} ${link('/marathon-lore/entry/career/mastery/welcome-center/welcome_to_tau_ceti_2/', t('查看这份合约的生涯记录', 'Check the Career entry'))}</div>
        </figcaption>
      </figure>
      <figure>
        ${img('/item-models/A3690D07.webp', t('红白相间的可饮用芝士汉堡，罐顶有两个吸嘴', 'A red and white Drinkable Cheeseburger with two spouts'))}
        <figcaption>
          <small>02　/　${t('货品 · 外围区域', 'VALUABLES · PERIMETER')}</small>
          <h3>${t('这件货品原来是谁的？', 'Who left this behind?')}</h3>
          <p>${t('在「世界 → 外围区域 → 收藏品」里找刚才记下的物品。部分货品能解锁一组日志。比如这罐「可饮用芝士汉堡」有两个吸嘴，听听《殖民者欢迎包》，你会听到纽卡洛里的创始人亲自介绍这款分享装。', 'Go to World → Perimeter → Collectibles and look up your item. Some Valuables have a whole series of logs. Notice the two spouts on the Drinkable Cheeseburger? In Colonist Welcome Package, NuCaloric’s founder introduces the size meant for sharing.')}</p>
          ${link(interactiveLoreUrl(collectiblePath('cheese_burger'), 'cheese_burger_log1'), t('听《殖民者欢迎包》', 'Listen to Colonist Welcome Package'))}
        </figcaption>
      </figure>
    </div>
    <details class="rg-cargo" id="${anchor('cargo')}">
      <summary>${t('查找外围区域的货品', 'Look up Perimeter Valuables')} (${collection.children.length})</summary>
      <p>${t('这里收录了整个外围区域的收藏品，保险箱的实际掉落以当局为准。按名称或外形点开档案，就能读到完整日志。想自己探索剧情，可以先回游戏看解锁条件。', 'This list covers all of Perimeter. Check the safe for your actual loot and match it by name or appearance. Links open full logs, so if you prefer to avoid spoilers, check the requirements in the game first.')}</p>
      <div>${collection.children.map(item => `<a href="${url(interactiveLoreUrl(collectiblePath(item.id), item.logs[0].id))}">
        ${img(item.iconImage)}<span>${esc(t(item.title, catalog[item.title]))} ↗</span></a>`).join('')}</div>
    </details>
    <h3>${t('下一趟，把合约和货品的故事接起来', 'Next run, connect a contract to a collectible')}</h3>
    <p>${t('顺着这罐汉堡的日志，从《殖民者欢迎包》读到《食品生产》，再翻到《维生笔记》。当初用来怀念家乡的礼物，后来怎么成了救命的口粮？', 'Follow the Drinkable Cheeseburger from Colonist Welcome Package to Food Production and then Subsistence Notes. How did a gift meant to remind settlers of home become a means of survival?')}</p>
    <div class="rg-codex">
      <figure>
        ${img('/marathon-lore/content/docs/forces/nv/contract/nv_contract.webp', t('纽卡洛里合约日志配图', 'NuCaloric contract log artwork'))}
        <figcaption>
          <small>${t('纽卡洛里 · 优先合约', 'NUCALORIC · PRIORITY CONTRACT')}</small>
          <h3>${t('去查一份农业报告', 'Track down an agriculture report')}</h3>
          <p>${t('等你能接', 'When ')}${link('/contracts/#' + reconstruction.id, t('《数据重构[1/3]》', 'Data Reconstruction [1/3]'))}${t('，去水源淡化厂扫描真菌生物打印舱，再到北或南中继站下载农业报告。完成这份合约后，听宋博士检查藻池的录音。她为什么要为一个水过滤器发愁？', ' becomes available, scan a Fungal Bioprinter in Overflow and download the agriculture report from North or South Relay. Finish the contract to hear Dr. Song inspecting the algae ponds. Why is she so worried about a water filter?')}</p>
          ${link(reconstruction.log, t('听《农业检查》', 'Listen to Agricultural Inspection'))}
        </figcaption>
      </figure>
    </div>
    <p>${t('把两段录音连起来听。一个人向殖民者许诺家乡的味道，另一个人却在算大家明天能分到多少食物。想知道这中间出了什么事，就沿着《数据重构》继续查下去。', 'Listen to the recordings together. One voice promises settlers a taste of home. The other is counting how much food everyone can have tomorrow. To investigate what changed, follow the rest of Data Reconstruction.')}</p>
    ${note(t('在本站补剧情', 'Catching up here'), t('合约页的「完成通讯」可以重听雇主的交代。有配套百科日志的合约还会显示「合约日志」，点开直达原文。带录音的条目可以单独切换中英语音。', 'Choose Debrief on a contract page to hear your employer again. When a contract also unlocks a Codex log, use Contract log to read it. You can change the voice language independently on entries with recordings.'))}
    <p class="rg-links">${link('/marathon-lore/', t('浏览百科', 'Explore the Codex'))} ${link('/contracts/#24126DC1', t('下一份合约 · 数据重构[2/3]', 'Next contract · Data Reconstruction [2/3]'))}</p>

    ${heading(2, t('这局想练什么？', 'What do you want to practice?'))}
    <dl class="rg-choices">
      <div><dt>${t('认地图 · 远征', 'Learn the map · Expedition')}</dt><dd>${t('纯 PvE 合作。从阵营配装起步，多支队伍能共同对付敌人。失败会影响这组连续疾行的收益，无需押上保险库里的装备。', 'Cooperative PvE. Start with a faction loadout and fight alongside other crews. Failure can cost you series rewards while your Vault gear stays home.')}</dd></div>
      <div><dt>${t('做合约 · 撤离', 'Pursue a contract · Extraction')}</dt><dd>${t('PvPvE。除了 UESC，还有可能伏击你的疾行者。按合约要求搜集物资，撤离失败通常会损失随身装备和战利品。', 'PvPvE. Watch for other Runners as well as the UESC. Collect what your contract needs. A failed exfil generally costs you the gear and loot you carried.')}</dd></div>
      <div><dt>${t('练对枪 · 死斗', 'Practice duels · Deathmatch')}</dt><dd>${t('3 对 3，有重生。想练习一把枪的后坐力或交战时的技能时机，可以在这里反复试，不消耗个人战利品。', 'Three versus three with respawns. Practice controlling recoil and timing abilities without risking your own loot.')}</dd></div>
      <div><dt>${t('试配装 · 间域', 'Try a loadout · LIMBO')}</dt><dd>${t('去射击场试枪，或约朋友进决斗场。换了外壳，先在这里摸清技能距离。', 'Use the firing range or duel a friend. Test the reach of a new shell’s abilities before deploying.')}</dd></div>
    </dl>

    ${heading(3, t('九种外壳，先挑两种练', 'Pick two of the nine shells'))}
    <p>${t('合约没有指定外壳时，按你想帮队伍解决的问题来选。三人开荒可以从侦察、救援加一个战斗外壳开始，进门前就说好谁探路、谁照看队友。外观只改变造型。点选外壳可以查看对应档案。', 'When a contract leaves the choice to you, pick a role your crew needs. Try Recon, Triage and a combat shell. Before entering a room, decide who scouts and who watches the crew. Cosmetics change appearance only. Select a shell to open its Codex entry.')}</p>
    <div class="rg-shells">${shells.map(([id, name, image, cn, english]) => {
      const title = id[0].toUpperCase() + id.slice(1);
      return `<a href="${url('/marathon-lore/entry/runner/' + id + '/welcome_center/' + id + '_extraction/')}">
        ${img('/item-models/' + image + '-small.webp')}
        <div><strong>${t(name, title)} ↗</strong>${en ? '' : `<small>${title}</small>`}<p>${t(cn, english)}</p></div>
      </a>`;
    }).join('')}</div>
    ${note(t('鲁克的安全口袋', 'Rook’s safe pocket'), t('鲁克不能装备背包，基础物品栏为 4×2，可升级到 4×4。正常阵亡保留物品栏里的东西，已装备的物品会掉落。主动退出会丢掉口袋里的物资。想把手里的好枪也带回去，就得撤离成功。', 'Rook has no backpack. The base 4×2 inventory can be upgraded to 4×4. On death you keep inventory contents but drop equipped items. Quitting costs you the pocket contents too. Exfil to keep that new gun in your hands.'))}

    ${heading(4, t('从出发到撤离，检查三次', 'Three checks before you exfil'))}
    <h3>${t('出发前 · 弹药和两种补给', 'Before deployment · Ammo and supplies')}</h3>
    <p>${t('看清合约要求的地图和外壳。再读武器的弹药类型，比如 M77 突击步枪用轻型弹药。最后检查护盾和生命值的补给有没有各带一份。', 'Check the zone and shell on the contract. Match your ammo to your weapon. An M77 Assault Rifle uses Light Rounds, for example. Pack supplies for both your shield and your health.')}</p>
    <div class="rg-pair">
      ${gear('/factions/rewards/205AEC66.webp', t('护盾电池', 'Shield Charge'), t('护盾被打空时用，逐渐回充护盾。', 'Gradually recharges a depleted shield.'), '/marathon-lore/entry/loot/combat_tools/consumables/shield_battery/')}
      ${gear('/factions/rewards/F40BFA2D.webp', t('修补包', 'Patch Kit'), t('生命值受损时用，找掩体等恢复。', 'Restores health over time. Heal behind cover.'), '/marathon-lore/entry/loot/combat_tools/consumables/repair_kit/')}
    </div>
    <h3>${t('落地后 · 认地标，听动静', 'On arrival · Orient yourself')}</h3>
    <p>${t('打开地图，确认目标、最近的地标和可用撤离点。用一句话说出回程方向，再开始搜刮。开箱、移动、使用物品和交火都会发出声音。听到脚步时先停下来分辨方向，热量快满就留出冷却时间。', 'Locate your objective, a recognizable landmark and an available exfil. Say the way back in one sentence before you start looting. Containers, movement, consumables and shots give away positions. Stop to place footsteps. Give yourself time to cool down when heat builds.')}</p>
    <h3>${t('准备离开 · 先看背包，再看倒计时', 'Before leaving · Check your bag and the clock')}</h3>
    <p>${t('做的是「携带撤离」目标？打开物品栏确认货品还在，顺便补好护盾。到达撤离点后按当局提示启动，等候时找掩体、观察来路。小队里留一个人警戒，直到界面确认撤离成功。', 'For a carry-out objective, confirm the required goods are in your inventory and top up your shield. Follow the exfil prompts. Wait in cover and have one teammate watch the approach until the game confirms you are out.')}</p>
    <p class="rg-links">${link('/equipment/', t('查武器与弹药', 'Check weapons and ammo'))} ${link('/map/perimeter/', t('查看外围区域撤离点', 'Find Perimeter exfils'))}</p>

    ${heading(5, t('第一笔信用点怎么花', 'Spend your first credits'))}
    <p>${t('共生版把旧攻略里的赞助包换成了阵营配装。基础配装免费，远征和撤离都能用。先挑一套你用得顺手的，缺什么就补什么。免费配装内物品的摇篮经验和追踪状态有限制。', 'Faction loadouts replace the sponsored kits in older guides. The basic kits are free for Expedition and Extraction. Pick one you like and upgrade what it lacks. Free kit items have limits on Cradle XP and tracking.')}</p>
    <ul>
      <li>${t('<b>永久升级</b>适合反复使用。每局总缺一把备用枪，就先看配装里的武器节点。', '<b>Permanent upgrades</b> help on repeated runs. Always missing a backup gun? Check the weapon node first.')}</li>
      <li>${t('<b>临时覆盖</b>只为下一次使用提供强化。有明确目标时再花资源。', '<b>Overrides</b> improve the next use. Buy one for a specific need.')}</li>
      <li>${t('<b>自定义配装</b>从个人保险库取装备。先想好撤离失败后，能不能再配一套。', '<b>Custom loadouts</b> draw on your Vault. Consider whether you can replace the kit after a failed exfil.')}</li>
    </ul>
    <div class="rg-example">
      <small>CYBERACME　/　${t('配装升级示例', 'LOADOUT EXAMPLE')}</small>
      <h3>${t('给赛博艾克米配装加一把副武器', 'Add a sidearm to your CyberAcme kit')}</h3>
      ${gear('/equipment/models/80AC4D1B-small.webp', t('近战战术手枪', 'CE Tactical Sidearm'), t('阵营等级 2，花费 2,000 信用点。每次用这套配装出发时多一把枪。', 'At faction rank 2, spend 2,000 credits to add a gun to this loadout.'), '/factions/#cyac/1571B623/1')}
      <p>${t('同一节点的下一档强化奔袭突击步枪。等阵营到 15 级，需要下列三种资源。提前记下图标，搜刮时就知道该留什么。', 'The next tier upgrades the Overrun AR. At faction rank 15 you need these three resources. Learn their icons before your next run.')}</p>
      <div class="rg-costs">${[
        ['A5997E86', '4,000', t('信用点', 'Credits')], ['C65FC032', '2', t('天仓金属棒', 'Cetinite Rods')], ['EE33449C', '6', t('活性化合物', 'Dynamic Compounds')],
      ].map(([id, count, name]) => `<div>${img('/factions/data/' + id + '.webp')}<span>${name}<b>× ${count}</b></span></div>`).join('')}</div>
      ${link('/factions/#cyac/1571B623/2', t('在升级树中查看这笔花费', 'Inspect this upgrade'))}
    </div>
    <p>${t('一次只能激活一份合约。想推剧情选优先合约，想认识新阵营找联络人合约，缺声望可以做标准合约。阵营达到 VIP 后，再看对应的 VIP 合约。组队前先把目标念给队友听，尽量挑同一张图。', 'One contract can be active at a time. Priority advances the story, Liaison introduces factions and Standard builds reputation. VIP contracts open at the corresponding faction rank. Compare objectives with your team and choose the same zone.')}</p>
    <p class="rg-links">${link('/contracts/', t('查看各阵营合约', 'Browse contracts'))}</p>

    ${heading(6, t('保险库满了，先留什么？', 'What deserves space in the Vault?'))}
    <p>${t('回到大厅，先问两句。「下局要带吗？」「下一项升级要用吗？」先把答案为“要”的物品留出来，再处理剩余部分。', 'Back in the lobby, set aside what you plan to take next run and anything needed for your next upgrade. Then sort the rest.')}</p>
    <dl class="rg-rows">
      <div><dt>${t('方案', 'Schemas')}</dt><dd>${t('优先带出。首次带出会永久开放军械库对应物品的每日库存。每次成功带出该方案，都能免费领一件对应物品，重复方案也有用。', 'Exfil with one to permanently unlock daily stock at the Armory. Each time you bring that Schema out, even a duplicate, claim one copy of the item for free.')}</dd></div>
      <div><dt>${t('回收资源', 'Salvage')}</dt><dd>${t('先对照升级和合约缺口。把需要的材料标记追踪，默认键位可看 R 或手柄 R3，改键后按界面提示。', 'Check outstanding upgrades and contracts. Track missing materials using the prompt, usually R on keyboard or R3 on controller.')}</dd></div>
      <div><dt>${t('武器与装备', 'Gear')}</dt><dd>${t('按常玩的外壳保留合适的核心、植入物、护盾和武器，再留够几次出发的弹药与补给。', 'Keep cores, implants, shields and weapons that suit your shells, plus ammo and supplies for the next few runs.')}</dd></div>
      <div><dt>${t('货品', 'Valuables')}</dt><dd>${t('撤离后自动折算为信用点。部分货品还会解锁', 'Automatically converted into credits at exfil. Some also unlock ')}<a href="#${anchor('codex')}">${t('百科日志', 'Codex logs')}</a>${t('，记下物品名方便回大厅查。', '. Note their names so you can look them up in the lobby.')}</dd></div>
    </dl>
    <h3>${t('摇篮加点跟着常遇到的问题走', 'Let your last run guide your Cradle choices')}</h3>
    <p>${t('摇篮成长跨外壳共享。近战、技能恢复、行动与搜刮、耐热、团队支援、恢复与抗性这六个方向可以重新分配能量。总在赶路时过热，先试耐热。常常等不到下一次技能，就试技能恢复。换外壳后也能再调。', 'Cradle progress carries across shells. Reallocate energy between melee, ability recovery, movement and looting, heat, support, and recovery and resistance. Overheating on the way to an objective? Try heat management. Waiting too long for abilities? Try recovery.')}</p>
    <p>${t('回收多余物品和结算远征系列都能提供摇篮经验。先用熟属性和特性，等常用配装稳定了再考虑摇篮进化。', 'Recycling spare items and claiming series rewards can earn Cradle XP. Get comfortable with stats and traits before focusing on Cradle evolution.')}</p>

    ${heading(7, t('远征打到哪一轮可以收手？', 'When should you cash out?'))}
    <p>${t('远征由一组连续疾行组成。其他队伍也在对付同一张图里的威胁。跟着团队目标走，每轮成功撤离后，再决定要不要把这套配装带到下一轮。', 'Expedition groups runs into a series. Other crews are fighting the same threats. Follow your crew objectives and exfil successfully, then decide whether to take your build into the next run.')}</p>
    <ol class="rg-series">${[
      t('阵营配装出发', 'Choose a kit'), t('完成目标并撤离', 'Finish and exfil'), t('连胜两轮', 'Two clears'), t('挑战疾行', 'Challenge run'), t('结算或继续', 'Claim or continue'),
    ].map((label, i) => `<li><span>${number(i+1)}</span>${label}</li>`).join('')}</ol>
    <p>${t('第一组先试短系列。连续完成两轮会开放挑战疾行。队伍补给见底或已经拿到想要的收益，就在允许结算时领取奖励。局内捡到的武器、装备和闪刷服务于当前构筑，结算时按界面列出的回收资源和系列奖励清点。', 'Keep your first series short. Two consecutive clears unlock a Challenge Run. If supplies are low or you have what you wanted, cash out when offered. Weapons, gear and boosts build up your current series. Check the reward screen to see which salvage and rewards you take home.')}</p>
    ${gear('/factions/rewards/6F32BF59.webp', t('闪刷示例 · 急救能量针', 'Flash Boost · Stimpak'), t('使用护盾电池或修补包可获得战术或主要技能能量。经常给自己补状态，就能顺手给技能充能。', 'Using a Shield Charge or Patch Kit grants tactical or prime ability energy. Heal and recharge your abilities at the same time.'), '/flash-boosts/#boost=stimpak')}
    <p>${t('远征中武器品级还会影响对 PvE 敌人的伤害。换回撤离模式，重新看武器面板和自己的交战距离。', 'Weapon rarity also affects damage against PvE enemies in Expedition. Check the weapon’s stats and your engagement range again when returning to Extraction.')}</p>
    ${note(t('最高阶掉落条件', 'Top-tier drops'), t('按 1.3.0.1 更新，同一组连续疾行至少打满 6 轮，且完成两次挑战疾行。分成两组各完成一次不算，达到条件也不保证掉出指定物品。', 'Under 1.3.0.1, complete two Challenge Runs in the same series of at least six runs. One in each of two series won’t count. Meeting the condition does not guarantee a specific item.'))}
    <p class="rg-links">${link('/flash-boosts/', t('试配闪刷', 'Plan a boost build'))} ${link('/news/articles/dev-deep-dive-expedition-phase-1/', t('远征开发者解析', 'Expedition deep dive'))}</p>

    ${heading(8, t('到几级能去下一张图？', 'When does each zone open?'))}
    <p>${t('下表按疾行者等级列出基础条件。共生版扩展了外围区域，找路时可以点地图名，查看地标和建筑。具体难度、轮换和开放时段以游戏内入口为准。', 'These are the base Runner level requirements. Perimeter expanded in Symbiosis. Select a zone to explore the updated landmarks and buildings. Check the in-game queue for difficulty, rotation and availability.')}</p>
    <table class="rg-zones"><thead><tr><th>${t('区域', 'Zone')}</th><th>${t('普通撤离', 'Extraction')}</th><th>${t('远征', 'Expedition')}</th></tr></thead><tbody>
      ${[
        ['perimeter', t('外围区域', 'Perimeter'), t('入门', 'Starting zone'), t('入门', 'Starting zone')],
        ['dire-marsh', t('恐怖沼泽（日间）', 'Dire Marsh · Day'), t('3 级', 'Level 3'), t('共生版未开放', 'Unavailable in Symbiosis')],
        ['dire-marsh-night', t('夜间沼泽', 'Night Marsh'), t('3 级', 'Level 3'), t('新手 5 级，标准 12 级', 'Novice 5, Standard 12')],
        ['outpost', t('前哨', 'Outpost'), t('15 级', 'Level 15'), t('标准 15 级', 'Standard 15')],
        ['cryo-archive', t('低温档案室', 'Cryo Archive'), t('25 级，完成全部联络人合约，限开放时段', 'Level 25, all Liaison contracts, limited hours'), t('25 级，另有系列与遭遇要求', 'Level 25, series and encounter requirements')],
      ].map(([zone, name, extraction, expedition]) => `<tr><th scope="row">${link('/map/' + zone + '/', name)}</th><td>${extraction}</td><td>${expedition}</td></tr>`).join('')}
    </tbody></table>
    <figure class="rg-cryo">
      <a href="${url('/map/cryo-archive/')}">${img('/contracts/cryo-archive.webp', t('低温档案室俯视图，打开三维地图', 'Cryo Archive from above. Open the 3D map.'))}</a>
      <figcaption><h3>${t('远征去低温，要看两处', 'Cryo Archive in Expedition')}</h3>
        <p>${t('先看远征队列。按官方区域指南，要在本组完成第二轮后，并完成至少一项指定遭遇，涉及虱虫女王、前哨的风轮或夜间沼泽的综合设施。', 'Check the Expedition queue. The zone guide lists access after the second run in the series and at least one qualifying encounter involving the Tick Queen, Pinwheel on Outpost or Complex on Night Marsh.')}</p>
        <p>${t('再看百科里的同调挑战。对应任务要求带着钥匙碎片撤离，点下方条目核对。', 'Also check your Codex Attunement challenges. Each calls for an exfil with a specific key fragment.')}</p>
      </figcaption>
    </figure>
    <ul class="rg-fragments">${[
      ['perimeter', t('外围区域 · 消化低温钥匙碎片', 'Perimeter · Digested Cryo-key Fragment')],
      ['dire_marsh', t('夜间沼泽 · 实验室低温钥匙碎片', 'Night Marsh · Labs Cryo-key Fragment')],
      ['outpost', t('前哨 · 讯问单元低温钥匙碎片', 'Outpost · Interrogator’s Cryo-key Fragment')],
    ].map(([id, label]) => `<li>${link('/marathon-lore/entry/season/expedition/cryo_synergy/cryo_authorization_' + id + '/', label)}</li>`).join('')}</ul>

    ${heading(9, t('给自己的五次疾行计划', 'A plan for five runs'))}
    <p>${t('做完教学和入门合约，再从这里开始。哪一步卡住就重复练习，不用赶进度。这份练习清单只保存在当前浏览器里。', 'Try these after the tutorial and introductory contracts. Repeat any step you need. This practice checklist is saved in this browser only.')}</p>
    <fieldset class="rg-plan"><legend>${t('练习进度', 'Practice progress')} <output>0 / 5</output></legend>
    ${checklist.map((label, i) => `<label><input type="checkbox" data-run="${i}"><b>${number(i+1)}</b><span>${label}</span></label>`).join('')}
    </fieldset>
    <p>${t('五次都打完了？打开百科，挑一件还没带回来的', 'Finished all five? Pick a missing ')}<a href="#${anchor('cargo')}">${t('外围区域收藏品', 'Perimeter collectible')}</a>${t('，再接一份同地图的阵营合约。找货品的时候顺路做合约，回来对照两边的记录，看看有没有同一个人或地点。', ' in the Codex and take a faction contract in the same zone. Work on the job while you search for the item. Back in the lobby, compare the records for a familiar name or place.')}</p>

    ${heading(10, t('回到大厅后，你可能还想问', 'Back in the lobby'))}
    ${[
      [t('能只玩 PvE 吗？', 'Can I stick to PvE?'), t('可以。远征是常驻的 PvE 合作模式。想做特定合约时，先确认该目标是否允许在远征里推进。', 'Yes. Expedition is a permanent cooperative PvE mode. Check whether a particular contract objective allows Expedition before committing to it.')],
      [t('可以单排远征吗？', 'Can I queue solo?'), t('可以单排，也可以和一两位朋友组队。单排仍会遇到其他小队，别把整张图当作单人副本。', 'Yes. Queue solo or with one or two friends. You can still encounter other crews on the same map.')],
      [t('阵亡会把保险库也清空吗？', 'Does dying empty my Vault?'), t('留在大厅保险库里的物品不会因为这一局阵亡消失。通常有风险的是带进撤离模式的装备和当局尚未带出的物资。', 'Items left in your Vault are safe. In Extraction you generally risk the gear you brought and the loot you have yet to get out.')],
      [t('连续几局都没回来怎么办？', 'What if I keep losing kits?'), t('先用免费阵营配装，或用鲁克补库存。下局只定一个目标，比如认出一处撤离点并成功离开。瞄准和走位可以去死斗练。', 'Use a free faction loadout or restock with Rook. Set one goal, like reaching an exfil and getting out. Practice aim and movement in Deathmatch.')],
      [t('现在能免费入门吗？', 'Is there a free starter edition?'), t('截至 2026 年 12 月 22 日，共生公开试玩周已结束。Bungie 计划在 2027 年 3 月随「进化」推出免费入门版，具体开放内容等后续公告。', 'As of December 22, 2026, the Symbiosis Open Play Week is over. Bungie plans a free Starter Edition for March 2027 alongside Evolved. Its full scope is still to be announced.') + ' ' + link('/news/articles/marathon-free-starter-edition-announcement/', t('查看公告', 'Announcement'))],
    ].map(([question, answer]) => `<details><summary>${question}</summary><p>${answer}</p></details>`).join('')}
    <footer class="rg-sources">
      <h3>${t('版本与资料', 'Version and sources')}</h3>
      <p>${t('本文适用共生 1.3.0.1。图中外壳为外观示例，合约场景由本站按游戏内模型渲染。活动、门槛和奖励可能随版本调整。', 'This guide covers Symbiosis 1.3.0.1. Shell outfits are illustrative. The archive rendered the contract locations from game models. Events, requirements and rewards may change.')}</p>
      <p class="rg-links">
        ${link('/news/articles/marathon-update-1-3-0/', t('共生 1.3.0', 'Symbiosis 1.3.0'))}
        ${link('/news/articles/marathon-update-1-3-0-1/', t('补丁 1.3.0.1', 'Patch 1.3.0.1'))}
        ${link('/news/articles/symbiosis-to-evolved/', t('从共生到进化', 'From Symbiosis to Evolved'))}
      </p>
      <p class="rg-links">${[
        ['56347903374996', '欢迎来到《失落星船：马拉松》', '-1-Welcome-to-Marathon', 'Welcome to Marathon', '欢迎来到-失落星船-马拉松'],
        ['56348416275476', '迈出第一步', '-2-Your-First-Steps', 'First steps'],
        ['56349731771540', '游戏模式', '-5-Game-Modes', 'Modes'],
        ['56350317425684', '阵营和升级', '-7-Factions-and-Upgrades', 'Factions and upgrades'],
        ['56350837409300', '区域', '-8-Zones', 'Zones'],
      ].map(([id, cn, suffix, english, zhSlug = cn]) => `<a href="https://help.marathonthegame.com/hc/${t('zh-cn','en-us')}/articles/${id}-${encodeURIComponent(t(zhSlug, suffix))}">${t(cn, english)} ↗</a>`).join('')}
        <a href="https://help.marathonthegame.com/hc/en-us/articles/56350155988628--6-Weapons-Equipment-and-Items">${t('货品与百科解锁（英文）', 'Valuables and Codex unlocks')} ↗</a>
      </p>
      <a class="rg-top" href="#site-main">↑ ${t('回到开头', 'Back to top')}</a>
    </footer>
    </div>
  </div>`;
}

export function beginnerGuide(english) {
  const lang = english ? 'en' : 'zh';
  const prefix = english ? '/en' : '';
  const localPath = prefix + '/news/articles/' + slug + '/';
  const origin = 'https://marathon.uesc.top';
  const body = { zh: renderBody('zh', prefix), en: renderBody('en', prefix) };
  const text = body[lang].replace(/<[^>]+>/g, ' ').trim();
  const wordCount = english ? text.split(/\s+/).length : text.match(/\p{Script=Han}/gu).length;
  const readMinutes = Math.ceil(wordCount / (english ? 200 : 300));
  const item = {
    slug, ...copy[lang], author, publishedAt: date + 'T00:00:00.000Z', image: cover, localPath,
    metrics: { wordCount, readMinutes, unit: english ? 'words' : '字' },
  };
  const meta = {
    '@context': 'https://schema.org', '@type': 'Article', headline: item.title, description: item.excerpt,
    author: { '@type': 'Person', name: author }, datePublished: date,
    image: origin + cover, inLanguage: english ? 'en' : 'zh-CN', url: origin + localPath,
  };
  const html = `<!DOCTYPE html>
<html lang="${meta.inLanguage}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${item.title} · Marathon</title>
  <link rel="canonical" href="${meta.url}">
  <meta name="author" content="${author}">
  <meta name="description" content="${esc(item.excerpt)}">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${item.title}">
  <meta property="og:description" content="${esc(item.excerpt)}">
  <meta property="og:url" content="${meta.url}">
  <meta property="og:image" content="${meta.image}">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">${JSON.stringify(meta)}</script>
  <link rel="stylesheet" href="/css/beginner-guide.css">
</head>
<body>
<main>
  <article class="run-guide">
    <header class="rg-hero">
      <img src="${cover}" alt="" width="1280" height="393" fetchpriority="high">
      <div>
        <div class="rg-series-label">${item.category}<span>SYMBIOSIS　1.3.0.1</span></div>
        <h1>${item.title.split(' · ').join('<br>')}</h1>
        <p>${item.subtitle}</p>
        <div class="rg-meta"><a href="${prefix}/about/" lang="zh-CN" translate="no" rel="author">${author}</a>
          <time datetime="${date}">${date}</time><span>${readMinutes} ${english ? 'min read' : '分钟阅读'}</span></div>
      </div>
    </header>
    <div class="rg-tools">
      <span>FIELD GUIDE　/　TAU CETI IV</span>
      <div role="group" aria-label="${english ? 'Article language' : '正文语言'}" hidden>
        <button type="button" data-lang="zh" aria-pressed="${!english}">中文</button>
        <button type="button" data-lang="en" aria-pressed="${english}">EN</button>
      </div>
    </div>
    ${['zh','en'].map(key => `<div lang="${key === 'zh' ? 'zh-CN' : 'en'}" ${key === lang ? '' : 'hidden '}data-lang-panel="${key}">${body[key]}</div>`).join('')}
  </article>
</main>
<script src="/js/beginner-guide.js"></script>
<script>setLanguage("${lang}");</script>
</body>
</html>`;
  return { item, html };
}
