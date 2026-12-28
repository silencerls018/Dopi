# V7、V8、定制版打包规则

更新：2026-11-03。三条分支共用内容规则；各自的产品名称、版本、授权逻辑和安装身份保持独立。

## 必须包含

- 当前源码编译出的界面和 Electron 主进程、生产依赖及目标平台需要的原生库。
- 默认角色/技能包及其必要资源、模板、公共配置、图标、第三方许可证。角色包内清单声明的测试或示例可能属于技能，不能按名称一概删除。
- 资产库未指定其他写词 Skill 时，使用总表内置规则。应用随附可选写词包 `resources/writing-skills/cinematic-director`，包含 `SKILL.md` 和对应的摄影文档、模块与模板。桌面端首次启动时将其放入当前用户可编辑的 `writing-skills` 目录。发布校验逐份比对安装包内的公共资源。
- Windows 配套 Node、FFmpeg/FFprobe、PTY、深度视频工具和模型；Hermes 桌面资源、安装/更新助手、嵌入适配器。具体路径由构建配置的 `files` / `extraResources` 明确列出。
- 空提示词种子：`resources/prompt-library/prompts.json`，schema 为 `oxlyc-prompt-bundle/v2`，`prompts` 必须为 `[]`。
- V8/定制版还包含登录窗口、公开授权配置、公钥、完整性校验和各自的授权执行逻辑。

## 禁止包含

- 构建机器的提示词条目、提示词图片/视频及 `resources/prompt-library/sync-target.json`。整目录先排除，再从生成目录加入空种子。
- 用户项目、聊天记录、用户设置、登录设备记录、API key、cookie、token、私钥和签名证书；包括加密后仍属于用户的凭据。
- 用户写词目录中自行添加或改写的文件夹、ZIP、`.skill` 包。
- `.runtime`、个人 Hermes/智能体目录、浏览器用户目录、下载缓存、提示词备份、Git 缓存、日志、安装包备份和历史 release。这些都不属于白名单输入。
- Hermes 更新事务目录 `.hermes-update-*`（含候选界面与 `previous` 回滚快照）不得进入 ASAR 或额外资源；正式包只取明确选定的 `hermes-desktop` 界面。升级期间的回滚能力保留，清理已完成的开发构建残留与删除运行中的更新事务是两回事。
- `.env`、secrets、source map、主进程编译出的测试/fixture、已删除源码遗留的 JS；不再重复打包整个 public 或另一份深度模型目录。
- 非目标平台媒体二进制。不能为了体积删除目标平台的必需模型或运行时。
- 安装版不附带第三方账号客户端或 CodeBuddy SDK 内的 `cli/` 子树（含跨平台搜索程序、Web UI 等）。保留接入所需 SDK，复用本机已安装客户端。画布助手接入页及旧版 Hermes 账号兼容桥的检测、登录、启用和恢复均不隐式下载安装。用户点击“安装”后，Codex、WorkBuddy、Qoder、Gemini（Antigravity）、TRAE CLI 和 MiniMax Code 使用各自的官方安装器。Antigravity 自行管理更新。豆包和 TRAE CN 个人桌面版使用官网下载页。首次账号授权由用户在官方客户端或浏览器完成。

## 执行方式

1. V7 走 `pnpm build` 后的 `pnpm dist --win --x64`；V8/定制版 Windows 走 `pnpm dist:v8`。V8 的通用 Windows builder 入口会拒绝绕开加固流程的构建。
2. `prompt-library-distribution.cjs` 仅在独立 stage 或 `.generated/release-defaults` 中生成空种子；禁止清空源提示词库来实现瘦身。
3. 通用 builder 的 `beforePack` 生成空种子，`build.files` 排除源目录并通过 FileSet 引入种子。V8 stage 构建使用相同规则。
4. 通用 `afterPack` 执行 `verify-release.cjs` 和 `release-privacy.cjs`：检查实际 ASAR、解包文件和额外资源，发现个人提示词/媒体、凭据路径或已知密钥格式即构建失败。规则扫描不能代替对新增发布资源的人工审查。
5. V8 另做授权封固、角色资源清单、完整性、Electron fuse 和签名审计。本地无签名测试包须标明 unsigned experiment，不能冒充正式签名版。
6. 打包前跑 `pnpm test:packaging`；涉及授权保存再跑 `pnpm test:project-save-after-logout`。检查最终安装包字节数、ASAR 构成、SHA-256 和审计清单后才能交付。体积异常先查内容差异，不能只提高压缩率掩盖问题。

### Windows 智能体接入回归

发布检查会在空 PATH 和隔离用户目录下离线加载 ASAR 中的接入 SDK 与豆包桥，核对依赖版本并阻止打入第三方客户端。完成打包后，可在项目目录执行 `node tests/ux/packaged-agent-login.e2e.mjs "<打包后的 Dopi.exe>" "<官方 qodercli.exe>"`。测试用独立的中文路径启动实际应用，逐一检查智能体入口，再核对未登录的 Qoder 客户端。未安装 Qoder 的机器可省略第二个参数，只测入口。此项不测真实账号授权或付费模型调用。已登录账号的独立检查见 [Qoder 接入说明](qoder-hermes-tools.md)。

## 用户数据与升级

### Windows 开发离线包

开发离线包独立于安装版：允许发布固定锁文件对应的开发依赖、编译器、源码与调试资源。必须通过专用白名单构建脚本选取 Node、Python 标准库、Python site-packages、项目 node_modules、固定 Hermes 源码及其构建依赖；不得复制整个 `.runtime`、用户级包缓存或配置。安装后的依赖可放入新电脑的 `.runtime`。目录链接必须指向包内，Python editable 路径必须重建为相对路径。每包带 SHA-256、依赖版本/锁文件指纹和文件清单；发布前进行独立路径离线安装、重新构建和启动验证。提示词仍只包含空种子，个人数据排除规则不变。

开发依赖兼容性按依赖字段、安装钩子及标准化锁文件校验；只改版本号、界面或打包过滤不使离线包失效。分支确实增加或更换依赖时，复用包内 Node、Python 和适配的 Hermes 工具，项目依赖按该分支锁文件自动补齐（首次缺包需要联网）。不得把 V7 离线包冒充 V8/定制版完整依赖，也不得透过旧目录链接修改已验证的离线包。

打包过滤只决定发布内容，不删除构建机器的原文件，也不迁移/覆盖用户账号、项目、聊天、已导入提示词、媒体或自定义角色。卸载清理是另一项行为，不能借同步打包规则擅自引入。

保存当前本地项目属于数据保全：退出登录、在线验证失效或授权过期后，项目读取和保存的同步/异步 IPC 仍应可用；项目创建、删除和执行任务继续按各分支授权规则检查。V7 不因此引入 V8 授权门禁。

2026-11-03 排查基线：原 V8 测试包比已瘦身定制版多带约 182 MB 个人提示词媒体。这是发布输入差异，不是授权混淆开销。以后以实际构建清单复核，不将历史大小当作固定上限。
