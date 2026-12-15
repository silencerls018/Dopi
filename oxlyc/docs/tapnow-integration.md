# TapNow 账号接入

打开「设置 → 模型与服务 → 本机智能体与账号 → TapNow」，选择平时登录的网站，点击「登录 TapNow」。浏览器中确认账号和团队后授权。DOPI 在后台读取模型、参数和可用 Tapies。切换团队后需重新授权。参见 [TapNow 自定义连接器](https://docs.tapnow.ai/zh/docs/mcp/add-a-custom-connector)。

## 生成路径

- 用户或画布助手从 DOPI 的模型目录选取 TapNow 图片、视频或音频模型。模型清单表示官方公开的能力。实际套餐、团队额度和每次请求的限制由 TapNow 判断。
- 站点 `app.tapnow.media` 和 `app.tapnow.tv` 共用 `mcp.tapnow.media`，`app.tapnow.ai` 使用 `mcp.tapnow.ai`。使用官方 general MCP 服务和浏览器 OAuth。没有本地 CLI、额外安装或 API Key 要求。
- 主进程只向指定官方站点发出对应的 OAuth 请求。系统安全存储不可用时拒绝保存凭据。模型目录只记录本地会话标识，模型参数随画布持久化，访问令牌不会交给渲染层。
- 连接时使用 `list_models` 读取目录，再逐个核对模型参数，只展示当前连接器接受的模式和参考素材。使用「刷新模型和余额」重新检查。网络或协议错误时保留上次成功同步的目录。
- 参考图在用户确认后上传到 TapNow 默认画布，可能对该画布其他成员可见。上传采用结构化签名地址，禁止执行远端返回的命令。取消生成不会删除已上传的图。当前已验证的通用连接器只有图片上传工具。
- 鼠标停在生成按钮上或用键盘聚焦时，可以查看本次预估消耗。多次生成显示合计。无参考图的图片与视频只用模型参数和占位文字预估。需要上传参考图或按音频内容估价时，按按钮旁的提示点击估价，看过报价后再点生成。快速点击时会先停在报价上。按 Esc 可以收起提示。
- 生成前 DOPI 使用实际参数再次调用 `estimate_generation_cost`。涨价、余额不足、报价不完整、已确认的内容或账号发生变化时均不提交。多次生成逐次核价，中途失败停止后续任务。画布助手、批量计划等没有按钮报价的入口仍会单独确认。参见 [TapNow 工具与计费说明](https://docs.tapnow.ai/zh/docs/mcp/use-tapnow-in-other-agents)。
- 新任务将本地项目、授权会话、远程项目编号与节点编号绑定。按原任务查询，不把计费流水号当作节点号。成品下载后通过 DOPI 的项目资产接口写入。断开账号不会停止云端已经受理的生成。提交状态不明或断开后，请先在原账号的 TapNow 画布检查任务，避免重复花费。

## 回归检查

在项目目录运行以下命令。桌面回归需要先构建界面和 Electron。自动化测试模拟外部服务，不使用真实账户或扣除积分。

```sh
pnpm exec vitest run electron/catalog/tapnow src/workbench/generationCanvas/nodes/tapnowCanvas.test.ts src/i18n/tapnowSettings.test.ts
node tests/ux/tapnow-settings.e2e.mjs
node tests/ux/generation-cost.e2e.mjs
pnpm run build:renderer
pnpm run build:electron
node tests/ux/tapnow-generation-desktop.e2e.mjs
```

实机验证要区分登录、查目录、上传和付费生成。每项使用真实账号的操作都应在授权范围内执行。首次验证其他站点时需独立核对授权服务器、工具声明、上传目的地和报价字段。
