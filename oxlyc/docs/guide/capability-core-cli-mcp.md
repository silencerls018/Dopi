# 用 AI 助手检查和编辑 Dopi 项目

想让外部助手操作画布？打开 **设置 → 画布 MCP**，选助手，按页面提示接入。新连接默认开放全部 Dopi MCP 工具。只使用内置画布助手时无需配置。

## 在 Dopi 里直接使用

在画布上选中目标，再发消息。内置画布对话不需要下面的外部接入步骤。可以直接说「把选中的清晨改为晨雾，只改标题。先预览，只涉及这一个节点就提交，最后核实正文没变」。若只想查看影响，请明确说「只预览，不提交」。

| 当前入口 | 可以怎样使用 | 遇到生成中断 |
|---|---|---|
| Dopi 画布助手，包括直连模型和 Hermes 画布对话 | 按发消息时的选择定位，按本轮授权预演、修改和核对 | 在原画布说明「只查之前那张图，不要再生成」。确认有已保存的结果后，可明确要求补交原节点 |
| 项目 BOT 的画布工具 | 查询和编辑绑定项目。可用标题、类型等条件定位，不能假定持有某次画布对话的选区 | 能找出带生成记录引用的节点。要查实际订单或补交，回到原画布助手 |
| 项目 BOT 的剧本工具 | 处理当前项目的剧本与分镜任务 | 不提供通用画布编辑或订单恢复 |

不同入口可执行的操作以会话实际提供的目录为准。升级后宜开启新一轮对话，以便重新发现能力。已有会话保留原来的工具入口。**查不到节点或结果不代表没有扣费。** 不要通过再生成一次来查询进度。

## 接入助手

**仅接入可信助手。** 默认连接可读取和修改本机各个项目、删除节点、发起付费生成。项目内容可能由助手发送给它使用的模型。付费生成仍按原有流程确认，客户端自身的授权设置继续生效。

1. 在同一台电脑打开 Dopi 和目标助手。在「设置 → 画布 MCP」选助手，点「新手指南」可查看对应步骤。原「接入 AI 编程助手」入口仍可使用。
2. 按下表接入。安装版使用 Dopi 自带的启动程序，无需额外安装 Node、填写网址或把密钥交给助手。
3. **完全退出并重启助手**，确认 `oxlyc` 已启用并受信任。打开 Dopi 项目，选中一个节点，在助手的新对话粘贴「复制测试语句」的内容。核对项目名、画布名和节点标题，全程无需生成模型。

