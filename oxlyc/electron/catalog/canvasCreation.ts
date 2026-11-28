import fs from 'node:fs'
import path from 'node:path'
import { writeJsonFileAtomic } from '../jsonFile'
import { safeMediaCliError } from './mediaCliProcess'

export type CanvasCreationInput = { projectId: string; scope: string; name: string; requestId: string; spaceId?: string }
function validateRequestId(id: string) {
  if (!/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(id)) throw new Error('创建请求标识无效，请重新打开新建表单。')
}
export function canvasCreationName(input: CanvasCreationInput, max: number) {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name || Array.from(name).length > max || name.startsWith('-')) throw new Error(`请输入 1–${max} 个字符的名称，不能以减号开头。`)
  validateRequestId(input.requestId)
  return name
}
/** Persist before the remote write. Retrying the same form only rereads its receipt. */
export async function createCanvasOnce(root: string, input: CanvasCreationInput, create: () => Promise<Record<string, unknown>>) {
  validateRequestId(input.requestId)
  const file = path.join(root, 'canvas-creations', `${input.requestId}.json`)
  const target = { projectId: input.projectId, scope: input.scope, name: input.name, spaceId: input.spaceId || '' }
  if (fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (JSON.stringify(saved.target) !== JSON.stringify(target)) throw new Error('创建目标已改变，请重新打开新建表单。')
    if (saved.result) return saved.result as Record<string, unknown>
    throw new Error('上一次创建结果尚未确认，请先刷新列表或在官网核对；不会重复创建。')
  }
  writeJsonFileAtomic(file, { target, state: 'submitting' })
  try {
    const result = await create()
    writeJsonFileAtomic(file, { target, state: 'returned', result })
    return result
  } catch (error) {
    // Only expose the sanitized CLI message, never the original error's credential-bearing context.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(`${safeMediaCliError(error)} 创建结果可能已受理，请先刷新列表核对，不要重复新建。`)
  }
}
