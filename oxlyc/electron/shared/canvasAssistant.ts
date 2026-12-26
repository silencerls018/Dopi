/** Reserved application identity, separate from user/crew roles and their histories. */
import { isNativeCanvasAgent, type NativeCanvasAgent } from './nativeCanvas'
import { VIDEO_ASSET_CATALOG_METHOD } from './videoAssetCatalogTool'
import { ASSET_PROMPT_REWRITE_METHOD } from './assetPromptRewriteTool'
import { CANVAS_DELIVER_FILE_METHOD, CANVAS_PROCESS_VIDEO_METHOD } from './assistantFiles'
import { WORKSPACE_METHOD } from './canvasWorkspace'
import { CANVAS_INTENT_METHOD } from './canvasRequestIntent'

export const CANVAS_ASSISTANT_ID = 'canvas-assistant'
export const canvasGenerationTargetDescription = '普通生成省略即可。画布助手可显式传本轮绑定的画布 ID。逐镜站位图须传草稿所在画布 ID、图片 nodeId 和绑定的视频 blockingForVideoNodeId。'
export const generatedAssetReferenceSchema = {
  type: 'object',
  description: '为已有镜头生成资产时填写。排队时就在同一子项目的这些提示词中写入 @资产名 <资产说明>。',
  properties: {
    name: { type: 'string', description: '资产在画布上的名称，新资产以此命名。' },
    description: { type: 'string', description: '给镜头用的一句简短资产说明。' },
    nodeIds: { type: 'array', items: { type: 'string' }, minItems: 1, description: '实际使用该资产的提示词节点 ID。' },
  },
  required: ['name', 'description', 'nodeIds'],
}
export const CANVAS_NATIVE_ASSISTANT_ID = 'canvas-native-codex'
export const canvasNativeAssistantRoleId = (canvasId: string, agent: NativeCanvasAgent | 'dopi' = 'codex'): string => `canvas-native-${agent}:${encodeURIComponent(canvasId)}`
export function isCanvasAssistantRole(roleId: string): boolean {
  if (roleId === CANVAS_ASSISTANT_ID || roleId === CANVAS_NATIVE_ASSISTANT_ID) return true
  const prefix = /^canvas-native-([a-z]+):/.exec(roleId)
  if (!prefix || (prefix[1] !== 'dopi' && !isNativeCanvasAgent(prefix[1]))) return false
  try {
    const canvasId = decodeURIComponent(roleId.slice(prefix[0].length))
    return !!canvasId && canvasId.length <= 200 && !canvasId.includes('\0') && canvasNativeAssistantRoleId(canvasId, prefix[1]) === roleId
  } catch { return false }
}
export const CANVAS_ASSISTANT_METHODS = [
  CANVAS_INTENT_METHOD, WORKSPACE_METHOD, CANVAS_DELIVER_FILE_METHOD, CANVAS_PROCESS_VIDEO_METHOD,
  'models.list', 'canvas.read', VIDEO_ASSET_CATALOG_METHOD, 'canvas.skill', 'canvas.attachment', 'canvas.installSkill', 'canvas.ask', 'drama.analysis', ASSET_PROMPT_REWRITE_METHOD, 'scene.blocking', 'canvas.addNodes', 'canvas.addAssetGroups',
  'canvas.connect', 'canvas.setPrompt', 'canvas.deleteNodes', 'canvas.deleteSubprojects', 'canvas.edit', 'canvas.control', 'canvas.scene', 'generate',
  'generation.task',
] as const
