# 疾行者语音离线索引

在本机按角色、语音组、场景和物品查找中文语音。工具只读取离线快照，在快照目录内生成 CSV 和可直接打开的 HTML。默认只生成索引，站点构建和媒体包不依赖此工具。

## 使用

需要 Python 3.10 或更新版本。以下命令在仓库根目录运行，示例目录 `artifacts/snapshot` 可替换为仓库外的路径。请使用同一版本的离线资料，保留游戏安装目录只读。

1. 按[开局通讯](../../source/map/README.md)的快照格式准备 `voice` 和 `voice2`。两者都需要 `assets.bin`、`index.tsv` 和 `hash.tsv`，格式由 [Snapshot](../contract_tables.py) 定义。将 [groups.json](groups.json) 中 `banks` 的 55 张对话表按大写八位 ID 保存到 `voice/files/<ID>.bin`。快照需包含对应的声音句柄、字幕表和中英文文本块。
2. 列出 6,218 个片段 ID。用这份列表从同版本**简中语音**快照准备 RIFF 文件，按大写八位 ID 放入 `runner-voices/files/<ID>.bin`。保留每个引用，即使两个片段内容相同。生成索引时需要这些文件来核对重复音频。

   ```sh
   python tools/export-runner-voices.py artifacts/snapshot --list-clips
   python tools/export-runner-voices.py artifacts/snapshot
   ```

3. 打开 `artifacts/snapshot/runner-voices/index.html`。点任意层级可查看下一级及数量，点顶部路径可返回。可以按中英文台词、角色、事件或片段 ID 搜索。`catalog.csv` 保留分组、字幕与来源。
4. 如需试听，安装 FFmpeg 和 vgmstream-cli 后运行下列命令。脚本复用 [voice_audio.py](../voice_audio.py) 为本地 `audio/` 目录生成 M4A。已有且比源文件新的录音会跳过。也可以自行准备部分 `audio/<ID>.m4a`，重新生成索引后只有存在的片段显示试听按钮。

   ```sh
   python tools/export-runner-voices.py artifacts/snapshot --audio
   ```

快照、音频、导出的 HTML 和字幕表应留在本机。工具不下载游戏文件，不修改站点的 `source/` 或 `public/`。

## 核对分组

- 适用版本为 27320986。按对话表遍历选择、序列及叶节点。以叶节点正文起点为基准，+152 为实际说话人，+148 可能是共用频道。用 +40 的声音句柄解析片段，用 +48、+64 对应的表和键查找双语字幕。选角表 80B8597C 中的非疾行者记录单独排除。
- `speakers` 的每行依次为角色、独立语音组、主要技能和战术技能。参照姓名表 80A5AF31、技能表 80A5AAF8、选角事件和对应技能台词归属。9 个角色共有 17 个语音组。已知的额外名称为猩红猎手和腐蚀摇篮曲，另 6 组保留说话人 ID 和待确认标记。独立语音组不代表商城皮肤总数。
- `events` 使用游戏事件 ID 和同组字幕归纳场景。标记与请求分别下分弹药、消耗品、装备等类别。弹药箱归装备，伏特电池和伏特电芯归弹药，护盾电池归消耗品。鲁克的复原技能归治疗与恢复。未核对的事件或技能会中止导出。
- 按说话人和中文源文件内容去重。毁灭者的两条手雷语音同时出现在通用与破片手雷事件中，保留两个事件 ID。当前版本共 6,216 条，标记 2,200 条，请求 1,425 条。更新版本时，先核查表结构、语音组和数量差异。

运行 `python tools/runner-voices/test_catalog.py` 可在没有快照的环境下测试分类和复用规则。
