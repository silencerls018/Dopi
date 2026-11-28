# Blender 大师与七个专用 skill

此目录是可随程序分发的资源，运行时由 `electron/bots/blenderBot.ts` 安装到 Hermes 的 `blender-u5927-u5e08` Profile。使用用户现有 Profile 名称，避免在原电脑重复创建另一名 Blender 机器人。

包含人格、显示信息、机器人头像及 7 个 skill 的原文、中文版本、脚本、参考文档和技能自带测试。`SOURCE.json` 列出每个安装文件的 SHA-256；Git 的 Windows 换行转换可经过已有完整性校验器还原。各技能原作者信息保留在 `meta.yaml`，Oxlyc 宿主说明单独放在 `blender-core/references/oxlyc-host.md`。

仅补齐缺失文件，保留已存在的人格、技能、模型设置、审批偏好、头像和本地数据；删除原生 Profile 后不会在下一次启动强行重建。新安装从目标电脑的通用文本设置取得初始模型，不会修改通用文本默认；未配置模型时可在 BOT 设置中选择。

本资源不包含原电脑的 `.env`、`auth.json`、完整 `config.yaml`、数据库、聊天、记忆、缓存、工程或连接器安装记录。`config.yaml` 是不含凭据的初始化模板；运行时鉴权由目标电脑自行生成。开发期 `.connector-origin.json` 标记不携带，以免将尚未安装的连接器误标为可用。

Blender 本体、插件和 MCP server 需要在目标电脑实际接通。本资源不安装 Blender、不执行场景操作，也不提供 MiniMax Design 的宿主接口。部分技能的 MiniMax 连接器准备脚本只能在其对应宿主运行；Oxlyc / Hermes 的用法和限制见上述宿主说明。图片与视频生产仍依赖用户配置的供应商及当前批次授权。
