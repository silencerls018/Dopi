# 旧静态素材清理与相邻遗留排查（2026-11-13）

范围：`C:/AI/newoxlyc` 的 `v7` 工作区。处理用户指出的旧表情图片，并检查同类静态素材、开发脚本及历史目录；不是全仓死代码审计。工作区已有大量其他任务的未提交变更，本次未回退它们，未提交或发布安装器。

## 已清理

- 删除 `public/prompt-media/expressions/` 的整套 25 张 `builtin-expr-*.webp`，合计 **1,209,512 B**，包含用户指出的两张图。
- 对当前 `dist/prompt-media/expressions/` 中逐张 SHA-256 与源码一致的 25 个副本执行定点删除，额外移除 **1,209,512 B**。没有清空或重建整个在用 `dist`。
- 删除 `scripts/generate-expression-pack-media.cjs` 与 `scripts/expression-pack-walkthrough.mjs`。前者读取的 `electron/promptLibrary/builtinExpressionPack.json` 已不存在；后者只验收已经退役的内置表情包入口。
- 6 个仍有效的参考图/素材选择测试和预览入口改用 `tests/ux/fixtures/reference-a.png`、`reference-b.png`。这两张是确定性的几何测试图，共 **9,160 B**，没有人物素材，不放入生产 `public`。不同参考图 URL 仍保留独立身份。
- 发布 ASAR 审计拒绝 `dist/prompt-media/expressions/` 残留，防止旧构建重新带回素材；增加对应回归用例。
- 本聊天的界面预览移除两张内嵌人物图，改用无图片占位，并刷新本次预览验证截图。

## 为什么还存在

归档方案 `docs/archive/plan/2026-07-28-expression-preset-pack.md` 记载了“五类情绪 × 五档强度”的内置包及生成流程。当前包定义与装配实现已经不存在，`src`、`electron` 和源提示词资源中也没有这些图片的引用，但 UI 测试仍直接借用它们。Vite 的 `public` 默认复制机制使未被业务代码 import 的图片仍进入 `dist`。

因此这是“功能退役后，静态资源与测试依赖没有一起迁移”的残留。归档文档日期不等于已验证的首次入库日期；本地 Git 只能看到这些图进入当前仓库的初始提交基线。

## 另查到的遗留项（本轮列出，未删除）

| 项目 | 当前证据 | 处理边界 |
| --- | --- | --- |
| `scripts/snapshot-prompt-library.ts` | 导入的 `electron/promptLibrary/promptSources` 已不存在，仍计划写旧 `promptLibrarySeed.json` | 旧公共提示词快照工具，属于下一批可清理项；没有运行外网拉取 |
| `scripts/lab-onboard.ts` | 导入的 onboarding `agent`、`reporter`、`types` 已不存在；`package.json` 仍暴露 `lab:onboard` | 失效开发命令，若清理需同步删入口；没有调用真实模型 |
| `scripts/lab-analyze.ts` | 导入的 onboarding `systemPrompt`、`types` 已不存在 | 旧试验分析脚本，历史报告单独保留 |
| `scripts/probe-extract-matrix.ts` | 导入的 onboarding `specExtractors`、`docExtractors` 已不存在 | 旧文档解析探针，未运行其联网请求 |
| `.generated/.hermes-update-release-0230` 与 `0231` | 0.23.0 / 0.23.1 的候选界面构建残留，共 **86,591,684 B** | 后续核查确认非在用界面、没有 `previous` 回滚副本、打包规则选入 0 文件；删除被自动审批阻止，仍占磁盘 |
| `.tmp` 中 6 个 `*backup*` 目录 | 2026-10-18 / 21 的界面与源码备份，共 **656,421 B** | 开发回退资料，不影响运行界面；未删除 |

旧 onboarding 工具在 `docs/archive/audit/2026-10-09-0820-software-redundancy-audit.md` 已被记录为保留的失效工具。此次核查确认仍未修复，不能把它们说成本轮新产生的问题。

## 有效资源与数据

- `resources/prompt-library` 当前有 **48 条**源提示词，目录共 **182,226,185 B**。它是源内容，不是此次表情包残留；遵循发布规则保留原文件，发布时使用空种子。
- 当前应用图标、供应商/账号标志及许可证保留。Antigravity 的 PNG 与 SVG 并非可直接判定的重复垃圾：设置使用 PNG，当前助手源码使用 SVG。
- 角色/技能包里的 examples、测试和模板可能是清单声明的资源，未按文件名或年代删除。
- `docs/archive` 的 582 个跟踪文件是历史资料，未据“旧”自动删除。
- 账户、项目、聊天、用户导入素材、自定义角色及运行中的 Hermes 数据未清理。没有搜索或删除其他分支、旧安装器和用户项目中的图片副本；Git 历史也未改写。

