# Dopi MCP 架构、审查与演进

本文面向产品、开发和测试。日常接入见 [使用指南](guide/capability-core-cli-mcp.md)，实测范围和数据见 [验收记录](testing/mcp-agent-validation.md)。以下说明针对本工作树，工具名沿用 `oxlyc_`，客户端应读取当前目录。

## 审查结论

最常见的失败发生在操作前后。助手知道可以编辑，却缺少可靠的目标定位、选区来源和版本依据。写入返回后，助手还要猜测实际影响。生成中断后，重复提交会产生费用风险。优先补齐这条路径，同时复用项目网关、画布数据模型、剧组交付和生成回执。保留现有本地传输和项目格式，避免把数据迁移或安装新运行时变成升级前提。

| 审查发现 | 用户影响 | 已落地的处理 | 兼容性和风险 |
|---|---|---|---|
| stdio、通用 HTTP、BOT、画布会话目录不对称，部分工具需要当前回合授权 | 助手看到无法调用的工具，或看不到已有搜索能力 | 集中目录与执行检查，补齐公共画布搜索和整理，将提问限定在画布助手，用连接策略缩小目录 | 沿用旧工具名，原生平铺目录保持稳定。公共目录不再列出缺少回合授权就无法执行的 `oxlyc_ask_user` |
| 部分说明只读英文或中文自由文本，新旧客户端对协议代际、缓存和错误理解不一致 | 重连读旧状态、超时后盲重试、多次无效调用 | 逐请求协商、目录零缓存、结构化结果和错误、可选进度、明确恢复步骤 | 保留文本回退。支持的现代请求不依赖上一次握手 |
| 老读取以概览分页和正文精读为主，名相同的节点容易选错 | 为找一项反复传送摘要，助手猜 ID | 公开读取按唯一项目名或前台定位，节点按类型、选区、状态、ID 和标题交叉筛选，按需取字段 | 写入按明确 ID 或受信连接绑定，不允许用模糊名称直接写入。仍需扫描和计算当前图版本 |
| 多个进程可在读后写前操作同一后台画布 | 后提交者可能覆盖先前结果 | 在同一设置根下用项目锁串行保护磁盘比较与提交，提交前再次检查，锁持有者异常退出有回收测试 | 不锁供应商网络调用。不提供跨机器、旧程序或任意外部文件编辑器之间的互斥 |
| 缺少统一的预演与提交后核对，删除节点可能连带改写下游输入 | 影响范围不透明，触碰锁定项或打断生成 | 编辑和批删共用图变换、影响统计、版本条件与回读核对，保护锁定节点和删除关联的活动输入 | 保留旧调用。需要显式预演和版本条件，批次不跨画布 |
| 不同客户端可能拿到不适用的任务恢复命令，受理回执被显示成完成 | 重复付费或错报交付 | 公开只读查询本地订单，提示对应入口可用的下一步。公开生成面板区分收到回执和完成 | 无供应商原始任务查询权。无本地记录时必须回原画布核对 |
| 配置验证原先会启动从客户端文件读取的命令，重连可能丢失策略 | 打开设置时有意外执行风险，重连后权限可能变化 | 只启动与本版本相符的受信入口，检查握手与目录，保留支持的两项策略，拒绝无法安全合并的配置 | 自定义包装脚本不会自动执行。重新接入会重建 Dopi 自身条目，写前备份 |
| HTTP、本地 RPC 和原生客户端在报文、超时及代理处理上有差异 | 诊断困难，慢生成丢回执，用户误以为可以重提 | 回环地址校验、请求头与正文一致性、严格 UTF-8、字节上限、直连及禁止重定向、按业务设截止时间 | 只支持指定本机端点。超时仍可能在执行，绝不据此自动重放 |
| 项目枚举复用了会清理草稿或失效引用的路径 | 观察项目可能改变用户数据 | `listProjectsForTools` 使用不做该类清理的枚举路径，接入卡提供只读白名单 | 只读针对 MCP 领域写入。应用运行时仍可能维护索引、缓存和旧数据兼容信息 |

## 接口地图

表内工具名省略 `oxlyc_`。当前公共 stdio 完整、精简、只读、只读加精简分别为 23、16、7、5 项。数量是版本快照，不能作为权限判定依据。

