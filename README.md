# 失落星船：马拉松中文站 · Marathon Archive

[简体中文](https://marathon.uesc.top/) · [繁體中文](https://marathon.uesc.top/zh-hant/) · [English](https://marathon.uesc.top/en/) · [移动端发布](https://github.com/Captain-Bridge/Captain-Bridge.github.io/releases/latest) · [反馈问题](https://github.com/Captain-Bridge/Captain-Bridge.github.io/issues) · [参与贡献](#参与贡献) · [许可范围](#许可范围)

由玩家维护的《失落星船：马拉松》非官方多语言资料站。你可以从一份合约查到目标位置，在三维地图里看清建筑和楼层，再把具体点位或配装分享给队友。

[![马拉松中文站首页，包含轮播推荐、站内搜索与栏目导航](source/images/friends/marathon-archive.webp)](https://marathon.uesc.top/)

## 从一份合约开始

打开[「数据重构」第一篇的第二个目标](https://marathon.uesc.top/contracts/#24126DC2/2)，在完成攻略里切换两个中继站，查看对应的游戏内位置。点「三维定位」就能在地图上继续查看附近的地形和设施。

| 想做什么 | 从这里开始 |
| --- | --- |
| 熟悉地图 | 在[互动地图](https://marathon.uesc.top/map/)切换俯视和三维视角，按设施筛选点位，剖切建筑查看楼层。 |
| 准备疾行 | 在[装备图鉴](https://marathon.uesc.top/equipment/)对比武器配件和不同品质的属性，切换到[闪刷加成](https://marathon.uesc.top/flash-boosts/)预览升阶效果和分享配装。 |
| 记录方案 | 在[方案速查](https://marathon.uesc.top/schemas/)点亮已解锁的品质。默认保存在本机，可导出 JSON，或开启免注册云存档，凭恢复码跨设备同步。 |
| 推进阵营 | 查看[升级树](https://marathon.uesc.top/factions/)的材料与解锁奖励，按阵营查[合约](https://marathon.uesc.top/contracts/)目标、剧情和攻略。 |
| 追溯剧情 | 阅读[百科与日志](https://marathon.uesc.top/marathon-lore/entries/)，回听[开局通讯](https://marathon.uesc.top/map/intros/)，或重访[经典三部曲终端](https://marathon.uesc.top/Classic-marathon/)。 |
| 跟进游戏动态 | 浏览[官方新闻归档](https://marathon.uesc.top/news/)、[外观图录](https://marathon.uesc.top/store/)和[社区资源](https://marathon.uesc.top/about/)。 |

按 `/` 打开站内搜索。切换简体中文、繁體中文和 English 时，站点会保留当前条目的位置。繁体版默认播放英文语音，可在播放器里单独切换。

### 手机上查资料

Android 安装包和 iPhone、iPad 添加到主屏幕的说明见 [GitHub Releases](https://github.com/Captain-Bridge/Captain-Bridge.github.io/releases/latest)。旧版 Android 用户可直接覆盖安装，保留已有数据。在已安装的应用中打开「缓存管理」即可查看离线资料。

应用优先打开本地首页和常用资料，联网时自动检查更新。首页「缓存管理」可以按地区保存三维地图、按语言下载语音，还可以下载视频、外观和攻略图。清理可选缓存保留收藏、配装和方案进度。[离线速查](https://marathon.uesc.top/offline/)仍可独立使用。

### 百科历史报告

[2026 年 12 月 16 日的归档](https://github.com/Captain-Bridge/Captain-Bridge.github.io/releases/tag/lore-reports-2026-12-16)保留了[百科图片与文档调整记录](https://github.com/Captain-Bridge/Captain-Bridge.github.io/releases/download/lore-reports-2026-12-16/Marathon-changes.pdf)和[日志调整记录](https://github.com/Captain-Bridge/Captain-Bridge.github.io/releases/download/lore-reports-2026-12-16/Marathon-log-only.pdf)两份 PDF。

## 本地运行

站点使用原生 HTML、CSS 和 JavaScript，构建产物为静态文件。使用与 CI 一致的 Node.js 22 和 npm，另需 Python 3 启动预览服务。仓库包含已导出的数据和图片，预览网站无需安装游戏或配置 Android SDK。浅克隆后第一次构建会从 [GitHub Releases](https://github.com/Captain-Bridge/Captain-Bridge.github.io/releases/tag/media-27320986-v1) 下载约 417 MiB 的音视频并校验。已有完整素材时可离线构建。

```sh
git clone --depth 1 https://github.com/Captain-Bridge/Captain-Bridge.github.io.git
cd Captain-Bridge.github.io
npm ci
npm run build
npm run serve:public
```

打开 [http://localhost:4000/](http://localhost:4000/)。修改源码后重新运行 `npm run build`，再刷新浏览器。请直接编辑 `source/` 或对应的构建脚本，`public/` 会在构建时重新生成。

## 参与贡献

- **纠正资料**　[新建 Issue](https://github.com/Captain-Bridge/Captain-Bridge.github.io/issues/new)，附上条目链接、游戏版本和实际观察到的差异。地图问题可以附点位链接，数值问题请注明物品品质与触发条件。
- **提交修改**　Fork 仓库后从 `master` 新建分支。请在 Pull Request 中说明改动和验证结果。界面改动建议附桌面与手机截图，文案改动请检查对应的英文页面。
- **核对游戏内容**　以对应条目的游戏内资料为准。需要重新导出时，使用离线副本，保持游戏安装目录只读。图片维护约定见 [AGENTS.md](AGENTS.md)。

请先阅读[贡献指南](CONTRIBUTING.md)，确认修改的代码或内容适用哪项许可。提交前在仓库根目录运行以下检查。

```sh
npm run build
npm test
npm run check:pages-size
```

[拉取请求检查](.github/workflows/check.yml)会执行相同的验证。合并到 `master` 后，[发布流程](.github/workflows/pages.yml)将静态站点部署至 GitHub Pages。

## 维护指南

| 内容 | 源码和文档 |
| --- | --- |
| 站点构建与浏览器测试 | [开发、部署与缓存](docs/maintenance.md) · [构建脚本](scripts/) · [测试](tests/) |
| 页面与语言 | [公共导航](scripts/site-shell.mjs) · [栏目清单](scripts/site-nodes.mjs) · [多语言内容](locales/README.md) |
| 地图与阵营 | [互动地图](source/map/README.md) · [阵营升级](source/factions/README.md) · [合约与攻略](source/contracts/README.md) |
| 物品与效果 | [装备与模型](source/equipment/README.md) · [闪刷](source/flash-boosts/README.md) · [外观](source/store/README.md) |
| 内容归档与移动端 | [百科数据](source/marathon-lore/content/) · [新闻归档](source/news/README.md) · [Android 与离线速查](android/README.md) |

## 许可范围

| 范围 | 许可 |
| --- | --- |
| 本项目原创的网站代码、三维地图引擎、Android 应用代码、构建与导出脚本、测试 | [Mozilla Public License 2.0](LICENSE) |
| 本项目有权授权的原创攻略、说明和文档 | [CC BY-NC-SA 4.0](CONTENT_LICENSE.md)，署名、非商业性使用、相同方式共享 |
| 游戏原文、模型、渲染图、音视频、商标、字体及其他第三方内容 | 依各自权利与条款处理，详见[第三方声明](THIRD_PARTY_NOTICES.md) |

例如，可以按 MPL-2.0 复用地图查看器。地图模型和贴图不随查看器获得授权。项目由玩家独立维护，与 Bungie 无隶属或背书关系。

以下 MPL 声明适用于上表中的原创程序代码，包括 `source/`、`android/`、`scripts/`、`tools/`、`tests/` 等目录中的代码，以及文档中的原创代码示例。混合文件中的文字和素材按各自来源区分。

> This Source Code Form is subject to the terms of the Mozilla Public
> License, v. 2.0. If a copy of the MPL was not distributed with this
> file, You can obtain one at https://mozilla.org/MPL/2.0/.
