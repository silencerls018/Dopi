# Hermes 部署与升级

## V7 稳定基线

V7 部署固定使用 Hermes **0.23.1**，官方基线提交 `3b421578588243f920886e6fe79a6faa87ea026e`，Python **3.14**。后端、嵌入界面和 gateway client 使用同一提交；构建、签名、兼容修复及验收边界见 [0.23.1 发布记录](hermes-stable-0.23.1.md)。模型回复验证使用本地测试服务，不代表所有远程供应商或操作系统都已验收。

三个配置必须一致：

- [hermes-runtime.json](../hermes-runtime.json)：后端、Python 和默认虚拟环境。
- [hermes-desktop.json](../hermes-desktop.json)：嵌入界面。
- [runtimeUpdateChannels.ts](../electron/ai/hermes/runtimeUpdateChannels.ts)：应用内稳定通道。

官方提交：[Hermes 0.23.1](https://github.com/NousResearch/hermes-agent/commit/3b421578588243f920886e6fe79a6faa87ea026e)。仓库保存完整提交锁定，不复制本机虚拟环境、账号或数据库。

依赖安装复用官方 PM 的固定 uv、`uv.lock` 导出、版本覆盖规则与 `PythonEnvironment.check`。Pillow 13 的上游覆盖必须交由官方规则判断；不能删掉依赖检查，也不能继续用旧版的普通 pip 检查误判官方锁定组合。PM 工具缓存位于独立的 `.runtime/hermes-build-tools/`，不读取用户正在使用的 profile。

## 历史版本的限定兼容补丁

下述三个 Python 补丁只适用于记录的 0.22.5 提交及文件哈希，保留它们以支持旧安装；不会把旧补丁无条件施加到 0.23。当前 0.23 的群组布局和后台会话刷新修复位于构建/嵌入适配层，见本次发布记录。

隔离验收发现官方 `gateway/session_mutation_model.py` 将凭据映射 `moved` 复用为路由键元组，导致“全局切换后再单独切换 BOT”触发 `AttributeError`。`scripts/hermes_runtime_compat.py` 仅对上述提交和已知文件 SHA256，将该分支的三个引用改名为 `route_keys`，保留官方切换、凭据处理、版本校验和队列协议。修正可重复执行，原始与修正后哈希记录在源码目录 `.oxlyc-compatibility.json`；未知文件内容拒绝修改，其他提交不应用。此部署不是完全未修改的官方归档。

另一个已确认的目录读取缺口位于官方 `hermes_cli/model_catalog.py`：已有磁盘缓存时会后台刷新，但首次没有缓存时仍同步访问主站和备用站，每站最多等待 8 秒。网络失败可能超过 Oxlyc 原先的 15 秒目录读取预算。`0.22.5-cold-catalog-swr` 修正把首次读取接入原有后台刷新线程和内置目录回退，保留官方磁盘缓存、profile 上下文及显式强制刷新的语义；后台失败后同一缓存路径冷却 30 秒。首次离线加载使用已有配置和内置列表，远端新增模型要等刷新成功后再次读取才会出现。

隔离进程的线程栈还确认模型选择器、供应商标签和本地模型回退都会同步读取冷的 `models.dev` 元数据。`0.22.5-desktop-cold-models-dev-swr` 在官方 `HERMES_DESKTOP=1` 设置进程中，将 `agent/models_dev.py` 的普通冷读取接到其现成的后台刷新函数，保留五分钟失败退避、热缓存、显式强制刷新及普通 CLI 的同步语义；不维护第二份元数据目录。这两个目录缺口分别修正，不能仅凭主目录日志推断全部等待来源。

Oxlyc 模型控件复用官方一分钟查询缓存，窗口聚焦与反复开菜单不再强制刷新；设置变动仍会失效缓存。相同网关连接中的相同 `model.options` / `session.list` 只共用在途读取，不缓存已经完成的历史查询，不跨项目、profile 或参数合并，也不重发消息或模型切换。目录普通读取等待 30 秒，显式刷新等待 60 秒；单个调用者超时后仍追踪原请求，传输最多保留 90 秒，传输失败后冷却 15 秒。慢请求只记录方法名与耗时，不记录凭据或对话内容。此保护不能证明所有 `session.list` 超时都来自模型目录；持续超时仍需对应网关日志定位。

## 首次部署和普通更新

Windows 双击仓库根目录的 `启动-Dopi.cmd`；跨平台源码入口为 `cd oxlyc` 后运行 `pnpm start`。首次需要联网下载 Python、指定提交的官方源码和依赖，但不查询最新发行版。

后端与界面使用同一提交，分别缓存到 `.runtime/hermes-agent-sources/<SHA>` 和 `.runtime/hermes-desktop-sources/<SHA>`，界面适配不会改写正在运行的 Agent 源码。0.23.1 使用独立的 `.runtime/hermes-venv-py314-3b4215785882`，保留原先的旧环境。

本机选择保存在 `.runtime/hermes-deployment.json`。普通启动和 `启动-Dopi.cmd --update` 复用稳定基线或已安装的更新版本，不自动追新，不降级用户已经升级的版本。更新脚本只快进当前 upstream，遇到本地冲突或分叉会保留现场并报错。

启动准备先在临时 Hermes Home 中验证导入、网关、Bearer 鉴权、管理 API、Runs、技能、工具集和 MCP 配置接口；成功后才写安装与就绪标记。验证不向模型发送提示词。

`--check` 只读验证三项源码修正是否齐全。旧安装在下次正常启动准备时应用同样的哈希校验修正，已就绪环境不重装依赖；全新安装由同一安装器应用，不依赖开发机已有缓存。先校验所有目标源码再写入，未知内容拒绝覆盖。正在运行的应用需正常退出后重新启动，勿强制结束进行中的 BOT。

## 主动更新 Hermes

应用内默认“稳定”通道跟随上述兼容基线。“最新”通道或 `pnpm start -- --refresh-hermes` 显式查询官方 GitHub Releases，解析发行标签为完整 SHA，不跟踪 main。查询失败不会覆盖已有版本选择。

应用内升级先准备独立候选界面和后端，再验收并同步发布；仅补齐同版本界面时不会重装后端。发布失败尝试恢复上一份界面、部署选择和后端。旧界面资源保留以服务已打开页面，正常重启后统一使用新版。

运行时准备保留旧环境和项目数据，但这不等于可以自动回滚 Hermes 自身的数据库迁移。大版本升级前应备份重要聊天。不要在此工作副本运行独立安装用的 `hermes update`。

## 维护与验证入口

在 `oxlyc/` 下运行：

```sh
node scripts/bootstrap.mjs --hermes-only
node scripts/hermes-runtime-setup.mjs --check
pnpm exec vitest run scripts/hermes-deployment.test.mjs scripts/hermes-runtime-setup.test.mjs scripts/hermes-desktop-build.test.mjs
python -m unittest discover -s scripts -p test_hermes_runtime_compat.py
node tests/ux/hermes-runtime-022-desktop.e2e.mjs
```

目录行为回归设置 `HERMES_COMPAT_TEST_SOURCE` 为上述官方源码目录后运行 `python -m unittest discover -s scripts -p test_hermes_catalog_swr.py`，测试复制源码到临时目录。设置 `OXLYC_E2E_SLOW_CATALOG=1` 运行 `node tests/ux/bot-global-models-desktop.e2e.mjs` 可把主目录的两个官方 URL 及 `models.dev` 目录接到隔离的慢速本地服务，检验并发读取、真实 BOT 及模型切换，不消耗付费模型。候选验收需使用独立解释器入口；已有安装标记会优先选回其对应源码，测试会断言实际加载路径。

`--hermes-only` 准备和验证运行时，不启动 Electron；已就绪时跳过安装。桌面验收需要应用构建；`--repair-desktop` 会显式补齐同版本界面。模型工具往返验收另见 [Antigravity 工具接入](antigravity-hermes-tools.md)。

构建官方界面要求 Node `^22.22.0 || ^24.11.0 || >=26.0.0`。引导使用项目内固定 npm 11.9.0，不替换系统 npm。缺少构建工具或候选验证失败时停止替换，保留旧环境。Windows 验证结果不能代替 macOS / Linux 真机验收。
