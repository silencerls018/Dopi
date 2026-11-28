# 原画布与工具遗留清理结果（2026-11-02）

实施基线：`C:/AI/newoxlyc`，分支 `v7`，提交 `a00c10bf6c532149ebad65604c010c4581fb4b95`。依据 [审计报告](legacy-code-audit-2026-11-02.md) 清理确认停用的实现。本轮改动保留在工作区，未提交、推送或发布安装器；未修改独立 canvas rewrite / v8 worktree。

## 范围和数据保护

旧底部交互球体在审计基线中就已经不存在。本轮没有删除仍使用的顶部 ThinkingOrb、成果库或声音库，也没有将目录名含 orb / timeline / scene3d 当作删除依据。

没有对真实账号、聊天、项目、角色运行目录或创作交付物执行清理、迁移或重置。涉及写入的验收使用独立 user-data、settings、projects、Hermes home 和假凭据；没有付费生成、真实模型任务或用户账号调用。

实施期间检测到并行任务在修改 capabilityCore、film-crew-profiles-v2 及相关剧组验收。这些变更未被回退或改写，不计入本轮源码删除量。实际包体对比反映打包时当前工作树，包含该并行任务的少量代码/文本更新，不能解释成完全隔离的单变量实验。

## 具体删除与保留

删除 **133 个代码文件（含 CSS、旧开发脚本），原文件共 799,856 B**；删除 **72 个仅服务于退役实现的测试/夹具，340,700 B**；删除 **1 张孤立内置图片，1,424,866 B**。合计删除 206 个文件、2,565,422 B。这里统计完整删除文件，不包含在保留文件中移除的函数/样式，也没有扣除新增兼容 helper、测试和构建检查；不能把这个数字当作净源码或发布包减量。

| 范围 | 清理内容 | 仍然保留 |
| --- | --- | --- |
| 旧画布 UI | 104 个停用前端源码/CSS：旧 BOT 界面、创作助手、时间轴/预览/导出、旧素材面板、旧音频播放器及专属 helper | 当前原生 Hermes 界面、素材浏览、声音波形、成果/声音库、图片预览与编辑 |
| 共享状态 | 旧时间轴 42 个界面状态/命令、停用的播放/编辑/预览 helper、旧聊天选择器 | 历史 timeline 字段、项目保存恢复、规范化、删除节点和重新生成后的引用协调 |
| BOT 后端 | 旧 Socket.IO 群聊服务器及 5 个 IPC；旧 BOT 管理/头像/cron/聊天 UI 的 19 个 IPC 和专属实现 | 原生 desktop BOT / 官方群聊、账号继承、profile 准备；旧会话身份映射提取为 botSessionIdentity，磁盘聊天文件不删除 |
| 时间轴导出 | 旧导出 planner、job manager/store、FFmpeg 拼接器及 7 个 IPC、退出时中止旧导出的钩子 | 当前视频工具所需 FFmpeg/FFprobe、mediaProbe、ensureExecutable、项目 exports/jobs 目录建立 |
| 提示词导出 | 从未启动的旧扫描器、协调器、重试定时器及 scanner 专属 Python wrapper | 历史 ledger 读取、状态投影、显式项目重置、当前剧组 Python 组装/交付 |
| 未接入原型 | submissionOutbox、approvalPolicy、playbookOrchestrator、旧 demo seed、旧 capabilities iframe 分支 | 当前任务系统；manifest 拓扑排序等必要测试迁入小型测试夹具 |
| 内置资源 | 无清单/源码引用的 `65dfccbe5a5a866d31734b366115e0bbc7b9dc5bf0ec45e309fcc2c5350b82aa.png` | 用户 prompt-library-covers 副本、其余提示词媒体、深度视频模型和 BOT 技能样例 |

旧测试删除伴随现行行为覆盖迁移，不再为了旧测试保留停用产品实现。完整删除清单附在文末。

## 依赖和构建残留