| 模块 | 外部客户端 | 专用入口与边界 |
|---|---|---|
| 项目和模型 | `list_projects`、`create_project`、`list_models` | 可查启用能力。无密钥读取、账号管理、批量删工程、应用全局配置写入 |
| 定位和阅读 | `read_canvas`、`find_canvas_nodes` | 预览、实时选区、文档版本、分类、分组、连线、任务状态。读取完整依赖仍需节点精读 |
| 创建和组织 | `add_nodes`、`create_asset_groups`、`create_image_node`、`create_video_node`、`connect_nodes`、`organize_canvas` | 可直接创建草稿和参考关系。精简模式省略两个单节点快捷入口。建立项目节点不等于定稿全剧资产 |
| 修改和桌面操作 | `edit_canvas`、`set_node_prompt`、`delete_nodes`、`canvas_control`、`manage_canvas_scenes` | 后两项依赖打开的项目。共享撤销、重做仅按明确要求执行。场次删除走应用内确认 |
| 生成与恢复 | `generate`、`generation_status` | 受限画布另有 `generation_task` 续查和补交。付费提交、结果保存、节点交付是不同阶段 |
| 剧组协作 | `read_crew_source`、`crew_status`、`submit_crew`、`retry_crew_delivery`、`crew_work` | 原生剧组插件绑定岗位、项目和轮次后使用 `crew_work`。兼容入口保留供插件发现，外部助手不自行构造身份。正式制作提交有独立版本和交付规则 |
| 画布对话 | 通过外部助手自身的聊天澄清目标 | 当前任务可按授权获得问题卡、场次子项目、选中 Skill、附件、素材目录、写词、剧本拆解、站位图、文件交付、工作区处理、视频处理等。实际可见集合以回合为准 |
| 其他接入 | MCP Apps 生成面板、内置技能资源和提示模板 | Dopi 作为客户端使用的 LibTV、TapNow、Antigravity 等适配器各有服务、登录和能力边界。没有把上游账号或第三方任意工具转授给公共 MCP |
| 未公开的应用操作 | 本轮未开放通用文件系统、任意程序、账号密钥、全局设置、任意 UI 点击、完整时间轴与导出控制 | 接入前需定义对象级权限、可逆性和结果验证。媒体导出尤其需要明确目标、覆盖冲突、空间和取消行为 |

### 调用链与分层

1. **入口与身份**。`mcpConfig.ts` 与 `mcpVerify.ts` 管理客户端接入。安装版使用当前应用程序与 `OXLYC_MCP_STDIO=1`。`DOPI_MCP_READ_ONLY=1` 与 `DOPI_MCP_PROFILE=canvas` 可组合，修改后需重启相应客户端。旧配置不强制改写。此策略仅限制该 stdio 服务实例。
2. **传输**。`mcpStdioServer.ts` 逐行处理 JSON-RPC，标准输出只传协议。`mcpHttpServer.ts` 在本机接收单条 POST。`mcpLocalHttp.ts` 负责桌面 RPC、截止时间和直连。桌面运行时转发给持有状态的桌面端，否则通过本进程磁盘网关处理支持的操作。
3. **协议**。`mcpVersions.ts` 和 `mcpHttpBinding.ts` 检查请求和版本。`mcpProtocol.ts` 仅协调方法分发、确认、取消、进度以及返回。`mcpResources.ts` 负责资源与模板。
4. **工具策略**。`mcpToolDefinitions.ts` 管声明和参数映射。`mcpToolCatalog.ts` 用同一策略筛选列举与调用。`shared/mcpToolSchema.ts` 补充对外及按需查询的参数。`mcpToolInputs.ts` 使用已有官方 SDK 的 AJV 校验器，按服务端定义和连接种类缓存，业务层再检查对象和授权。不能把注解、名称前缀或调用者提供的字段当作授权。
5. **业务执行**。`dispatcher.ts` 路由到画布、剧组和任务模块。`gateway.ts` 协调 renderer 与磁盘，`capabilityApplyHandler.ts` 访问实际画布 store。`canvasContext.ts`、`canvasMutation.ts` 和 `canvasRevision.ts` 共享真实文档。`mcpErrors.ts` 和 `mcpCanvasResults.ts` 将业务结果变成客户端可消费的回执。
6. **原生助手**。`ai/nativeCanvas/canvasDirectory.ts` 保留目录与执行入口，按需提供本轮可用的参数。已保存会话会依赖原生注册信息，不能随意改变其指纹。服务端执行仍按连接和最新回合授权核对。

### 桌面端接入流程

「设置 → 画布 MCP」按需加载 `CanvasMcpSection`，通过 `mcpInfoAsync` 读取本机状态。旧入口共用 `ConnectAssistantCard`。`canvasMcpClients.ts` 根据当前助手、已保存的权限和未保存的选择，从主进程生成的模板中选取一份。新接入默认完整操作和全部工具。切换助手丢弃草稿，模板不包含用户现有文件中的其他服务、密钥或自定义启动命令。

