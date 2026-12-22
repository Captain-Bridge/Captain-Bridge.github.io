# 百科日志语音

互动百科和独立阅读页共用 `/js/lore-audio.mjs`。语音默认中文，浏览器偏好键为 `marathon.lore.voice`，与站点界面语言独立。切换时按相对进度定位，录音的语速和片头留白可能不同。独立阅读页按播放请求加载，关闭 JavaScript 时保留原生中文播放器。

## 资源对应

游戏构建 27320986 的 486 篇日志中，111 篇带录音。模块中的 `audio.record` 对应日志记录哈希，`audio.src` 是中文音轨，`audio.en` 是英文音轨。109 篇有独立英文配音。《音景》和《菌丝声化》在两个语言包中的音频逐字节相同，两种语言共用一份完整录音。

`tools/export-lore-voices.py` 从日志表 `80A84157` 的 `23C0` 组件取声音索引，用 `80A8412D` 复核记录哈希，经 `80A86000`、实体、语音事件和播放列表定位音频。不同语言包使用同一个音频标签。工具会检查中英文源文件是否符合共用状态，并在遇到多片段事件时停止，以免漏掉台词。

## 离线重建

1. 使用同版本的 `artifacts/contracts/inv` 和 `artifacts/contracts/voice` 只读快照及 `voice/files` 事件文件。运行 `python -B tools/export-lore-voices.py artifacts/contracts` 列出音频标签。
2. 从 `sr_audio_01d5_en` 和 `sr_audio_01d5_cs` 的离线副本分别导出对应 WEM 文件到 `artifacts/lore-en/english/files/<标签>.bin` 和 `artifacts/lore-en/chinese/files/<标签>.bin`。两个语言目录分开存放。
3. 将 vgmstream-cli 和含 libopus 的 FFmpeg 加入 PATH，运行 `python -B tools/export-lore-voices.py artifacts/contracts --media artifacts/lore-en`。英文立体声音轨按对应中文录音的综合响度调整，共用音效使用原中文库的响度中位数。原始游戏包和中间文件留在发布目录外。
4. 运行 `npm run build`、`npm test`。本地试听用 `npm run serve:public`，支持 Opus 的 HTTP 字节范围请求。
