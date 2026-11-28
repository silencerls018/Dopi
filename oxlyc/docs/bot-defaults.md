# 内置 BOT 人格与技能

程序随附资源是默认版本；Hermes profile 中的副本是用户可编辑版本。新安装与“恢复默认”使用同一份资源，不从开发机的运行目录、聊天记录或长期记忆生成默认值。

依据 Hermes 官方 [SOUL 指南](https://hermes-agent.nousresearch.com/docs/guides/use-soul-with-hermes) 与 [文件职责](https://hermes-agent.nousresearch.com/docs/user-guide/which-file-does-what)：SOUL 保存身份、表达风格和判断原则；操作步骤、工具路由、交付格式放在对应 skill 及其 references/scripts。使用当前官方 `skills.auto_load` 加载入口技能，旧 `always_load` 只用于迁移。

默认资源覆盖主 BOT、五个剧组岗位、分镜师、Blender 大师、剧宝和镜仔。来源为 `resources/bot-personas`、`film-crew-profiles-v2`、`standalone-storyboard`、`blender-bot`、`drama-bot`、`visual-director-bot`，由现有 `resources/**` 打包规则发布。各角色的专业资料、工具接入和创作能力保留。

- 正常启动保留用户修改。已知旧版默认通过文件哈希迁移并备份；自定义内容不当作默认覆盖。
- BOT 编辑页复用官方编辑器和确认弹窗，恢复当前项目的对应 profile。设置页原有岗位恢复入口沿用原有公共岗位及当前项目范围。
- 恢复前备份人格、配置和将替换的内置技能目录；完整恢复 references、scripts 和模板。独立安装的其他技能、模型凭据、历史、记忆不重置。镜仔技能内的 `state`、`projects` 保留。
- 人格变更在新会话中生效。更新 Electron 主进程、preload 或内嵌官方界面后需正常退出并重启应用。

技能中心继续使用官方目录、选择器与安装处理。官方站点的 CSP 允许 file/localhost 祖先，但不允许自定义协议，因此内嵌官方 renderer 由仅绑定 127.0.0.1 的静态资源服务承载；服务只读取随包 renderer，使用随机路径与 Host 校验，不提供项目文件或 API，不改写远端安全响应头。

验证覆盖默认文件迁移、新安装、编辑保留、显式恢复及项目隔离；真实 Electron 验证官方技能中心和恢复按钮。原生 Hermes 加载验证不调用模型，不等于创作质量评测。
