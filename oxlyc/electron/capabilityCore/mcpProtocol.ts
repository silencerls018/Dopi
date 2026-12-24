// 能力核 · MCP 协议层（纯逻辑，传输注入 → 可裸 node 单测；见 docs/archive/plan/2026-06-24-packaged-mcp-stdio-server.md）。
//
// 手搓 stdio JSON-RPC 2.0（newline-delimited，MCP stdio transport 规范；协议形状经 Context7 核对 R5），
// 不引 @modelcontextprotocol/sdk 依赖（P1 极简）。把能力核暴露成 MCP 工具，供 Claude Code / Codex / Cursor
// 配置后实时驱动 oxlyc。**这是唯一的 MCP server 实现**——打包/dev 都由 app 自身二进制以 OXLYC_MCP_STDIO
// 模式拉起 mcpStdioServer.ts，后者把本模块接到 stdin/stdout + 进程内 invoke（取代旧 scripts/oxlyc-mcp.mjs，P1）。
//
// 传输经 McpTransport 注入：send（服务端→客户端帧）/ invoke（调能力核）/ isAppOpen（oxlyc 开着没，决定
// 付费确认走应用内卡片还是 Claude 侧 elicitation）。本模块不 import electron → 协议握手可纯逻辑单测。
//
// MCP Apps（GUI 宿主内嵌活 widget，扩展 id io.modelcontextprotocol/ui，Stable 2026-01-26）：
// oxlyc_generate 挂 _meta.ui.resourceUri → 指向 ui:// 资源（widget HTML，经 resources/read 取）；
// 生成结果回 structuredContent.oxlycDraft，宿主注入 iframe 渲染活生成面板。mcpAppWidget.ts 是纯字符串，
// import 它不破「本模块不碰 electron」的纯逻辑单测边界。宿主不支持时 tool 仍回文本兜底（不裸奔）。
import {
  OXLYC_LIVE_DRAFT_UI_URI,
  MCP_APP_MIME_TYPE,
  OXLYC_LIVE_DRAFT_WIDGET_HTML,
} from './mcpAppWidget'
import { canvasFileTool } from '../shared/canvasFileTool'
import { canvasResourceTools } from './mcpCanvasResources'
import { buildToolResultPayload, canvasRejectionReceipt, TOOL_UI_RESOURCE } from './mcpCanvasResults'
import { canvasControlActions, canvasDraftCategoryField, canvasNodeKinds, canvasZoomRange } from '../shared/canvasControl'
import { CREW_DELIVERY_HELP, CREW_ROLES } from './crewDeliveryContract'
import { CANVAS_CREATIVE_SKILL_TOOL } from '../shared/canvasCreativeSkills'
import { botDramaAnalysisCatalog, dramaAnalysisTool, DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { shotModelAskDescription, shotModelPickerSchema } from '../shared/shotModelPicker'
import { assetPromptRewriteTool, botAssetPromptRewriteCatalog } from '../shared/assetPromptRewriteTool'
import { organizeCanvasDescription, organizeCanvasTool } from '../shared/organizeCanvasTool'
import { findCanvasNodesTool } from '../shared/findCanvasNodesTool'
import { generationTaskTool } from '../shared/generationTaskTool'
import { canvasIntentTool } from '../shared/canvasRequestIntent'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../shared/canvasAttachments'
import { sceneCanvasTool } from '../shared/sceneCanvasTool'
import { liveSceneTool } from '../shared/liveCanvasScenes'
import { canvasGenerationTargetDescription, generatedAssetReferenceSchema } from '../shared/canvasAssistant'
import { deleteSubprojectsTool } from '../shared/deleteSubprojectsTool'
import { SCENE_BLOCKING_METHOD, sceneBlockingTool } from '../shared/sceneBlockingTool'
import { generationModelControls } from '../shared/shotBlockingDraft'
import { videoAssetCatalogTool } from '../shared/videoAssetCatalogTool'
import { botShotTool, BOT_SHOT_METHOD } from '../bots/shotBlockingTool'

export type McpInvokeOptions = { spendConfirmed?: boolean }

export interface McpTransport {
  /** Restricted native canvas assistant. Both discovery and execution are filtered. */
  allowedMethods?: readonly string[]
  /** Hermes Webapp uses explicit project IDs with the desktop's authenticated HTTP endpoint. */
  projectCanvasTools?: boolean
  /** A project BOT connection supplies this ID from its signed bearer token. */
  boundProjectId?: string
  /** Native layout overview only; keep the public catalog and exact prompt reads unchanged. */
  nativeCanvasOverview?: boolean
  /** Enabled only by the authenticated /mcp/canvas HTTP endpoint, never the public/crew catalog. */
  canvasCreativeSkills?: boolean
  /** Native-agent leases only; the trusted local reader supplies actual MCP content blocks. */
  canvasAttachments?: boolean
  canvasFileDelivery?: boolean
  /** Only the authenticated canvas route sets this; dispatch still validates its live task lease. */
  canvasTaskAuthorization?: boolean
  /** Hermes counts MCP errors against the entire server. Checked canvas denials are operation receipts. */
  hermesCanvasReceipts?: boolean
  /** Authenticated project BOT or current canvas turn. */
  projectDramaAnalysis?: boolean
  projectBotShots?: boolean
  shotPreview?: (args:Record<string,unknown>,value:unknown) => Promise<{type:'image';mimeType:string;data:string}|undefined>
  /** 发一帧给客户端（响应 / 服务端→客户端请求如 elicitation/create）。 */
  send(message: unknown): void
  /** 调一次能力核方法。spendConfirmed=真人已在 Claude 侧确认付费 → 透传给传输层放行本次。 */
  invoke(method: string, params: Record<string, unknown>, options?: McpInvokeOptions): Promise<unknown>
  /** oxlyc 是否开着（有活实例）。开着→付费确认走应用内卡，关着→走 elicitation。 */
  isAppOpen(): boolean
}

const PROTOCOL_VERSION = '2025-11-25'

/** 从 create_*_node 的参数里挑出生成参数（比例/分辨率/时长），只留非空项。 */
function buildNodeParams(
  a: Record<string, unknown>,
  picks: ReadonlyArray<{ key: string; target?: string; type?: 'number' | 'string' }>,
): Record<string, unknown> | undefined {
  const params: Record<string, unknown> = {}
  for (const pick of picks) {
    const raw = a[pick.key]
    const value = raw === undefined || raw === null ? undefined : raw
    if (value === undefined) continue
    const target = pick.target || pick.key
    if (pick.type === 'number') {
      if (typeof value === 'number' && Number.isFinite(value)) params[target] = value
    } else {
      const text = String(value)
      if (text.trim()) params[target] = text.trim()
    }
  }
  return Object.keys(params).length ? params : undefined
}

const imageParameters = [
  { key: 'aspectRatio', target: 'aspect_ratio', type: 'string' },
  { key: 'width', type: 'number' },
  { key: 'height', type: 'number' },
] as const
const videoParameters = [...imageParameters, { key: 'duration', type: 'number' }] as const

// 工具定义：name → { description, inputSchema(JSON Schema), method(能力核方法), build(args→params) }。
const TOOLS = [
  canvasIntentTool,
  findCanvasNodesTool,
  generationTaskTool,
  organizeCanvasTool,
  assetPromptRewriteTool,
  videoAssetCatalogTool,
  sceneCanvasTool,
  liveSceneTool,
  deleteSubprojectsTool,
  sceneBlockingTool,
  botShotTool,
  ...canvasResourceTools,
  canvasFileTool,
  dramaAnalysisTool,
  {
    name: 'oxlyc_crew_work',
    description: '剧组创作入口。项目、岗位、轮次与派工引用由原生插件绑定。read 读固定交接，未绑定时列原文与制作。导演 start 指定 source，handoff.analysis 提供原文行号、解读、意图与父镜头，quote 可省略。摄影超过4镜时直接用 stage 每次暂存2～4镜，part 从1起，payload={shots:[本批]}。最后 submit 只传 payload={shotParts:批数,groups:[全场分组]}，程序合并，勿写大文件或合并脚本。短稿和其他岗位直接 submit 本岗 payload 或 payloadPath。字段、接戏省写及台词规则见 read。不填版本号。',
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['start', 'read', 'stage', 'submit'] },
      part: { type: 'integer', minimum: 1, description: '摄影 stage 的顺序批号。同号修订，不重复追加。' },
      resumeDraft: { type: 'string', description: '摄影换轮次后在 read 里明确选择同一 workRef 下列出的暂存版本，继续原稿。' },
      workRef: { type: 'string', description: '收到的固定交接引用；通常由原生任务自动携带，不手造编号' },
      source: { type: 'object', description: '导演 start 必填。画布剧本传 {nodeId,targetCanvasId?,version?}，程序按指定文本节点冻结原文，无需誊写。项目已有剧本传 {path}，只用项目内相对路径。可在 source 内按原文行号选场。', properties: {
        path: { type: 'string' }, nodeId: { type: 'string' }, targetCanvasId: { type: 'string' },
        version: { type: 'string', description: '已读取节点时传 oxlyc_read_canvas 返回的 version，防止错用新稿' },
        startLine: { type: 'integer', minimum: 1 }, endLine: { type: 'integer', minimum: 1 },
      }, oneOf: [{ required: ['path'] }, { required: ['nodeId'] }] },
      sceneLabel: { type: 'string', description: '本场自然名称，可省略' },
      view: { type: 'string', enum: ['handoff', 'source'] },
      payload: { type: 'object', additionalProperties: true }, payloadPath: { type: 'string', description: '项目内只包含本岗payload的JSON文件，程序直接读取整稿' },
    }, required: ['action'] },
    method: 'crew.work', build: (a: Record<string, unknown>) => a,
  },
  {
    name: 'oxlyc_read_crew_source',
    description: '读取程序原样保存的本项目导演输入或项目内剧本文本。无 path 列出输入供按当前任务选择；传 path 读取原文，长文本按 nextOffset 与 version 续读至 complete=true。不重新誊写剧本，不自动选择最近一条。',
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, path: { type: 'string' }, offset: { type: 'integer', minimum: 0 }, version: { type: 'string' } }, required: ['projectId'] },
    method: 'crew.source', build: (a: Record<string, unknown>) => a,
  },
  {
    name: 'oxlyc_submit_crew',
    description: CREW_DELIVERY_HELP,
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' }, sceneId: { type: 'string' }, runId: { type: 'string' }, role: { type: 'string', enum: [...CREW_ROLES] }, revision: { type: 'integer', minimum: 1 }, payload: { type: 'object', additionalProperties: true, description: '岗位数据格式见工具说明。' } },
      required: ['projectId', 'sceneId', 'runId', 'role', 'revision', 'payload'],
    },
    method: 'crew.submit',
    build: (a: Record<string, unknown>) => a,
  },
  ...(['status', 'retry'] as const).map(operation => ({
    name: operation === 'status' ? 'oxlyc_crew_status' : 'oxlyc_retry_crew_delivery',
    description: operation === 'status' ? '读取正式成果与交付状态。岗位交接用 view=handoff、forRole、导演提供的 handoffId，取得固定版本的梗概和完整导演成果；摄影另取表演及美术成果，默认不带剧本原文。修改涉及原文或信息缺失、矛盾时，以同一 handoffId 用 view=source 按需查原文；可传 startLine/endLine（本场固定原文从1计数）。长资料按 nextOffset+version 续读，保持视图与行范围。无 handoffId 可查询当前引用，派工时须固定引用。' : '使用已保存岗位成果重新组装及交付本场节点。修复写入失败或补绑定晚到资产；保留手改和已执行节点。不调用模型。',
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, sceneId: { type: 'string' }, runId: { type: 'string' },
      ...(operation === 'status' ? { view: { type: 'string', enum: ['handoff', 'source'] }, forRole: { type: 'string', enum: [...CREW_ROLES] }, handoffId: { type: 'string' }, startLine: { type: 'integer', minimum: 1 }, endLine: { type: 'integer', minimum: 1 }, offset: { type: 'integer', minimum: 0 }, version: { type: 'string' } } : {}) }, required: ['projectId', 'sceneId', 'runId'] },
    method: `crew.${operation}`,
    build: (a: Record<string, unknown>) => a,
  })),
  {
    name: 'oxlyc_list_projects',
    description: '列出本机 Dopi 的所有项目（id / 名称 / 更新时间）。操作用户当前画布时，使用返回的 activeProjectId；其值为 null 表示没有打开项目。',
    inputSchema: { type: 'object', properties: {} },
    method: 'project.list',
    build: () => ({}),
  },
  {
    name: 'oxlyc_create_project',
    description: '新建一个空白 Dopi 项目，返回项目 id。',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: '项目名（可选）' } } },
    method: 'project.create',
    build: (a: Record<string, unknown>) => (a.name ? { name: a.name } : {}),
  },
  {
    name: 'oxlyc_list_models',
    description: '列出用户已接入的供应商、模型名称和能力。画布助手可从 shotBlockingModelPreferences 读取上次选择，从每个图片模型的 shotBlockingChoices 读取相应阶段的选项。',
    inputSchema: { type: 'object', properties: {} },
    method: 'models.list',
    build: () => ({}),
  },
  {
    name: 'oxlyc_read_canvas',
    description: '读取画布。默认返回分页概览（正文仅60字摘要）；修改前必须传 nodeId 获取目标节点原文。params 只包含已保存的常用生成参数（如 aspect_ratio、duration、width、height），缺项不代表模型默认值。长正文按 nextOffset→promptOffset 携带 version 续读并原样拼接，complete=true 后才可修改；写回后再次读取核对。无需读取本地缓存文件。',
    inputSchema: { type: 'object', properties: {
      projectId: { type: 'string' }, nodeId: { type: 'string', description: '目标节点 ID；不传则读取概览' },
      targetCanvasId: { type: 'string', description: '本项目目标画布 ID（场次列表返回的 canvasId）；有 nodeId 时可省略以定位唯一所属画布。' },
      promptOffset: { type: 'integer', minimum: 0, description: '目标正文字符偏移，首次0，续页使用 nextOffset' },
      version: { type: 'string', description: '续读正文必须传第一页返回的 version，避免拼接不同版本' },
      offset: { type: 'integer', minimum: 0, description: '概览节点偏移' },
      edgeOffset: { type: 'integer', minimum: 0 }, groupOffset: { type: 'integer', minimum: 0 },
    }, required: ['projectId'] },
    method: 'canvas.read',
    build: (a: Record<string, unknown>) => ({ projectId: a.projectId, ...(a.nodeId !== undefined && { nodeId: a.nodeId }),
      ...(a.nodeId !== undefined && a.edgeOffset !== undefined && { edgeOffset: a.edgeOffset }),
      ...(a.targetCanvasId !== undefined && { targetCanvasId: a.targetCanvasId }) }),
  },
  {
    name: 'oxlyc_add_nodes',
    description: '往项目画布批量加节点（镜头/文本/图片/视频等）。返回新建节点 id。创建画布节点不会更新全剧资产库的候选图或定稿。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        nodes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: [...canvasNodeKinds], description: '与 Dopi 画布编辑器一致的节点类型。默认 text。' },
              categoryId: canvasDraftCategoryField,
              title: { type: 'string' },
              prompt: { type: 'string' },
              modelKey: { type: 'string', description: '推荐模型（可选，落进节点 meta，renderer 据此预选模型）' },
              params: { type: 'object', description: '生成参数（可选，如 aspect_ratio=16:9、width/height 分辨率、seed、duration）' },
              x: { type: 'number', description: '节点横坐标（可选）' },
              y: { type: 'number', description: '节点纵坐标（可选）' },
              references: { type: 'array', items: { type: 'string' }, description: '参考图 URL（可选）' },
            },
          },
        },
      },
      required: ['projectId', 'nodes'],
    },
    method: 'canvas.addNodes',
    build: (a: Record<string, unknown>) => ({ projectId: a.projectId, nodes: a.nodes || [] }),
  },
  {
    name: 'oxlyc_create_asset_groups',
    description: '把美术资产提示词按人物、场景或道具一次铺成无限画布分组。每组创建命名图片草稿节点并自动归组。只建草稿，不扣费，不会更新全剧资产库的候选图或定稿。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', minLength: 1, description: 'crew-brief/v3 中的真实 project_id' },
        groups: {
          type: 'array',
          minItems: 1,
          maxItems: 24,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', minLength: 1, maxLength: 120, description: '资产主体名，如张三、便利店、红色购物篮' },
              groupKey: { type: 'string', minLength: 1, maxLength: 300, description: '幂等分组键，固定为 <root_task_id>:<asset_type>:<subject_name>' },
              assetType: { type: 'string', enum: ['character', 'scene', 'prop'], description: '决定进入角色/场景/道具子画布' },
              parentGroup: {
                type: 'object',
                description: '可选场次大组；提供后，本组成为场次板中的资产小组，并与同场资产共同显示在镜头子画布。',
                properties: {
                  key: { type: 'string', minLength: 1, maxLength: 300, description: '场次稳定幂等键，如 <request_id>:scene:1-1' },
                  name: { type: 'string', minLength: 1, maxLength: 120, description: '场次标题，如 场 1-1｜凌晨便利店' },
                },
                required: ['key', 'name'],
              },
              nodes: {
                type: 'array',
                minItems: 1,
                maxItems: 12,
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string', minLength: 1, maxLength: 160, description: '节点标题，如张三｜人物三视图' },
                    assetId: { type: 'string', minLength: 1, maxLength: 400, description: '组内稳定资产 id；重试时更新原节点而不重复创建' },
                    prompt: { type: 'string', minLength: 1, maxLength: 20000, description: '可独立投喂图片模型的完整提示词' },
                    modelKey: { type: 'string', description: '推荐图片模型（可选）' },
                    params: { type: 'object', description: 'UI 参数（可选，如 aspect_ratio、width、height）' },
                    references: { type: 'array', items: { type: 'string' }, description: '参考图 URL（可选）' },
                  },
                  required: ['assetId', 'title', 'prompt'],
                },
              },
            },
            required: ['name', 'groupKey', 'assetType', 'nodes'],
          },
        },
      },
      required: ['projectId', 'groups'],
    },
    method: 'canvas.addAssetGroups',
    build: (a: Record<string, unknown>) => ({ projectId: a.projectId, groups: a.groups || [] }),
  },
  {
    name: 'oxlyc_create_image_node',
    description: '创建一个「图片草稿节点」：填好图片提示词、推荐模型、画面比例/分辨率、参考图与节点位置，只建草稿不调 API、不扣费。用户点“生成”后才真正出图。返回新建节点 id。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        prompt: { type: 'string', description: '图片提示词' },
        categoryId: canvasDraftCategoryField,
        title: { type: 'string', description: '节点标题（可选）' },
        modelKey: { type: 'string', description: '推荐模型（可选）' },
        aspectRatio: { type: 'string', description: '画面比例，如 16:9、9:16（可选）' },
        width: { type: 'number', description: '分辨率宽（可选）' },
        height: { type: 'number', description: '分辨率高（可选）' },
        references: { type: 'array', items: { type: 'string' }, description: '参考图 URL（可选）' },
        x: { type: 'number', description: '节点横坐标（可选）' },
        y: { type: 'number', description: '节点纵坐标（可选）' },
      },
      required: ['projectId', 'prompt'],
    },
    method: 'canvas.addNodes',
    build: (a: Record<string, unknown>) => ({
      projectId: a.projectId,
      nodes: [
        {
          kind: 'image',
          ...(a.categoryId !== undefined && { categoryId: a.categoryId }),
          title: typeof a.title === 'string' ? a.title : '',
          prompt: String(a.prompt || ''),
          ...(typeof a.modelKey === 'string' && a.modelKey ? { modelKey: a.modelKey } : {}),
          ...(typeof a.x === 'number' ? { x: a.x } : {}),
          ...(typeof a.y === 'number' ? { y: a.y } : {}),
          ...(Array.isArray(a.references) ? { references: a.references } : {}),
          params: buildNodeParams(a, imageParameters),
        },
      ],
    }),
  },
  {
    name: 'oxlyc_create_video_node',
    description: '创建一个新的视频草稿节点。每次调用都会新增节点；已有镜头的正文或格式修订应调用 oxlyc_set_node_prompt。填好提示词、推荐模型、比例、参考素材与位置，只建草稿不调 API、不扣费。返回新节点 id，请保留用于后续修改。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        prompt: { type: 'string', description: '视频提示词' },
        categoryId: canvasDraftCategoryField,
        title: { type: 'string', description: '节点标题（可选）' },
        modelKey: { type: 'string', description: '推荐模型（可选）' },
        aspectRatio: { type: 'string', description: '画面比例，如 16:9、9:16（可选）' },
        width: { type: 'number', description: '分辨率宽（可选）' },
        height: { type: 'number', description: '分辨率高（可选）' },
        duration: { type: 'number', description: '视频时长秒数（可选）' },
        references: { type: 'array', items: { type: 'string' }, description: '参考素材 URL（可选）' },
        x: { type: 'number', description: '节点横坐标（可选）' },
        y: { type: 'number', description: '节点纵坐标（可选）' },
      },
      required: ['projectId', 'prompt'],
    },
    method: 'canvas.addNodes',
    build: (a: Record<string, unknown>) => ({
      projectId: a.projectId,
      nodes: [
        {
          kind: 'video',
          ...(a.categoryId !== undefined && { categoryId: a.categoryId }),
          title: typeof a.title === 'string' ? a.title : '',
          prompt: String(a.prompt || ''),
          ...(typeof a.modelKey === 'string' && a.modelKey ? { modelKey: a.modelKey } : {}),
          ...(typeof a.x === 'number' ? { x: a.x } : {}),
          ...(typeof a.y === 'number' ? { y: a.y } : {}),
          ...(Array.isArray(a.references) ? { references: a.references } : {}),
          params: buildNodeParams(a, videoParameters),
        },
      ],
    }),
  },
  {
    name: 'oxlyc_connect_nodes',
    description: '连线（参考关系）。connections=[{source,target,mode?}]，mode 缺省 reference。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        connections: {
          type: 'array',
          items: { type: 'object', properties: { source: { type: 'string' }, target: { type: 'string' }, mode: { type: 'string' } }, required: ['source', 'target'] },
        },
      },
      required: ['projectId', 'connections'],
    },
    method: 'canvas.connect',
    build: (a: Record<string, unknown>) => ({ projectId: a.projectId, connections: a.connections || [] }),
  },
  {
    name: 'oxlyc_set_node_prompt',
    description: '修改已有节点的完整提示词（可选改标题），保留节点 id；正文修订和换行修正使用此工具，无需新建节点。',
    inputSchema: {
      type: 'object',
      properties: { projectId: { type: 'string' }, nodeId: { type: 'string' }, prompt: { type: 'string' }, title: { type: 'string' },
        targetCanvasId: { type: 'string', description: '节点所属的本项目画布 ID。省略时须能按 nodeId 唯一定位。' },
        version: { type: 'string', description: '上次读到的正文版本；版本改变会阻止覆盖，请重读。' } },
      required: ['projectId', 'nodeId', 'prompt'],
    },
    method: 'canvas.setPrompt',
    build: (a: Record<string, unknown>) => ({ projectId: a.projectId, nodeId: a.nodeId, prompt: a.prompt, title: a.title,
      ...(a.targetCanvasId !== undefined && { targetCanvasId: a.targetCanvasId }), ...(a.version !== undefined && { version: a.version }) }),
  },
  {
    name: 'oxlyc_delete_nodes',
    description: '删除节点及其关联连线。',
    inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, nodeIds: { type: 'array', items: { type: 'string' } },
      targetCanvasId: { type: 'string', description: '这些节点所属的画布 ID。跨场删除时按场次分批提交。' } }, required: ['projectId', 'nodeIds'] },
    method: 'canvas.deleteNodes',
    build: (a: Record<string, unknown>) => ({ projectId: a.projectId, nodeIds: a.nodeIds || [], ...(a.targetCanvasId !== undefined && { targetCanvasId: a.targetCanvasId }) }),
  },
  {
    name: 'oxlyc_edit_canvas',
    description: '批量编辑当前画布，整批原子提交且可撤销。update 仅改给出的字段（单独改名不会改提示词）；duplicate 复制节点及内部连线；disconnect 删除连线，须核对两端节点。group 创建分组，传已有 groupId 会保留原成员并追加。rename_group 改组名，ungroup 解散组但保留节点，二者须核对全部组员。layout 按指定顺序网格排版。锁定节点须由用户先解锁。',
    inputSchema: { type: 'object', properties: {
      projectId: { type: 'string' }, operations: { type: 'array', minItems: 1, maxItems: 100, items: {
        type: 'object', required: ['type'], additionalProperties: false, properties: {
          type: { type: 'string', enum: ['update', 'duplicate', 'disconnect', 'group', 'rename_group', 'ungroup', 'layout'] },
          nodeId: { type: 'string' }, nodeIds: { type: 'array', items: { type: 'string' } },
          title: { type: 'string' }, prompt: { type: 'string' }, modelKey: { type: 'string' }, params: { type: 'object' },
          references: { type: 'array', items: { type: 'string' } },
          position: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
          size: { type: 'object', properties: { width: { type: 'number' }, height: { type: 'number' } }, required: ['width', 'height'] },
          offset: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
          edgeIds: { type: 'array', items: { type: 'string' } }, groupId: { type: 'string' }, name: { type: 'string' },
          x: { type: 'number' }, y: { type: 'number' }, columns: { type: 'integer', minimum: 1 }, gap: { type: 'number', minimum: 0 },
        },
      } },
    }, required: ['projectId', 'operations'] },
    method: 'canvas.edit', build: (a: Record<string, unknown>) => {
      if (Array.isArray(a.operations) && a.operations.some(op => op?.type === 'organize_by_category')) {
        throw new Error('整理整张画布请使用 ' + organizeCanvasTool.name)
      }
      return { projectId: a.projectId, operations: a.operations }
    },
  },
  {
    name: 'oxlyc_canvas_control',
    description: '控制当前打开的画布。select 选择节点（空列表清空选择），undo/redo 使用共享历史，仅在用户要求时执行。get_view 返回当前可见画布的分类、选择、缩放、像素偏移与视口尺寸。set_view 设置绝对 zoom 和/或 offset，fit_view 适应当前分类中的全部节点。list_categories 列出可见分类，switch_category 使用 categoryId 切换分类。画布助手本轮随后创建的草稿进入该分类。切分类只影响视图和新建位置，不会入库或定稿。',
    inputSchema: { type: 'object', properties: {
      projectId: { type: 'string' }, action: { type: 'string', enum: [...canvasControlActions] },
      categoryId: { type: 'string' },
      nodeIds: { type: 'array', items: { type: 'string' } },
      zoom: { type: 'number', minimum: canvasZoomRange.min, maximum: canvasZoomRange.max },
      offset: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
    }, required: ['projectId', 'action'] },
    method: 'canvas.control', build: (a: Record<string, unknown>) => ({ projectId: a.projectId, action: a.action,
      nodeIds: a.nodeIds, ...(a.categoryId !== undefined && { categoryId: a.categoryId }),
      ...(a.zoom !== undefined && { zoom: a.zoom }), ...(a.offset !== undefined && { offset: a.offset }) }),
  },
  {
    name: 'oxlyc_generate',
    description: '生成图片/视频/文本/音频并交付全部资产。默认创建新节点，无需先建空节点；已有结果默认保留。会花额度。delivery_pending 表示已生成但交付待恢复，使用原参数重试仅恢复交付，禁止改参数重复生成。',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        vendor: { type: 'string' },
        modelKey: { type: 'string' },
        intent: { type: 'string', enum: ['image', 'video', 'text', 'audio'] },
        prompt: { type: 'string' },
        nodeId: { type: 'string', description: '可选目标空节点；已有结果时默认创建新节点，保留原图' },
        targetCanvasId: { type: 'string', description: canvasGenerationTargetDescription },
        assetReference: generatedAssetReferenceSchema,
        blockingForVideoNodeId: { type: 'string', description: '逐镜站位图对应的真实视频节点 ID。使用原画布、草稿和参数重试只恢复该次交付。' },
        params: { type: 'object', description: '生成控件的实际键值，例如 resolution、aspect_ratio、detail_level、count；逐镜站位图一次一张。' },
        replaceExisting: { type: 'boolean', description: '仅用户明确要求在原节点覆盖生成时设 true；默认 false' },
        references: { type: 'array', items: { type: 'string' }, description: '参考图 URL（可选）' },
      },
      required: ['projectId', 'vendor', 'modelKey', 'intent', 'prompt'],
    },
    method: 'generate',
    build: (a: Record<string, unknown>) => ({ projectId: a.projectId, vendor: a.vendor, modelKey: a.modelKey, intent: a.intent, prompt: a.prompt, nodeId: a.nodeId, references: a.references,
      ...(a.assetReference !== undefined && { assetReference: a.assetReference }),
      ...(a.targetCanvasId !== undefined && { targetCanvasId: a.targetCanvasId }),
      ...(a.blockingForVideoNodeId !== undefined && { blockingForVideoNodeId: a.blockingForVideoNodeId }),
      ...(a.params !== undefined && { params: generationModelControls(a.params) }), ...(a.replaceExisting === true ? { replaceExisting: true } : {}) }),
  },
  {
    name: 'oxlyc_ask_user',
    description: shotModelAskDescription,
    inputSchema: { type: 'object', properties: {
      projectId: { type: 'string' }, question: { type: 'string', minLength: 1, maxLength: 600 },
      shotModelPicker: shotModelPickerSchema,
      options: { type: 'array', minItems: 2, maxItems: 6, items: { type: 'object', properties: {
        id: { type: 'string', minLength: 1, maxLength: 100 }, label: { type: 'string', minLength: 1, maxLength: 100 },
        value: { type: 'string', minLength: 1, maxLength: 500, description: '用户选择后发回的完整答案。站位模型使用目录中对应的 shotBlockingChoices.initial 或 shotBlockingChoices.edit。' },
      }, required: ['id', 'label', 'value'] } },
    }, required: ['projectId', 'question'] },
    method: 'canvas.ask', build: (a: Record<string, unknown>) => ({ projectId: a.projectId, question: a.question, options: a.options,
      ...(a.shotModelPicker !== undefined && { shotModelPicker: a.shotModelPicker }) }),
  },
] as const

