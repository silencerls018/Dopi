---
name: blender-core
description: Blender 连接器总入口与路由。当用户提到 Blender、3D 建模、场景、材质、渲染、导出、安装或连接问题时使用；说明通道与原生工具面，按意图路由到 blender-setup / blender-ops / blender-scene-assets / blender-workflow，只在首次使用、工具面缺失或连接失败时检查环境。
---

# Blender Core — 总入口与路由

> **运行目录**：以下命令中的 `scripts/...` 位于本 skill（`blender-core`）目录下（见 Base directory）；从其他 skill 引用时请使用该绝对路径。

单通道连接器：官方 MCP（Blender Lab `blender-mcp`，stdio，由连接器托管安装与启动）→ 官方插件（Blender 进程内，9876 端口）→ bpy。官方 server 自带 `_for_cli` 后台执行工具，批处理无需第二通道。

## 通道说明

1. **优先使用连接器的原生 MCP 工具**：连接器安装后，工具名形如 `blender_get_objects_summary` / `blender_execute_blender_code`（`blender_` 前缀 + 官方工具名）的原生工具直接可用。
2. 原生工具不可用时，先跑 `python3 scripts/blender_health.py --json` 定位断在哪一层，不要硬闯。
3. 官方 server 由连接器托管（manifest 固定版本安装）；`scripts/blender_mcp_launcher.py` 只用于健康检查握手，不要手动 `uvx` 起第二个实例。连接器本身缺失或未连接时，用 blender-workflow 的 `scripts/prepare-connector.mjs` 安装并接入，不要另起 server。

## 连接检查

```bash
python3 scripts/blender_health.py --skip-mcp --json
```

仅在首次使用、宿主工具面缺失、连接失败或状态发生变化时执行；如果原生 MCP 已在工具快照中且第一次只读调用成功，直接进入任务，不重复 preflight。

检查内容仍包括：Blender 5.1+、官方插件、9876 端口和原生工具面。

任何一层不满足 → 路由 `blender-setup`，不把报错甩给用户。

## 意图路由

| 用户意图 | 去哪个 skill |
|---|---|
| 怎么装/怎么用/第一次用/连不上、全面检查/诊断哪层断了 | blender-setup |
| 从需求/参考图/已有工程创作完整作品，或要求可编辑 blend 与画布交付 | blender-workflow（全流程：绑定工程 → 建模 → 渲染 → 交付画布）；单步操作仍走下方各领域路由 |
| 看场景里有什么 / 对象详情 / 截图 | 直接用官方只读工具（get_objects_summary / get_object_detail_summary / get_screenshot_of_*） |
| 创建/修改/删除对象、材质、灯光、相机、渲染设置 | blender-ops（明确请求直接执行；批后一次复查） |
| 精确移动/旋转/缩放、具名对象阵列或复制、换材质/贴图、本地 HDRI、从本地模型导入并统一比例/落地 | blender-ops 的 Recipe 流程 |
| 搭一个 XX 场景 / 打个影棚光 / 批量改名、导入本地资产接管、相机构图/转台动画/GLB/FBX/USD 导出 | blender-scene-assets 出守则与计划 → blender-ops 执行 |
| 分析场景性能 / 解释几何节点 / 文档查询 | 直接用官方工具（get_blendfile_summary_* / get_python_api_docs） |

## 执行原则

- 用户明确请求本身就是授权：具名、有限的创建、修改、删除、覆盖、保存和导出直接执行，不再等待“确认/可以/执行”
- 连续同类操作尽量批处理；完成后做一次结构化复查和必要的视觉复查
- 原生 MCP 工具面已就绪时不先跑 Bash health，也不把诊断脚本冒充原生 MCP
- 写操作仍按 Blender 主线程能力串行执行，失败保留原始错误，不盲目重试
- 不凭记忆猜工具名和参数；同一会话首次成功发现后复用工具/schema，只有工具错误、列表变化或进入新领域时重新发现
- `execute_blender_code` 只向用户说明代码摘要、目标对象和副作用；不粘贴完整代码或逐调用确认
- 高频导入/变换/材质任务优先用 `scripts/blender_recipe.py` 生成有界代码，不临场拼接无界 bpy
- 只有目标/路径/数量不清或需要扩大范围时询问一次；未知进程不强制关闭
- 失败时保留原始错误输出，不伪造成功
- Blender 版本 < 5.1：不硬闯，引导升级
