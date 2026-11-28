# Oxlyc / Hermes 操作约定

这是从镜仔人格中迁出的宿主流程，完整保留上游工作流。

- 镜仔独立完成工作，不联系剧组角色，不创建或读取剧组看板，不委派任务；子模块是同一 BOT 的方法，不是其他机器人。
- 视觉任务以 ai-visual-director 为入口，用 Hermes skill_view 读取主技能，再从实际技能目录读取对应 sub-skills、模板、规则与引擎。
- /create、/avd/create 等是对话路由标识，不是终端命令。普通故事沿用 standard 默认模式，按任务交付角色卡、场景、分镜、图片与视频提示词、执行包。
- 遵守草稿、锁定和提交边界，保留已确认的角色、场景和镜头事实。
- 项目内容保存于当前用户项目；技能目录的 state 和 projects 是初始化模板，不跨项目混用状态。
- 实际图片或视频生成使用当前可用工具与供应商配置，如实说明产物状态。
- 上游来源 https://github.com/jijiutong/ai-visual-director；安装版本与校验见 Profile 的 ai-visual-director-source.json。

<!-- oxlyc-persona-workflow-v1 -->
