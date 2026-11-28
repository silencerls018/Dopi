# 原画布与工具遗留代码审计（2026-11-02）

审计基线：`C:/AI/newoxlyc`，`v7`，`a00c10bf`。开始时工作区干净。本轮只审计、构建验证并新增本报告，没有删除业务代码、依赖、用户数据，也没有提交或推送。未修改其他 v8 worktree 或独立 canvas rewrite。

## 结论

**旧底部交互球体已经不在当前源码和构建中；但整个项目确实存在没有清理完整的旧功能。** 已确认的内容包括：旧前端孤立代码、仍启动加载的旧后端、无用样式、遗留布局约束、构建输出污染及重复资源。不能把所有名为 `orb`、`timeline`、`scene3d` 的文件统一删除。

本轮扫描 `src` / `electron` 中 2,604 个受版本控制的 JS/TS 文件（含测试），追踪主入口、静态/动态字面量导入，结合生产构建模块图、脚本/Worker/嵌入入口、IPC、资源清单和 Git 历史核对。主应用前端初筛 101 个未从 `src/main.tsx` 到达的非测试、非声明文件；排除 5 个开发/Worker/声明解析特例后，剩余 **96 个生产入口不可达候选，共 548,915 源字节**。它们全部未出现在此次主应用 JS 构建图中；其中一些仍由测试使用，不能把 96 直接当作可无条件删除的文件数。

这些源码本身不会让当前主应用执行旧动画或播放循环。但部分样式、生产依赖、后端注册和共享 store 没有一起退出，因此“前端没有引用”也不等于“没有发布或启动成本”。

## 1. 底部球体和之前的删除到底是什么关系

- 当前 `src`、`public`、已有 `dist` 中，没有 `CanvasOrbNavigation` / `.canvas-orb-navigation` / `OrbSphere` 实现。新生产构建也没有恢复它。
- [canvas-orb.e2e.mjs](C:/AI/newoxlyc/oxlyc/tests/ux/canvas-orb.e2e.mjs:14) 和 [canvas-orb-desktop.e2e.mjs](C:/AI/newoxlyc/oxlyc/tests/ux/canvas-orb-desktop.e2e.mjs:63) 已断言旧球体不存在；后者同时断言旧时间轴和拖动把手不存在。本轮没有运行这两个桌面 E2E，只检查了它们的契约。
- 当前仓库最早相关提交 `30444463`（2026-10-25 的 Initial Oxlyc workspace）就已包含替代导航及“不存在”断言。现有历史没有找到旧球体删除提交，因此不能编造当时是谁漏删、哪天删除或为什么删除。
- 之前真正删除旧 **3D 场景编辑器** 的提交是 `05af35a1`（2026-10-28 01:14:34 +08:00）。它与底部球体是不同功能；相应路径差异为 128 个文件、207 行新增、24,790 行删除。
- 当前顶部分类导航使用 [ThinkingOrb.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/components/categoryNavigation/ThinkingOrb.tsx:37)，样式位于顶部 `top: 10px`，选中或激活时最多约 30 Hz 绘制，隐藏、离屏、减少动态效果及卸载时会停止。这是当前功能，不是底部球体残留。没有测量其 CPU 百分比。
- `orbNavigation` 目录现在被成果库和声音库使用：[CanvasCategoryNavigation.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/components/categoryNavigation/CanvasCategoryNavigation.tsx:135) → `CanvasOrbBoard`。整目录删除会破坏现有功能。
- 5 个旧 E2E 仍写入已无源码读取方的 `oxlyc.canvas-orb.v1` localStorage key。这是可清理的测试遗留，不会产生球体。

这说明用户关于“仍可能有大量遗留”的担心成立，但“当前底部球体代码没删”在这份 v7 上没有证据支持。本轮没有验证用户正在看的运行窗口属于哪个构建，不能将源码结论直接等同于屏幕现状。

## 2. 应优先处理的确认问题