type ToolDef = (typeof TOOLS)[number]
const TOOL_BY_NAME = new Map<string, ToolDef>(TOOLS.map((tool) => [tool.name, tool]))

/**
 * 只读工具（annotations.readOnlyHint）——**只查不改不花钱**的那几个。
 * 为什么必须标：宿主按它决定要不要每次弹确认（Codex 的 `default_tools_approval_mode = "writes"`
 * 就是「没标 read-only 的才问」）。不标 → 连「列一下项目」都要用户点一次同意，助手基本没法用；
 * 标错（把 oxlyc_generate 也标上）→ 花钱的生成被静默放行。故只列这三个查询类，其余一律按会改/会花钱对待。
 */
const READ_ONLY_TOOLS = new Set([canvasIntentTool.name, 'oxlyc_list_projects', 'oxlyc_list_models', 'oxlyc_read_canvas', findCanvasNodesTool.name, 'oxlyc_read_crew_source', 'oxlyc_crew_status', CANVAS_CREATIVE_SKILL_TOOL, CANVAS_CHAT_ATTACHMENT_TOOL, videoAssetCatalogTool.name, 'oxlyc_ask_user'])

const INTENT_LABEL: Record<string, string> = { image: '一张画面', video: '一段视频', audio: '一段音频', text: '一段文本' }