- 完全移除 `blobatar`、`socket.io`、`socket.io-client`、`@radix-ui/react-switch` 四个依赖及旧预构建条目。
- 40 个只在 renderer 构建时需要的依赖移入 devDependencies，包括 React、Mantine、Three/R3F、Leafer、Tiptap 等。它们的有效功能仍包含在 renderer 产物中，发布包不再重复携带完整开发依赖树。Electron 真正运行时需要的 19 个直接依赖保留。
- 离线执行 frozen-lockfile / ignore-scripts 安装，未下载、未运行 postinstall；保留直接依赖版本变化为 0，保留包 resolution/integrity 变化为 0，移除 26 个无继续引用的锁文件包版本节点。
- Electron 改为隔离 staging 编译、校验后替换。编译失败保留上次有效输出；Windows 文件占用只有限重试并报错，不终止用户进程。构建成功会清除旧 JS，不再让已删除源码对应产物留在 dist-electron。
- 主应用发布内容排除重复 public 树、source map、测试支持/fixture。afterPack 检查实际 asar，拒绝这些内容以及没有对应源码的陈旧 JS，防止绕过构建流程带入残留。独立深度工具资源中受完整性清单保护的 map 保留，不破坏第三方 runtime 清单。
- 保留当前 Hermes HTML 必需的 boot theme 脚本与 Apple touch icon，补齐原资源复制列表。
- 深度工具 97 个文本文件的 checkout 换行曾与包内 SHA 清单不符；仅恢复到清单与 Git blob 都一致的字节，添加 `-text` 防止再次转换。模型、manifest、第三方代码语义均未变；这不算死代码删除收益。

未裁剪 WorkBuddy SDK 的非目标平台二进制，因其远程使用边界仍需额外验证；未删除 `.generated/.hermes-update-*` 升级回滚目录。这些内容不属于已确认无用的删除范围。

## 已修复的行为与性能

| 项目 | 清理前 | 清理后与测量范围 |
| --- | --- | --- |
| 已安装 BOT 技能重复准备 | 每次读取 208 次、31,969,644 B；7 次配对热缓存测量中位 71.357 ms | 读取 SOURCE 清单 1 次、34,362 B；中位 12.681 ms，耗时减少约 82.2%、读取字节减少约 99.89% |
| 已完成/取消任务轮询 | 有历史 run 时仍每 1.5 秒查询并更新状态 | 终态不设轮询定时器、不查询事件；活跃任务合并重叠请求，无变化不通知订阅者；切项目/重载拒绝过期响应 |
| 窄窗助手 | 为已删除时间轴多预留 188 px | 900 / 850 / 650 px 宽、900 px 高实测助手高度均为 812 px，恢复 188 px 可用高度 |
| 历史提示词账本重置 | 旧条件按 projectId 或 boardId 删除，可能波及共享旧 board 的其他项目 | 只按明确 projectId 清除本项目记录；磁盘回归先复现旧代码失败，再验证修复 |

技能缓存只持有小清单，不长期保留约 32 MB 的图片 Buffer；清单变化或进程重启后完整重校验，缺失文件修复时仍验证哈希，已有自定义文件不覆盖。耗时是本机单项操作微基准，不代表整个应用启动速度或 UI 帧率。

## 实际体积

同一 Electron 43.7.7 / electron-builder 26.15.3 / Windows x64 / 本地 Electron 缓存构建两个真实 `--dir` 发布目录，统计文件逻辑字节（不代表 NTFS 实际占用簇大小）：

| 指标 | 清理前 | 清理后 | 变化 |
| --- | ---: | ---: | ---: |
| 完整 win-unpacked 目录 | 1,429,108,826 B | 1,158,544,245 B | **减少 270,564,581 B，18.93%** |
| 其中 app.asar | 567,193,505 B | 296,768,720 B | 减少 270,424,785 B |
| asar 及其逻辑 unpacked 条目中的 source map | 10,722 个 | 0 个 | 全部排除 |
| 重复 public 树 | 1,600,974 B | 0 B | 全部排除 |