| 优先级 | 问题与证据 | 影响及处理边界 |
| --- | --- | --- |
| 高 | **Electron 编译输出不清理**：[package.json](C:/AI/newoxlyc/oxlyc/package.json:24) 只运行 `tsc`，随后发布收取 `dist-electron/**`。当前发现 10 个 JS 已无对应源码，含旧 licensing、`localRuntimeCopy`、`rejectedToolProposal`。 | 10 个 JS 共 42,141 B，含对应 map 共 **80,395 B**，可能随当前版本发布；没有证据表明它们正在执行。应改为干净 staging 构建/发布，不能只手动清一次。 |
| 高 | **镜仔技能重复同步读取和哈希**：[botProfileStore.ts](C:/AI/newoxlyc/oxlyc/electron/bots/botProfileStore.ts:117) → `ensureBuiltinBotProfiles` → [dramaBot.ts](C:/AI/newoxlyc/oxlyc/electron/bots/dramaBot.ts:34)。已安装判断发生在全量读取/校验之后。 | 每次走这条路径都会同步读取 205 个文件、**31,899,832 B** 并暂存 Buffer；其中 13 张样例 PNG 为 30,435,634 B。应按资源版本缓存校验/供给结果。不能直接删技能或样例而不更新 SOURCE 清单。 |
| 高 | **旧时间轴仍占用当前助手高度**：[CanvasAssistantPanel.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/components/CanvasAssistantPanel.tsx:672) 在窗口宽度 ≤900px 时扣除 `--workbench-timeline-height`，[workbench.css](C:/AI/newoxlyc/oxlyc/src/workbench/workbench.css:18) 仍将其设为 188px。 | 时间轴已经没有界面入口，但窄窗口助手最大高度仍少 **188px**。这是有效布局中的行为遗留，应修改约束并做窄窗验收。 |
| 中 | **旧 BOT 群聊后端仍加载**：主界面已改为 [WorkbenchShell.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/WorkbenchShell.tsx:42) → `HermesBotWorkspace`，旧 `BotWorkspace` 不可达；[main.ts](C:/AI/newoxlyc/oxlyc/electron/main.ts:117) 仍导入旧群聊 IPC → server → `socket.io`。 | 留下后端模块解析、依赖及 IPC；没有 start IPC 时不会主动监听端口，不应夸大为闲置服务器一直运行。应移除旧 UI 专属链路，保留现行 Hermes 原生 BOT、角色配置和会话数据。 |
| 中 | **旧时间轴导出后端仍加载**：[main.ts](C:/AI/newoxlyc/oxlyc/electron/main.ts:123) 静态导入 `abortAllActiveExports`，使 exportJobs 链在启动时加载；[exportJobIpc.ts](C:/AI/newoxlyc/oxlyc/electron/export/exportJobIpc.ts:14) 仍注册旧导出 IPC。 | 前端 exportApi 只属于不可达时间轴/预览子图。局部懒加载没有挡住另一条静态导入。应核对外部接口兼容后移除旧链；FFmpeg 仍被现行视频工具共用，不能整套删。 |
| 中 | **旧聊天 CSS 继续发布**：[WorkbenchShell.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/WorkbenchShell.tsx:5) 引入 `workbench-ai.css`，当前 DOM 已不产生 `tc-ai-chat` / `app-ai-chat-dialog`。 | 50 条纯旧规则共 **10,479 源字节**；另有 26 条混用现行和旧选择器。可清旧选择器，不能整文件删除；样式不会自行产生后台动画循环。 |
| 中 | **public 重复打包**：[package.json](C:/AI/newoxlyc/oxlyc/package.json:218) 同时收 `dist/**` 和 `public/**`；Vite 已将 public 复制到 dist。 | 逐文件比较确认 28 个文件重复，合计 **1,600,974 B**。发布窗口从 dist/index.html 加载。可去掉发布范围中的 public，再做打包启动验收，保留开发资源目录。 |
| 中 | **3 个旧前端专属依赖仍作为生产依赖**：`blobatar`、`socket.io-client`、`@radix-ui/react-switch`。 | 唯一源码调用分别在旧 HermesBotFace、groupChatClient、ui/switch；本次前端生产构建没有这些模块。仍可能随默认 Electron 依赖收集进入安装包；Radix 还在 Vite 开发预构建列表。应连同依赖/锁文件/预构建列表一起清理，不能只删 TSX。 |
| 中 | **提示词随包孤立图片**：`resources/prompt-library/media/65dfccbe5a5a866d31734b366115e0bbc7b9dc5bf0ec45e309fcc2c5350b82aa.png`。 | 当前 prompts.json、代码/脚本/文档均无引用，大小 **1,424,866 B**。可从内置包候选中移除；删除前确认旧项目没有保存指向它的 shared-prompt URL，不删除用户自己的副本。 |

