/** Reserved application identity, separate from user/crew roles and their histories. */
import { isNativeCanvasAgent, type NativeCanvasAgent } from './nativeCanvas'
import { VIDEO_ASSET_CATALOG_METHOD } from './videoAssetCatalogTool'

export const CANVAS_ASSISTANT_ID = 'canvas-assistant'
export const CANVAS_ASSISTANT_NAME = '画布助手'
export const CANVAS_NATIVE_ASSISTANT_ID = 'canvas-native-codex'
export const canvasNativeAssistantRoleId = (canvasId: string, agent: NativeCanvasAgent = 'codex'): string => `canvas-native-${agent}:${encodeURIComponent(canvasId)}`
export function isCanvasAssistantRole(roleId: string): boolean {
  if (roleId === CANVAS_ASSISTANT_ID || roleId === CANVAS_NATIVE_ASSISTANT_ID) return true
  const prefix = /^canvas-native-([a-z]+):/.exec(roleId)
  if (!prefix || !isNativeCanvasAgent(prefix[1])) return false
  try {
    const canvasId = decodeURIComponent(roleId.slice(prefix[0].length))
    return !!canvasId && canvasId.length <= 200 && !canvasId.includes('\0') && canvasNativeAssistantRoleId(canvasId, prefix[1]) === roleId
  } catch { return false }
}
export const CANVAS_ASSISTANT_METHODS = [
  'models.list', 'canvas.read', VIDEO_ASSET_CATALOG_METHOD, 'canvas.skill', 'canvas.attachment', 'canvas.installSkill', 'canvas.ask', 'drama.analysis', 'canvas.addNodes', 'canvas.addAssetGroups',
  'canvas.connect', 'canvas.setPrompt', 'canvas.deleteNodes', 'canvas.edit', 'canvas.control', 'canvas.scene', 'generate',
] as const
