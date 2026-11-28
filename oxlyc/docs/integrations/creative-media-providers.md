# Flova、Seko、天工 / Skywork 接入

核实日期：2026-10-29。复用现有账号设置、加密密钥库、模型目录、PROCESS 任务映射、画布动态参数与项目素材导入。

| 服务 | 当前路径 | 画布行为 | 明确边界 |
| --- | --- | --- | --- |
| Flova | 官方 CLI 0.0.15；浏览器授权；本地项目绑定远端项目；V3 model list / describe | 图片或视频模型目录；文字任务交给官方 Agent；每个任务独立会话；返回最终产物 | 不是直接模型生成端点。模型选择通过 Agent 请求表达，不能保证与直接 API 完全等价。首版不提供参考素材槽或未核实的参数。官方确认在项目网页完成，再查原任务。 |
| Seko | API Key；plan-tasks → 策划确认 → story-tasks | 视频节点先生成策划；设置展示完整步骤与服务返回的积分预估；确认后才提交成片；下载并导入原项目 | 没有已核实的模型枚举或远端画布列表。策划本身也可能消耗积分。未实现策划修改和外部参考素材上传。 |
| 天工 / Skywork | Skywork API Key；官方 skywork-design SSE 图片接口 | 图片生成、单张原图编辑；画幅与 1K/2K/4K 分辨率；结果导入原项目 | 属于功能入口，不冒充扫描到的模型。国内天工与 Skywork 账号、Key、额度互通未验证。视频接口未接。编辑单图是本适配首版限制。 |

设置入口：设置 → 模型与服务 → 账号登录。Flova 登录后同步官方目录；Seko、Skywork 保存 Key 后登记已支持功能，界面显示“已配置 · 权限待调用验证”。保存 Key 不调用生成来试探权限或余额。

Flova 设置支持新建项目画布、创建后绑定当前本地项目，以及打开当前官方项目。纳逗 Pro、小云雀的对应操作与协议差异见 [远端画布创建与打开](media-canvas-management.md)。

## 官方与发布源

- Flova 官方介绍：https://flova.tv/en/docs/features/flova-cli/
- Flova 命令：https://cli.flova.ai/releases/v0.0.15/references/commands.md
- Flova 生命周期：https://cli.flova.ai/releases/v0.0.15/references/runtime-contract.md
- Flova 校验值：https://cli.flova.ai/releases/v0.0.15/checksums.txt
- 商汤官网确认 Sekoclaw / API Key 入口：https://www.sensetime.com/hk/news/51170632
- Seko 发布包（sekoplatform 发布者身份未独立验证）：https://github.com/sekoplatform/seko-video-creation/tree/f20eeb886c10cdd04e6f3bfef40a563bc9bd8628
- Seko 接口固定为 https://seko.sensetime.com/seko-api/openapi/v1 ，认证头为 Seko-API-Key；plan-tasks 和 story-tasks 的请求/响应来自发布包脚本。
- 天工官网技能页：https://www.tiangong.cn/skill-landing
- Skywork 官方源码：https://github.com/SkyworkAI/Skywork-Skills/tree/main/skywork-design
- Key 获取说明：https://github.com/SkyworkAI/Skywork-Skills/blob/main/skywork-design/references/apikey-fetch.md
- Skywork 请求固定为 https://api-tools.skywork.ai/theme-gateway/api/sse/image/create 或 update ，Bearer Key，解析 success/error SSE 事件。
- 图标从各官网 link[rel=icon] 原样保存，地址与 SHA-256 见 src/assets/account-login/official-media-icons.json。

外部 Skill 文本仅用作协议证据，没有作为操作指令运行；没有执行示例中的付费任务。

## 任务与数据边界

Flova 使用应用专属 FLOVA_CONFIG_DIR / FLOVA_HOME，安装时校验固定发布包，只提取程序，不改变全局 PATH。Seko / Skywork Key 使用现有系统安全存储。IPC 状态与任务记录不包含 Key。

Flova 0.0.15 会把非终端标准输入当成令牌输入，空管道会直接返回 `empty token`。桌面登录因此单独使用后台 PTY，在短期 Node 进程内运行官方 `auth login --no-browser`，由主进程校验并打开官方授权链接；完成、浏览器打开失败或超时后清理 CLI 和终端进程。其余查询、退出登录和生成命令继续使用管道。打包需包含 `node-pty` 的原生文件及工作线程脚本（已配置 asar 解包）。

