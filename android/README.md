# 马拉松资料站 Android 版

应用包名为 `top.uesc.marathon`，最低 Android 8.0。使用系统 WebView，建议保持其更新。应用只申请联网和查看网络状态两项普通权限。网页使用主站的 HTTPS 地址，外部网页交给浏览器打开。

底栏的「离线速查」优先读取本机已更新的中文资料，首次启动就能读取 APK 内置的资料。没有网络或主页面加载失败时也会打开此页。条目可按中文、英文名和正文搜索，收藏保存在本机。装备、闪刷、合约、阵营升级、百科和日志按 `android/export.mjs` 从网站数据生成。离线图片仅使用已有的物品预览图。3D 地图、完整攻略图、新闻和音视频等内容仍需联网。

Android 1.0.0 用户需要用原签名的 1.1.0 或更高版本覆盖安装一次。旧版联网打开首页时会显示升级入口。请保留旧应用及数据，直接安装即可保留收藏。此后只更新资料时无需重新下载 APK。

## iPhone 和 iPad

使用 Safari 打开网站首页，在分享菜单里选择「添加到主屏幕」。第一次从主屏幕启动时保持联网，首页显示「离线资料已就绪」后即可断网查阅。安装后的资料和收藏保存在当前设备的网页应用里，清理网站数据或移除应用后可能丢失。请勿将其视为云端同步。

主屏幕应用由 `/sw.js` 保存中文资料和缩略图，普通浏览器打开首页不会触发资料下载。更新资料不需要重新添加到主屏幕。

## 资料自动更新

发布资料时照常构建并部署网站即可。构建会一同生成 `/offline/version.json`、`/offline/index.json` 和 `/sw.js`。资料版本取决于条目和缩略图，单独改变构建日期不会触发资料包下载。

- 应用联网打开、回到前台或恢复网络时检查更新。持续在前台使用时约每 30 分钟检查一次。完全退出后等下次打开再检查。
- Android 检查版本清单，主屏幕应用检查包含资料版本的服务工作线程脚本。只有资料变化时才下载新的完整资料包。更新可能使用移动数据。
- 校验版本、字节数和 SHA-256 后再切换。Android 原子写入应用私有目录，主屏幕应用先填充新缓存，再激活并清理旧缓存。下载中断或校验失败可继续读上一次保存的资料。
- 收藏使用条目链接作为标识，调整条目顺序时请保持链接稳定。修改 Android 应用程序或内置阅读器仍需发布新版 APK。变更数据格式时应兼容已发布的阅读器，无法兼容时请升级 `schema`，旧版会保留原有资料。

## 重新打包

Windows 环境使用 PowerShell 7.4+、Node.js 22+、JDK 21、Android SDK Platform 36 和 Build Tools 36.0.0。发布新版时请先在 `android/AndroidManifest.xml` 递增 `versionCode` 并更新 `versionName`。从仓库根目录执行，按实际安装位置设置路径。

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-21'
$env:ANDROID_HOME = (Resolve-Path artifacts/android/sdk).Path
pwsh -NoLogo -File android/build.ps1 -Publish
npm.cmd run build
npm.cmd test
npm.cmd run check:pages-size
```

不带 `-Publish` 时只生成 `artifacts/android/marathon.apk`。带上此参数时，脚本核验资源、签名和原安装包证书后，将 APK 复制到 `source/downloads/marathon.apk`。正常的 Pages 构建会将这个文件放到中英文首页共用的 `/downloads/marathon.apk`，无需在 CI 配置私钥。此脚本不会提交代码或上传文件。

## 签名与验收

网站构建后，可用 `pwsh -NoLogo -File android/test/run.ps1 -Serial emulator-5554` 验证资料更新。请将序列号换为本机临时 Android 模拟器的序列号。测试把本次构建的资料和测试代码推送到模拟器的独立临时目录，验证首次下载、重开、版本不变、断网和校验失败。它不需要签名密钥，也不会操作已安装的应用。

签名文件在 `%USERPROFILE%\.android\uesc-archive\`。原发布者需要安全备份 `release.p12` 和对应密码。密码文件 `release.dpapi` 受当前 Windows 用户凭据保护，单独复制它无法在另一台机器上恢复密码。换机前请在原账户内将密码转存到安全的密码管理器。私钥和密码都不能进入仓库、构建产物或聊天。只有全新应用初次创建签名时才使用 `-InitializeKey`。

- 在测试设备上先打开线上首页，再以飞行模式冷启动，确认本地列表缩略图正常。
- 搜索「强力阻击」，切换装备品质，收藏条目并重启，验证收藏仍然存在。
- 恢复联网，点击「查看网页版」，确认落到同一条目，返回键能回到此前的离线详情。
- 检查两种语言的首页链接均下载同一份签名 APK，并确认应用自己的首页隐藏下载入口。
