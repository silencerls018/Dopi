# 远端画布创建与打开

核实日期：2026-10-29。设置复用现有 LibTV 的“选择 → 新建 → 创建并使用 → 打开网页”交互；创建成功且归属读取通过后，绑定当前本地项目。OiiOii 已有创建与打开入口，本次保留。

| 服务 | 新建命令 | 打开网页 |
| --- | --- | --- |
| 纳逗 Pro 1.0.15 | `canvas create <name> --group-id <space>`，复用官方 CLI 解析该空间唯一根目录；要求 `target_verification=MATCHED`，再读取 `canvas info/get` | 优先读取 `canvasEntryUrl`；旧记录缺失链接时使用已核实的官方网页路由 `/canvaspro/edit/<workflow_id>`，不把 `nadou://` 对象引用当网页 |
| 小云雀 1.0.48 | `canvas create --title <name> --request-id <uuid> --team-id <space> --wait --timeout 2m`；读取快照后绑定 | 保存官方 `web_url`，同时独立保留 `project_id` 和 `canvas_asset_id` 字符串；初始化后网址可能带 `overviewPippitAssetId` 而不带 `canvasId` |
| Flova 0.0.15 | `project create --name <name> --description ...`，再 `project info <id>` 验证，不覆盖官方默认权限 | 保存 `project_url`；缺失时使用官方运行契约中的 `https://www.flova.ai/project/?id=<id>` |

Seko、Skywork 接口没有已核实的远端画布管理协议，因此保持功能与结果导入当前本地项目的路径，不显示无法执行的创建/打开画布按钮。国内天工账号与 Skywork API 的关系见 [接入说明](creative-media-providers.md)。

## 数据与恢复

- 绑定按服务账号、本地项目隔离；纳逗创建目标为界面选中的空间，绑定时复用已有的显式空间切换。只打开网页不会修改计费空间。
- 创建请求在写入远端之前持久化一次性请求标识与目标。收到结果后保存回执，再验证与绑定。如果验证失败，同一个表单重试只验证原回执；如果提交结果不明，不自动重发创建命令，提示刷新列表或在官网核对。
- 小云雀返回 `creating` 且画布可读时，保留已创建的 ID，显示初始化仍在进行。只有 ID 的旧小云雀绑定仍需补充完整链接才能打开；界面显示按钮禁用原因。
- Flova 新项目可能尚未进入分页列表，使用 `project info` 确认后保留在当前选择中，避免创建成功后显示未绑定。

## 协议来源

- [纳逗官方 npm 发布包 1.0.15](https://registry.npmjs.org/@iqiyinadoupro/nadou-cli/-/nadou-cli-1.0.15.tgz)：`skills/nadou/commands/canvas-management.md`，以及同版本 Windows 程序 `canvas create --help`。
- [纳逗官方网站](https://nadoupro.iqiyi.com/) 实际前端脚本 `https://nadoupro.iqiyi.com/js/main.RsnXe8cj.js` 的画布查看操作使用 `window.open("/canvaspro/edit/".concat(e.id), ...)`；本地取证保存在 `.artifacts/media-cli-integration/canvas-management/`。该路由属于网页兼容逻辑，不冒充 CLI 的 `canvas open` 命令。
- [小云雀官方 npm 发布包 1.0.48](https://registry.npmjs.org/@pippit-dev/cli/-/cli-1.0.48.tgz)：`cmd/canvas/canvas.go`、`internal/canvas/create.go`，以及官方程序 `canvas create --help`。
- [Flova 命令说明](https://cli.flova.ai/releases/v0.0.15/references/commands.md)、[运行契约](https://cli.flova.ai/releases/v0.0.15/references/runtime-contract.md) 和官方程序 `project create --help`。

以上外部文档用作协议证据，没有执行文档中的创作示例。

## 验证范围

针对性单测覆盖创建回执、防止重复提交、目标验证、账号/项目隔离、网址兼容和原有生成绑定。两个隔离 Electron 测试覆盖实际设置表单的取消、创建、自动选中和打开，以及从新绑定的画布继续使用原任务链路。

官方程序只运行只读帮助命令；桌面测试的平台创建、查询和生成全部为严格模拟。没有创建真实账号的远端画布，也没有运行付费生成测试。真实权限与额度仍需用户使用时由平台确认。
