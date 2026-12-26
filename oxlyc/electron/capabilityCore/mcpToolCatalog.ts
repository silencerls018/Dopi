import { canvasVideoTool } from '../shared/canvasVideoTool'
import { canvasWorkspaceTool } from '../shared/canvasWorkspace'
import { canvasFileTool } from '../shared/canvasFileTool'
import { TOOL_UI_RESOURCE } from './mcpCanvasResults'
import { CANVAS_CREATIVE_SKILL_TOOL } from '../shared/canvasCreativeSkills'
import { botDramaAnalysisCatalog, dramaAnalysisTool, DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { assetPromptRewriteTool, botAssetPromptRewriteCatalog } from '../shared/assetPromptRewriteTool'
import { organizeCanvasDescription, organizeCanvasTool } from '../shared/organizeCanvasTool'
import { findCanvasNodesTool } from '../shared/findCanvasNodesTool'
import { generationTaskTool } from '../shared/generationTaskTool'
import { canvasIntentTool } from '../shared/canvasRequestIntent'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../shared/canvasAttachments'
import { sceneCanvasTool } from '../shared/sceneCanvasTool'
import { deleteSubprojectsTool } from '../shared/deleteSubprojectsTool'
import { SCENE_BLOCKING_METHOD } from '../shared/sceneBlockingTool'
import { videoAssetCatalogTool } from '../shared/videoAssetCatalogTool'
import { BOT_SHOT_METHOD } from '../bots/shotBlockingTool'

import type { McpTransport } from './mcpProtocol'
import { TOOLS, type ToolDef } from './mcpToolDefinitions'
import { advertisedSchema, canvasReadHelp } from '../shared/mcpToolSchema'
import { generationStatusTool } from '../shared/generationStatusTool'

const TOOL_BY_NAME = new Map<string, ToolDef>(TOOLS.map((tool) => [tool.name, tool]))

// Hints affect host approval UX. The concrete read-only profile has its own
// smaller allow-list: it cannot prompt the user, install skills or execute jobs.
const SAFE_READS = new Set<string>([
  'oxlyc_list_projects', 'oxlyc_list_models', 'oxlyc_read_canvas', findCanvasNodesTool.name,
  'oxlyc_read_crew_source', 'oxlyc_crew_status', generationStatusTool.name,
])
export const READ_ONLY_TOOLS = new Set<string>([
  ...SAFE_READS, canvasIntentTool.name, CANVAS_CREATIVE_SKILL_TOOL, CANVAS_CHAT_ATTACHMENT_TOOL,
  videoAssetCatalogTool.name, 'oxlyc_ask_user',
])

const requiredCapability = new Map<string, keyof McpTransport>([
  ['canvas.ask', 'canvasTaskAuthorization'],
  ['canvas.skill', 'canvasCreativeSkills'],
  [canvasWorkspaceTool.method, 'canvasWorkspace'],
  [canvasFileTool.method, 'canvasFileDelivery'],
  [canvasVideoTool.method, 'canvasVideoProcessing'],
  [canvasIntentTool.method, 'canvasTaskAuthorization'],
  [generationTaskTool.method, 'canvasTaskAuthorization'],
  [sceneCanvasTool.method, 'canvasTaskAuthorization'],
  [deleteSubprojectsTool.method, 'canvasTaskAuthorization'],
  [videoAssetCatalogTool.method, 'canvasTaskAuthorization'],
  [DRAMA_ANALYSIS_METHOD, 'projectDramaAnalysis'],
  [SCENE_BLOCKING_METHOD, 'projectDramaAnalysis'],
  [assetPromptRewriteTool.method, 'projectDramaAnalysis'],
  [BOT_SHOT_METHOD, 'projectBotShots'],
  ['canvas.attachment', 'canvasAttachments'],
  ['canvas.installSkill', 'canvasAttachments'],
])
const projectHelpers = new Set<string>([organizeCanvasTool.name, findCanvasNodesTool.name])
const aliases = new Set<string>(['oxlyc_create_image_node', 'oxlyc_create_video_node'])

export function createToolCatalog(transport: McpTransport) {
  const publicProjects = transport.projectCanvasTools && !transport.allowedMethods
  function toolAllowed({ name, method }: ToolDef): boolean {
    if (transport.allowedMethods && !transport.allowedMethods.includes(method)) return false
    if (transport.readOnly && !SAFE_READS.has(name)) return false
    if (transport.canvasProfile && (method.startsWith('crew.') || aliases.has(name))) return false
    if (method === generationStatusTool.method) return !!publicProjects
    if (projectHelpers.has(name)) return !!(transport.canvasTaskAuthorization || transport.projectCanvasTools)
    const capability = requiredCapability.get(method)
    return !capability || transport[capability] === true
  }

  function resolve(name: string) {
    const tool = TOOL_BY_NAME.get(name)
    return tool && toolAllowed(tool) ? tool : undefined
  }

  // Derive advice from the same policy as execution. A canvas reference is
  // useful even where the connection cannot inspect the local delivery store.
  const recovery = resolve(generationTaskTool.name)
    ? '用 oxlyc_generation_task 的 status 和原 taskId 或 nodeId 查询，再按 actions 操作。'
    : resolve(generationStatusTool.name)
      ? '用 oxlyc_generation_status 和原 projectId、taskId 或 nodeId 核对本地回执。'
      : resolve('oxlyc_read_canvas')
        ? '用 oxlyc_read_canvas 的 context.nodeIds 核对原节点。编号丢失时按 context.hasGenerationTask=true 筛选。请在原画布核对订单。'
        : '请在 Dopi 原画布核对任务。'

  function list() {
    return TOOLS.filter(toolAllowed).map(({ name, description, inputSchema: definition }) => {
      if (transport.projectBotShots && name === assetPromptRewriteTool.name) return botAssetPromptRewriteCatalog
      if (!transport.canvasTaskAuthorization && name === dramaAnalysisTool.name) return botDramaAnalysisCatalog
      let inputSchema = advertisedSchema(name, definition, transport)
      if (transport.boundProjectId && inputSchema.required)
        inputSchema = { ...inputSchema, required: inputSchema.required.filter(key => key !== 'projectId') }
      if (transport.boundProjectId && name === 'oxlyc_list_projects') description = '读取当前 BOT 项目的 ID、名称和前台状态。'
      if (publicProjects && name === 'oxlyc_crew_work')
        description = '仅限已绑定身份的原生剧组插件。外部助手读取项目剧本用 oxlyc_read_crew_source，查询交付用 oxlyc_crew_status。' + description
      if (publicProjects && name === 'oxlyc_read_canvas') {
        description = '可省略 projectId 读取前台项目，或传 projectName 唯一匹配。' + canvasReadHelp
        inputSchema = { ...inputSchema, required: [], properties: { ...inputSchema.properties as object,
          projectName: { type: 'string', minLength: 1, maxLength: 200, description: '按项目全名唯一匹配。不可与 projectId 同时填写。' },
        } }
      }
      if (transport.boundProjectId && name === 'oxlyc_read_canvas')
        description = '只读本次绑定的项目，可省略 projectId。' + canvasReadHelp
      if (!transport.canvasTaskAuthorization && name === 'oxlyc_edit_canvas') {
        description = '操作指定项目的当前画布，后台项目也可用。改名只传 update、nodeId 和 title，不需要读取或写入正文。' +
          '批改先 dryRun，再带 ifRevision 提交，检查 verification。' + description
      }
      if (!transport.canvasTaskAuthorization && name === 'oxlyc_delete_nodes')
        description = '整批删除指定节点和关联连线。先 dryRun 查看受影响的节点和连线，确认范围后带 ifRevision 提交。'
      if (transport.projectCanvasTools && name === 'oxlyc_generate')
        description = '生成会消耗额度。默认创建新节点，保留已有结果。中断或 delivery_pending 时勿重复生成。' + recovery
      if (transport.projectCanvasTools && projectHelpers.has(name)) {
        if (name === organizeCanvasTool.name) description = organizeCanvasDescription
        if (!transport.boundProjectId) inputSchema = { ...inputSchema, required: ['projectId', ...(inputSchema.required ?? [])] }
      }
      const uiUri = TOOL_UI_RESOURCE[name]
      return {
        name, description, inputSchema,
        ...(READ_ONLY_TOOLS.has(name) && { annotations: { readOnlyHint: true } }),
        ...(uiUri && { _meta: {
          ui: { resourceUri: uiUri }, 'openai/outputTemplate': uiUri,
          'openai/toolInvocation/invoking': 'Dopi 生成中…',
          'openai/toolInvocation/invoked': transport.canvasTaskAuthorization ? '已出图' : '已收到生成回执',
        } }),
      }
    })
  }
  return { resolve, list, recovery, canPlaceScene: toolAllowed(sceneCanvasTool) }
}