| 助手 | 如何接入 |
|---|---|
| [Codex](https://developers.openai.com/codex/mcp/)、[Claude Code](https://code.claude.com/docs/zh-CN/mcp)、[Cursor](https://cursor.com/docs/context/mcp) | 点「一键接入」。Dopi 先备份已有配置，再合并 `oxlyc`，保留其他服务。也可复制配置，Codex 用 TOML，另外两个用 JSON。 |
| [WorkBuddy](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide) | 点「复制配置」，到「插件 → MCP 服务器 → 配置 MCP」粘贴 JSON 并保存。部分版本也可使用[连接器 → 自定义连接器](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector)。 |
| [Qoder IDE](https://docs.qoder.com/zh/user-guide/chat/model-context-protocol) | 点「复制配置」，在「设置 → MCP → 我的服务 → 添加」粘贴 JSON 并保存。 |
| 其他支持本机 stdio 的客户端 | 可复制完整 JSON。若编辑框只接收一个服务，展开「查看配置与高级设置」点「复制单项 JSON」，名称填 `oxlyc`。分项填写时需包含启动程序、参数和环境变量。 |

手动配置时只合并或替换 `oxlyc` 条目，保留其他服务。复制配置本身不会修改客户端。更换电脑或安装目录后，重新接入或重新复制。**「检测本机服务」和「验证配置」只检查 Dopi 启动和工具发现**，实际连接请在助手里验证。

### 已有连接与高级设置

已有连接保留原设置。需要调整时，展开「查看配置与高级设置」，选择「完整操作」或「只查看」。只查看仍能读取项目正文。「只列出常用画布工具」仅缩小工具列表，不限制可访问的项目，完整操作下仍可删除和生成。要恢复全部工具，选「完整操作」并取消勾选「只列出常用画布工具」。

一键接入的客户端点「保存设置」，手动接入的助手重新复制并合并配置。切换助手会丢弃未保存的更改。要断开时，在 Dopi 点「撤销接入」并确认，手动配置的助手在其 MCP 设置里移除 `oxlyc`。保存或移除后重启助手。

## 可以直接这样说

> 检查《雾港》里哪些镜头失败了，哪些还没有结果。把锁定的单独列出，标明你查完了几页。只给建议。

> 把《白塔日记》里的文字节点「清晨」和「尾声」改成「晨雾」和「夜航」。不要动正文或同名图片。先预演，确认只会改两个标题后再提交并复查。

> 给我选中的三个镜头排成一行。先告诉我选中了哪三个，如果读不到选区就停下。

> 检查上次那张图是否已受理、待交付或已经交付。只查原任务，别再下单。

画布对话使用发消息时的选区。外部助手可读取打开项目的实时选区。后台项目通常没有选区信息，可说出项目全名、节点标题和类型。项目或节点同名时，补充一个能区分的线索即可。

## 什么时候需要打开 Dopi

- 已打开的项目通过桌面端读取和提交。能看到尚在编辑的画布。窗口切换、忙碌或版本冲突时，先刷新画布状态。
- 关闭窗口后，支持的项目读写可以在后台完成。切换场次、控制视口和使用共享撤销历史等操作需要对应项目处于打开状态。
- 生成图片、视频、文字或音频可能产生费用。先在 Dopi 启用模型并配置供应商。外部连接通常在 Dopi 确认费用。应用未打开时，仅支持旧版表单确认的客户端可在助手内确认，其他情况先打开 Dopi。不要把「已受理」当成「已交付」。
- 只读设置控制这一条 MCP 连接。若助手另有命令行或本地文件权限，需要在助手本身管理。项目内容可能随助手请求发送给其模型服务。

## 常见问题

| 现象 | 建议 |
|---|---|
| 已接入但没有工具 | 重新打开接入面板看实连检查。换过安装目录、仍指向旧脚本或启动参数不一致时，重新接入并重启助手。 |
| 提示无法安全合并配置 | 保留原文件和备份。检查对应服务的 JSON 或 TOML 格式。Dopi 识别自己写出的单行内联环境配置。Codex 的工具限制列表需要写在同一行。 |
| 读不到前台项目或选区 | 打开目标项目，或给出项目全名与节点名称。不能把缺少选区解释为可处理整张画布。 |
| 缺少修改、剧组或生成工具 | 检查该助手的只读和精简选项。画布对话专属的附件、工作区和原任务恢复操作只能在相应会话中使用。 |
| 提示画布已变化或节点被锁定 | 重读当前内容、核对目标、重新预演。正在生成的输入或锁定内容应先保留。 |
| 生成超时、连接断开或结果没出现 | 先用原任务号或节点查本地记录。必要时回到 Dopi 原画布续查或补交。没有查到记录也不能推断未扣费。 |
| 想停用 | 在对应客户端的接入卡点「撤销接入」，退出并重启助手。已送达供应商的任务需另行核对。 |

## 给自动化作者的最小示例

先执行 `tools/list` 确认当前连接的工具及参数。旧版程序可能忽略新参数。**若工具声明中没有 `dryRun` 和 `ifRevision`，不要向它发预演请求。**

如果只看到 `oxlyc_canvas_directory` 和 `oxlyc_canvas_run`，先用前者查询空对象。支持常用改名流程时会看到 `quickEdit`。按需用 `tool` 查单项参数，用 `topic` 查专题。通过后者传入 `{"name":"oxlyc_read_canvas","arguments":{"context":{"selectedOnly":true}}}`。不要将所有步骤塞进同一批，尤其要等预览结果返回后再判断是否提交。

丢失任务号时，可在原画布用 `context.hasGenerationTask=true` 找到带引用的节点，结合标题、选区和类型核实。只把结果作为定位线索。外部连接使用 `oxlyc_generation_status` 核对本地记录。具有 `oxlyc_generation_task` 的画布会话可用 `action=status` 和原 `nodeId` 确认，再根据 `actions` 续查或按授权补交。

以批改标题为例，以下为 `tools/call` 的 `params`。示例 ID 需换成上一步读取到的实际值。

```json
{
  "name": "oxlyc_read_canvas",
  "arguments": {
    "projectName": "白塔日记",
    "context": { "kind": "text", "include": ["version"], "limit": 20 }
  }
}
```

核对 `projectId`、`targetCanvasId`、节点 ID、类型、锁定状态和 `nextCursor`。结果只包括当前页。标题相同或被截断时按位置、选区或用户意图消歧。保留两条记录的正文 `version`。

```json
{
  "name": "oxlyc_edit_canvas",
  "arguments": {
    "projectId": "workspace-example",
    "dryRun": true,
    "operations": [
      { "type": "update", "nodeId": "text-a", "title": "晨雾" },
      { "type": "update", "nodeId": "text-b", "title": "夜航" }
    ]
  }
}
```

1. 检查 `status=preview`、`performed=false` 及 `impact`。预演也可带首次读取的 `ifRevision` 防止目标漂移。
2. 核对影响范围符合授权后，保持同一项目与同一批操作，去掉 `dryRun`，加上 `"ifRevision": "预演返回的完整 revision"`。预演本身不预留对象，也不会冻结后续请求参数。
3. 核对 `status=applied` 和 `verification=matched`。用 `context.nodeIds` 与 `include:["version"]` 读回，核对标题和正文版本。`unchanged` 表示无需写入。`mismatch` 或 `unavailable` 需先查实际结果。
4. 删除使用 `oxlyc_delete_nodes` 和 `nodeIds`，同样先预演。留意连带删除的边、分组及其他节点变化。写入连接的旧调用仍可直接执行，预演和版本条件由调用者明确使用。

只改名无需读全文。修改提示词前使用 `oxlyc_read_canvas` 的 `nodeId` 精读。长文按同一 `version` 和返回的 `nextOffset` 作为 `promptOffset` 续读到 `complete=true`。不要把摘要当成正文写回。

## 源码版 CLI

面向已有开发环境的脚本作者。在项目目录构建 Electron 后使用 `node scripts/oxlyc.mjs` 加以下参数。先正常启动 Dopi 完成本机初始化。CLI 与 MCP 的参数、回执和确认路径各自独立，新版预演示例适用于 MCP。

| 参数 | 用途 |
|---|---|
| `status`、`models`、`projects` | 查连接状态、模型、项目 |
| `project create "咖啡广告"` | 建项目并取得 ID |
| `canvas read <projectId>` | 查节点与边 |
| `canvas add <projectId> <kind> "提示词"` | 加一个草稿 |
| `canvas connect <projectId> <sourceId> <targetId> [mode]` | 连线 |
| `canvas prompt <projectId> <nodeId> "新提示词"` | 修改正文 |
| `canvas delete <projectId> <nodeId> [更多节点]` | 删除并处理关联连线 |
| `generate <projectId> <vendor> <modelKey> <intent> "提示词"` | 使用已配置模型生成，可能消耗额度 |

更多细节见 [协议、工具与开发约定](../mcp-architecture.md) 和 [验收记录](../testing/mcp-agent-validation.md)。