完整目录减少约 **270.56 MB / 258.03 MiB**。表中分项已包含在总量中，不应相加。未生成 NSIS 压缩安装器，不能将 18.93% 宣称为下载文件压缩后的减幅。

实际包通过 19 个运行依赖导入、FFmpeg/FFprobe 执行、ORT native 加载、深度/BOT 资源清单校验、HTML 本地资源完整性和 asar 无陈旧产物检查。该 smoke 使用匹配 Electron 和隔离目录，明确阻止网络/服务启动，无账号探测或模型请求。

首次实际包检查确实拦截到了 map：electron-builder 在混合字符串/FileSet 配置时把排除项移动到包含项之前。已修正配置分组顺序，用 builder 自身 doMergeConfigs/FileMatcher 添加回归；重新打包检查通过，未绕过检查门。

主 renderer 实际产物另行对照审计时生成目录：116 个 JS 文件（含 Worker）从 6,513,348 B 到 6,498,125 B，减少 15,223 B（0.23%）；18 个 CSS 从 194,021 B 到 176,321 B，减少 17,700 B（9.12%，不含 public Tailwind）。大量孤立源码原本已经被 tree-shaking 排除，因此没有将源码删除数夸大为主 JS 包减量。

## 验证结果与限制

最终无并行打包、2 workers 的全量 Vitest：**6,777 通过、18 跳过、0 失败（共 6,795 项）**，退出码 0。原单次 Python fixture 失败未再出现；没有据此断言其确切原因。结果为 `tests-final-isolated.json`，最后生产源码和新回归均已包含。

- 清理后的首轮全量 Vitest：6,770 通过、18 跳过、0 失败；随后补入账本隔离和打包过滤回归。
- 后一轮并行全测出现 1 次 Python fixture seed 启动/初始化失败，尚未执行项目重置业务逻辑。原错误为空，不能断言具体原因；仅增强 status/signal/error/stderr 诊断，未放宽业务断言或超时。项目重置 + ledger 独立复测 18/18 通过，保留失败与复测原始 JSON，再以 2 workers、无并行打包重跑全量。
- `test:node` 6/6；最终打包专项 11/11，平台二进制检查通过。故意失败编译的回归会输出 TS2322，这是测试输入，不是产品构建失败。
- renderer / Electron 类型检查、renderer / Electron / Hermes embed 构建均通过。Electron 最终构建包含 ledger 隔离修复，离线安装之后重新生成。
- BOT 5 项 E2E 全部通过：原生群聊创建/切换/重启/项目隔离/备份删除、聊天失败后重开、进行中消息与附件、凭据继承及已有凭据/记忆保护。当前 gateway 测试夹具已更新，保留原有延迟与去重断言。
- 现行 UI 隔离验收通过：成果/声音库与旧底部球体不存在、窄窗助手高度、声音波形播放/seek/互斥播放/卸载、内联编辑器、素材预览缓存与离屏防加载。
- 真实 Electron 项目保存验收通过：保存回执对应磁盘、失败写入保持原项目、备份存在、失败后重试保存最新内容。历史三轨 timeline 保存→释放运行状态→恢复的单测通过，包括 framing、文字/font/transform。
- 差异空白检查通过。本轮修改文件 ESLint 检查 0 错误；被仓库配置忽略的构建脚本另外依靠语法检查、专项测试和实际运行验证，未将 ignored 结果视作 lint 通过。

全量 ESLint 的 48 个错误位于 9 个本轮未改动文件，已通过基线 SHA 核对；未将其写成“全仓库 lint 通过”。本轮变更文件检查为 0 错误，现有 warnings 单列保留。全量 canvas-scale 压力测试、真实付费生成、全平台安装器及真实用户账号登录未执行，不能据此声称全部场景都已验证。

## 证据

机器可读结果保存在 `C:/AI/newoxlyc/.tmp/legacy-code-cleanup-20261102/`：

