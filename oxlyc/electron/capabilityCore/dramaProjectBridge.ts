import { createHmac, timingSafeEqual } from 'node:crypto'
import { readToken } from './security'
import { DRAMA_ANALYSIS_METHOD, dramaLibraryLink } from '../shared/dramaAnalysisTool'

export const DRAMA_BOT_MCP_PATH = '/mcp/project-drama'

/** A BOT profile can submit only to the project that provisioned its server. */
export function botDramaToken(projectId: string, secret: string) {
  const payload = Buffer.from(projectId).toString('base64url')
  const signature = createHmac('sha256', secret).update('project-drama:' + payload).digest('base64url')
  return payload + '.' + signature
}

export function verifyBotDramaToken(token: string, secret = readToken()): string | null {
  if (!secret || !token || token.length > 1000) return null
  const [payload] = token.split('.')
  const projectId = Buffer.from(payload, 'base64url').toString('utf8')
  if (!projectId || projectId.length > 200) return null
  const expected = Buffer.from(botDramaToken(projectId, secret))
  const supplied = Buffer.from(token)
  return expected.length === supplied.length && timingSafeEqual(expected, supplied) ? projectId : null
}

export async function invokeProjectDrama(projectId: string, method: string, params: Record<string, unknown>) {
  if (method !== DRAMA_ANALYSIS_METHOD || (params.projectId !== undefined && params.projectId !== projectId)) {
    throw new Error('只能分析当前会话绑定的项目')
  }
  const { projectDirById } = await import('../projects/repository')
  const root = projectDirById(projectId)
  if (!root) throw new Error('分析所属项目未找到')
  const { runProjectDramaAnalysis } = await import('../dramaAssets/projectAnalysis')
  const result = await runProjectDramaAnalysis(root, projectId, params)
  if (params.action === 'reference' || params.action === 'material' || result.status === 'source_required') return result
  return { ...result, libraryLink: '[打开全剧资产库](' + dramaLibraryLink(projectId, typeof result.taskId === 'string' ? result.taskId : undefined) + ')' }
}
