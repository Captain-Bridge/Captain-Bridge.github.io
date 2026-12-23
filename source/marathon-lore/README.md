# 百科日志语音

互动百科和独立阅读页共用 `/js/lore-audio.mjs`。语音默认中文，浏览器偏好键为 `marathon.lore.voice`，与站点界面语言独立。切换时保留当前对白内的相对位置。若正在停顿，则按前后两句的位置换算。没有时间轴的录音仍按全曲进度切换。独立阅读页按播放请求加载，关闭 JavaScript 时保留原生中文播放器。

播放时高亮当前对白。桌面互动百科优先滚动正文栏，窄屏和独立阅读页滚动页面。手动滚动后继续高亮，点“恢复跟随”回到当前对白。正文保留文字选择功能，点文字不会跳转。主播放器离开屏幕时，底部提供暂停和跟随按钮。

## 资源对应

游戏构建 27320986 的 486 篇日志中，111 篇带录音。模块中的 `audio.record` 对应日志记录哈希，`audio.src` 是中文音轨，`audio.en` 是英文音轨。109 篇有独立英文配音。《音景》和《菌丝声化》在两个语言包中的音频逐字节相同，两种语言共用一份完整录音。

`tools/export-lore-voices.py` 从日志表 `80A84157` 的 `23C0` 组件取声音索引，用 `80A8412D` 复核记录哈希，经 `80A86000`、实体、语音事件和播放列表定位音频。不同语言包使用同一个音频标签。工具会检查中英文源文件是否符合共用状态，并在遇到多片段事件时停止，以免漏掉台词。

## 离线重建

1. 使用同版本的 `artifacts/contracts/inv` 和 `artifacts/contracts/voice` 只读快照及 `voice/files` 事件文件。运行 `python -B tools/export-lore-voices.py artifacts/contracts` 列出音频标签。
2. 从 `sr_audio_01d5_en` 和 `sr_audio_01d5_cs` 的离线副本分别导出对应 WEM 文件到 `artifacts/lore-en/english/files/<标签>.bin` 和 `artifacts/lore-en/chinese/files/<标签>.bin`。两个语言目录分开存放。
3. 将 vgmstream-cli 和含 libopus 的 FFmpeg 加入 PATH，运行 `python -B tools/export-lore-voices.py artifacts/contracts --media artifacts/lore-en`。中英文均从完整原声导出为 48 kHz 立体声，共用音效只导出一次。不要用旧版裁过首尾的中文录音替换。响度和峰值检查见[维护手册](../../docs/maintenance.md#中英文录音)。原始游戏包和中间文件留在发布目录外。
4. 运行 `npm run build`、`npm test`。本地试听用 `npm run serve:public`，支持 Opus 的 HTTP 字节范围请求。

## 双语对白时间轴

`tools/lore-voice/cues.json` 按 `audio.record` 记录 109 篇日志的 2,895 组对白。每组依次存放正文行号、中文结束偏移、英文结束偏移、中文开始和结束毫秒、英文开始和结束毫秒。两条分隔线之间的非空行从 0 开始计数。偏移按去掉首尾空白后的 UTF-16 代码单元计算，包含发言人标记。时间区间含起点，不含终点。

时间来自对本站实际播放文件的离线识别和文本匹配。字幕沿用原始日志。长段优先匹配句界，翻译拆分、合并或调整语序时，相邻句子可组成一组。独立音效和没有可读台词的动作提示不参与高亮。多人同时说话的部分允许重叠。两种录音均缺少可靠识别结果的 23 个短片段使用邻近时间估算。它们会在生成时输出供复听。

日常站点构建直接读取已核对的 JSON。只有更新录音、正文或调整同步时才需要以下步骤。

1. 在仓库根目录使用 Python 3.11 或更新版本，在独立环境安装 `numpy scipy soundfile kaldi-native-fbank==1.24.0 onnxruntime pypinyin rapidfuzz`。
2. 将 [中文 Zipformer](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-zipformer-ctc-small-zh-int8-2025-07-16.tar.bz2) 和 [英文 FastConformer](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-fast-conformer-ctc-en-24500-int8.tar.bz2) 解压到 `artifacts/lore-sync/`，保留各自的目录名。
3. 运行 `python -B tools/lore-voice/infer.py`。按录音修改时间复用 `artifacts/lore-sync/tokens/` 中的识别缓存。更换模型时需移走旧缓存。
4. 运行 `python -B tools/lore-voice/align.py`。对照录音检查输出的短片段和变动行。可用脚本中的 `SPLITS` 校正双语句界，用 `REVIEWED` 修订重叠或失真的具体时间。调整后再次生成。
5. 核对 `artifacts/lore-sync/cues.json` 后将它复制到 `tools/lore-voice/cues.json`，再运行 `npm run build` 和 `npm test`。构建只向分类模块写入当前正文语言的偏移和两套时间，独立阅读页直接嵌入本篇时间。模型、识别缓存和临时文本不发布。