镜仔只读微基准：同一清单连续 5 次解析、逐文件同步读取、sha256 和暂存 Buffer，耗时 102.454 / 36.197 / 37.637 / 35.537 / 38.859 ms，中位 **37.637 ms**。这是本机 Node、文件系统缓存逐渐变热的微基准，不是 Electron UI 卡顿、完整初始化或启动时间测量；没有调用 provisioning，也没有改用户运行目录。

## 3. 96 个旧前端文件的规模与真实成本

| 分组 | 文件数 | 源字节 | 当前状态 |
| --- | ---: | ---: | --- |
| 旧时间轴 / 预览 / 导出 | 38 | 193,586 | UI 和导出前端无当前产品入口；兼容状态层另论。 |
| 旧 BOT 界面 | 9 | 117,380 | 已被 HermesBotWorkspace 替代；旧恢复测试仍依赖其中部分。 |
| 旧创作助手及相关 AI 辅助 | 19 | 80,222 | 新创作页使用 HermesBotWorkspace；不能误删现行创作页、角色技能和交付逻辑。 |
| 旧素材面板 | 8 | 77,878 | 旧 AssetLibraryPanel 子图不可达；现行 AssetBrowser、CanvasOrbBoard 等仍使用共享组件。 |
| 其他 | 22 | 79,849 | 包括旧音频播放器、分镜到时间轴桥、拆层入口、示例入口、未挂载按钮等；逐项见附录。 |
| 合计 | **96** | **548,915** | 不是生产 JS 可节省字节，也不是无条件删除数量。 |

额外核验：Tailwind 的 [content 配置](C:/AI/newoxlyc/oxlyc/tailwind.config.ts:511) 扫描所有非测试 TSX，不考虑模块是否可达。在保持同一配置/safelist 的隔离实验中，仅排除上述候选，生成的非压缩 Tailwind CSS 从 190,455 B 降到 172,359 B，少 **173 条规则 / 18,096 B**。这说明孤立 TSX 仍会贡献冗余 CSS；此差值不是完整压缩安装包节省量，也不是建议跳过这些文件后直接发版。

**时间轴共享状态不能直接清空。** [workbenchProjectSession.ts](C:/AI/newoxlyc/oxlyc/src/workbench/project/workbenchProjectSession.ts:13) 仍保存/恢复 `timeline`；`workbenchStore` 继续静态引入编辑、文字轨和取景逻辑。此次生产构建确认这些模块仍在入口 chunk 中。应分离旧编辑命令与必要的历史数据保留，避免删除字段后下次保存永久丢失旧项目时间轴。

## 4. 其他后端和构建残留

- **旧 BOT 管理/聊天接口**：除 5 个旧群聊 IPC，`botIpc.ts` 仍注册 16 个旧管理接口，`botChatIpc.ts` 仍注册 3 个旧聊天接口。已经核对 `hermes-embed`：现行页面通过父页面转交新版 desktop IPC；旧独立 capabilities 嵌入分支的父承载也属于不可达旧 UI。退役时仍须保留 `registerDesktopBotIpc`、内置角色供给和被现行代码调用的 `botExecutionKey`，不能整删 bots 目录。
- **旧最终提示词后台服务**：[promptExportService.ts](C:/AI/newoxlyc/oxlyc/electron/kanban/promptExportService.ts) 的 `startFinalPromptExportService` 没有当前生产调用，`main` 却静态导入 stop、状态页面仍读取状态。服务主体 931 行 / 37,438 源字节；当前 JS+map 71,215 B。4 秒定时器没有被启动，不能称为一直在轮询。`readPromptExportLedger` 仍被现行修订功能使用，需要先拆出有效读取逻辑。
- **未接入原型**：`electron/productionRun/submissionOutbox.ts`、`approvalPolicy.ts`、`electron/skills/playbookOrchestrator.ts` 等只见测试消费者。Electron tsconfig 编译所有非 `.test.ts` 文件，默认发布再全收 `dist-electron`，即使没有运行入口也可进入包。应移往明确的实验/测试范围，或给正式接入确定边界。
- **5 个测试辅助文件进入正式后端产物**：`kanban/crewContractTestFixtures.ts`、`videoPromptTemplateFixtures.ts`、`videoPromptTemplateV2Fixtures.ts`、`videoUnitPlanningFixtures.ts` 和 `testSupport/canCreateSymlink.ts`，仅有测试/开发消费者，当前 JS+map 共 48,632 B。应将测试支持与发布分离，保留测试用途；一个生产验收脚本直接引用 dist 中夹具，调整发布构建时要同步修改该测试加载方式。
- **生产任务轮询缺少终态退出**：[useActiveProductionRun.ts](C:/AI/newoxlyc/oxlyc/src/workbench/production/useActiveProductionRun.ts:18) 每 1.5 秒触发 poll；没有 run 时立即返回。有历史 run 时，[productionRunStore.ts](C:/AI/newoxlyc/oxlyc/src/workbench/production/productionRunStore.ts:55) 没有 completed/cancelled 停止条件，仍查询事件并更新 lastPolledAt。这是有历史任务时才触发的 IPC/渲染成本，不能说每个空项目都在重轮询。
- **708 个 Electron sourcemap**，共 **3,815,194 B**，默认发布未排除。它们属于调试策略，不是业务死代码；可外置保存并从用户安装包排除。
- **默认生产依赖混入前端构建依赖**：例如 @tabler/icons-react、three、Mantine 已打进前端产物，默认 Electron 打包仍可能收集完整 node_modules。当前直包磁盘字节分别为 65,502,207 / 36,963,785 / 11,674,582 B。应划分 renderer 构建依赖和 Electron 运行依赖；没有实际检查新 asar，因此不能承诺节省这些全部字节。
- **WorkBuddy SDK 非目标平台二进制**：当前 SDK 使用有效，但其非 Windows ripgrep 目录约 45,470,112 B，非 Windows genie-trash 约 4,000,736 B；当前规则全量 unpack cli。应核对远程执行需求后按目标平台裁剪，并验证 WorkBuddy；不能删整个 SDK。
- **开发机历史构建目录**：`.generated` 下 5 个 `.hermes-update-*` 合计 307,704,292 B，没有进入当前 extraResources。属于升级/回滚保留物，只能按事务和保留策略清理，不算安装包膨胀。