- `cleanup-changes.json` / `baseline-files.json`：源码删除和初始 SHA。
- `dependency-changes.json` / `lockfile-verification.json`：依赖分类与版本不变证据。
- `skill-benchmark.json`：7 次配对测量原始数据。
- `renderer-size.json` / `source-graph.json`：实际 renderer 文件大小与引用扫描；剩余 5 个初筛项分别为开发入口、2 个 Worker、开发诊断和有声明解析特例的在用 ThinkingOrb 实现。
- `tests-final-isolated.json`、`backend-e2e-results.json`、`packaging-tests.json` 及构建日志：可复核的最终验收结果。
- `ledger-isolation-before-fix.json` / `ledger-isolation-after-fix.json`：跨项目账本问题先失败后通过的回归证据。
- `package-before.json` / `package-after.json` / `packaged-runtime-smoke.json`：两侧逐项文件大小和最终包运行依赖/资源验收。

截图及 UI 证据在 `oxlyc/.artifacts/legacy-cleanup/`、`oxlyc/.artifacts/project-save-status-desktop/` 和 BOT E2E 结果列出的隔离目录。

## 未完成项：临时验证包删除被自动审批阻止

本轮对比用的两个临时目录已完成验收，逐项清单/哈希/日志也已保存。尝试删除前逐个确认绝对路径位于本任务 `.tmp` 下且非 reparse point，但自动审批拒绝了递归删除；更明确的单个绝对 LiteralPath 方式也被拒绝，只返回 `blocked by policy`，无进一步原因。没有通过其他 shell 或工具绕过。

- `C:/AI/newoxlyc/.tmp/legacy-code-cleanup-20261102/package-before`：1,429,109,972 B，仍保留。
- `C:/AI/newoxlyc/.tmp/legacy-code-cleanup-20261102/package-after`：1,158,545,825 B，仍保留。

合计 **2,587,655,797 B（约 2.59 GB）尚未回收**。这是额外验证目录，不能算作已清理掉的开发机磁盘占用；不影响上述实际发布内容缩减数字。项目 `dist` / `dist-electron` 保留用于运行。详细记录：`package-artifact-cleanup.json`。

## 完整删除清单

### 生产源码、CSS 和旧开发脚本（133 个）

