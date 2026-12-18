# 《失落星船：马拉松》中文站

> Escape Will Make Me God

《失落星船：马拉松》（Marathon）中文粉丝站，汇聚百科、新闻、商店与经典终端文本，一站探索 Marathon 的世界。

**线上地址**：<https://marathon.uesc.top>

## 站点模块

- **首页**（`/`）用游戏主视觉和引文串联十个栏目，提供最新三篇新闻和站内搜索。
- **百科**（`/marathon-lore/`）：按分类加载的交互应用，含收藏品、武器、阵营、赛季等文档；`/marathon-lore/entries/` 提供可独立阅读、分享和索引的条目目录
- **新闻**（`/news/`）：从 Bungie 官方源同步的新闻归档，当前 72 篇，支持中英文阅读
- [**商店**](source/store/README.md)（`/store/`）支持按类别、型号和稀有度浏览单品，查看外观大图和本机收藏。
- **阵营升级**（`/factions/`）提供六个阵营的永久升级、临时覆盖及巅峰奖励，支持检索材料和分享指定档位。数据来源见 [维护说明](source/factions/README.md)。
- **远征闪刷加成**（`/flash-boosts/`）支持简体、繁体与英文查询，以及升阶预览和配装分享。82 项的模型图片和条目数据见[维护说明](source/flash-boosts/README.md)。
- **经典终端**（`/Classic-marathon/`）：经典 Marathon 三部曲关卡终端文本（M1 / M2 / M3）
- **社区内容**（`/about/`）：站点介绍与社区信息
- **3D 互动地图**（`/map/`）支持区域切换、检索点位、剖切高度与查看通行面。数据来源及离线更新方法见[地图说明](source/map/README.md)。

## 技术栈

纯静态站点，无前端框架，主要由自定义 Node 构建脚本产出：

- 构建：`node scripts/build-static.mjs`（详见 `package.json`）
- 部署：GitHub Actions（`.github/workflows/pages.yml`）→ GitHub Pages
- 自定义域名：`marathon.uesc.top`（`source/CNAME`）
- 本地预览：`npm run preview` / `npm run serve:public`

## 开发与验证

```sh
npm ci
npm run check:content
npm run build
npm test
npm run check:pages-size
```

构建前后都会检查 JSON 中站内资源引用的存在性与大小写，避免 Windows 本地可用而 Linux 部署失败。拉取请求和正式部署均运行构建检查；部署产物不直接编辑。

浏览器检查需要本机安装 Chromium、Chrome 或 Edge，无需额外 npm 包。分别启动预览服务和检查命令：

```sh
python tools/serve-public.py --port 4173
npm run check:browser
```

默认检查 320、360、390、768、844、1100 和 1440 像素宽度（844 为手机横屏），覆盖主要入口、新闻详情、百科深链接、标签、商店单品和经典终端，并验证分页返回、加载失败重试、标签搜索，以及禁用 JavaScript 后的独立条目阅读。截图及报告保存在 `artifacts/browser-check/`。可通过 `PREVIEW_URL` 指定服务地址，通过 `CHROME_PATH` 指定浏览器程序。浏览器模拟不能替代 iOS Safari / Android 真机验收。

## 内容与性能约定

- 新闻源仍维护在 `source/news/data/marathon-news.json`；构建生成列表专用的 `news-index.json`，浏览列表时不下载完整正文。
- 百科只加载当前分类；标签页使用构建生成的压缩索引。新增内容后重新构建，即可更新标签、静态条目页和 sitemap。
- 百科使用 `source/js/archive-app.js` 和 `source/css/archive.css`。商店使用 `source/js/store.js`、`source/js/archive-store.mjs` 和 `source/css/store.css`。两者共用 Markdown 渲染模块。
- 百科的分类和分区在构建时统计其下可打开的详情条目，文件夹统计直属子项。只有最底层条目的 `count` 需要在有状态或进度文案时手动填写。
- 百科树最底层条目的 `meta` 由构建根据目录名称和正文末尾的「标签：」行生成。日志的 `meta` 不参与构建，由 `scripts/sync-log-meta-from-bodyfile.js` 写回源码 JSON：`npm run preview` 会在构建前自动运行它（`npm run sync:log-meta`），单独刷新时手动执行该命令。注意该脚本会直接修改 `source/marathon-lore/content/modules/*.json`，且找不到「标签：」行时会回落为「疾行者指南」。`npm run build`（CI 部署走的就是这条）不会自动同步。
- `source/css/mobile.css` 在页面样式之后加载，负责手机导航、内容滚动和触控尺寸。背景视频通过 `data-src` 延迟加载，手机、触控设备、减少动态效果或节流模式下不下载。
- JS/CSS 版本号由构建内容自动生成，替代手工日期版本号。sitemap 不再将构建时间当作页面修改日期。
- 经典终端图片优先使用无损 WebP。BMP 原件保留在源码中；存在 WebP 副本时，构建不再复制 BMP。重新生成终端目录后，可安装 Pillow 并运行 `python tools/convert-classic-bmp.py` 更新图片和引用。
- 缺失正文的「生物毒素分离注射器」目前展示条目摘要；相邻的 `biotoxic_disinjector_icon.md` 内容属于其他条目，未用作替代。补齐正确正文后再设置 `bodyFile`。

仓库中的 `_config*.yml`、`themes/` 及部分旧 Hexo 脚本用于历史参考，当前静态构建不读取它们。原始归档 ZIP 保留供资料维护使用。

## 前端设计结构

- `scripts/site-nodes.mjs` 维护栏目顺序、名称、代号与引文。`scripts/site-shell.mjs` 从同一份清单生成首页入口、导航和栏目标题。栏目代号转成小写并将空格换为短横线后，对应 `source/images/sections.svg` 的图标 ID。引文对照见 `tests/fixtures/home-copy.json`。
- `source/css/site.css` 定义全站基础样式，`navigation.css` 管理共用颜色、公共导航、搜索和页脚，`home.css` 管理首页海报与栏目卡片。首页专题使用本站已有的游戏图片，`source/js/home.js` 在切换时加载相应配图。关闭 JavaScript 仍可访问首个专题、全部栏目和最新新闻。
- `scripts/build-lore.mjs` 生成百科文章及分类目录，分类链接和条目数取自同一组数据。`source/css/about.css` 管理社区入口与资料卡片。
- `scripts/build-search.mjs` 从发布内容生成条目名称索引 `site-search.json`。点击导航搜索或按 `/` 时，`source/js/site-ui.js` 才加载索引。可用上下键选择、回车打开、Esc 关闭。索引无法加载时仍可搜索栏目。
- 经典终端的原始 HTML、脚本、终端屏幕字体、配色和内容排版保留。设计层只调整它的品牌导航、目录、作品切换和外部布局。
- 新闻封面可通过 `node tools/cache-news-covers.mjs` 下载并生成 WebP（需要 Python / Pillow）。缓存映射维护在 `source/news/assets/cover-index.json`；构建过程只读取本地缓存，不联网。源新闻 JSON 仍保留官方图片 URL。
