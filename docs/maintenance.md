# 站点维护手册

[返回项目简介](../README.md) · [多语言内容维护](../locales/README.md) · [移动端与离线速查](../android/README.md)

## 音视频与首次构建

站点、安卓和 iOS 沿用原有的音视频 URL、缓存分组和校验。仅构建机需要访问 [GitHub Releases 中的七个归档](https://github.com/Captain-Bridge/Captain-Bridge.github.io/releases/tag/media-27320986-v1)。

- `npm run build` 在检查源文件和清理旧版 `public/` 之前运行 `tools/media-packs.py`。已有的源文件会保留，本地有指定历史提交时直接从 Git 恢复缺失项。浅克隆会下载缺少文件的分组，核对整个 ZIP 和各文件的 SHA-256，再按清单写回。也可以先运行 `python tools/media-packs.py`。
- 下载失败时可重新运行。若手动导出的文件与已发布的版本不同，测试会指出对应文件。先备份改动，确认是损坏的本地副本后再移出对应路径并重新构建。
- 更新音视频时保留旧版本。在本地完成导出后，使用 `python tools/media-packs.py --pack artifacts/media-next --tag media-版本号 --commit 完整提交号` 生成候选归档和清单。标签应仅包含小写字母、数字、点和连字符。若该提交本身未跟踪完整音视频，恢复脚本使用 Releases。
- 发布新的七份 ZIP 时取消 GitHub 的最新版本标记，保持 Android 安装包入口不变。校验后再更新 `tools/media-packs.json`，在空工作目录复测完整构建。发布站点不使用 Releases 作为播放源。

## 开发与验证

```sh
npm ci
npm run build
npm run check:content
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

## 中英文录音

[疾行者语音离线索引](../tools/runner-voices/README.md)可在本地按角色、语音组和场景检索台词，按需生成试听文件。导出结果不进入站点构建。

百科、合约和开局通讯共用 `tools/voice_audio.py`。从游戏离线副本解码到 48 kHz 立体声 PCM，每个原声片段首尾做 5 毫秒平滑淡入淡出，不增删采样。整段按综合响度调整增益，峰值余量不足时才用四倍过采样前瞻限幅。每次重试都从 PCM 编码，不对发布文件反复转码。成品解码后用 FFmpeg 的 `ebur128` 复测，要求综合响度为 −18 ± 0.1 LUFS、真峰值不高于 −1.3 dBTP。

按[百科](../source/marathon-lore/README.md)、[合约](../source/contracts/README.md)、[开局通讯](../source/map/README.md)的说明准备同版快照。下列命令假设 FFmpeg 和 vgmstream-cli 在 PATH 中。合约的 `--audio-only` 接收对应语言的音源目录，逐段检查已有场景编号、时长、发言人和字幕起点，不改动视频和文案。

```sh
python -B tools/export-lore-voices.py artifacts/contracts --media artifacts/lore-en
python -B tools/export-contract-comms.py artifacts/contracts --audio-only artifacts/contracts/voice/files
python -B tools/export-contract-comms.py artifacts/contracts --output locales/en/contracts --audio-only artifacts/locale/voice-en/files
python -B tools/export-run-intros.py artifacts/contracts --voice both --force
npm run build
python -B tools/voice_audio.py public
```

录音内容或首尾有变化时，复核百科的双语高亮时间。构建会把百科和开局通讯音频的内容摘要计入各自播放器版本，合约按单个文件校验。日常站点构建无需音频工具。

## 选择列表

首页轮播和各栏目共用 `source/css/choices.css`。筛选器保留原有的单选 `<select>`，使用 `aria-label` 或关联的 `label` 标明用途。`source/js/choices.js` 在打开时读取实时选项，选中后通过原控件的 `input` 与 `change` 事件更新页面。新增纯动态控件的栏目时，在 `scripts/site-shell.mjs` 检查脚本是否已接入。网页离线速查的样式和脚本由 `scripts/web-app.mjs` 一起打包。

## CDN 与访问速度

`marathon.uesc.top` 由 Cloudflare 代理至 GitHub Pages。缓存规则 `Marathon - public Pages HTML and data (origin TTL)` 仅匹配这个主机的 GET 和 HEAD 请求，排除 `/cdn-cgi/`。匹配范围包括以 `/` 结尾的页面，以及 `html`、`json`、`mjs`、`md`、`opus`、`m4a` 和 `txt` 文件。边缘与浏览器均遵循源站缓存时间，源站未给出缓存头时跳过该规则的边缘缓存。当前页面的 `max-age=600` 对应 10 分钟。将来若引入登录态或动态接口，应先排除相关路径。

发布后可连续运行两次以下命令，检查 `CF-Cache-Status`、`Age`、`Cache-Control` 和 `CF-Ray`。同一节点首次访问可能返回 `MISS`，再次访问应出现 `HIT`。切换网络后可能会进入其他节点。测国内线路时注意本机代理，缓存命中率与跨境连接耗时需分别观察。

```sh
curl --noproxy "*" --compressed -sS -D - -o /dev/null -w "TTFB %{time_starttransfer}s\n" https://marathon.uesc.top/
```

Windows 下使用 `curl.exe`，将 `/dev/null` 换成 `NUL`。请保留缓存键中的查询参数，以便资源更新后请求新版本。

### 地图与合约资源选线

正式主站 `https://marathon.uesc.top` 保留完整的发布文件。只有地图的模型、贴图和合约通讯的配音、视频可从 `https://asia.uesc.top` 读取。页面、脚本、数据清单和路线仍由主站提供。开发预览、其他域名、浏览器省流模式和缺少校验信息时直接使用本站文件。

首次打开地图或播放通讯时，浏览器并发下载两条线路上的同一个小模型或配音，复用先通过校验的文件并取消另一条请求。该标签页内的地图和合约通过 `sessionStorage` 共享选择 10 分钟。浏览器禁用存储时仅当前页面复用。未打开播放器时不会加载合约音视频。

`scripts/build-assets.mjs` 根据发布文件生成版本号和校验信息。来自 ESA 的模型、贴图和配音须通过大小与 SHA-256 校验。测速上限为 4.5 秒，后续 ESA 下载连续 4.5 秒无数据或总计达到 30 秒就转回主站。视频保留浏览器原生分段播放，加载错误或前台播放时画面停滞约 4 秒会按配音进度切回主站。视频以内容版本号区分缓存，播放前不下载整个文件做哈希校验。

ESA 故障后该标签页 30 分钟内跳过 ESA。排查时可在浏览器网络面板查看两个域名的请求，测速中较慢的请求被取消属于正常现象。用浏览器屏蔽 `asia.uesc.top`，在新标签页打开地图或播放通讯，可验证主站独立工作。若长期停用 ESA，应同时撤下备用域名的解析并停用 `source/js/asset-delivery.js` 中的选线入口。

## 内容与性能约定

- 新闻源仍维护在 `source/news/data/marathon-news.json`；构建生成列表专用的 `news-index.json`，浏览列表时不下载完整正文。
- 百科只加载当前分类；标签页使用构建生成的压缩索引。新增内容后重新构建，即可更新标签、静态条目页和 sitemap。
- 百科使用 `source/js/archive-app.js` 和 `source/css/archive.css`。商店使用 `source/js/store.js`、`source/js/archive-store.mjs` 和 `source/css/store.css`。两者共用 Markdown 渲染模块。
- 百科的分类和分区在构建时统计其下可打开的详情条目，文件夹统计直属子项。只有最底层条目的 `count` 需要在有状态或进度文案时手动填写。
- 百科树最底层条目的 `meta` 由构建根据目录名称和正文末尾的「标签：」行生成。日志的 `meta` 不参与构建，由 `scripts/sync-log-meta-from-bodyfile.js` 写回源码 JSON：`npm run preview` 会在构建前自动运行它（`npm run sync:log-meta`），单独刷新时手动执行该命令。注意该脚本会直接修改 `source/marathon-lore/content/modules/*.json`，且找不到「标签：」行时会回落为「疾行者指南」。`npm run build`（CI 部署走的就是这条）不会自动同步。
- `source/css/mobile.css` 在页面样式之后加载，负责手机导航、内容滚动和触控尺寸。背景视频通过 `data-src` 延迟加载，手机、触控设备、减少动态效果或节流模式下不下载。
- `scripts/build-assets.mjs` 按文件生成 JS 和 CSS 版本。入口脚本的版本包含静态依赖和对应数据的内容指纹。首屏 JSON 在 `initialData` 中登记，运行时请求应带上入口脚本的查询参数，以复用预加载结果。搜索和百科分类等按需请求只参与版本计算。地图模型、路线和贴图的独立版本记录在发布目录的 `map/atlas/zones.json`。
- `css/shared.css` 依次合并移动端样式、全站基础样式、导航和选择列表。页面加载完成后再请求统计脚本。sitemap 不使用构建时间作为页面修改日期。
- 经典终端图片优先使用无损 WebP。BMP 原件保留在源码中；存在 WebP 副本时，构建不再复制 BMP。重新生成终端目录后，可安装 Pillow 并运行 `python tools/convert-classic-bmp.py` 更新图片和引用。
- 缺失正文的「生物毒素分离注射器」目前展示条目摘要；相邻的 `biotoxic_disinjector_icon.md` 内容属于其他条目，未用作替代。补齐正确正文后再设置 `bodyFile`。

仓库中的 `_config*.yml`、`themes/` 及部分旧 Hexo 脚本用于历史参考，当前静态构建不读取它们。原始归档 ZIP 保留供资料维护使用。

## 前端设计结构

- `scripts/site-nodes.mjs` 维护栏目顺序、名称、代号与引文。`scripts/site-shell.mjs` 从同一份清单生成首页入口、导航和栏目标题。栏目代号转成小写并将空格换为短横线后，对应 `source/images/sections.svg` 的图标 ID。引文对照见 `tests/fixtures/home-copy.json`。
- `source/css/site.css` 定义全站基础样式，`navigation.css` 管理共用颜色、公共导航、搜索和页脚，`home.css` 管理首页海报与栏目卡片。首页专题使用本站已有的游戏图片，`source/js/home.js` 在切换时加载相应配图。关闭 JavaScript 仍可访问首个专题、全部栏目和最新新闻。
- `scripts/build-lore.mjs` 生成百科文章及分类目录，分类链接和条目数取自同一组数据。`source/css/about.css` 管理社区入口与资料卡片。
- `scripts/build-search.mjs` 从发布内容生成条目名称索引 `site-search.json`。点击导航搜索或按 `/` 时，`source/js/site-ui.js` 才加载索引。可用上下键选择、回车打开、Esc 关闭。索引无法加载时仍可搜索栏目。
- 经典终端的原始 HTML、脚本、终端屏幕字体、配色和内容排版保留。设计层只调整它的品牌导航、目录、作品切换和外部布局。
- 更新新闻后可运行 `node tools/cache-news-covers.mjs` 补齐缺少的 WebP 封面（需要 Python 和 Pillow）。已缓存的封面会保留，原始新闻 JSON 继续保存官方图片 URL。构建过程只读取本地缓存和 `source/news/assets/cover-index.json`，无需联网。