- `electron/ai/hermes/groupChatIpc.ts`
- `electron/ai/hermes/groupChatRoleLabels.ts`
- `electron/ai/hermes/groupChatServer.ts`
- `electron/bots/botChatIpc.ts`
- `electron/bots/botChatStore.ts`
- `electron/bots/botCronService.ts`
- `electron/export/exportJobIpc.ts`
- `electron/export/exportJobManager.ts`
- `electron/export/exportJobStore.ts`
- `electron/export/exportJobs.ts`
- `electron/export/exportManifest.ts`
- `electron/export/exportPlanner.ts`
- `electron/export/exportTempInput.ts`
- `electron/export/exportTypes.ts`
- `electron/export/ffmpegCommandBuilder.ts`
- `electron/export/ffmpegFiltergraph.ts`
- `electron/export/ffmpegProgress.ts`
- `electron/export/ffmpegRunner.ts`
- `electron/kanban/programPromptAssembly.ts`
- `electron/kanban/promptExportService.ts`
- `electron/kanban/promptExportServiceTypes.ts`
- `electron/onboarding/demoAssetSeed.ts`
- `electron/productionRun/approvalPolicy.ts`
- `electron/productionRun/submissionOutbox.ts`
- `electron/skills/playbookOrchestrator.ts`
- `hermes-embed/embed/capabilities-root.tsx`
- `scripts/lab-export-audio.mts`
- `scripts/onboarding-demo-asset-walkthrough.mjs`
- `scripts/smoke-hermes-capabilities-protocol.cjs`
- `src/media/nodeAudioPlayback.ts`
- `src/media/nodeAudioSpectrum.ts`
- `src/media/useNodeAudioPlayback.ts`
- `src/ui/switch.tsx`
- `src/workbench/ai/ChatChoiceMessage.tsx`
- `src/workbench/ai/NoTextModelRecoveryCard.tsx`
- `src/workbench/ai/RoleModeSwitcher.tsx`
- `src/workbench/ai/chatChoice.ts`
- `src/workbench/ai/groupChatClient.ts`
- `src/workbench/api/skillApi.ts`
- `src/workbench/assets/AssetLibraryPanel.tsx`
- `src/workbench/assets/assetLibrarySources.ts`
- `src/workbench/assets/assetLibraryUpload.ts`
- `src/workbench/assets/autoGroup/AssetFinderPanel.tsx`
- `src/workbench/assets/autoGroup/autoGroup.ts`
- `src/workbench/assets/autoGroup/autoGroupService.ts`
- `src/workbench/assets/importAudioToLibrary.ts`
- `src/workbench/assets/useAssetFolders.ts`
- `src/workbench/bots/BotActivity.tsx`
- `src/workbench/bots/BotChoiceMessage.tsx`
- `src/workbench/bots/BotGroupChatPanel.tsx`
- `src/workbench/bots/BotHubDialogs.tsx`
- `src/workbench/bots/BotProfileDialogs.tsx`
- `src/workbench/bots/BotWorkspace.tsx`
- `src/workbench/bots/HermesBotFace.tsx`
- `src/workbench/bots/botActivity.css`
- `src/workbench/bots/botChatSessions.ts`
- `src/workbench/bots/botHubRoster.ts`
- `src/workbench/creation/CreationAiComposer.tsx`
- `src/workbench/creation/CreationAiHeader.tsx`
- `src/workbench/creation/CreationAiThread.tsx`
- `src/workbench/creation/DepartmentRevisionSubmitButton.tsx`
- `src/workbench/creation/DirectorHandoffDetails.tsx`
- `src/workbench/creation/DirectorPromptCanvasButton.tsx`
- `src/workbench/creation/creationIntentRouting.ts`
- `src/workbench/creation/directorHandoffIntent.ts`
- `src/workbench/creation/directorHandoffStatus.ts`
- `src/workbench/creation/storyboard/StoryboardActionCard.tsx`
- `src/workbench/creation/storyboard/StoryboardNudge.tsx`
- `src/workbench/creation/storyboard/StoryboardPlanCard.tsx`
- `src/workbench/creation/useDirectorHandoff.tsx`
- `src/workbench/creation/useDirectorHandoffStatus.ts`
- `src/workbench/export/exportApi.ts`
- `src/workbench/export/exportCopy.ts`
- `src/workbench/export/exportTypes.ts`
- `src/workbench/export/renderManifest.ts`
- `src/workbench/export/textOverlayPng.ts`
- `src/workbench/export/timelineWebmExport.ts`
- `src/workbench/generationCanvas/agent/runStoryboardPlanner.ts`
- `src/workbench/generationCanvas/agent/sendGenerationNodeToTimeline.ts`
- `src/workbench/generationCanvas/agent/sendStoryboardToTimeline.ts`
- `src/workbench/generationCanvas/agent/storyboardLauncher.ts`
- `src/workbench/generationCanvas/agent/storyboardTimelinePlan.ts`
- `src/workbench/generationCanvas/components/canvasGesturePreference.ts`
- `src/workbench/generationCanvas/components/useCanvasTransformStoreSync.ts`
- `src/workbench/generationCanvas/fixation/fixationPromptTemplates.ts`
- `src/workbench/generationCanvas/integrations/scene3d/legacySceneTypes.ts`
- `src/workbench/generationCanvas/model/timelineDragAffordance.ts`
- `src/workbench/generationCanvas/nodes/decompose/buildLayerWhiteboard.ts`
- `src/workbench/generationCanvas/nodes/decompose/useDecomposeLayers.ts`
- `src/workbench/generationCanvas/nodes/promptDiff.ts`
- `src/workbench/generationCanvas/nodes/render/AudioGlyphMatrix.tsx`
- `src/workbench/generationCanvas/nodes/render/AudioGlyphPlayer.tsx`
- `src/workbench/generationCanvas/nodes/render/audioGlyphPlayer.css`
- `src/workbench/generationCanvas/textEdit/buildTextEditNode.ts`
- `src/workbench/library/tryNowExamples.ts`
- `src/workbench/onboarding/demoProject.ts`
- `src/workbench/player/timelinePlayback.ts`
- `src/workbench/preview/OverlaySelectionBox.tsx`
- `src/workbench/preview/PreviewControlBar.tsx`
- `src/workbench/preview/PreviewSourcePanel.tsx`
- `src/workbench/preview/ShotCover.tsx`
- `src/workbench/preview/TextClipStyleControls.tsx`
- `src/workbench/preview/TimelinePreview.tsx`
- `src/workbench/preview/canvasShotSources.ts`
- `src/workbench/preview/previewAspectRatios.ts`
- `src/workbench/preview/previewControlTokens.ts`
- `src/workbench/preview/previewMediaFraming.ts`
- `src/workbench/preview/previewSourcePanelPreference.ts`
- `src/workbench/preview/previewStageLayout.ts`
- `src/workbench/preview/usePreviewBgmPlayback.ts`
- `src/workbench/preview/usePreviewVideoPlayheadSync.ts`
- `src/workbench/timeline/TimelineClip.tsx`
- `src/workbench/timeline/TimelineSecondaryAddRow.tsx`
- `src/workbench/timeline/TimelineTextTrack.tsx`
- `src/workbench/timeline/TimelineTrack.tsx`
- `src/workbench/timeline/addAssetToTimeline.ts`
- `src/workbench/timeline/addNodeToTimelineEnd.ts`
- `src/workbench/timeline/buildClipFromAssetRef.ts`
- `src/workbench/timeline/buildGenerationNodeTimelineClip.ts`
- `src/workbench/timeline/framingTarget.ts`
- `src/workbench/timeline/overlayTransform.ts`
- `src/workbench/timeline/snapping/index.ts`
- `src/workbench/timeline/snapping/resolveSnap.ts`
- `src/workbench/timeline/snapping/snapPoints.ts`
- `src/workbench/timeline/snapping/snapTypes.ts`
- `src/workbench/timeline/textFonts.ts`
- `src/workbench/timeline/textLayout.ts`
- `src/workbench/timeline/textOverlayCanvas.ts`
- `src/workbench/timeline/timelineClipPreview.ts`
- `src/workbench/timeline/timelineDragPayload.ts`
- `src/workbench/timeline/timelineDropFeedback.ts`
- `src/workbench/timeline/timelinePlaybackUrl.ts`
- `src/workbench/timeline/timelineTextEdit.ts`

