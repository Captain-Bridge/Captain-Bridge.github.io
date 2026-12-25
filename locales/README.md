# 多语言站点维护

简体中文保留原有网址，繁体中文在同一路径前加 `/zh-hant`，英文加 `/en`。例如 [中文合约](https://marathon.uesc.top/contracts/#3D0BF738) 和 [English contracts](https://marathon.uesc.top/en/contracts/#3D0BF738) 打开相同任务。页面语言由网址决定，分享链接和前进后退都保留语言。新闻正文和闪刷仍可在栏目内独立切换。

## 繁体中文

- `zh-Hant/records.json` 按日志路径固定文本表、标题和正文的行号。`python tools/export-traditional.py artifacts/contracts` 从站内同版本的离线快照读取繁体字段，以配对的英文标题和整篇正文核验身份。该快照含 `inv`、`geo`、`media`、`voice` 和 `voice2`。构建站点时直接读仓库中的导出结果。
- `logs.json` 包含 486 篇日志。`subtitles.json` 按合约通讯场景和台词顺序保存 665 条字幕。其余可匹配的游戏名称、描述、开局台词等放在 `game.json`。素材归属见[第三方说明](../THIRD_PARTY_NOTICES.md)。
- `scripts/traditional.mjs` 在构建时使用游戏译文、术语表和 OpenCC 转换界面、玩家攻略及缺少直接对应关系的文字。新闻和经典终端沿用本站中文稿。地图模型、图片和录音复用原地址。繁体页面默认选择英文配音，切换后分栏目记忆，不覆盖简体和英文站的选择。百科以原录音时间对齐行，行内按繁体标点和相对长度分段。
- 方案速查由独立 Worker 提供，沿用现有页面和存档接口。安卓与网页离线库在联网更新后可读取新增的繁体页面。网页版离线速查共用预览图和收藏键。

## 英文内容

- `source/` 存放原有结构、中文内容和共用资源。`scripts/english.mjs` 在构建时读取同一套页面与模块，构建英文页面、查询索引和交互脚本。无需在浏览器中翻译页面或下载双份地图模型。不要直接编辑 `public/`。
- `en/interface.json` 对应站点界面、导航、操作说明和可访问名称。优先使用完整短语，含动态值的句子保留插值表达式。构建优先匹配较长短语。新脚本、数据和带有语言选择器的样式表需要加入 `scripts/english.mjs` 对应列表。
- `en/catalog.json` 保存游戏中英文文本对及本站攻略的译文。新增数据时保留物品编号、合约编号、坐标和文件路径。物品和合约名称优先采用记录本身的英文名。新增涉及筛选或分组的字段时，两种语言都要测试。
- `en/logs.json` 和 `en/descriptions.json` 以原始 `bodyFile` 为键。每篇日志的标题和正文从对应游戏记录中配对。目录条目和奖励名称可以不同。`en/tags.json` 关联日志标签，切换语言时按对应标签定位。
- `en/contract-variants.json` 按合约编号保存游戏英文与通用译文不同的剧情和任务描述。例如纽卡洛里标准合约在不同等级共用中文剧情，英文有两种写法。更新合约或 `en/catalog.json` 后，按 [合约维护说明](../source/contracts/README.md) 重新导出差异。
- `en/contracts/comms.json` 记录英文台词与时间轴。`en/contracts/comms/` 使用游戏内的英文语音，文件名保持相同的场景编号。两种语言共用视频，发布时按文件内容生成校验值。合约、百科与开局通讯各自保存语音偏好，切换配音时字幕和正文沿用页面语言。
- `en/terminals.json` 按作品、关卡、终端、任务状态和页码对应经典三部曲原文。M1 和 M3 来自本机游戏文件的离线副本，M2 使用 [Aleph One 发布的 Marathon 2 场景数据](https://github.com/Aleph-One-Marathon/data-marathon-2/blob/master/Map.sceA)。`en/prologues.json` 是本站根据中文引言翻译的英文版。
- 新闻使用 `source/news/data/marathon-news.json` 的 `content.en` 和各篇自带的双语正文。两种语言共用新闻封面、外观渲染图、终端插图和地图文件。

## 发布前检查

运行 `npm run build`、`npm test` 和 `npm run check:pages-size`。测试会比对双语页面、搜索地址、物品分组、日志与图像、地图坐标、合约目标、通讯及终端文件。用 `npm run serve:public` 预览时，分别从 `/` 与 `/en/` 进入，在窄屏和桌面检查导航、详情弹窗、标签、地图定位与通讯回放。
