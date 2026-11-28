# Antigravity 账号与 Hermes 工具

生产链路为：官方 Antigravity CLI 账号登录 → 官方 MCP SDK 传输 → Hermes 执行器 → 原 MCP 请求返回真实结果 → 模型继续。账号额度和凭据仍由官方 CLI 管理，不转换成其他供应商的 API Key。

每个工作进程使用临时原生项目，只注册本轮 Hermes 提供的工具，并将模型看到的别名映射回 Hermes 原工具名。切换模型会结束旧工作进程，以已保存的历史和真实工具回执启动新进程；同一模型的后续工具结果复用等待中的会话。

长输入将当前任务置前，完整历史存入会话内只读资源。大工具结果以 `hermes_result_resource` 返回，通过 `read_resource` 逐页读取 `next_uri`；`list_resources` 只列出本会话资源。资源不解析本机文件或网络 URL。模型工具权限仍限定在本轮 Hermes MCP，不放开 CLI 文件或命令执行。

分页活动由 MCP 服务端报告为有效进展，避免 CLI 合并输出帧造成假超时。错误不伪装成工具执行成功；历史失败状态也不作为打开聊天失败的依据。

## 验证

```sh
pnpm exec vitest run electron/ai/antigravityAgent electron/ai/qoderAgent/continuousSession.test.ts
node tests/ux/hermes-bot-failed-turn-reopen.e2e.mjs
```

真实协议验收需要设置 `OXLYC_HERMES_PYTHON`、`OXLYC_HERMES_SOURCE` 为已验证运行时路径：

```sh
pnpm exec tsx scripts/verify-antigravity-mcp.mts --live --large
```

此命令使用已登录账号，消耗模型额度，但工具只操作临时测试目录。它组合长历史、大结果分页、Low → High 切换和四次真实 Hermes 回执，不运行用户项目中的创作任务。去掉 `--live` 会使用官方 MCP 客户端模拟模型端，Hermes 执行器仍真实运行。一次验证通过不代表所有模型和真实创作任务均已验收。
