# 工作中补充消息的适配与验证

“立即发送”指现在提交给正在运行的任务。接收、开始处理和完成要求是三个不同的状态。客户端需要提供当轮可用的通道，并对具体补充给出接收证据。未收到确认时保留原文，由用户核对后决定是否重试。

## 连接检查表

| 入口 | 工作中可用的操作 | 生效条件及接收证据 | 本次验证范围 |
| --- | --- | --- | --- |
| Codex | 立即发送 | 调用 [turn/steer](https://learn.chatgpt.com/docs/app-server)，指定原生线程和当前回合。返回的 turnId 须一致 | 实际 0.179、0.180 客户端与本地模拟模型，核对同一轮后续请求，另测错轮及已结束 |
| Hermes | 立即发送 | 网关声明 [run_steer](https://hermesagent.com/docs/user-guide/features/api-server)，有活动 runId，返回 accepted 且 runId 一致。终态返回未处理的 pending_steer 时归还对应消息 | 实际 1.0.0 网关与本地模拟模型，核对工具调用后的请求。未处理退回使用模拟终态 |
| MiniMax Code | 立即发送 | 连接声明 mcode/session/steer，原任务已开始，回执 mode 为 steered，返回非空 turnId，后续回执须与首次一致 | 实际 0.8.8 握手与闲置拒绝，运行中回执模拟 |
| Gemini（Antigravity） | 立即发送 | 识别 [Antigravity ACP](https://antigravity.google/docs/ide/extensions/acp/) 且能力未禁用。同一会话并行提交，等待可区分的用户消息回显，或对应请求成功结束 | 实际 1.6.4 连接标识，运行中回执模拟 |
| WorkBuddy | 立即发送 | 支持 session/steer，要求 steered 成功和同会话、同消息 ID 的实时回显，过滤回放及子任务 | 实际 2.191.3 空会话与闲置拒绝，运行中回执模拟 |
| Qoder | 立即发送 | 声明 msg_lifecycle_v1。立即以 [next](https://docs.qoder.com/cli/sdk/input-modes) 投递，下一处可接收时处理。只有同一会话、同一 UUID 的 started 或 completed 才确认。queued 不算 | 实际 CLI 1.2.6 初始化，SDK 1.0.53、1.0.63 使用隔离传输测试生命周期 |
| TRAE CLI | 立即发送 | [官方 ACP 扩展](https://docs.trae.cn/cli_agent-client-protocol)声明 steering.supported。指定闲置时拒绝，只有 _session/steering 返回 injected 才确认 | 协议模拟，未安装对应企业版 CLI |
| TRAE CN 桌面版 | 停止并补充 | 当前连接只能验证单条回复，尚不能确认 v5 运行中追加。等待旧任务清理成功，核对新消息 started 和 messageId | 3.4.44 客户端接口核查，模拟停止及提交 |
| 豆包桌面版 | 停止并补充 | 桌面连接确认原任务停止，同一对话收到新的任务标识后确认 | 147.0.7727.149 桥接检查，模拟停止及提交 |
| 豆包官方 CLI | 停止并补充 | 先取消并等待子进程退出，再恢复会话，等待新消息开始处理的事件 | 协议模拟，未安装对应 CLI |
| ZCode | 停止并补充 | 活动任务不接受第二条 session/send。先等 session/stop 成功及旧进程清理，恢复后等新提交 | 桌面 4.2.1、CLI 0.18.4 接口核查，模拟停止成功、失败、超时 |
| Dopi API | 已排队 | 当前流式接口无法修改已提交的请求。正常完成后使用排队时保存的配置启动下一轮 | 本地请求路径与隔离界面回归 |

不凭客户端名称或通用 [ACP 支持](https://agentclientprotocol.com/protocol/v1/prompt-turn)启用追加。当前版本不声明相应能力、连接尚未准备好或已结束时，保留队列。受限写入任务不可中途改变操作范围。涉及文件、一次性规则或独立任务时，不把原任务的输入重新用于停止后的新请求。

## 回归检查

1. 用隔离会话发送首条消息。确认之前没有立即发送入口，确认后点击只提交一次。核对原生任务标识，没有隐式取消或另开会话。验证另一项目、画布、智能体和会话看不到本条队列。
2. 在开始回执前后分别补充，分别测试修改、取消修改、删除、双击、原回复提前结束、错误回执、主动停止、恢复重试和冷启动。旧回执不得确认下一次发送。
3. 收到失败或超时后检查原文仍在，编辑保存不会自动补发。对 Hermes 模拟终态退回多条同文和多行消息。原文、顺序及活动记录可恢复，队列满时在聊天里保留原文和失败说明。
4. 对停止路径，检查旧任务仍在停止时不会提交新请求。停止失败或新消息缺提交证据时，保留待核对状态。显式修改资产目标时另行验证权限和目标。

界面测试使用真实 React 组件、独立会话和模拟桌面接口，入口在 `tests/ux/canvas-assistant-queue.e2e.mjs`、`canvas-followup-receipts.e2e.mjs`、`canvas-hermes-controls.e2e.mjs`、`canvas-asset-feedback.e2e.mjs` 和 `canvas-pet-connect.e2e.mjs`。接口测试位于 `electron/ai/nativeCanvas`、`electron/ai/hermes` 和 `src/workbench/generationCanvas/agent`。未在用户项目或付费模型上执行验证。
