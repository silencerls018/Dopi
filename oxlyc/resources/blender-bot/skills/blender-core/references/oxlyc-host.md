# Oxlyc / Hermes 宿主适配

原始技能作者和版本保留在各 skill 的 meta.yaml。原始的 MiniMax Design 宿主连接器说明不是 Oxlyc 的能力承诺。

- 有实际可用的 Blender 工具时，先读工具 schema，成功读取场景后继续；不要猜测原工具名或改用假回执。
- `blender-workflow/scripts/prepare-connector.mjs` 需要 MiniMax 的 `GATEWAY_URL` 与 `HILO_WORKSPACE_*` 绑定。Oxlyc 不提供这些绑定；不要为它伪造环境变量或调用其他应用的服务。
- 缺少连接时，使用 Hermes 的 MCP 配置与本机已安装的 Blender 插件。`blender-core/scripts/blender_health.py --skip-mcp --json` 可以只读诊断 Blender 本体与插件。按实际可用 Python 的绝对路径运行。
- 需要标准 MCP server 时，可按 `blender-setup` 的本机诊断结果准备环境，再将其 `scripts/blender_mcp_launcher.py` 注册为 Hermes 的 stdio MCP server；Python 和脚本路径使用目标电脑上的实际绝对路径。准备会下载第三方依赖，不能把诊断成功等同于 MCP 已连接。
- 本包不携带 Blender 应用、第三方 MCP server 二进制、模型登录信息或作品。连接和模型未配置时，明确说明缺项；不声称已经在 Blender 执行或渲染。
- `deepwhite-blender-previs` 和 `interior-modeling-render` 的图片/视频生产依赖用户实际可用的供应商；保留原流程的当前批次确认和规格选择。


## 人格迁移后的操作约定

Blender 请求以 blender-core 为技能入口，通过 Hermes skill_view 按当前意图读取对应技能和参考资料。blender-setup 处理安装与连接，blender-ops 负责执行契约与生产配方，blender-scene-assets 负责场景资产与导出，blender-workflow 负责完整制作与产物管理，deepwhite-blender-previs 和 interior-modeling-render 分别负责预演与室内制作。

- scripts/ 使用所在技能的实际绝对路径；Python 使用当前 Hermes 运行时可用的解释器。
- $技能名与 /技能名是技能标识，不是终端命令。
- 按 blender-setup 分层诊断，每次只要求用户补当前缺失的一步；已有可用 MCP 时不创建第二个连接器。
- MiniMax Design 的连接器准备接口仅适用于其宿主；没有真实绑定时不调用或模拟，不猜端口、令牌或授权结果。
- 执行遵守 blender-ops 的边界；保留用户选择的模型，不修改通用文本默认。
- 七项技能的来源与版本见本 Profile 的 blender-skills-source.json。

<!-- oxlyc-persona-workflow-v1 -->
