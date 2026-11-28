# WorkBuddy 本机文本接入

登录检测与生成使用用户选定安装中的原生 CLI。2026-10-12 验证的 WorkBuddy 已对桌面登录凭据做静态加密；独立 CLI 若缺少原生凭据引导，仍能创建 ACP 会话及读取缓存模型列表，但生成会返回 `Authentication required`。不能把会话创建成功当作登录恢复成功。

`resources/native/workbuddy-credential-bootstrap.cjs` 在同一个 WorkBuddy 进程内调用其原生存储绑定和安装内的凭据模块，经 CLI 原有的一次性命名管道完成引导。引导包含本进程 PID、随机会话 ID 和随机票据；收到匹配确认后清理临时密钥。账号登录文件和 keyblob 继续由 WorkBuddy 管理，oxlyc 不复制或改写它们，密钥与账号令牌不写入 oxlyc 配置、日志或模型提示词。

登录检测先创建原生会话，再检查已恢复的账号状态；这个检查不发送生成请求或触发登录操作。原生账号接口的响应仅在检测内存中处理，返回给界面的状态不包含账号凭据。未登录时明确报告需要登录，缓存模型列表不会使检测误报成功。

生成继续保留独立工作目录、禁用内置工具、严格 MCP、关闭用户设置与 hooks 等限制。工具提议仍由 Hermes 执行，真实工具回执返回原会话；文字、思考与工具进度继续为静默期限续期。

安装内的引导接口属于 WorkBuddy 实现，更新后若接口缺失或确认失败，会明确报告版本兼容错误。不能通过关闭凭据加密或导出账号 token 绕过失败。

2026-10-17 的 WorkBuddy 5.8.3 / CLI 2.161.0 将凭据辅助函数移至 `app-lifetime-job.js`。适配器通过官方 `credential-protection-bootstrap.js` 初始化，以保留的函数名查找导出，仍兼容旧 `process-cpu-sampler.js` 布局。新版安装只包含 lite bundle，使用官方的 `CODEBUDDY_FORCE_LITE_WB_BUNDLE` 分流；ACP 通过 `--serve --acp-transport stdio` 启动，HTTP 仅绑定随机本机端口并保留官方默认认证。一次性 readiness 管道校验 PID、随机票据与会话 ID 后确认，进程退出时清理。模型刷新扩展明确返回 `web-ui-only` 时采用标准 ACP 模型清单；其他失败继续提示。

该版本最初实机登录恢复后返回了 9 个安装包默认模型，共享配置当时也尚未同步账号清单。重新打开官方 WorkBuddy 完成同步后，同一检测返回 21 个选项（20 个官方目录选项及 1 个原生自定义项），包含 `hy4-preview`。有效的共享文件不能单独证明账号模型已同步；若其默认模型集合仍与安装包一致，保留清单可能不完整的提示。模型目录读取成功不代表全部模型能生成或账号有额度，不自动替换用户选择。此次验证没有发送生成请求。

验证：`pnpm exec vitest run electron/ai/workbuddyAgent electron/ai/qoderAgent/continuousSession.test.ts`。真实安装已验证 Hy3 的最小文字生成，以及安全探针工具提议与原会话回执。代码构建后需重启 oxlyc，在 AI 与模型设置中刷新 WorkBuddy 检测，再重新发送原失败请求。