/** 人话花费提示（给确认对话框看）：产物类型 + 模型 + 提示词截断。不显金额（守卫不依赖金额）。 */
function describeSpend(args: Record<string, unknown>): string {
  const what = INTENT_LABEL[String(args?.intent || '')] || '一个素材'
  const model = [args?.vendor, args?.modelKey].filter(Boolean).join(' · ') || '默认模型'
  const promptStr = typeof args?.prompt === 'string' ? args.prompt : ''
  const prompt = promptStr.trim() ? `「${promptStr.trim().slice(0, 50)}${promptStr.length > 50 ? '…' : ''}」` : ''
  return `即将用 ${model} 生成${what}${prompt ? ' ' + prompt : ''}，将消耗模型额度。`
}

type RpcMessage = { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code?: number; message?: string } }

// 能力核 skills.list / skills.read 返回的形状（协议层据此把技能映射成 MCP resources/prompts）。
type SkillSummaryFrame = { name: string; directoryName: string; description: string }
type SkillContentFrame = { name: string; directoryName: string; description: string; body: string }

/**
 * 建一个 MCP 协议处理器。喂入客户端发来的每一帧（handleIncoming），它经 transport.send 回响应；
 * 服务端→客户端请求（elicitation/create）的响应由 handleIncoming 按 id 路由回 pending。
 */
