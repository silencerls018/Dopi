# 镜仔 · 视觉导演 BOT

原仓库：https://github.com/jijiutong/ai-visual-director

固定版本：`b47f664ca00c50539c5365109e9360f82170972d`。MIT 许可证见 `LICENSE`。
完整仓库保存在 `skills/ai-visual-director/`，包括主技能、8 个子技能、引擎、模板、规则、知识库、示例和脚本。
`SOURCE.json` 记录 205 个上游原始文件的 SHA-256，文件内容与上游保持一致。

应用在当前 Hermes 根目录创建 `profiles/oxlyc-bot-jingzai/`，BOT ID 为 `bot-jingzai`，名称为“镜仔”。
技能和来源随应用资源打包，新机器离线启动即可创建；本地模型与凭据不包含在本目录中。
Profile 内的 `ai-visual-director-source.json` 保存仓库地址和版本，方便查询来源。

删除按钮沿用内置 BOT 的隐藏规则，删除请求由本工具的 `electron/bots/botProfileStore.ts` 拦截。
不修改 Hermes 源码、安装包或升级逻辑；直接操作 Hermes 或磁盘不属于该删除保护范围。

重复初始化保留 BOT 自定义设置、会话与记忆。技能的 `state/`、`projects/` 仅补充缺失文件，
不会覆盖已有状态。BOT 人格指示将实际项目工作内容保存到用户项目，避免不同项目共享状态。
其余内置参考资料按固定版本校验、安装和修复。

更新时从原仓库的明确 commit 重新完整安装，核对全部 Git blob，更新 SOURCE.json 并运行
`node tests/unit/architecture.test.mjs` 和 `node tests/integration/story-to-video-flow.test.mjs`。
