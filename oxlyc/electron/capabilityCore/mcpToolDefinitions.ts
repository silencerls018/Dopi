import { canvasVideoTool } from '../shared/canvasVideoTool'
import { canvasWorkspaceTool } from '../shared/canvasWorkspace'
import { canvasFileTool } from '../shared/canvasFileTool'
import { canvasResourceTools } from './mcpCanvasResources'
import { canvasControlActions, canvasDraftCategoryField, creatableCanvasNodeKinds, canvasZoomRange } from '../shared/canvasControl'
import { CREW_DELIVERY_HELP, CREW_ROLES } from './crewDeliveryContract'
import { dramaAnalysisTool } from '../shared/dramaAnalysisTool'
import { shotModelAskDescription, shotModelPickerSchema } from '../shared/shotModelPicker'
import { assetPromptRewriteTool } from '../shared/assetPromptRewriteTool'
import { organizeCanvasTool } from '../shared/organizeCanvasTool'
import { findCanvasNodesTool } from '../shared/findCanvasNodesTool'
import { generationTaskTool } from '../shared/generationTaskTool'
import { canvasIntentTool } from '../shared/canvasRequestIntent'
import { sceneCanvasTool } from '../shared/sceneCanvasTool'
import { liveSceneTool } from '../shared/liveCanvasScenes'
import { canvasGenerationTargetDescription, generatedAssetReferenceSchema } from '../shared/canvasAssistant'
import { deleteSubprojectsTool } from '../shared/deleteSubprojectsTool'
import { sceneBlockingTool } from '../shared/sceneBlockingTool'
import { generationModelControls } from '../shared/shotBlockingDraft'
import { videoAssetCatalogTool } from '../shared/videoAssetCatalogTool'
import { botShotTool } from '../bots/shotBlockingTool'
import { buildCanvasReadArgs } from '../shared/canvasContext'
import { generationStatusTool } from '../shared/generationStatusTool'

function mutationConditions(args: Record<string, unknown>) {
  return {
    ...(args.dryRun !== undefined && { dryRun: args.dryRun }),
    ...(args.ifRevision !== undefined && { ifRevision: args.ifRevision }),
  }
}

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
export const TOOLS = [
  generationStatusTool,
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
  canvasWorkspaceTool,
  canvasVideoTool,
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
    build: buildCanvasReadArgs,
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
              kind: { type: 'string', enum: [...creatableCanvasNodeKinds], description: '与 Dopi 画布编辑器一致的节点类型。默认 text。' },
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
    build: (a: Record<string, unknown>) => ({ projectId: a.projectId, nodeIds: a.nodeIds || [], ...mutationConditions(a), ...(a.targetCanvasId !== undefined && { targetCanvasId: a.targetCanvasId }) }),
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
      return { projectId: a.projectId, operations: a.operations, ...mutationConditions(a) }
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

export type ToolDef = (typeof TOOLS)[number]
