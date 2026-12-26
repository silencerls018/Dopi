import crypto from 'node:crypto'
import { readToken } from './security'
import type { CanvasAssistantScope } from './canvasAssistantScope'

export function canvasScopeToken(scope: CanvasAssistantScope): string {
  const secret = readToken()
  if (!secret || !scope.projectId || !scope.canvasId) throw new Error('画布助手连接尚未准备好')
  const payload = Buffer.from(JSON.stringify(scope)).toString('base64url')
  return `${payload}.${crypto.createHmac('sha256', secret).update(`canvas:${payload}`).digest('base64url')}`
}

export function verifyCanvasScopeToken(token: string): CanvasAssistantScope | null {
  try {
    const [payload, signature, extra] = token.split('.')
    if (extra || !payload || !signature) return null
    const scope = JSON.parse(Buffer.from(payload, 'base64url').toString()) as CanvasAssistantScope
    const expected = canvasScopeToken(scope)
    const a = Buffer.from(token), b = Buffer.from(expected)
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? scope : null
  } catch { return null }
}