## 5. 明确保留或需兼容处理的内容

1. **Three / R3F / 全景组件**仍被现行全景和 GLB 交互预览使用。旧 3D 编辑器删除不等于可以移除所有 3D 库。
2. **scene3d provider / 缩略图占位 / framesToVideo** 在 [scene3d-integration.md](C:/AI/newoxlyc/oxlyc/docs/scene3d-integration.md) 明确约定为替代接入和旧项目读取保留。没有调用时不编码视频、不启动旧渲染器。
3. `legacySceneTypes.ts` 多数旧类型没有实际消费者，可精简，但仅类型导入会被擦除，不能宣称删类型能明显提升运行速度。
4. 当前没有生产代码注册 scene3d provider，模型工具中的结构化场景分支会拒绝；customBlocking/customMove 文本功能仍有效。可按能力状态缩减无效 schema 字段，不能把这两个工具整体删掉。
5. **深度视频工具**约 128,207,913 B，是仍在用的模型和 ORT；已有独立 Windows 资源排除/分发规则。同目标 extraResources 条目不意味着重复两份。
6. **提示词资源库**约 183,651,051 B，除上述孤立媒体之外，媒体仍有 prompts.json 引用；大不等于无用。压缩或按需下载是另一类优化。
7. 保留现行账户适配、BOT/剧组角色技能、Hermes 嵌入构建、用户聊天和项目格式。`hermes-embed` 通过复制注入上游构建，不是普通 import 图中的孤立文件。

## 6. 为什么之前清理过，仍有这些东西

当前仓库自己的历史报告给出了部分原因，而不是猜测：

- [2026-10-15 清理记录](C:/AI/newoxlyc/oxlyc/docs/archive/audit/2026-10-15-dead-code-cleanup.md) 明确写着：旧 `BotWorkspace` 因恢复测试还在使用而保留；`DirectorPromptCanvasButton` 因现行页面与旧测试契约冲突而保留。
- [2026-10-09 审计](C:/AI/newoxlyc/oxlyc/docs/archive/audit/2026-10-09-0820-software-redundancy-audit.md:88) 已发现 submissionOutbox 只有测试消费者，因涉及制作交付而排除；playbookOrchestrator 被保留为开发测试用途。
- 界面替换没有完整联动旧 CSS、IPC、依赖、测试夹具和构建输出清理；尤其 `tsc` 不清旧输出，会造成“源码删了，产物还在”。

因此，有些是有记录的保留决定，有些是清理未覆盖到所有层。不能把所有残留解释成一个原因，也不能宣称历史记录证明了旧球体一直没删。

## 7. 推荐清理顺序与验收