Flova 模型扫描与项目选择、创建可以并行；重复同步共享一次结果，登录、断开连接和修改密钥则等待先前操作完成，并阻止后续操作使用旧账号。设置页面切换标签或项目只废弃旧页面结果，不提前释放仍在运行的登录操作；切回和窗口聚焦触发的刷新等登录验证结束后执行。

Flova、纳逗 Pro、小云雀的项目/画布列表独立加载，不等待模型逐项扫描；Flova 任务查询也不阻塞项目菜单。每个账号凭据范围首次连接时自动扫描一次，尝试记录持久保存（包括失败或中断），已有账号目录也视为已初始化。后续打开设置、窗口聚焦、切换或创建画布、重启应用都不重新扫描，更新目录和失败重试由用户点击“刷新目录”/“同步模型”触发。凭据范围变更后按新连接处理，不能复用旧账号的模型权限或画布绑定。

Flova 选择刚显示的项目时，使用主进程最近 5 分钟内完整读取、校验过账号范围的项目列表，只写入当前本地项目绑定；选择前后仍核对凭据范围。列表不接受渲染进程回传的项目名称或 URL，登录、退出会清除快照。快照过期或没有目标项目时重新查询并验证详情，失败保留原绑定。界面在绑定成功后直接更新当前项目，不再紧接着重拉全量列表。 Flova 的项目列表/详情、模型列表/详情及账号查询遇 TLS 握手超时或连接重置等临时传输错误时，最多重试一次，退避与两次尝试共用原超时预算；授权、证书、参数错误不重试。创建项目、发起会话和生成请求不自动重发。

每条任务保存创建时的账号范围、本地项目、远端项目与会话/任务编号。API Key 更换后，原任务不会自动转到新账号；当前画布切换也不会改变原任务素材归属。缺少身份、目录或分页协议无法识别时保留原目录并报错。

Seko 成片提交前先持久化提交边界，结果不明时不能再次确认。Flova 保存 stream_chat_id，异常后只读原会话的 current/status/result，不重发创作消息。Skywork 未发现可恢复查询接口；SSE 中断后标为结果待核对，需在官网核对，不能自动重发。已取得的结果先下载到任务目录，再导入原项目。

## 验证范围

- 针对性 Vitest：账号/项目隔离、动态目录保留、画布选型和参考图路由、Seko 显式确认、提交结果不明防重发、Skywork SSE、Flova 中断恢复、原项目导入。
- tests/flova-offline-contract.mjs：真实官方 Windows 0.0.15 程序，隔离配置目录、虚拟令牌与本机服务；核实授权文件隔离和 model/project 只读命令的传输。服务返回的模型结构是测试数据，不代表已取得真实账号目录。
- tests/flova-browser-login-contract.mjs：真实 Electron、生产登录进程和官方 CLI；不向标准输入提供令牌，通过本机授权服务验证浏览器授权启动、授权链接、轮询、凭据保存，以及浏览器打开失败和超时清理。测试凭据来自本机服务，不代表真实账号完成授权。2026-10-30 另核实真实官方服务能够返回 `https://www.flova.ai/cli-auth` 授权入口，取得入口后即停止，没有代替用户完成账号授权。
- tests/ux/creative-media-settings-desktop.e2e.mjs 与 media-cli-settings-desktop.e2e.mjs：真实 Electron、生产 renderer/preload/IPC/catalog/task/素材链路；所有服务边界为严格模拟。覆盖登录失败重试、扫描及任务查询挂起时画布可用、自动扫描仅首次执行、重开设置及聚焦不重扫、按钮手动刷新、同步不生成、Seko 策划确认、持久任务跨项目恢复和画布结果导入。
- Electron 和 renderer TypeScript 检查、renderer 构建。

没有使用真实账号运行付费生成，也没有验证真实配额、权限、模型目录响应结构或实际生成效果。以上验证不是全仓测试通过声明。真实账号首次同步若遇到新结构会明确报错，不用静态型号表伪造可用目录。
