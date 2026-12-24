# 方案速查与免注册云存档

[打开方案速查](https://marathon.uesc.top/schemas/)　·　[查看方案核对依据](https://marathon.uesc.top/schemas/audit/)

装备图鉴和闪刷加成共用「方案速查」入口。速查和核对页作为独立的 Worker 静态资源发布。主站 GitHub Pages 只发布入口和配装界面，推送 Git 不会替换线上 Worker 或清空 D1。

## 玩家如何保存

- 默认只用本机进度。「存档 → 开启云存档」将当前赛季的已解锁编号保存到云端。首次使用请把恢复码保存在浏览器之外。
- 在其他设备选择「输入恢复码」。预览合并数量，确认后合并已解锁项。原本用本地 HTML 的玩家先在原文件开启云存档，再到线上输入恢复码，也可以使用 JSON 备份迁移。
- 修改立即写本地。联网时合并短时间内的操作，断网或服务暂时不可用时保留待同步项。清除浏览数据前确认显示「已同步」。断开本机不会删除进度。导入 JSON 只添加解锁，导出不含恢复码。
- 恢复码相当于读写凭证。任何持码人都能更改或删除这份存档。连接中的设备会在浏览器本地保存恢复码，请勿在公用设备保持连接。若所有设备均已断开且遗失恢复码，站方无法找回。定期另存 JSON 可提供独立备份。

## 数据与权限

D1 记录恢复码的 SHA-256 摘要、赛季、已解锁的方案编号、修订号和更新时间。恢复码由 Worker 随机生成，只有首次创建时返回明文。后续通过 Authorization 请求头传递。恢复码不进入 URL、导出文件或站内搜索。页面不加载分析脚本，接口响应禁止缓存。

使用 HTTPS POST，以赛季和凭证摘要为联合主键。写入必须附带当前修订号和增删项。版本冲突时只重放本机未确认的操作。同一编号发生冲突时以最后成功同步的操作为准。其他设备修改过的编号保持云端状态。删除还需要明确的删除确认及正确版本号。接口限制请求体大小、来源、编号集合与请求频率。离线文件使用空来源，不依赖 Cookie 或来源进行身份认证。

## 构建与验证

在仓库根目录使用 Node 22.13 或以上版本。

```sh
node cloud/schema-save/stage.mjs
node --test tests/schema-save.test.mjs
```

构建产出本地单文件 `artifacts/schemas/方案速查.html` 和核对页。部署只从 `artifacts/schema-dev/site/` 读取两份 HTML 和响应头配置。不要把整个 artifacts 目录发布到站点。

- `catalog.json` 保存共生赛季的解锁项、价格、可用武器和面板数据。更新时复核方案编号和别名。
- `ids.json` 是允许同步的编号清单，包括本赛季的旧编号。更新清单时保留历史项，避免旧存档丢失。未知编号仍保留在本地和 JSON 备份。
- `art.json` 保存速查专用渲染和配件反光图，其余图片从仓库已有资源读取。核对页也复用这些图片。
- 新赛季应单独设置赛季标识和对应编号清单，不覆盖原赛季。数据库迁移只追加新文件。

## 部署

复制 `wrangler.example.jsonc` 为同目录的 `wrangler.jsonc`，填写自己的域名和 D1 数据库标识。实际配置、凭证和 Wrangler 本地状态均不提交。新环境应使用独立的 D1 数据库。生产更新沿用原数据库，先核对绑定和路由。

在 `cloud/schema-save/` 下使用 Wrangler 4 并完成 Cloudflare 登录。先运行本地服务。

```sh
wrangler d1 migrations apply uesc-schema-save --local
wrangler dev --ip 127.0.0.1 --port 8789 --local --infer-origin-from-routes=false
```

打开 `http://127.0.0.1:8789/schemas/`。在独立浏览器中确认创建、恢复、合并、断网重连、清除本地数据后恢复及导出备份。确认生产环境绑定后再发布。

```sh
wrangler deploy --dry-run
wrangler d1 migrations apply uesc-schema-save --remote
wrangler deploy
```

若云服务不可用，保留现有本地 key 和待同步进度，先检查 Worker 路由、D1 绑定和额度。不要用新建数据库来修复连接问题。