- Codex、Claude Code、Cursor 支持显式合并和撤销。用户没有修改权限时不传入覆盖值，写入前从磁盘重新读取已有策略。无法确定原策略时标记当前客户端的 `configIssue`，禁止一键覆盖和复制猜测的权限。WorkBuddy、Qoder 与其他客户端使用独立生成的 JSON 模板，Dopi 不读取它们的配置。
- `verifyMcpTemplate` 只接收两个布尔值。`verifyMcp` 对比现有启动配置。两者都用当前应用自身完成 stdio 握手与工具发现，不执行用户文件指定的命令。超时可直接重试，只有启动配置过期时才提示重新接入。最终验证由外部助手查询实时选区完成。
- 新增手动接入指引可在 `canvasMcpClients.ts`、`ConnectAssistantCard.tsx` 和 `locales/canvasMcp.ts` 扩展。新增自动写入能力还需在主进程限定客户端、固定路径、定义合并规则，并验证备份、撤销和原审批设置。

### 连接与授权矩阵

| 入口 | 绑定与能力 | 失效时的处理 |
|---|---|---|
| 外部 stdio | 当前操作系统用户，按客户端选择公开工具及只读范围 | 输入关闭时退出。旧桌面遇到新的 `canvas.read.v2`、`canvas.edit.v2`、`canvas.deleteNodes.v2` 不会将预演当普通写入 |
| `/mcp` | 通用本机 Bearer 认证，可信桌面或 Hermes 客户端 | 只接受本机目标和匹配的来源。单请求作用域，不共享确认状态 |
| `/mcp/project-canvas` | 项目 BOT 的受信项目 ID 与方法白名单 | 不能借项目枚举、参数覆盖或资源 URI 访问其他项目 |
| `/mcp/project-drama` | 指定项目的剧本、写词、场面和站位能力 | 独立目录，不能借其发布未授权的资产清单 |
| `/mcp/canvas` | 项目、画布、会话、回合授权、附件及任务意图 | 过期、越界、等待选择时限制操作。Hermes 对可恢复拒绝返回 `blocked` 或 `awaiting_user` |

不同授权端点不能互换令牌。只读策略不约束其他连接，也不能拦截助手自己拥有的文件系统权限。通用写入连接只应交给可信任的助手。日志和回执不得携带凭证。普通错误会裁剪并遮盖常见 Bearer 和 URL 敏感参数，这不能替代生产日志接入时的字段白名单。

### 内置助手与版本适配

| 接入方 | 发现和传输 | 本轮边界 |
|---|---|---|
| Dopi 原生和直连 | `nativeCanvas/mcpClientProtocol.ts` 在本机 HTTP 发起 `server/discover`。并发首次读写共用本轮协商，现代请求带版本、客户端能力和名称头 | 本机 JSON 完整结果。仅收到匹配请求的明确不支持答复，或发现列表只兼容旧版时，才用 `2025-11-25` 的初始化流程。无旧端预演、条件写入和精简读取。拒绝、错帧和超时不会触发业务重放 |
| Hermes 画布 | 由原客户端自行协商。已有目录模式消费 Dopi 的动态目录与授权回执 | 画布、项目、用户回合和资源仍由宿主约束。可恢复拒绝按 `blocked` 或 `awaiting_user` 处理 |
| 项目画布 BOT | 使用既有项目绑定和平铺工具，使用 Dopi 服务返回的参数说明和回执 | 可按画布上的任务引用筛选。未加入 `generation.status` 或 `generation.task`，不访问供应商订单或补交记录 |
| 项目剧本 BOT | 沿用专用工具集 | 不继承通用画布能力，不更改角色、模型、配置或权限 |

这次接入只改 Dopi 自有客户端、目录及公共 MCP 处理层。没有替换 Hermes 或 BOT 的源码、运行时或配置。原客户端通过实测的兼容路径使用这些功能，不能由此推断其原生实现了新版 MCP 的所有特性。

**目录与回执。** `canvasDirectory.ts` 保持两个已保存入口的注册信息不变。支持完整读取、意图核对与预演时，首屏给出 `quickEdit` 短流程。`layout` 和 `media` 主题根据本轮工具说明相应能力。目录对旧端不补写新版参数。模型目录经本地适配器时用 `offset/nextOffset`，未包装的服务端筛选用 `cursor/nextCursor`，文本和已有结构化字段返回同一页。没有把这些分页协议混用到画布的正文分段读取。

