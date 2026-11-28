# CNB 安装包更新

软件「设置 → 关于」通过 electron-updater 检查 CNB Release 安装包。它不会拉取 Git 分支，也不会覆盖源码工作区。源码启动时仍提示使用安装版检查更新。

## 固定发布入口

- 仓库：`https://cnb.cool/oclyc/newoxlyc`
- 发布页：`https://cnb.cool/oclyc/newoxlyc/-/releases`
- 更新附件目录：`https://cnb.cool/oclyc/newoxlyc/-/releases/download/latest/`

这里的 `latest` 是约定的固定 Release 标签，需要在首次发布安装包时创建；它不是 `v7` 分支，也不依赖 CNB 自动把“最新版本”映射到这个标签。之后维护该 Release 的更新附件。若需要保存历史安装包，可另外创建 `v0.20.0` 等版本 Release。

当前只配置入口和文件约定，没有创建 Release、上传安装包或改动仓库可见性。发布前必须确认附件允许目标用户下载；公开分发时，应测试未登录浏览器也能获取 `.yml` 和安装包。不要把发布账号的令牌打进应用。

## 文件名

`package.json` 的 `build.artifactName` 为 `${productName}-${os}-${arch}.${ext}`：

| 系统 | 安装包 | 更新信息 |
| --- | --- | --- |
| Windows x64 | `oxlyc-win-x64.exe` | `latest.yml` |
| macOS Apple Silicon | `oxlyc-mac-arm64.dmg`、对应 `.zip` | `latest-mac.yml` |
| macOS Intel | `oxlyc-mac-x64.dmg`、对应 `.zip` | `latest-mac.yml` |

Windows 当前只构建 x64；没有启用 Windows ARM64 或 Linux 安装包。macOS 当前未配置签名，保留打开发布页手动安装的流程。

软件版本来自 `package.json.version` 和打包产生的更新信息，不靠文件名推断。因此每次正式发版都必须递增版本号。不要打包后手动重命名附件，也不要手写或混用不同构建的校验值。

## 以后发布时

1. 更新 `package.json.version`，完成代码验证并构建：`pnpm run build`。
2. 在对应系统构建安装包，例如 Windows：`pnpm exec electron-builder --win nsis --x64 --publish never`；macOS：`pnpm exec electron-builder --mac --arm64 --x64 --publish never`。
3. 从构建输出目录收集安装包、`.blockmap` 和 `latest*.yml`。macOS 的两种架构需在同一次构建中产生，保留配套的 `.zip` 和合并后的更新信息。
4. 在 CNB 的固定 `latest` Release 中上传这些文件，并在发布描述中记录版本号和对应提交。generic provider 不负责自动上传 CNB。
5. 更新固定文件名期间暂停该发布入口的分发或安排维护窗口，避免旧更新信息与新安装包短暂不匹配。先上传安装包及 `.blockmap`，最后上传同一次构建的 `.yml`，完成后恢复分发。
6. 用已安装的旧版本检查、下载并验证更新。源码测试、构建通过不等于已经完成真实安装升级验收。

首次发布前，更新检查可能返回找不到附件；界面会显示暂未找到更新包，不会把它误报为“已是最新版”。权限错误和网络错误也会显示原因。

参考：[electron-builder 自动更新](https://www.electron.build/v26/docs/features/auto-update/)、[CNB Release](https://docs.cnb.cool/zh/build/internal-steps/git/release.html)、[CNB OpenAPI](https://docs.cnb.cool/zh/develops/openapi.html)。