1. 修复构建输出隔离、发布 public 重复及调试产物策略，检查实际 asar/解包目录。先堵住已删代码重新混入发布的路径。
2. 修复窄窗助手布局及 BOT 技能重复同步校验；分别验证窄窗可用高度、重复列 BOT 不重读整包、升级后正确重校验、用户自定义技能不被覆盖。
3. 按功能删除旧 UI → 专属 hooks/样式 → 旧 IPC/backend → 生产依赖 → 老测试夹具，保留现行等效行为的覆盖。不要仅靠删除测试使检查通过。
4. 将 timeline 历史数据保留与编辑操作分离；从旧项目打开、保存、重开后验证数据不丢。拆分 prompt export 的现用 ledger 和停用调度器。
5. 对未接入原型明确移出生产编译范围；资源压缩、SDK 平台裁剪另外做实际安装包和工具回归。账户状态、用户项目与创作交付物不属于源码清理目标。

## 验证与范围限制

- 独立目录 Vite production 构建通过：112 个主应用 JS chunks，共 5,624,027 B（含懒加载，不代表首屏下载量；Worker/静态资源不在这项主 chunk 总和里）。未覆盖在用 dist，未重启程序。
- 现有 orbNavigation、orbBoard、orbAssetActions、scene3d/provider 单测共 **4 个文件 / 14 项通过**。
- 完成 AST 引用图、构建模块交叉检查、Tailwind 对照生成、资源引用/重复字节比对和只读技能校验微基准。
- 后端另解析 698 个非测试 TS 文件，从 entry/preload/工具入口到达 679 个；对 19 个初筛候选补查动态 worker、CLI、前端跨目录和测试消费者。ComfyUI 的任务轮询和音乐独立进程刷新均有当前用途，未发现它们属于取消工具后仍运行的旧任务证据。
- 没有运行全量回归、付费生成或新 NSIS 打包，也未对当前用户屏幕进行实际验收。外部动态插件、远端运行环境和未读取的用户旧项目引用存在边界，因此报告区分确认问题和需兼容验证的候选，不声称证明全仓“再无任何死代码”。
- 所有字节均有具体口径，不同项存在包含和重叠，**不要简单相加当作安装包可缩减量**。

本机复查证据目录：[legacy-code-audit-20261102](C:/AI/newoxlyc/.tmp/legacy-code-audit-20261102)。包含 source-graph.json、build-graph.json、verified-candidates.json、tailwind-audit.json、微基准和各专题报告；审计脚本也在此目录，可复跑。

## 附录：96 个生产入口不可达候选

以下逐文件清单来自本轮图扫描，并经主应用生产 JS 构建验证全部不在 bundle。清单包括只被测试使用的文件和类型/兼容辅助；删除前须同步对应测试、产品契约和动态入口。组内互相引用不构成有效产品入口。

