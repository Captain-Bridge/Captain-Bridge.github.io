# 中英文站点维护

中文继续使用原有网址，英文在同一路径前加 `/en`。例如 [中文合约](https://marathon.uesc.top/contracts/#3D0BF738) 和 [English contracts](https://marathon.uesc.top/en/contracts/#3D0BF738) 打开相同任务。页面语言由网址决定，分享链接和前进后退都保留语言。新闻正文和闪刷仍可在栏目内独立切换。

## 更新内容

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
