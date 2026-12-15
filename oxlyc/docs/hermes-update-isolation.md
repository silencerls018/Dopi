# Hermes 核心与页面的更新边界

Hermes 可通过设置中的“稳定 / 最新”通道更新。每次应用内更新先为目标官方提交构建同版本的
核心和嵌入界面，验收后共同发布部署选择。`hermes-desktop.json` 是随 Oxlyc 发布的基线；
已验收的较新部署优先，构建不单独跟随核心更新 marker。
页面源码和 npm 依赖放在 `.runtime/hermes-desktop-sources/<sha>`，与核心缓存分开；
核心更新、缓存清理和回退不会改动这份页面源码。

首次构建会下载固定提交并用 `npm ci` 安装桌面依赖，需要网络和额外磁盘空间；后续复用缓存。
页面入口同时识别旧的 `SkillsView` 和新的 `CapabilitiesView`。未知入口会明确报错。
Skills 适配在 `scripts/hermes-skills-embed.mjs` 中集中识别已知官方结构：旧版 iframe picker
保留消息来源校验和本地 frame 桥接；新版 `SkillCatalog` 原样使用官方组件及其 profile API。
BOT 的 Skills Hub 仍需 frame 适配。旧文件缺失只有在官方原生目录及其消费者均存在时才接受，
未知结构会在修改源码缓存之前报出兼容性错误，不能通过无条件跳过缺失文件来隐藏功能损失。
应用内更新让 Vite 直接写入本次更新独有的候选目录。验证入口和配套资源后才发布到正式目录，
避免 Windows 在编译完成后仍占用输出目录时，因重命名失败而中断升级。日常构建也先完成临时产物再替换正式页面。
构建产物中的 `oxlyc-build.json` 记录实际提交与适配入口，缺少记录的旧缓存必须重建。

公开页面入口和分组列表使用目标源码自带的 TypeScript 解析器检查语法结构，不依赖整行源码相等。
官方原生分组行只检查组件导入及 `key`、`name`、`onOpen`、`onDelete` 接口；新增属性、顺序、
引号、空白、导入别名及官方删除实现的内部重构不会触发旧补丁，也不会改写官方组件。
缺少必要回调、重复包裹或覆盖回调的未知 spread 仍会明确报错。旧版没有原生操作入口时才补充菜单，
重复构建不会重复插入。入口识别支持具名函数、箭头组件和本地具名导出，不把注释或类型当成实际接口。
需要改写源码的其他补丁仍按各自接口验收；此检查不能保证任意未来版本的行为兼容。

源码版构建先检查官方 `engines.node`，依次检查 `OXLYC_NODE_EXE` 和当前 Node；Windows 上不匹配时复用已安装的
Hermes `tools/node-*` 中满足要求的构建工具。npm 和 Vite 使用同一选定 Node，不改系统 PATH 或当前 Agent。
没有匹配工具时明确提示所需版本，保留旧部署；安装版继续使用其已验证载荷里的工具链。
解析器来自候选桌面依赖，因此安装候选 npm 依赖必须先于运行源码适配脚本。

核心更新先准备目标提交、候选界面和独立依赖环境，再用临时 home 验证实际网关及管理接口。
确认当前 BOT 没有运行中或排队的消息后，通过官方暂停流程切换。Git 安装也使用检查时的准确提交归档，
不再原地更新唯一的旧源码目录。安装后验收 Runs 协议，以及技能、工具集、MCP 管理接口的
只读响应；失败时恢复旧核心，并再次验收，只有通过才报告恢复成功。
当聊天网关的会话列表超时，更新器会向同一运行中的网关查询 `active-work`，并通过 Hermes 的只读存储接口
检查该角色是否有待处理消息或工作进程。只有确认网关身份、角色归属和空闲状态后才会继续。
源码版更新和安装版共用 `restartForUpdateValidation` 完成切换后的重启与接口验收；
升级与回退都保持外部请求关闭，直到部署提交或旧版本恢复完成。普通 `restart` 仍禁止在更新期间调用。
下载、界面构建或候选验收失败不会重启正在使用的核心。发布时保留已打开页面引用的旧资源。

源码版安装候选 Python 依赖时，在临时目录解包目标 Hermes 锁定并校验的 uv，
用它安装到指定虚拟环境。更新、重试和回退都复用下载缓存，无需替换旧 PM 工具目录里的 Python。
多角色网关可能在开放健康接口前逐个发现 MCP 工具。Dopi 按已配置的角色数给冷启动预留时间
（2 到 15 分钟），健康和能力探测通过后即可使用。

发布维护时，修改 `hermes-desktop.json` 后必须运行完整构建和内嵌页面测试。
版本固定和接口验收不能保证未来 Hermes 所有行为都兼容；接口检查不执行模型任务、
第三方 MCP 连接或付费生成。候选依赖独立安装；生产切换仍应保留数据备份和旧版本恢复路径。
失败恢复本身若遇到网络、依赖或进程问题，会明确显示恢复失败。

验证命令：

```powershell
pnpm run build
node node_modules/vitest/vitest.mjs run scripts/hermes-desktop-build.test.mjs scripts/ensure-build-fresh.test.mjs electron/ai/hermes
node node_modules/vitest/vitest.mjs run scripts/hermes-skills-embed.test.mjs
node tests/ux/hermes-capabilities-embed.e2e.mjs
node tests/ux/hermes-board-embed.e2e.mjs
node node_modules/tsx/dist/cli.mjs scripts/smoke-hermes-desktop-compatibility.mts
```

浏览器测试使用模拟 API；最后一条通过临时 Hermes home 启动实际本地管理后端，
仅发出读取请求，不调用模型、不使用用户的项目与角色配置。

更新发布前可设置 `OXLYC_HERMES_CANDIDATE_CONFIG`，指向包含 `python`、`source`、`desktop`、
`version`、`sha` 的本地 JSON，再运行以下验收：

```sh
node tests/ux/hermes-runtime-022-desktop.e2e.mjs
node tests/ux/hermes-bot-authority.e2e.mjs
node tests/ux/hermes-groups-desktop.e2e.mjs
node tests/ux/bot-global-models-desktop.e2e.mjs
```

这会在独立 Electron 和临时 home 中验证候选的实际 API、技能界面、角色路由、会话持久化、
项目隔离和重启恢复，不修改正式部署。`OXLYC_HERMES_TEST_OUTPUT` 可指定证据目录。
BOT 和模型切换测试使用本地 HTTP 回复服务，覆盖正式投递回执、自动续接、群聊成员回复、全局与个体切换优先级，以及当前回复保留旧模型、下一条使用待切换模型。
候选验收不代表生产更新已成功；切换后还需核对真实版本、部署 SHA、数据及后续更新检查。
