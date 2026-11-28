---
name: blender-scene-assets
description: Blender 场景搭建、本地资产接管与交付导出。当用户说「搭一个 XX 场景」「打个影棚光」「批量改名」，要求导入本地模型/贴图/HDRI 并统一比例落地，或要求相机构图、转台动画、把具名对象导出为 GLB/glTF/FBX/USD 时使用。负责注入 Blender 心智模型并把需求翻译成编号守则和有界计划；执行走 blender-ops 的执行合同。
---

# Blender Scene & Assets — 场景守则、资产接管与交付

> **运行目录**：以下命令中的 `scripts/...` 位于 `blender-core` skill 的目录下（安装后形如 `<skills 根>/blender-core/scripts/...`，见该 skill 的 Base directory）；请使用该绝对路径执行。

本技能只做翻译与计划：把模糊需求转成编号守则和有界计划，交给 `blender-ops` 的执行合同执行。拿不准 API 时用官方 `get_python_api_docs` 查询，不凭记忆编造 bpy 调用。

## 第一部分：Blender 心智模型（翻译时必须遵守）

### 坐标系——和 Unity/UE 相反，最易错

- **右手系，Z-up**：+X 右、+Y 里（远离观察者）、**+Z 向上**。地面是 XY 平面（z=0）
- 旋转用弧度制（`math.radians` 转换）；相机/灯光朝向用 `Track To` 约束或手动计算欧拉角
- 单位默认米；人高 ≈1.8、门高 ≈2

### 对象与数据

- Object（场景中的实例）与 Data（网格/材质等数据块）分离；同一 Data 可被多 Object 共享——改 Data 影响全部实例
- 创建图元用 `bpy.ops.mesh.primitive_*_add(location=(x, y, z))`；**z 是高度**
- 命名规范：守则产物统一前缀 `BP_`，方便整体选中、撤销、清理

### 材质

- 节点材质：`mat.use_nodes = True` 后按 `next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")` 定位节点；禁止按英文显示名索引或 `.get()` 节点，因为显示名会随 UI 语言变化。Socket 优先按稳定 `identifier`（Base Color / Metallic / Roughness）查找，不依赖节点显示名。
- 赋材质：`obj.data.materials.append(mat)`；确认对象有 data（空物体没有）

### 灯光与相机

- 三灯套路：主光（Area，大柔光）+ 补光（Area，弱）+ 轮廓光（Spot/Area 从后方）
- 影棚感：世界背景调暗灰 + 大 Area 灯自上而下
- 相机对准目标的标准做法：`Track To` 约束指向空物体

### 复查闭环

- 每个守则收尾：只读枚举新建对象 + 可用的视觉工具给用户看效果。官方 v1.0.0 的 `get_screenshot_of_*_as_image` 若返回 JSON 解析错误，改用 `render_viewport_to_path`，不要重复轰炸同一故障工具
- 视觉不对优先调参重截，不连环大改

## 第二部分：场景守则

### 守则格式

```text
PB-<编号> <名称>
目标：<一句话说清最终画面>
步骤：
[1] <意图> → bpy 代码草案 → 预期结果
[2] ...
收尾复查：
- get_objects_summary 确认对象清单
- 选择/聚焦主要变更对象后由 agent 获取一次更新预览并复查（v1.0.0 image screenshot 失败时用 render_viewport_to_path），不等待用户确认
```

编写规则：每守则 5–10 步；全部给具体数值；统一 `BP_` 前缀；删除步骤单独标注。

### 内置守则模板（数值是起点，用户可改）

**PB-01 基础场景（地平面 + 光 + 相机）**

- [1] 清空默认场景可选：用户明确要求清空/重建时直接删除默认 Cube，并保留或重建 Camera/Light；未说明是否保留现有对象时先询问一次
- [2] 地面：`primitive_plane_add(size=20, location=(0,0,0))`，命名 `BP_Ground`
- [3] 主光：灯光不用 ops——用 `bpy.data.lights.new("BP_Key", 'AREA')`，energy=1000，挂到对象于 (4,-4,6)
- [4] 相机：对准原点（Track To 指向 `BP_Focus` 空物体），位置 (8,-8,5)
- [5] 复查：截图

**PB-02 低多边形场景（小岛/小品）**

