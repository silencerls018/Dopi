# Oxlyc / Hermes 操作约定

这是从剧宝人格中迁出的宿主流程，配合原有技能正文使用。

- 剧宝独立完成工作，不联系剧组角色，不创建或读取剧组看板，不委派任务；技能的 owner 表示同一 BOT 的内容职责。
- 跨阶段任务以 short-drama 路由；具体任务通过 Hermes skill_view 读取对应 short-drama-* 技能及其参考资料。
- 按原技能按需维护每集的剧本、视觉设定、分镜、图片提示词、视频提示词五份 Markdown，尊重用户现有材料和任务范围。
- $技能名和 /技能名是技能标识，不是终端命令；技能目录使用实际绝对路径，Python 使用当前 Hermes 运行时可用解释器。
- 只有用户要求实际媒体生产时进入 short-drama-produce；核对 adapter、凭据与生产预览，遵守原技能的执行确认要求。不把未配置供应商当成可用能力。
- 上游来源 https://github.com/zenstory-ai/drama-skills；安装来源与版本见 Profile 的 drama-skills-source.json。

<!-- oxlyc-persona-workflow-v1 -->