### 退役实现专属测试/夹具（72 个）

- `electron/ai/hermes/groupChatServer.test.ts`
- `electron/bots/botChatIpc.test.ts`
- `electron/bots/botChatStore.test.ts`
- `electron/bots/botCronService.test.ts`
- `electron/export/exportJobIpc.test.ts`
- `electron/export/exportJobManager.test.ts`
- `electron/export/exportJobStore.test.ts`
- `electron/export/exportManifest.test.ts`
- `electron/export/exportPlanner.test.ts`
- `electron/export/exportTempInput.test.ts`
- `electron/export/exportTypes.test.ts`
- `electron/export/ffmpegCommandBuilder.test.ts`
- `electron/export/ffmpegFiltergraph.test.ts`
- `electron/export/ffmpegProgress.test.ts`
- `electron/export/ffmpegRunner.test.ts`
- `electron/kanban/promptExportService.test.ts`
- `electron/onboarding/demoAssetSeed.test.ts`
- `electron/productionRun/approvalPolicy.test.ts`
- `electron/productionRun/submissionOutbox.test.ts`
- `electron/skills/playbookOrchestrator.test.ts`
- `src/media/nodeAudioPlayback.test.ts`
- `src/media/nodeAudioSpectrum.test.ts`
- `src/workbench/ai/ChatChoiceMessage.test.ts`
- `src/workbench/ai/chatChoice.test.ts`
- `src/workbench/assets/AssetLibraryPanel.classify.test.ts`
- `src/workbench/assets/assetLibrarySources.test.ts`
- `src/workbench/assets/autoGroup/autoGroup.test.ts`
- `src/workbench/assets/importAudioToLibrary.test.ts`
- `src/workbench/bots/BotActivity.test.ts`
- `src/workbench/bots/BotChoiceMessage.test.ts`
- `src/workbench/bots/HermesBotFace.test.ts`
- `src/workbench/bots/botChatSessions.persistence.test.ts`
- `src/workbench/bots/botChatSessions.test.ts`
- `src/workbench/creation/creationIntentRouting.test.ts`
- `src/workbench/creation/directorHandoffIntent.test.ts`
- `src/workbench/creation/directorHandoffStatus.test.ts`
- `src/workbench/creation/directorPromptCanvasButton.test.ts`
- `src/workbench/export/exportApi.test.ts`
- `src/workbench/export/exportCopy.test.ts`
- `src/workbench/export/renderManifest.test.ts`
- `src/workbench/generationCanvas/agent/sendStoryboardToTimeline.test.ts`
- `src/workbench/generationCanvas/agent/storyboardTimelinePlan.test.ts`
- `src/workbench/generationCanvas/components/canvasGesturePreference.test.ts`
- `src/workbench/generationCanvas/fixation/fixationPromptTemplates.test.ts`
- `src/workbench/generationCanvas/model/timelineDragAffordance.test.ts`
- `src/workbench/generationCanvas/nodes/decompose/buildLayerWhiteboard.test.ts`
- `src/workbench/generationCanvas/nodes/promptDiff.test.ts`
- `src/workbench/generationCanvas/textEdit/buildTextEditNode.test.ts`
- `src/workbench/preview/canvasShotSources.test.ts`
- `src/workbench/timeline/addAssetToTimeline.test.ts`
- `src/workbench/timeline/buildClipFromAssetRef.test.ts`
- `src/workbench/timeline/buildGenerationNodeTimelineClip.test.ts`
- `src/workbench/timeline/clipFramingEdit.test.ts`
- `src/workbench/timeline/framingTarget.test.ts`
- `src/workbench/timeline/overlayTransform.test.ts`
- `src/workbench/timeline/snapping/snapping.test.ts`
- `src/workbench/timeline/textLayout.test.ts`
- `src/workbench/timeline/textOverlayCanvas.test.ts`
- `src/workbench/timeline/timelineClipPreview.test.ts`
- `src/workbench/timeline/timelineClipVisibleSpan.test.ts`
- `src/workbench/timeline/timelineDragPayload.test.ts`
- `src/workbench/timeline/timelineDropFeedback.test.ts`
- `src/workbench/timeline/timelineInsertPlacement.test.ts`
- `src/workbench/timeline/timelinePlaybackUrl.test.ts`
- `src/workbench/timeline/timelineTextEdit.test.ts`
- `src/workbench/timelineUndo.test.ts`
- `tests/ux/bot-chat-recovery.e2e.mjs`
- `tests/ux/bot-chat-recovery.fixture.tsx`
- `tests/ux/bot-control-contract.e2e.mjs`
- `tests/ux/bot-control-contract.fixture.tsx`
- `tests/ux/director-handoff.e2e.mjs`
- `tests/ux/director-handoff.fixture.tsx`

### 孤立内置媒体（1 个）

- `resources/prompt-library/media/65dfccbe5a5a866d31734b366115e0bbc7b9dc5bf0ec45e309fcc2c5350b82aa.png`
