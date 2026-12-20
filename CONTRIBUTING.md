# 参与马拉松中文站

发现资料有误可以直接[提交 Issue](https://github.com/Captain-Bridge/Captain-Bridge.github.io/issues/new)。请附页面或条目的链接、游戏版本、当前显示与实际观察到的结果。装备数值请注明品质、触发条件和配装。地图问题可以附点位链接和所在楼层。

## 提交修改

1. Fork 仓库，从最新的 `master` 新建分支。按 [README](README.md#本地运行) 安装依赖并启动预览。
2. 在源码或生成脚本中修改。构建会覆盖 `public/`。调整界面文字时同步检查[英文版](locales/README.md)。
3. 在仓库根目录运行以下检查。界面改动请同时验证桌面和手机布局，浏览器检查步骤见[维护手册](docs/maintenance.md#开发与验证)。

   ```sh
   npm run build
   npm test
   npm run check:pages-size
   ```

4. 向 `master` 发起 Pull Request，说明改动原因、影响页面、资料依据和测试结果。界面改动建议附前后截图。

## 游戏资料和图片

- 以对应版本的游戏内条目为准。请区分实测、配置值和推测，标出尚未确认的部分。
- 维护渲染图时，请阅读[图片维护约定](AGENTS.md)和[离线导出说明](source/equipment/README.md)。游戏安装目录保持只读，导出使用离线副本。
- 请勿提交密钥、签名文件、账号信息、完整游戏包或无权分享的材料。

## 贡献许可

提交者保留其原创贡献的版权。提交修改供项目合并时，请确认自己有权按下列许可提供相应部分。

- 原创代码和代码示例按 [MPL-2.0](LICENSE) 提供。
- 原创攻略、说明和文档按 [CC BY-NC-SA 4.0](CONTENT_LICENSE.md) 提供。
- 引用或引入第三方材料时，请注明来源、权利人和适用条款，并按需补充[第三方声明](THIRD_PARTY_NOTICES.md)。这些材料继续遵循原有条款。