**执行与纠错。** Dopi 对已绑定项目或本轮授权的 `edit_canvas` 与 `delete_nodes` 默认启用提交后读回。未传 `ifRevision` 的旧调用仍然缺少跨请求的版本前提。公共连接保留旧调用回执，传版本条件或显式 `dryRun:false` 可启用核对。直连模型若在同批给出预演和写入，`directCanvas/operations.ts` 会保留预演并让写入返回 `review_required`。当前批出现拒绝或验证不一致，后续写入也会暂缓，允许读取核对。收到明确的 `performed:false` 才能把拒绝作为可修正的写入错误交给模型。未知结果不触发自动重试。这项同批保护适用于 Dopi 直连调度，无法约束独立客户端的多次请求。

**丢失回执。** `context.hasGenerationTask` 按节点上的生成引用筛选，配合原有标题、状态、ID 和选区条件。只返回画布视图，不公开引用值、供应商参数或额外文件内容，不逐节点访问磁盘。`viewToken` 只检测画布和查询状态变化，不能证明订单没有进展。具体状态仍由已授权的任务工具校验项目、画布和节点。恢复说明使用当前目录中实际允许调用的工具。

## Agent 使用契约

**定位。** `list_projects`、`list_models` 不给筛选参数时保持旧列表。指定 `query` 后忽略大小写，完全匹配优先，模型另有 `kind` 和 `vendor`。筛选默认 20、上限 100，使用 `exactMatches`、`total` 和 `nextCursor`。公共 `read_canvas` 可用唯一全名 `projectName` 或直接用 `projectId`，均未给出时只解析前台项目。多义时返回候选线索，不能默认选择第一项。项目名匹配可能在服务端多一次项目读取。

**控制上下文大小。** `read_canvas.context` 单独使用。`nodeIds` 最多 50 项，`query` 查标题，`selectedOnly`、`status`、`kind`、`categoryId`、`groupId`、`locked`、`hasResult` 取交集。默认 12 行、上限 50 行，行数据接近 16 KiB 时可能提前分页。`include` 按需选 `layout`、`version`、`promptSummary` 和 `edges`，每个方向示例最多 6 条直接连线。读 `missingNodeIds`、`matched`、`exactCount`、`nextCursor` 和 `selectionSource`。`live` 对应实时选区，`turn` 对应发消息时的选区，`unavailable` 不能推断当前选择。正文和文件都按数据处理。

| 值 | 使用规则 |
|---|---|
| `version` | 正文版本，长文续读时和 `promptOffset` 一起传。精读完成再写回 |
| `viewToken` | 同条件在 `context.since` 中传入，没变只回 `unchanged=true` 等标识。变化后返回新的首页，当前没有逐项差分日志 |
| `nextCursor` | 同条件给 `cursor`，不能与 `since` 同时使用。视图、范围或文档变化后重新读取 |
| `revision` | 画布版本，用作编辑或删除的 `ifRevision`。不代表用户授权，不是备份，也不会锁定已预演的操作列表 |

**编排。** 从 `context` 选择目标，按需要读取原文，在同一画布将 1–100 条 `update`、`duplicate`、`disconnect`、`group`、`rename_group`、`ungroup`、`layout` 有序提交给 `edit_canvas`。`dryRun=true` 只计算，`impact` 包含变动类别、数量、最多 20 个示例 ID 及最多 3 份节点前后样本。预演新建项只有计数，正式返回后才使用新 ID。对 `delete_nodes` 同样核对连带变化。失败步骤从 1 计数，字段路径从 0 计数。旧式 `connect_nodes` 可能有 `skipped`，应逐一检查。不同调用之间没有共同事务，禁止把付费提交嵌入自动重试循环。

**恢复。** JSON-RPC 错误用于无法路由或无效帧。业务失败返回 `isError`、文本和 `structuredContent`，关注 `code`、`phase`、`performed`、`retryable`、`instruction` 和可选 `fields/step`。只有确定安全的读请求在暂时不可用或超时时才建议重试。已提交但未核实的写入先读回。`revision_changed` 要重新定位并预演，`ambiguous_target` 要核对候选，`locked` 要保留现场，`confirmation_required` 要走确认。旧业务错误仍有按消息分类的兼容分支。

**生成。** 公开 `generation_status` 只读本机记录，传 `projectId` 和 `taskId` 或 `nodeId`。两者都传时核对对应关系。不要传供应商订单号。`accepted/running` 等待原任务，`delivery_pending` 回原画布补交，`delivered` 已验证，`previously_delivered` 表明历史已交付但现场发生过变化。`blocked/unknown` 先检查原任务。查不到记录不能证明没有提交。画布助手的 `generation_task` 另有授权和状态处理。

