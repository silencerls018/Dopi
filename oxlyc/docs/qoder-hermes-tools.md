# Qoder 与 Hermes 工具调用

画布助手的账号连接和 Hermes 的 Qoder 兼容接入都使用本机官方登录。网页提示登录成功后，Dopi 重新验证客户端账号并读取实时模型目录。仅向用户提供官方目录中可用的模型。已确认登录但目录为空、全部禁用或读取失败时，保持已登录状态并提供重新读取入口。检查客户端版本和账号不提交推理请求。

独立 CLI 1.1.80 及更早版本和旧 IDE 的 worker 入口使用兼容 SDK。新版 CLI 通过官方 daemon 接口接入，账号验证和每次对话各自绑定独立进程，结束时释放。程序不会在失败后用另一套协议重放用户请求。SDK 依赖由锁文件固定，安装包不附带第三方客户端或账号。

发布验证可在 Electron 主进程中用独立用户目录运行 `scripts/verify-qoder-sdk-preflight.cjs`，可传入实际安装包的 `app.asar/dist-electron` 路径。在隔离的全新用户目录中设置 `DOPI_QODER_EXPECT_SIGNED_OUT=1` 可验证明确的未登录状态。真实账号验证会比较画布与官方会话可用的模型标识，不打印账号、令牌或模型名称。模型数为零不代表可以发送消息。

Windows 自动检测运行中的 Qoder / Qoder CN、安装注册表（含图标路径）、PATH 和默认目录；打开或返回设置页时自动复检，也可手动选择非默认位置的 `Qoder.exe` / `Qoder CN.exe` / `qodercli.exe`。手动选择失效时报告错误，不偷偷改用另一套安装。恢复自动检测会清除手动路径。配置保存在 OXLYC 的 `qoder-agent.json`，不修改 Qoder 本身设置。

Qoder 本机端点接收 Chat Completions 的 `tools`、`tool_choice` 与完整调用历史。一次工具循环使用同一个 Qoder 进程与本机 MCP 镜像。收到原生工具调用后，向 Hermes 返回 `tool_calls`，同时让 Qoder 等待 MCP 结果；Hermes 执行后，下一次请求中的真实结果回到原进程继续生成。镜像不执行工具、不生成虚假成功回执。Hermes 继续负责真正执行、项目归属、任务领取与审批。

普通文字聊天保持原行为。工具调用支持流式和非流式，支持 `auto`、`none`、`required` 和指定函数；同时到达的独立调用可一起转交 Hermes。工具尽量保留真实名称，超长名称使用稳定哈希后缀，不用随列表顺序变化的 t0/t1。Qoder 默认的编程角色被简短执行角色替换，实际角色指令仍完整传入。

复用前校验工具调用 ID、完整历史、系统指令、工具定义、模型与安装入口，变更时安全重建会话，不跨项目串话。模型响应默认在连续 5 分钟没有有效进展时超时；文字增量、原生思考增量、工具参数生成及真实工具提议会续期，持续推进的响应没有 5 分钟总时长上限。无关心跳、空增量和其他会话的消息不续期；上游完全不提供进度时仍受静默期限约束。收到成功 result 即结束本轮，不依赖子进程退出。工具结果等待最多 2 分钟，同时保留最多 12 个会话。结束、错误、取消、闲置过期及退出应用都会清理进程和临时监听。日志 `[qoder-session]` 记录是否复用、耗时、首末有效进度时间、进度类型与工具名，不记录思考或剧本正文。内置文件/终端工具仍关闭，用户或项目的其他 MCP 不加载。

本机 Codex、WorkBuddy 与 Antigravity 的响应等待也采用进度续期；各后端按自己的原生协议识别有效事件。普通 API 服务和上游平台自身的超时配置独立于这条本机规则。手动取消始终立即生效。

建卡时把 JSON 任务信封的顶层路由字段转换为统一行字段并保留原文，使原文快照和导演任务绑定一致。JSON 转义错误在创建前明确报错，不再生成无法识别的根卡。

