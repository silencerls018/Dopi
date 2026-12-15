# 构建 Dopi 0.19.19 · Windows x64

日常使用可直接下载[发布页的安装包](https://github.com/silencerls018/Dopi/releases/tag/v0.19.19)。本页供想从源码启动或核对发布版本的开发者使用。

## 启动

1. 取得 [v0.19.19 完整源码](https://github.com/silencerls018/Dopi/archive/refs/tags/v0.19.19.zip)，解压到本地 NTFS 磁盘，保留根目录和子目录结构。请预留至少 8 GB 空间，编译和打包需要更多空间。
2. 在仓库根目录运行 `启动-Dopi.cmd --prepare-only`。首次准备需要联网或匹配的离线依赖。启动器会安装或核对所需组件，并在 `.runtime` 中建立运行环境。
3. 双击 `启动-Dopi.cmd` 打开应用。源码启动与安装包可分别使用，项目目录请自行备份。

## 对照 Windows 发布版本

本次构建使用 Node.js 26.12.1、pnpm 10.8.1、Electron 45.7.0 和 [Hermes Desktop 1.0.3](https://github.com/NousResearch/hermes-agent/tree/0d1146454c1f98757ec420f14ab480c29dc8367e)。安装包为子进程附带的 Node.js 24.22.2 由[准备脚本](../scripts/runtime/prepare-node-runtime.cjs)下载并校验。

启动器默认选择兼容的 Hermes 稳定版本。要复现本次依赖选择，在**全新的源码目录**首次准备前创建 `.runtime/hermes-deployment.json`，使用无 BOM 的 UTF-8 保存以下内容。已有运行环境请另建目录，不要覆盖用户设置。

```json
{
  "schema": 1,
  "version": "1.0.3",
  "sha": "0d1146454c1f98757ec420f14ab480c29dc8367e"
}
```

然后回到上面的第 2 步，保留这次版本选择。Hermes 的桌面依赖由启动器准备，直接跳过准备步骤单独编译 Electron 可能缺少依赖。

在已准备好依赖，且 Node.js 和 pnpm 可用的 Windows x64 开发终端中，进入 `oxlyc` 目录执行以下命令。

```powershell
pnpm run test:packaging
pnpm run build:renderer
pnpm run build:electron
pnpm exec electron-builder --win --x64 --publish never --config.electronDist=node_modules/electron/dist
```

发布版本使用空的提示词库种子。打包时请遵循[资源与隐私清单](release-packaging-policy.md)，将构建输出与源码、项目和个人运行目录分开。安装包校验值适用于发布页提供的原始文件，重新构建时换行格式、依赖环境和打包时间都可能影响哈希值。