## 验证

- `node tests/ux/asset-picker-anchor.e2e.mjs`：通过。
- `node tests/ux/node-reference-dock.e2e.mjs`：通过。
- `node tests/ux/node-reference-dock.preview.mjs --build-only`：通过。
- 修改过的 Electron 走查脚本语法检查通过；没有为素材替换启动真实用户应用或执行付费生成。
- `pnpm test:packaging`：通过，包含 4 个 Vitest 文件的 18 项及所有串联 Node/平台检查。构建失败隔离用例中的故意 TS2322 是测试输入，最终退出码为 0。
- 当前业务源码/源提示词资源无旧表情图路径引用；相关字符串仅保留在发布拒绝规则、回归用例和历史文档中。
- 未执行完整应用重建、安装器发布或全仓回归，不据此宣称全仓无遗留。

## Hermes 候选目录专项复核

此前将两目录称为“升级备份”不够准确。逐份读取 `request.json` 与 `hermes-desktop/oxlyc-build.json` 后核实：

| 候选目录 | Hermes 发布版本 / 源提交 | 文件数 | 逻辑字节 |
| --- | --- | ---: | ---: |
| `.hermes-update-release-0230` | `0.23.0` / `2bd378ed1b8d6bf2192cb26e0a55ff3091e6bd19` | 1,098 | 43,055,982 |
| `.hermes-update-release-0231` | `0.23.1` / `3b421578588243f920886e6fe79a6faa87ea026e` | 1,101 | 43,535,702 |

合计 **86.59 MB / 82.58 MiB**。主体是已经编译的界面 JS，另有图片、字体、CSS、表情数据与构建元数据；没有 Python 运行环境及完整后端依赖，不能当作两套完整 Hermes 的大小。

当前独立目录 `.generated/hermes-desktop` 的构建标记、`.runtime/hermes-deployment.json` 和应用固定版本清单均为 0.23.1 / `3b4215785882…`。当前界面入口及其 JS 存在，核查期间入口与版本标记 SHA-256 未变化。两个候选目录都没有 `previous`，没有活动进程命令行引用，也没有进程/用户/系统级 `OXLYC_HERMES_DESKTOP_DIST` 覆盖选择指向它们。

正常更新的 `runtimeDesktopRelease.ts` 会在事务内建立 `previous`，更新失败时恢复界面与版本选择；事务结束后 `dispose()` 删除候选目录，回滚失败时才保留备份以便恢复。两个已具名的历史候选构建目录不属于当前使用的界面，也未被正常启动或回滚路径枚举读取。本次只拟清理这两个已核实的残留，不取消更新事务的回滚能力。

### 发布规则与验证

- 使用实际 electron-builder 的配置归一化和 FileMatcher，逐个检查候选目录全部 **2,199** 个文件，覆盖当前 Windows 的 `files` 与 `extraResources`：**入选 0 个**。核查前原规则已经如此，因此不能把删除这些目录描述为减少当前安装包 86.6 MB。
- 原 `extraResources` 只选择 `.generated/hermes-desktop` 的指定内容，没有复制整个 `.generated`。本机没有现成 `release` 输出可检查，本次未新打完整安装器。
- 增加显式 `!**/.hermes-update-*{,/**}` 排除规则，并让发布最终检查拒绝 ASAR 和额外资源中任意 `.hermes-update-*` 目录。保留正常 `hermes-desktop` 和官方构建工具。
- `pnpm test:packaging` 通过；新增实际 ASAR 与额外资源残留拦截用例。Hermes 发布/回滚与更新清理专项测试 **2 文件、21 项通过**。

### 删除结果

已生成文件路径、大小、SHA-256 与版本清单，并准备只删除两个明确目标；删除命令包含边界、链接、当前界面、文件一致性和活动进程核验。执行前自动审批拒绝该递归删除操作，仅返回 `blocked by policy`，没有提供更具体原因。未通过其他工具绕过拦截。

复核两个目录仍存在，**实际回收空间为 0 B**；发布排除与检查加固已完成，在用界面、Hermes 核心、账号和聊天数据均未更改。