正文中的 `<tool_call>` 不会被解析执行。`required` 模式未收到实际 MCP 调用时明确报错。此适配不代表 Qoder 已支持图片输入或所有模型参数；当前输入内容以文字为主。

验证命令（在 oxlyc 目录）：

- `node node_modules/vitest/vitest.mjs run electron/ai/qoderAgent/`
- `node node_modules/tsx/dist/cli.mjs scripts/smoke-qoder-tools.mts`：真实 Qoder 调用与结果回传，消耗登录额度，不执行生产工具。
- `node node_modules/tsx/dist/cli.mjs scripts/smoke-qoder-hermes.mts`：真实 Hermes agent 在独立临时 HERMES_HOME 建立、读取一张 blocked 测试卡；不派工生产任务。临时目录保留用于检查。
- `node --import tsx scripts/smoke-qoder-creative.mts`：真实读取原文 → 生成并保存 15s/30s 两版 → 读回 → 最终回复，只写临时目录；`--cold` 对照逐轮重启，默认模型 Auto。2026-09-19 单次配对样例为连续会话 23.8 秒、逐轮重启 77.8 秒；这是小样例，不能代表完整剧组流程或服务端长期性能。

参考：[Qoder MCP 配置](https://docs.qoder.com/cli/mcp-reference)、[CLI 参数](https://docs.qoder.com/cli/cli-reference)。

## 2026-10-20：BOT 状态和公开思考

当前运行路径使用官方 `@qoder-ai/qoder-agent-sdk` 的 typed messages、初始化协议和账号鉴权；模型目录由 SDK 读取。Hermes 仍负责工具执行和历史。

SDK 的 `thinking_delta` 通过 Chat Completions `reasoning_content` 进入 Hermes 原生 `reasoning.delta` 和可折叠思考组件。完整 assistant 消息中的 thinking 只在该消息没有流式 thinking 时补发，正文和思考分别去重。仅显示模型公开返回的内容；某个模型没有返回时，不补造分析文字。

`system/model_queue_status`、`api_retry`、`status` 经请求级观察器传到 Electron 的内存状态表，再按项目、profile home 和物理会话 ID 转发给 BOT。独立的 `oxlyc-provider-activity` 插件使用 Hermes 官方 `llm_request` middleware，只给 `http://127.0.0.1:49253/v1` 添加本地路由头；内置和用户新建的 BOT 都会安装，不需要启用剧组工作流。不修改 Hermes 核心，也不把排队消息放入模型正文、思考或历史。切换 BOT 从会话快照恢复在途状态；上下文压缩后使用官方 `session.info.stored_session_id` 跟进身份。

聊天状态栏区分等待响应、模型排队、重试、思考、准备工具调用、工具执行、整理上下文和生成回答。没有上游依据时只显示等待；服务端排队数不是排队名次，没有预计时间就不推算。超过 60 秒无新进展会标为“上次状态”。本轮耗时是本地计时，排队用时/数量是上游上报值。完成、失败、取消均释放请求状态；旧请求不能清掉新请求状态。用户消息排队与模型容量排队保持独立。

验证：201 项相关 Vitest、2 项独立状态插件原生测试、Electron 编译和 Hermes UI 构建通过；隔离的真实 Hermes 运行时收到 3 段 reasoning，完成 4 次真实测试工具执行并复用 1 个 SDK worker。`tests/ux/hermes-provider-activity.e2e.mjs` 使用真实 Electron 和确定性事件检查排队、重试、折叠思考、状态恢复、隔离、完成和取消；拥堵事件为模拟，不宣称重现了线上拥堵。`scripts/verify-qoder-hermes-continuation.mts --live` 可另行验证当前登录模型，消耗账号额度。

参考：[官方流式思考事件](https://docs.qoder.com/cli/sdk/streaming-output)、[SDKModelQueueStatusMessage](https://docs.qoder.com/cli/sdk/references-typescript#sdkmodelqueuestatusmessage)。应用正常重启后加载新适配器和插件；不自动打断运行中的任务。