- [1] 执行 PB-01 打底
- [2] 岛体：`primitive_ico_sphere_add(subdivisions=2)` 压扁（scale z≈0.4），`BP_Island`
- [3] 植被：3–6 个 `primitive_cone_add`（绿材质），错落放置，z 落在岛面上
- [4] 水：大平面 + 蓝色 Principled（roughness≈0.1），z 略低于岛面
- [5] 材质全部用纯色低饱和；收尾截图

**PB-03 影棚打光**

- [1] 确认被摄对象（选中项或指定名）
- [2] 世界：Background strength 0.1
- [3] 三灯：Key Area(1000, 前侧 45°) / Fill Area(400, 另一侧) / Rim Area(800, 后方高角度)
- [4] 相机对准对象中心（Track To）
- [5] `render_viewport_to_path` 出预览图（路径带时间戳，不覆盖已有文件）

**PB-04 批量数据块改名**

- [1] 只读列出将全部改名的对象清单（数量 + 前后对照表）；用户明确要求该批次时直接执行，数量或范围不清、需要超出原请求时询问一次
- [2] 生成 rename 映射（如加前缀/修拼写），逐条 `obj.name = ...`
- [3] 复查：重新枚举，对照表逐项确认

## 第三部分：本地资产导入后接管

这是官方 MCP 上的本地资产工作流，不是第二套 MCP server。连接器不提供远端资产搜索、生成或下载能力，也不接收第三方服务凭据。

### 输入边界

只处理用户明确提供的本地文件绝对路径：

- 模型：`.glb/.gltf/.fbx/.obj/.usd/.usda/.usdc/.abc`；
- 图片与贴图：`.png/.jpg/.jpeg/.tif/.tiff/.exr/.hdr/.webp`；
- `.blend` 文件需要先说明 Link 还是 Append。

路径不存在、不是普通文件、格式不支持或用户没有指定目标文件时停止，不自行搜索替代素材，也不在 Blender Python 代码中发起网络请求。

### 导入前快照

先用实时只读工具记录：

- `get_objects_summary` 的对象名称、类型和数量；
- 当前活动对象、模式、集合和场景单位；
- `get_blendfile_summary_missing_files` 的缺失外部文件；
- 一张可用的视图预览（image screenshot 故障时用 `render_viewport_to_path`，不要把工具故障误判为场景故障）。

这份 before-state 用于精确识别新对象，不能用“场景里看起来最新”猜测范围。

### 有界导入

用户给出绝对路径和目标 collection 后，先列计划，再进入 `blender-ops`。

对于模型格式，优先运行 `blender-ops` 的 `scripts/blender_recipe.py import-takeover`：它在官方 `execute_blender_code` 上执行对象身份差集、共同 Empty 容器、组合 world AABB、统一比例、XY 居中和 Z 落地；不要重复手写同一套导入代码。

- `.blend`：说明 Link 还是 Append；
- `.glb/.gltf`、`.fbx`、`.obj`：说明对应 import operator；
- 图片/HDRI：说明是导入为 Image、材质纹理还是 World Environment；
- 不覆盖同名 datablock，预先给出命名策略。

官方 server 没有相应结构化 import 工具时，可用 `execute_blender_code`，向用户说明代码摘要、目标和副作用即可；代码只读取已校验的本地路径。本地 PBR 贴图绑定优先使用 `blender-ops` 的 `pbr-material`；已有材质的单对象覆盖使用 `assign-material`。

### 只接管差集

导入后重新读对象清单，以 `after object names - before object names` 得到新对象集合。如果导入器复用了旧对象名、重载了整个文件或差集为空，停止并让用户指定对象/集合；不要扩大到全场景。

对每个新 Mesh 计算 world-space AABB（8 个 `bound_box` 角乘 `matrix_world`），记录 min/max、dimensions、中心、最低 Z；object scale、rotation、parent、collection；共享 mesh/material datablock；缺失文件、贴图色彩空间和材质槽。

### 比例、落地与空间关系

用户已给目标真实尺寸时直接按“最大边目标长度 / 当前最大边”计算统一缩放；未给尺寸且无法从任务语义可靠推断时询问一次，不根据物体名字猜尺寸。多对象资产优先移动共同父对象或临时根节点，避免破坏内部关系。

