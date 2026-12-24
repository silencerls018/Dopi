# Oxlyc 开发约定

Oxlyc 是 Electron + React 的本地视频工作台。Hermes 负责 BOT 会话、角色协作和工具执行；Oxlyc 提供项目隔离、UI、受管资源和协议适配。

## 开始前

- 先读用户请求，核查前提与实际运行证据，再决定修改范围。
- 运行 `git status --short --branch`，保留已有改动。分支与路径以当前工作副本为准，不使用历史文档中的个人目录或默认 main。
- 当前资料见 [docs/README.md](docs/README.md)。历史方案在 `docs/archive/`，不自动作为当前需求。
- Hermes 版本由 `hermes-runtime.json`、`hermes-desktop.json` 与稳定通道共同固定。优先复用官方实现，只维护必要适配。
- 角色职责和模板以 `resources/film-crew-profiles-v2/profiles/` 为准。

## 修改与验证

- 新增功能和重构都遵守[文件拆分规则](docs/coding-standards.md#file-split-rules)。先确定职责边界，超过 500 行评估拆分，遵守 800 行上限及更严格的单文件基线。纯重构须对照拆分前的行为验证交互、接口与数据兼容性。
- 沿实际调用路径定位问题。查不到静态引用不能证明代码无用，还要检查构建复制、动态加载、Worker、测试和资源同步。
- UI 修改遵循 [设计系统](docs/design/oxlyc-design-system.md)，保留既有交互。
- 不强制关闭用户正在使用的 Electron，不用真实项目作破坏性测试。
- 根据改动执行相关测试、类型检查和构建。区分定向测试、全套测试、真实桌面和真实模型验证；已知失败需给出证据。
- 临时日志、截图、测试 profile 和备份放 `.tmp/`。运行时、账号、数据库和用户项目不入库。

## 常用命令

```sh
pnpm start
pnpm dev
pnpm run check:filesize
pnpm run typecheck
pnpm exec vitest run <相关测试>
pnpm run build
pnpm run check:secrets
```

提交、推送遵循用户授权范围，使用明确文件清单，先检查敏感数据和差异，再核对远端提交。不要用全量清理、强制重置或强推解决脏工作区。

更多边界见 [工程说明](docs/engineering-rules.md)。旧工程约定保存在 [历史归档](docs/archive/README.md)。
