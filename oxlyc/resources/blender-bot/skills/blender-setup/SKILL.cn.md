---
name: blender-setup
description: Blender 连接器的装机引导与分层诊断。当用户问"怎么用/怎么装/第一次用/连不上/没反应"，或需要检查环境（没装 Blender、版本太旧、官方插件未装、Blender 没开、端口不通）时使用。用户明确要求安装/接入时，能自动完成的步骤直接执行；只有装 Blender 本体和关闭正在运行的 Blender 需要用户自己动手。诊断全程只读。
---

# Blender Setup — 装机引导与分层诊断

> **运行目录**：以下命令中的 `scripts/...` 位于 `blender-core` skill 的目录下（安装后形如 `<skills 根>/blender-core/scripts/...`，见该 skill 的 Base directory）；请使用该绝对路径执行。

## 总原则

- **只让用户做当前缺的那一步**，不要把完整教程甩给用户
- 用户明确要求安装/接入时，能脚本完成的步骤（装 uv、预热兜底 server、装官方插件）直接执行
- 全程先跑只读状态：`python3 scripts/blender_setup.py status`
- 诊断动作全程只读；修复动作按下方矩阵执行，失败保留原始 stderr，不重试超过一次

## 分层诊断（只读）

```bash
python3 scripts/blender_health.py              # 人读文本，含端到端握手
python3 scripts/blender_health.py --json       # 结构化
python3 scripts/blender_health.py --skip-mcp   # 快速版，不拉起 server
```

连接器原生工具面（`blender_` 前缀）已就绪且首次只读调用成功时无需诊断。L2/L3/L6 检查的是诊断自身的兜底启动路径；正式 server 由连接器托管。

| 层 | 检查内容 | fail 的含义 | 修复 |
|---|---|---|---|
| L1 | Blender 已安装且 ≥ 5.1 | 没装 / 版本旧 | → 指引 A / B |
| L2 | uvx 可用 | uv 未装或不在已知位置 | → 指引 C（自动装；仅兜底路径需要） |
| L3 | 兜底 server 缓存已预热 | 首次握手会超时 | → 指引 D（自动预热；仅兜底路径需要） |
| L4 | 官方插件已安装启用 | Blender 侧没有接听方 | → 指引 E（明确安装请求则自动装） |
| L5 | Blender 运行中 + 9876 可连 | 没开 / 插件未启用 / 端口被改 | → 指引 F |
| L6 | MCP initialize + tools/list 握手成功 | launcher 或 server 层问题 | 看 stderr；先补 L2/L3 再试 |

汇报规范：按层列出 ✅/❌/⏭，fail 层附一句人话修复指引；前几层 fail 时更深层标 ⏭，不把连带失败当成多个问题；L6 成功时报告官方 server 实际暴露的工具数量。

## 状态 → 指引矩阵

### 0. 连接器未安装 / MCP 未连接

原生工具面（`blender_` 前缀）完全缺失时，先用 blender-workflow 的 `scripts/prepare-connector.mjs`（`--status` 检查、`--install` 安装接入），或引导用户在连接器市场安装 Blender 连接器。官方 server 由连接器托管，无需手动起 server。

### A. 完全没装 Blender

给链接 https://www.blender.org/download/ ，说明需要 **5.1 或更新**。装好后让用户回来，自动接续后续步骤。

### B. Blender 版本 < 5.1

说明官方 MCP 插件仅支持 5.1+（`blender_version_min=5.1.0`），引导升级；旧版本项目文件升级后不受影响。

### C. uvx 不可用（L2 fail）

```bash
python3 scripts/blender_setup.py ensure-uv
```

自动安装 uv，无需用户操作。失败给手动链接。仅诊断兜底启动路径需要；连接器原生工具已可用时跳过。

### D. 兜底 server 未预热（L3 fail）

```bash
python3 scripts/blender_setup.py warm
```

预热兜底启动路径的官方 server 缓存（首次 clone+build 可能超过 MCP 启动超时，预热后无此问题）。无需用户操作。正式 server 由连接器托管安装，本步仅服务诊断握手与兜底路径。

### E. 官方插件未安装（L4 fail）—— 唯一要写用户配置的一步

1. 确认 Blender 已关闭（运行中安装会被退出时的偏好覆写吃掉；`blender_running=true` 时先请用户关闭）
2. 向用户说明："我帮你把 Blender 官方 MCP 插件装好并启用，约 10 秒，可以吗？"
3. 用户已明确要求安装时：

```bash
python3 scripts/blender_setup.py install-addon --yes
```

`--yes` 是机器级写入开关；用户原始安装/接入请求已构成授权，不要求新增用户回合。

4. 成功后告诉用户"打开 Blender 就能用了"；可主动帮开（macOS `open -a Blender`）
5. 自动安装失败时退到手动兜底：Blender → Edit → Preferences → Add-ons → Install from Disk，zip 已缓存在 `~/.hub-blender-bridge/blender_mcp_official_addon.zip`；装完勾选启用，看到 "Server is running" 即可

### F. 插件装了但连不上（L5 fail）

Blender 没开 → 提示打开。开着但 9876 不通 → 让用户检查 Preferences → Add-ons 里 MCP 是否勾选、偏好面板里 Auto-start 与端口（默认 9876）。

### G. 一条龙（首次使用）

```bash
python3 scripts/blender_setup.py all --yes
```

= ensure-uv → warm → install-addon。连接器已接入时首次使用的最短路径是只跑 `install-addon --yes`；`all` 适用于同时要打通诊断兜底路径的场景。跑完后引导打开 Blender，跑 `blender_health.py` 全绿即完成。

## 边界

- 全程不替用户下载 Blender 本体（系统级安装，引导优于代劳）
- 安装插件前必须确认 Blender 已关闭
- 诊断不安装、不修改、不重启任何东西；修复动作只按矩阵执行
- 任何脚本 fail：保留原始 stderr 展示给用户，按 hint 走，不重试超过一次