落地以 world AABB 的最低 Z 对齐目标地面 Z；这只是几何包围盒对齐，不等于碰撞、布料或刚体求解。随后检查：应分离的对象 AABB 是否相交；接触对象是否有明显悬空；相机 near/far clip 与资产尺度是否合理；旋转、原点和法线是否符合后续编辑需要。

任何 transform 写入先记录 before/after 数值；用户明确的具名、有限变换直接执行，只有范围不清或需要扩大范围时询问一次。

### 双重验收

1. 数值复查：重新读取新对象、AABB、transform、材质槽和 missing files；
2. 视觉复查：从能覆盖资产与邻近环境的角度渲染预览；
3. 输出接管回执：本地导入文件、创建对象、最终尺寸、移动/缩放和未验证项；
4. 保存 `.blend` 是独立高影响步骤，用户没有明确要求就保持 Dirty，不自动保存。

## 第四部分：相机、转台与交付导出

先读取场景、精确对象名、相机、动画和输出状态，再使用确定性 Recipe；实际执行仍遵守 `blender-ops`。Recipe 只生成完整 `bpy` 代码，不连接 Blender。

### 相机构图

```bash
python3 scripts/blender_recipe.py camera-shot \
  --camera Camera --target Product --location 4 -4 3 --lens 55
```

- 只操作已存在且类型为 Camera 的对象，不隐式创建或替换相机；
- 位置为显式世界坐标，镜头沿本地 `-Z` 对准目标对象原点，`Y` 为 up；
- 写后读取 Camera Transform/lens，并用相机视图或渲染检查裁切、遮挡和留白；
- “对准”不等于产品自动充满画面。目标体积差异大时先读 world bounds；用户已明确构图意图时据此计算位置并执行，只有构图目标不清时询问一次。

### 转台动画

```bash
python3 scripts/blender_recipe.py turntable \
  --object Product --axis Z --start-frame 1 --end-frame 121 --degrees 360
```

- 目标已有 Action 时拒绝执行，绝不合并或覆盖用户动画；
- 仅创建两个线性旋转关键帧，最多 3600°，不改场景 FPS 或帧范围；
- 运行后复查 Action/FCurve，并查看起始、中间、结束帧；
- 360° 的首尾视觉相同，正式循环输出时通常渲染 `start..end-1`，避免重复帧。

复杂角色绑定、NLA 混合、约束烘焙、物理缓存不属于本 Recipe；应先给计划并使用官方实时工具或 Editor 手工路线，不能把它们塞进一次任意代码调用。

### 具名对象导出

```bash
python3 scripts/blender_recipe.py export-selection \
  --object Product --object ProductStand \
  --path "/absolute/output/product.glb"
```

- 支持 `.glb/.gltf/.fbx/.usd/.usda/.usdc`；
- 只导出逐个点名的对象，最多 64 个，不用当前 Selection 或通配符扩张范围；
- 输出父目录必须存在，目标文件必须不存在，绝不覆盖；
- 临时修改 Selection/Active Object 后会恢复；不保存 `.blend`；
- 导出成功必须同时满足文件存在且非空，再把产物重新导入空场景验证层级、材质、单位、朝向和动画。导出成功不代表下游引擎显示正确。

### 固定执行闭环

1. 用官方只读工具确认对象、相机、Action、帧范围和缺失文件；
2. 生成 Recipe JSON，展示 `summary`、`payload`、完整 `code` 和 `codeSha256`；
3. 用户明确的镜头、转台、导出或覆盖具名输出直接调用一次 `execute_blender_code`；只有目标或范围不清时询问一次；
4. 要求返回唯一的 `HUB_BLENDER_RESULT=` 结构化结果；
5. 做数值复查和视觉复查；
6. 保存 `.blend`、渲染动画、覆盖旧导出文件都是新的独立决定。

## 分工

| 阶段 | 技能 |
|---|---|
| 需求 → 守则/计划 | blender-scene-assets（本技能） |
| 守则 → 执行 → 复查（明确请求直接执行） | blender-ops |
| API 拿不准 | 官方 get_python_api_docs |
| 通道不通 | blender-setup |

导入差集、层级 world bounds、归一化/落地、PBR 通道约定和视觉验证的工作流思想参考 AhujaSid/blender-mcp；运行时只使用 Blender Lab 官方 MCP 与本连接器的本地 Recipe。
