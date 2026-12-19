# 远征闪刷

补充的效果参数与装备图鉴使用同一套[导出与核对流程](../equipment/README.md#效果参数核对)。未选品质时按品质顺序列出各档数值，配装汇总只显示已选档位。游戏原文中的品质数值保持独立，遇到配置差异时在效果卡上标注。

`boosts.json` 的 `image` 字段供目录、配装槽位、已装配列表和效果汇总共用。名称、语言、阶数和分享链接都不会改变物品外观。构建号 `27320986` 包含 82 个闪刷条目，其中 18 张图与阵营奖励共用，另外 64 张位于 `images/`。

## 更新图片

使用[阵营升级树](../factions/README.md)的本地解包目录和渲染依赖。保留类别 53 的物品标签、定义、中英文文本和 10 个外观实体引用的网格、缓冲、材质及纹理。先更新同版本的阵营奖励，再从仓库根目录运行以下命令。

```powershell
python -B tools/export-flash-boosts.py D:\MarathonDump --build 27320986 --output artifacts/flash-review
```

导出器按中英文名称逐条配对，核对物品编号和界面资源索引，再从材质选择值恢复各自图案。渲染器将图案的透明通道投影到模型，输出 128 × 128 透明无损 WebP。角度、屏幕透光和光照采用离线近似。与阵营奖励重合时会核对物品编号及预乘透明度后的像素，再复用已有文件。

核对预览目录中的图片和 JSON 后，省略 `--output` 可写入 `source/flash-boosts/`。重新构建并执行 `npm.cmd test`。启动本地预览后，设置 `$env:CHECK_ROUTES='flash-boosts,factions'` 并运行 `npm.cmd run check:browser`。