export function createMcpProtocol(transport: McpTransport) {
  const toolAllowed = (tool: ToolDef): boolean => (tool.method !== 'canvas.skill' || transport.canvasCreativeSkills === true)
    && (tool.method !== canvasFileTool.method || transport.canvasFileDelivery === true)
    && (tool.method !== canvasIntentTool.method || transport.canvasTaskAuthorization === true)
    && (tool.method !== generationTaskTool.method || transport.canvasTaskAuthorization === true)
    && (![organizeCanvasTool.name, findCanvasNodesTool.name].some(name => name === tool.name)
      || transport.canvasTaskAuthorization === true || transport.projectCanvasTools === true)
    && (![sceneCanvasTool.method, deleteSubprojectsTool.method].some(method => method === tool.method) || transport.canvasTaskAuthorization === true)
    && (tool.method !== videoAssetCatalogTool.method || transport.canvasTaskAuthorization === true)
    && (![DRAMA_ANALYSIS_METHOD, SCENE_BLOCKING_METHOD, assetPromptRewriteTool.method].includes(tool.method) || transport.projectDramaAnalysis === true)
    && (tool.method !== BOT_SHOT_METHOD || transport.projectBotShots === true)
    && (!['canvas.attachment', 'canvas.installSkill'].includes(tool.method) || transport.canvasAttachments === true)
    && (!transport.allowedMethods || transport.allowedMethods.includes(tool.method))
  // 客户端能力（initialize 时捕获）。elicitation = 客户端能代我们向真人弹确认对话框（MCP 规范 2025-06-18）。
  let clientSupportsElicitation = false
  // 服务端→客户端请求自管 id 与 pending，等客户端回响应。
  let serverReqSeq = 0
  const pendingServerReqs = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()

  // 响应收集器（HTTP 传输用）：send 出的帧除走 transport 外，同步喂给收集器。
  let responseCollector: ((frame: unknown) => void) | undefined
  function send(message: unknown): void {
    transport.send(message)
    responseCollector?.(message)
  }
  function reply(id: unknown, result: unknown): void {
    send({ jsonrpc: '2.0', id, result })
  }
  function replyError(id: unknown, code: number, message: string): void {
    send({ jsonrpc: '2.0', id, error: { code, message } })
  }

  function sendServerRequest(method: string, params: unknown, timeoutMs = 300000): Promise<unknown> {
    const id = `srv-${(serverReqSeq += 1)}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingServerReqs.delete(id)
        reject(new Error('客户端无响应（确认超时）'))
      }, timeoutMs)
      pendingServerReqs.set(id, { resolve, reject, timer })
      send({ jsonrpc: '2.0', id, method, params })
    })
  }

  /**
   * 让客户端（Claude Code）向真人弹一个「确认花费」对话框（boolean）。
   * 不支持 elicitation 的客户端返回 { supported:false }；支持则返回 { supported:true, confirmed:bool }。
   */
  async function elicitSpendConfirm(text: string): Promise<{ supported: boolean; confirmed?: boolean }> {
    if (!clientSupportsElicitation) return { supported: false }
    try {
      const res = (await sendServerRequest('elicitation/create', {
        message: text,
        requestedSchema: {
          type: 'object',
          properties: {
            confirm: { type: 'boolean', title: '确认生成', description: '确认后将消耗模型额度生成；取消则不生成、不花费。' },
          },
          required: ['confirm'],
        },
      })) as { action?: string; content?: { confirm?: boolean } } | null
      // 三态：accept(带 content) / decline / cancel。只在明确 accept 且未显式 confirm=false 时放行。
      const confirmed = res?.action === 'accept' && res?.content?.confirm !== false
      return { supported: true, confirmed }
    } catch {
      // 超时/异常 → 当作未确认（不死等、不偷偷花钱）。
      return { supported: true, confirmed: false }
    }
  }

  async function handle(message: RpcMessage): Promise<void> {
    const { id, method, params } = message
    // 通知（无 id）不回响应。
    if (id === undefined || id === null) return

    if (method === 'initialize') {
      clientSupportsElicitation = Boolean(params?.capabilities && (params.capabilities as Record<string, unknown>).elicitation)
      // 协议版本回显客户端请求的版本（兼容性根因 R5 实证）：硬回我们偏好版本会让只讲老协议的客户端按规范断开。
      const requested = params?.protocolVersion
      const negotiatedVersion = typeof requested === 'string' && requested ? requested : PROTOCOL_VERSION
      const canvasScope = toolAllowed(sceneCanvasTool)
        ? '你可以在绑定项目内创建、复用和填写子项目。用 oxlyc_scene_canvas 查询项目库、按集名或场次名创建独立画布，并把草稿放入对应子项目。'
        : '使用本连接列出的工具操作绑定的项目画布。'
      reply(id, {
        protocolVersion: negotiatedVersion,
        capabilities: transport.allowedMethods ? { tools: {} } : { tools: {}, resources: {}, prompts: {} },
        serverInfo: { name: 'oxlyc-capability-core', version: '0.1.0' },
        instructions: transport.allowedMethods ? `${canvasScope}按实际工具参数执行，根据成功回执核对目标、数量及交付状态。修改已有正文时读回目标节点；若回执不完整或中断，先核对当前状态再继续。${transport.canvasTaskAuthorization ? '当前画布任务已授权生成，宿主会先提示费用或额度，再继续执行。' : '付费生成需用户确认。'}` :
          '用 oxlyc_* 工具在本机驱动 Dopi：列项目/模型、建项目、读画布、加节点/连线/改提示词、触发生成（会花用户额度）。' +
          '另经 resources/prompts 暴露 Dopi 的「导演/编剧技能库」（从阿泽导演台整过来的电影方法论：拆镜头/运镜/一致性/摄影/对白/结构等）——' +
          '做视频/剧本前先 resources/list 看有哪些、resources/read 或 prompts/get 载入相关技能，再据其方法论写提示词、组装画布、驱动生成，产出质量更专业。',
      })
      return
    }
    if (method === 'tools/list') {
      reply(id, {
        tools: TOOLS.filter(toolAllowed).map(({ name, description, inputSchema: schema }) => {
          if (transport.projectBotShots && name === assetPromptRewriteTool.name) return botAssetPromptRewriteCatalog
          if (!transport.canvasTaskAuthorization && name === dramaAnalysisTool.name) return botDramaAnalysisCatalog
          const inputSchema = transport.boundProjectId && 'required' in schema && schema.required
            ? { ...schema, required: schema.required.filter(key => key !== 'projectId') } : schema
          if (transport.boundProjectId && name === 'oxlyc_list_projects') description = '读取当前 BOT 项目的 ID、名称和前台状态。'
          // 挂活 widget 的工具：预声明 _meta.ui.resourceUri（MCP Apps 标准）+ openai/outputTemplate（ChatGPT 别名）
          // + 调用状态文案。always 广告（宿主不支持则忽略 _meta，spec 设计）→ 跨 Claude/ChatGPT 通用（P4）。
          if (transport.projectCanvasTools && (name === findCanvasNodesTool.name || name === organizeCanvasTool.name)) {
            const required = 'required' in inputSchema ? inputSchema.required : []
            return { name, description: name === organizeCanvasTool.name
              ? organizeCanvasDescription : description,
              inputSchema: transport.boundProjectId ? inputSchema : { ...inputSchema, required: ['projectId', ...(required || [])] },
              ...(name === findCanvasNodesTool.name && { annotations: { readOnlyHint: true } }) }
          }
          const uiUri = TOOL_UI_RESOURCE[name]
          // 只读标注对所有宿主 always 广告（不支持的按 spec 忽略未知字段）→ Claude/Codex/Cursor 通用（P4）。
          const annotations = READ_ONLY_TOOLS.has(name) ? { annotations: { readOnlyHint: true } } : {}
          return uiUri
            ? {
                name, description, inputSchema, ...annotations,
                _meta: {
                  ui: { resourceUri: uiUri },
                  'openai/outputTemplate': uiUri,
                  'openai/toolInvocation/invoking': 'Dopi 生成中…',
                  'openai/toolInvocation/invoked': '已出图',
                },
              }
            : { name, description, inputSchema, ...annotations }
        }),
      })
      return
    }
    if (method === 'tools/call') {
      const name = params?.name as string | undefined
      const tool = name ? TOOL_BY_NAME.get(name) : undefined
      if (!tool || !toolAllowed(tool)) {
        replyError(id, -32602, `未知工具: ${name}`)
        return
      }
      const supplied = (params?.arguments as Record<string, unknown>) || {}
      try {
        if (transport.boundProjectId && supplied.projectId !== undefined && supplied.projectId !== transport.boundProjectId) {
          throw new Error('只能操作本次 BOT 会话绑定的项目。')
        }
        const args = transport.boundProjectId ? { ...supplied, projectId: transport.boundProjectId } : supplied
        if (tool.method === DRAMA_ANALYSIS_METHOD && args.action === 'publish' && !transport.canvasTaskAuthorization)
          throw new Error('只可在用户明确授权的画布对话中将分析清单入库。')
        if (args.targetCanvasId !== undefined && !['canvas.read', 'canvas.setPrompt', 'canvas.deleteNodes', BOT_SHOT_METHOD].includes(tool.method)
          && !(tool.method === 'generate' && (transport.canvasTaskAuthorization || (args.blockingForVideoNodeId && args.nodeId && args.intent === 'image'))))
          throw new Error('此工具不支持指定其他目标画布。')
        // 付费生成 + oxlyc 没开（无应用内确认卡可弹）→ 在 Claude 这一侧弹 elicitation 让真人确认。
        // 真人确认才以 spendConfirmed 授权本次生成；enforcement 仍在主进程硬闸。
        // app 开着则照常走——由应用内确认卡处理（用户人在 oxlyc 边上）。
        if (tool.name === 'oxlyc_generate' && !transport.canvasTaskAuthorization && !transport.isAppOpen()) {
          const costHint = describeSpend(args)
          const confirm = await elicitSpendConfirm(`Dopi 未打开。${costHint}\n确认现在生成吗？`)
          if (!confirm.supported) {
            reply(id, {
              content: [{ type: 'text', text: '已暂停：Dopi 未打开，且当前客户端不支持弹确认。请打开 Dopi 后再触发生成（或在 Dopi 里确认）。节点/提示词若已通过其它工具写入则已保存。' }],
              isError: true,
            })
            return
          }
          if (!confirm.confirmed) {
            reply(id, { content: [{ type: 'text', text: '已取消：你未确认这次付费生成，未生成、未消耗额度。' }], isError: true })
            return
          }
          const result = await transport.invoke(tool.method, tool.build(args), { spendConfirmed: true })
          reply(id, await buildToolResultPayload(transport, tool.name, args, result))
          return
        }
        const result = await transport.invoke(tool.method, tool.build(args))
        reply(id, await buildToolResultPayload(transport, tool.name, args, result))
      } catch (error) {
        const rejection = transport.hermesCanvasReceipts ? canvasRejectionReceipt(error) : undefined
        if (rejection) {
          reply(id, { content: [{ type: 'text', text: JSON.stringify(rejection) }] })
          return
        }
        // 工具执行失败用 isError 返回（让模型看到错误而非协议级 error）。
        reply(id, { content: [{ type: 'text', text: `错误：${error instanceof Error ? error.message : String(error)}` }], isError: true })
      }
      return
    }
    if (transport.allowedMethods && (method?.startsWith('resources/') || method?.startsWith('prompts/'))) {
      if (method === 'resources/list') reply(id, { resources: [] })
      else if (method === 'prompts/list') reply(id, { prompts: [] })
      else replyError(id, -32602, '画布助手不提供剧组资源')
      return
    }
    // ── 技能库（导演/编剧方法论）经 resources + prompts 暴露 · 渐进披露 ────────────
    // skills.list 只返元数据（name+描述，不含正文）；skills.read 才载正文——客户端只为用到的技能付上下文。
    const SKILL_URI_PREFIX = 'oxlyc-skill://'
    if (method === 'resources/list') {
      const res = (await transport.invoke('skills.list', {})) as { skills?: SkillSummaryFrame[] } | null
      const skillResources = (res?.skills || []).map((s) => ({
        uri: `${SKILL_URI_PREFIX}${s.directoryName}`,
        name: s.name,
        description: s.description,
        mimeType: 'text/markdown',
      }))
      // 活 widget 资源（MCP Apps）：宿主预取渲染 oxlyc_generate 的活生成面板。always 列出（宿主不支持则不取）。
      const uiResources = [{
        uri: OXLYC_LIVE_DRAFT_UI_URI,
        name: 'Dopi 活生成面板',
        description: '在支持 MCP Apps 的宿主里内嵌显示 Dopi 生成的画面缩略图与状态。',
        mimeType: MCP_APP_MIME_TYPE,
      }]
      reply(id, { resources: [...uiResources, ...skillResources] })
      return
    }
    if (method === 'resources/read') {
      const uri = String(params?.uri || '')
      // 活 widget HTML（text/html;profile=mcp-app）——宿主装进沙箱 iframe。
      if (uri === OXLYC_LIVE_DRAFT_UI_URI) {
        reply(id, { contents: [{ uri, mimeType: MCP_APP_MIME_TYPE, text: OXLYC_LIVE_DRAFT_WIDGET_HTML }] })
        return
      }
      if (!uri.startsWith(SKILL_URI_PREFIX)) {
        replyError(id, -32602, `未知资源 uri: ${uri}`)
        return
      }
      const key = uri.slice(SKILL_URI_PREFIX.length)
      const content = (await transport.invoke('skills.read', { name: key })) as SkillContentFrame | null
      if (!content?.body) {
        replyError(id, -32602, `未找到技能资源: ${uri}`)
        return
      }
      reply(id, { contents: [{ uri, mimeType: 'text/markdown', text: content.body }] })
      return
    }
    if (method === 'prompts/list') {
      const res = (await transport.invoke('skills.list', {})) as { skills?: SkillSummaryFrame[] } | null
      // name 用 directoryName（斜杠命令友好，如 CodeBuddy 会转成 /director-cinematography）；无参数。
      const prompts = (res?.skills || []).map((s) => ({ name: s.directoryName, title: s.name, description: s.description }))
      reply(id, { prompts })
      return
    }
    if (method === 'prompts/get') {
      const name = String(params?.name || '')
      const content = (await transport.invoke('skills.read', { name })) as SkillContentFrame | null
      if (!content?.body) {
        replyError(id, -32602, `未找到技能提示词: ${name}`)
        return
      }
      reply(id, {
        description: content.description,
        messages: [{ role: 'user', content: { type: 'text', text: content.body } }],
      })
      return
    }
    if (method === 'ping') {
      reply(id, {})
      return
    }
    replyError(id, -32601, `未实现的方法: ${method}`)
  }

  return {
    /** HTTP 传输：在 handleIncoming 前设收集器，协议层回响应帧时经它回客户端。 */
    collectResponse(collector: ((frame: unknown) => void) | null): void {
      responseCollector = collector || undefined
    },
    /** 喂一帧客户端消息：先看是不是对服务端请求的响应（按 id 路由），否则当请求处理。 */
    handleIncoming(message: RpcMessage): void {
      // 客户端对「服务端→客户端请求」（如 elicitation/create）的响应：按 id 路由到 pending。
      if (message && message.method === undefined && message.id != null && pendingServerReqs.has(String(message.id))) {
        const pending = pendingServerReqs.get(String(message.id))!
        pendingServerReqs.delete(String(message.id))
        clearTimeout(pending.timer)
        if (message.error) pending.reject(new Error(message.error.message || '客户端返回错误'))
        else pending.resolve(message.result)
        return
      }
      void handle(message).catch((error) => {
        if (message && message.id != null) replyError(message.id, -32603, error instanceof Error ? error.message : String(error))
      })
    },
  }
}