| 文件（相对 oxlyc） | 源字节 | 直接测试模块引用数 |
| --- | ---: | ---: |
| [src/media/nodeAudioPlayback.ts](C:/AI/newoxlyc/oxlyc/src/media/nodeAudioPlayback.ts) | 5476 | 1 |
| [src/media/nodeAudioSpectrum.ts](C:/AI/newoxlyc/oxlyc/src/media/nodeAudioSpectrum.ts) | 2084 | 1 |
| [src/media/useNodeAudioPlayback.ts](C:/AI/newoxlyc/oxlyc/src/media/useNodeAudioPlayback.ts) | 2640 | 0 |
| [src/ui/switch.tsx](C:/AI/newoxlyc/oxlyc/src/ui/switch.tsx) | 1283 | 0 |
| [src/workbench/ai/ChatChoiceMessage.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/ai/ChatChoiceMessage.tsx) | 3108 | 1 |
| [src/workbench/ai/NoTextModelRecoveryCard.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/ai/NoTextModelRecoveryCard.tsx) | 5660 | 0 |
| [src/workbench/ai/RoleModeSwitcher.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/ai/RoleModeSwitcher.tsx) | 7336 | 0 |
| [src/workbench/ai/chatChoice.ts](C:/AI/newoxlyc/oxlyc/src/workbench/ai/chatChoice.ts) | 1702 | 1 |
| [src/workbench/ai/groupChatClient.ts](C:/AI/newoxlyc/oxlyc/src/workbench/ai/groupChatClient.ts) | 3421 | 0 |
| [src/workbench/api/skillApi.ts](C:/AI/newoxlyc/oxlyc/src/workbench/api/skillApi.ts) | 3385 | 0 |
| [src/workbench/assets/AssetLibraryPanel.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/assets/AssetLibraryPanel.tsx) | 37438 | 1 |
| [src/workbench/assets/assetLibrarySources.ts](C:/AI/newoxlyc/oxlyc/src/workbench/assets/assetLibrarySources.ts) | 546 | 1 |
| [src/workbench/assets/assetLibraryUpload.ts](C:/AI/newoxlyc/oxlyc/src/workbench/assets/assetLibraryUpload.ts) | 2759 | 0 |
| [src/workbench/assets/autoGroup/AssetFinderPanel.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/assets/autoGroup/AssetFinderPanel.tsx) | 12268 | 0 |
| [src/workbench/assets/autoGroup/autoGroup.ts](C:/AI/newoxlyc/oxlyc/src/workbench/assets/autoGroup/autoGroup.ts) | 11566 | 1 |
| [src/workbench/assets/autoGroup/autoGroupService.ts](C:/AI/newoxlyc/oxlyc/src/workbench/assets/autoGroup/autoGroupService.ts) | 1572 | 0 |
| [src/workbench/assets/importAudioToLibrary.ts](C:/AI/newoxlyc/oxlyc/src/workbench/assets/importAudioToLibrary.ts) | 3689 | 1 |
| [src/workbench/assets/useAssetFolders.ts](C:/AI/newoxlyc/oxlyc/src/workbench/assets/useAssetFolders.ts) | 8040 | 0 |
| [src/workbench/bots/BotActivity.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/bots/BotActivity.tsx) | 2599 | 1 |
| [src/workbench/bots/BotChoiceMessage.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/bots/BotChoiceMessage.tsx) | 1952 | 1 |
| [src/workbench/bots/BotGroupChatPanel.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/bots/BotGroupChatPanel.tsx) | 9350 | 0 |
| [src/workbench/bots/BotHubDialogs.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/bots/BotHubDialogs.tsx) | 7293 | 0 |
| [src/workbench/bots/BotProfileDialogs.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/bots/BotProfileDialogs.tsx) | 29723 | 0 |
| [src/workbench/bots/BotWorkspace.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/bots/BotWorkspace.tsx) | 52697 | 0 |
| [src/workbench/bots/HermesBotFace.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/bots/HermesBotFace.tsx) | 4177 | 1 |
| [src/workbench/bots/botChatSessions.ts](C:/AI/newoxlyc/oxlyc/src/workbench/bots/botChatSessions.ts) | 8515 | 8 |
| [src/workbench/bots/botHubRoster.ts](C:/AI/newoxlyc/oxlyc/src/workbench/bots/botHubRoster.ts) | 1074 | 0 |
| [src/workbench/creation/CreationAiComposer.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/CreationAiComposer.tsx) | 5120 | 0 |
| [src/workbench/creation/CreationAiHeader.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/CreationAiHeader.tsx) | 2378 | 0 |
| [src/workbench/creation/CreationAiThread.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/CreationAiThread.tsx) | 11692 | 0 |
| [src/workbench/creation/DepartmentRevisionSubmitButton.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/DepartmentRevisionSubmitButton.tsx) | 2677 | 0 |
| [src/workbench/creation/DirectorHandoffDetails.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/DirectorHandoffDetails.tsx) | 3992 | 0 |
| [src/workbench/creation/DirectorPromptCanvasButton.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/DirectorPromptCanvasButton.tsx) | 1618 | 0 |
| [src/workbench/creation/creationIntentRouting.ts](C:/AI/newoxlyc/oxlyc/src/workbench/creation/creationIntentRouting.ts) | 4208 | 1 |
| [src/workbench/creation/directorHandoffIntent.ts](C:/AI/newoxlyc/oxlyc/src/workbench/creation/directorHandoffIntent.ts) | 1470 | 1 |
| [src/workbench/creation/directorHandoffStatus.ts](C:/AI/newoxlyc/oxlyc/src/workbench/creation/directorHandoffStatus.ts) | 1188 | 1 |
| [src/workbench/creation/storyboard/StoryboardActionCard.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/storyboard/StoryboardActionCard.tsx) | 5999 | 0 |
| [src/workbench/creation/storyboard/StoryboardNudge.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/storyboard/StoryboardNudge.tsx) | 2189 | 0 |
| [src/workbench/creation/storyboard/StoryboardPlanCard.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/storyboard/StoryboardPlanCard.tsx) | 6443 | 0 |
| [src/workbench/creation/useDirectorHandoff.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/creation/useDirectorHandoff.tsx) | 8023 | 0 |
| [src/workbench/creation/useDirectorHandoffStatus.ts](C:/AI/newoxlyc/oxlyc/src/workbench/creation/useDirectorHandoffStatus.ts) | 1998 | 0 |
| [src/workbench/export/exportApi.ts](C:/AI/newoxlyc/oxlyc/src/workbench/export/exportApi.ts) | 6833 | 7 |
| [src/workbench/export/exportCopy.ts](C:/AI/newoxlyc/oxlyc/src/workbench/export/exportCopy.ts) | 625 | 1 |
| [src/workbench/export/exportTypes.ts](C:/AI/newoxlyc/oxlyc/src/workbench/export/exportTypes.ts) | 2499 | 0 |
| [src/workbench/export/renderManifest.ts](C:/AI/newoxlyc/oxlyc/src/workbench/export/renderManifest.ts) | 8072 | 1 |
| [src/workbench/export/textOverlayPng.ts](C:/AI/newoxlyc/oxlyc/src/workbench/export/textOverlayPng.ts) | 1397 | 0 |
| [src/workbench/export/timelineWebmExport.ts](C:/AI/newoxlyc/oxlyc/src/workbench/export/timelineWebmExport.ts) | 12624 | 0 |
| [src/workbench/generationCanvas/agent/runStoryboardPlanner.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/agent/runStoryboardPlanner.ts) | 3751 | 0 |
| [src/workbench/generationCanvas/agent/sendGenerationNodeToTimeline.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/agent/sendGenerationNodeToTimeline.ts) | 2880 | 0 |
| [src/workbench/generationCanvas/agent/sendStoryboardToTimeline.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/agent/sendStoryboardToTimeline.ts) | 6338 | 1 |
| [src/workbench/generationCanvas/agent/storyboardLauncher.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/agent/storyboardLauncher.ts) | 5280 | 1 |
| [src/workbench/generationCanvas/agent/storyboardTimelinePlan.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/agent/storyboardTimelinePlan.ts) | 5854 | 1 |
| [src/workbench/generationCanvas/components/canvasGesturePreference.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/components/canvasGesturePreference.ts) | 3548 | 1 |
| [src/workbench/generationCanvas/components/useCanvasTransformStoreSync.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/components/useCanvasTransformStoreSync.ts) | 2695 | 0 |
| [src/workbench/generationCanvas/fixation/fixationPromptTemplates.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/fixation/fixationPromptTemplates.ts) | 8845 | 1 |
| [src/workbench/generationCanvas/model/timelineDragAffordance.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/model/timelineDragAffordance.ts) | 489 | 1 |
| [src/workbench/generationCanvas/nodes/decompose/buildLayerWhiteboard.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/nodes/decompose/buildLayerWhiteboard.ts) | 2137 | 1 |
| [src/workbench/generationCanvas/nodes/decompose/useDecomposeLayers.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/nodes/decompose/useDecomposeLayers.ts) | 4474 | 0 |
| [src/workbench/generationCanvas/nodes/promptDiff.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/nodes/promptDiff.ts) | 1692 | 1 |
| [src/workbench/generationCanvas/nodes/render/AudioGlyphMatrix.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/nodes/render/AudioGlyphMatrix.tsx) | 3038 | 0 |
| [src/workbench/generationCanvas/nodes/render/AudioGlyphPlayer.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/nodes/render/AudioGlyphPlayer.tsx) | 409 | 0 |
| [src/workbench/generationCanvas/textEdit/buildTextEditNode.ts](C:/AI/newoxlyc/oxlyc/src/workbench/generationCanvas/textEdit/buildTextEditNode.ts) | 3928 | 1 |
| [src/workbench/library/tryNowExamples.ts](C:/AI/newoxlyc/oxlyc/src/workbench/library/tryNowExamples.ts) | 4770 | 1 |
| [src/workbench/onboarding/demoProject.ts](C:/AI/newoxlyc/oxlyc/src/workbench/onboarding/demoProject.ts) | 4853 | 1 |
| [src/workbench/player/timelinePlayback.ts](C:/AI/newoxlyc/oxlyc/src/workbench/player/timelinePlayback.ts) | 1142 | 0 |
| [src/workbench/preview/OverlaySelectionBox.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/preview/OverlaySelectionBox.tsx) | 5205 | 0 |
| [src/workbench/preview/PreviewControlBar.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/preview/PreviewControlBar.tsx) | 17616 | 0 |
| [src/workbench/preview/PreviewSourcePanel.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/preview/PreviewSourcePanel.tsx) | 7772 | 0 |
| [src/workbench/preview/ShotCover.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/preview/ShotCover.tsx) | 1775 | 0 |
| [src/workbench/preview/TextClipStyleControls.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/preview/TextClipStyleControls.tsx) | 5412 | 0 |
| [src/workbench/preview/TimelinePreview.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/preview/TimelinePreview.tsx) | 31435 | 0 |
| [src/workbench/preview/canvasShotSources.ts](C:/AI/newoxlyc/oxlyc/src/workbench/preview/canvasShotSources.ts) | 2847 | 1 |
| [src/workbench/preview/previewAspectRatios.ts](C:/AI/newoxlyc/oxlyc/src/workbench/preview/previewAspectRatios.ts) | 865 | 0 |
| [src/workbench/preview/previewControlTokens.ts](C:/AI/newoxlyc/oxlyc/src/workbench/preview/previewControlTokens.ts) | 1249 | 0 |
| [src/workbench/preview/previewMediaFraming.ts](C:/AI/newoxlyc/oxlyc/src/workbench/preview/previewMediaFraming.ts) | 1607 | 0 |
| [src/workbench/preview/previewStageLayout.ts](C:/AI/newoxlyc/oxlyc/src/workbench/preview/previewStageLayout.ts) | 1293 | 0 |
| [src/workbench/preview/usePreviewBgmPlayback.ts](C:/AI/newoxlyc/oxlyc/src/workbench/preview/usePreviewBgmPlayback.ts) | 2264 | 0 |
| [src/workbench/preview/usePreviewVideoPlayheadSync.ts](C:/AI/newoxlyc/oxlyc/src/workbench/preview/usePreviewVideoPlayheadSync.ts) | 1521 | 0 |
| [src/workbench/timeline/TimelineClip.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/TimelineClip.tsx) | 20046 | 0 |
| [src/workbench/timeline/TimelineSecondaryAddRow.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/TimelineSecondaryAddRow.tsx) | 6655 | 0 |
| [src/workbench/timeline/TimelineTextTrack.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/TimelineTextTrack.tsx) | 9472 | 0 |
| [src/workbench/timeline/TimelineTrack.tsx](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/TimelineTrack.tsx) | 14852 | 0 |
| [src/workbench/timeline/addAssetToTimeline.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/addAssetToTimeline.ts) | 4649 | 1 |
| [src/workbench/timeline/addNodeToTimelineEnd.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/addNodeToTimelineEnd.ts) | 1391 | 0 |
| [src/workbench/timeline/buildClipFromAssetRef.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/buildClipFromAssetRef.ts) | 2059 | 1 |
| [src/workbench/timeline/buildGenerationNodeTimelineClip.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/buildGenerationNodeTimelineClip.ts) | 1200 | 1 |
| [src/workbench/timeline/framingTarget.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/framingTarget.ts) | 3358 | 1 |
| [src/workbench/timeline/snapping/index.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/snapping/index.ts) | 238 | 0 |
| [src/workbench/timeline/snapping/resolveSnap.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/snapping/resolveSnap.ts) | 1380 | 1 |
| [src/workbench/timeline/snapping/snapPoints.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/snapping/snapPoints.ts) | 1998 | 1 |
| [src/workbench/timeline/snapping/snapTypes.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/snapping/snapTypes.ts) | 814 | 0 |
| [src/workbench/timeline/textOverlayCanvas.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/textOverlayCanvas.ts) | 2781 | 1 |
| [src/workbench/timeline/timelineClipPreview.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/timelineClipPreview.ts) | 1607 | 1 |
| [src/workbench/timeline/timelineDragPayload.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/timelineDragPayload.ts) | 2503 | 1 |
| [src/workbench/timeline/timelineDropFeedback.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/timelineDropFeedback.ts) | 2409 | 1 |
| [src/workbench/timeline/timelinePlaybackUrl.ts](C:/AI/newoxlyc/oxlyc/src/workbench/timeline/timelinePlaybackUrl.ts) | 2121 | 1 |

直接测试引用数只统计 src/electron 的模块 import；不覆盖 tests/ux 字符串读取和夹具入口。0 不代表没有测试或可以直接删。
