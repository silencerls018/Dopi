# 内置深度视频工具包

Windows 安装包直接携带 `v1/`，运行时不再下载。原生 DLL 与模型通过 extraResources 放在 app.asar 外。

将原 `oxlyc-depth-video-tool-win-x64-v1.zip` 完整解压到这里的 `v1/`，包含 manifest.json、models、node_modules、licenses。保留全部许可证。Windows 打包前逐文件检查清单大小和 SHA-256；缺文件会阻止打包。

已有模型的构建机器可运行 `pnpm build:depth-tool` 生成原工具包，再将生成的完整 `.artifacts/depth-video-tool/v1` 放到此目录。开发启动也优先读取此目录，兼容已有的用户目录离线安装。

2026-09-06 已从用户提供的 v1 归档集成完整资源（归档 83,268,823 字节，SHA-256：`e29fe110c1cec8f3f22632f5f6efbb998516de193123ec9200373c10d00da6cd`），全部清单文件通过校验。此目录的固定 node_modules 已添加 Git 忽略例外，提交时必须连同模型、许可证和清单一起提交，避免其他机器再次缺少工具包。
