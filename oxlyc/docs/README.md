# 文档索引

这里列出当前维护入口。历史计划、旧交接、审计和研究记录统一在 [archive/](archive/README.md)，不能据其日期以前的结论判断当前实现。

| 要查什么 | 入口 |
|---|---|
| 安装、启动与稳定版本 | [仓库首页](../../README.md) · [Hermes 部署与升级](hermes-runtime-upgrade.md) |
| 产品与日常使用 | [产品说明](../README.zh-CN.md) · [使用指南](user-guide.md) |
| AI 助手与 MCP | [接入与操作](guide/capability-core-cli-mcp.md) · [架构及工具契约](mcp-architecture.md) · [验收与性能](testing/mcp-agent-validation.md) |
| BOT 协作、职责与路由 | [BOT Crew Runtime](bot-crew-runtime.md) · [交付证据读取](crew-delivery-reading.md) |
| 当前剧组规则、模板 | [受管岗位资源](../resources/film-crew-profiles-v2/profiles/) |
| Antigravity 账号与 Hermes MCP | [工具接入](antigravity-hermes-tools.md) |
| Qoder / WorkBuddy 工具接入 | [Qoder](qoder-hermes-tools.md) · [WorkBuddy](workbuddy-hermes-tools.md) |
| 模型与媒体供应商 | [Provider 接入](provider-integration.md) · [LibTV 兼容](libtv-plugin-compatibility.md) |
| 设计系统 | [设计规范](design/oxlyc-design-system.md) · [设计入口](../Design.md) |
| 开发与验证 | [项目约定](../CLAUDE.md) · [工程边界](engineering-rules.md) · [编码规范](coding-standards.md) |
| 画布代码入口 | [Generation Canvas](../src/workbench/generationCanvas/ENTRY.md) |
| 历史版本与诊断 | [版本说明](release-notes/) · [归档索引](archive/README.md) |

`onboarding-trials/` 中含测试使用的接入样本，`licenses/` 含授权记录；它们不是临时文件。`design/`、`workflow/`、`testing/` 等主题目录继续存放各自维护资料。

新增文档优先更新对应入口。一次性排查与完成的计划放入归档，本机日志、截图、测试 profile 和备份放在被 Git 忽略的 `.tmp/`，不要散落在仓库根目录。
