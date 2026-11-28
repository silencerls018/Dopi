# Dopi

Dopi 是一款用于剧本拆解、资产管理和图像、视频生成的开源桌面工作台。

[下载 Windows x64 安装包](https://github.com/silencerls018/Dopi/releases/latest/download/Dopi-win-x64.exe) · [版本说明与 SHA-256 校验文件](https://github.com/silencerls018/Dopi/releases/latest)

## 从源码启动

在 Windows x64 上克隆本仓库，进入仓库目录，双击 `启动-Dopi.cmd`。首次启动会下载并校验开发依赖、编译桌面端，建议预留至少 8 GB 磁盘空间。只准备环境和编译可运行 `启动-Dopi.cmd --prepare-only`。

桌面应用、Electron 主进程、前端和测试位于 `oxlyc/`。Hermes 源码位于 `Hermes/`。使用需要远程模型的功能时，请在应用里配置自己的服务账号。

## 许可证

Dopi 采用 [AGPL-3.0-only](LICENSE)。Hermes 和其他第三方组件保留各自的许可证，见 [Hermes 许可证](Hermes/LICENSE) 和[第三方许可说明](oxlyc/docs/licenses/)。