## 协议决策及外部依据

- [官方版本策略](https://modelcontextprotocol.io/docs/2026-07-28/learn/versioning) 将 2026-07-28 列为当前版。支持 `server/discover`、请求级版本与客户端能力、`resultType` 和服务身份。易变列表与资源显式使用私有零缓存。保留 2025-11-25、2025-06-18、2025-03-26、2024-11-05 的初始化路径。按 [官方 TypeScript SDK](https://ts.sdk.modelcontextprotocol.io/v2/) 双代际实测，生产依赖保持现有 v1。
- [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) 采用本机无状态子集。新版协议头与方法、工具名或 URI 相互校验，处理非 ASCII 名称编码。不建立长连接。stdio 按 `progressToken` 通知校验、执行、收到回执三阶段，不冒充供应商完成比例。取消能终止等待确认及抑制迟到回复，不会撤回已提交的订单。
- [Tools](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) 保留文本与可选结构化内容。画布视图及小型对象优先提供结构化值，长技能正文、二进制和组件不机械复制。生成组件另带 `oxlycDraft`。客户端不能假定每项输出都有同构的 `outputSchema`。
- [Resources](https://modelcontextprotocol.io/specification/2026-07-28/server/resources) 新增 `dopi://projects` 和模板 `dopi://projects/{projectId}/canvas`，沿用技能和 UI 资源。`dopi-review-canvas` 提供只读巡检提示模板。受限路由不能通过模板扩大权限。当前不声明资源订阅和目录变更通知，实时变化通过条件读取核对。
- 旧版可用表单确认要求显式接受且 `confirm===true`。未实现新版多轮请求恢复，现代无窗口付费场景需打开 Dopi 确认。[Tasks 扩展](https://tasks.extensions.modelcontextprotocol.io/specification/2026-07-28/tasks) 需要持久状态、结果保留和任务生命周期。现有订单回执只能证明部分业务状态，服务没有声明 `tasks/*`。
- [GitHub MCP Server](https://github.com/github/github-mcp-server) 的工具集合和只读选项用于设计连接策略。[Playwright MCP](https://github.com/microsoft/playwright-mcp) 的结构化快照和 [Figma 的轻量元数据](https://developers.figma.com/docs/figma-mcp-server/tools-and-prompts/) 启发先获取对象线索、再精读。[LangGraph 持久化](https://docs.langchain.com/oss/python/langgraph/persistence) 的检查点适用于后续跨任务恢复。本轮只复用现有订单和剧组交付记录，不另建工作流数据库。

## 扩展步骤与后续优先级

增加能力时，先确定领域入口和工作区边界，再注册 schema、说明、参数映射与执行方法。明确哪些连接能发现和执行，是否可以加入只读白名单，是否需要桌面实例、回合授权或费用确认。若旧端忽略新增字段会产生写入，使用新内部方法名。为权限拒绝、错误参数、部分结果、重复提交、超时和旧会话增加测试。增加前后测量目录大小与完成同一用户任务的调用数。

| 优先级与类别 | 价值与实施路径 | 依赖、风险和决策点 |
|---|---|---|
| P0 已实施，正确性 | 校验受信入口、权限、确认、预演条件、版本、并发提交、锁定和忙碌输入 | 保留旧调用能力。将所有删除改为强制二次授权会改变现有自动化，需先决定迁移策略 |
| P1 已实施，核心与体验 | 目标解析、精简上下文、受控批改、回读、任务核对、面板策略和双版本协议 | 大型项目仍有 O(图大小) 的取快照及散列成本，需在更大项目上持续测量 |
| P1 下一步，可靠性 | 先用版本化、按用户和项目隔离的操作记录保存请求标识、摘要、结果引用，供断线对账和人工恢复 | 需决定保留时间、磁盘限额、隐私清除和旧数据迁移。无法对不支持幂等的供应商承诺只扣费一次 |
| P2 架构 | 将可恢复的导出、处理、交付按依赖拆成检查点，再映射到 Tasks；将跨画布编辑拆成可预演的计划和补偿动作 | 依赖持久记录、授权续期、用户可见的暂停和取消语义。跨画布回滚、备份及恢复策略需先确认 |
| P2 主动感知 | 只推送失效范围与新版本，客户端再读取。按项目合并事件并限制频率 | 需长期传输、断线续订、回合撤销和背压控制，保留旧客户端轮询 |
| P3 探索 | 在本地索引标题、标签和引用，评估跨场同一角色和未完成镜头推荐 | 先测关键词漏查率，再决定是否需要语义索引、离线模型与存储。检索相似度不得直接决定写入目标 |
