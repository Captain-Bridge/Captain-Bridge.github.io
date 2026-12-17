// One ordered directory for the header, the home screen and quick search.
// The original four inscriptions keep the site's punctuation. Source checks live in site.test.mjs.
export const nodes = [
  {
    href: '/marathon-lore/', title: '百科', code: 'CODEX',
    quote: '总有一天，这沉寂会消散。总有一天，美好和对未来的憧憬都会回来。',
    hint: '阅读世界观、疾行者档案与日志', image: '/marathon-lore/content/docs/forces/cyac/cyac_log.webp',
  },
  {
    href: '/news/', title: '最近消息', code: 'NEWS',
    quote: '我们看见群星，生平第一次。',
    hint: '阅读公告、版本更新与开发者日志', image: '/news/assets/covers/3c1c38df314ff4.webp',
  },
  {
    href: '/map/', title: '互动地图', code: 'MAPS',
    quote: '杀出一条通往未知的道路。',
    hint: '旋转三维地图，按高度查看地标、设施和撤离点。', image: '/marathon-lore/content/docs/world/perimeter/welcome_center/perimeter_init/perimeter.webp',
  },
  {
    href: '/equipment/', title: '装备图鉴', code: 'EQUIPMENT',
    quote: '信息与其他武器无异。',
    hint: '查询武器、植入物、核心和武器配件的属性与效果。', image: '/equipment/models/80AB705C.webp',
  },
  {
    href: '/factions/', title: '阵营升级', code: 'FACTIONS',
    quote: '我们每个人都是自己野心的产物。',
    hint: '查看六个阵营的升级路径、覆盖费用和巅峰奖励。', image: '/marathon-lore/content/docs/forces/arrchne/arrchne_log.webp',
  },
  {
    href: '/contracts/', title: '阵营合约', code: 'CONTRACTS',
    quote: '迎接奖励…或代价。',
    hint: '查找任务目标、地点、攻略与奖励', image: '/news/assets/covers/4dd4bc03142f2b.webp',
  },
  {
    href: '/flash-boosts/', title: '远征闪刷加成', nav: '闪刷加成', code: 'FLASH BOOSTS',
    quote: '进化，或者死亡。',
    hint: '查询加成效果，预览和分享远征配装。', image: '/news/assets/covers/5be1b907d019db.webp',
  },
  {
    href: '/store/', title: '商店', code: 'STORE',
    quote: '我的灵魂是什么颜色？',
    hint: '浏览外壳、武器风格与档案外观。', image: '/item-models/863AEB93.webp',
  },
  {
    href: '/Classic-marathon/', title: '经典马拉松终端', nav: '经典终端', code: 'TERMINALS',
    quote: '天际的某处，他们在等待。',
    hint: '阅读经典马拉松三部曲终端', image: '/Classic-marathon/chapter-images/M2-01500.webp',
  },
  {
    href: '/about/', title: '社区内容', code: 'COMMUNITY',
    quote: '时间存在之前，他们通过无言的讲述创造了宇宙。',
    hint: '查看中文站介绍、官方入口与社区链接', image: '/news/assets/covers/3fd03bb86d4396.webp',
  },
].map((node, i) => ({ ...node, number: String(i + 1).padStart(2, '0') }));
