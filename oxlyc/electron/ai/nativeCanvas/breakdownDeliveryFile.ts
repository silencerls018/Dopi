import fs from 'node:fs'
import path from 'node:path'
import { DRAMA_ANALYSIS_TOOL, isDramaTaskId } from '../../shared/dramaAnalysisTool'
import type { CanvasMcpClient } from './mcpClient'

const deliveryName = /^(?:dopi-segment|project_data|segment_[\w-]+_draft)\.json$/iu
const maxBytes = 8 * 1024 * 1024

/** Read only the named regular file under the workspace captured at turn start. */
function readWorkspaceDraft(root: string, name: string) {
  const file = path.join(root, name)
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > maxBytes || fs.realpathSync(file) !== file)
    throw new Error('请将本段 UTF-8 JSON 保存为当前工作目录内的普通文件（最多 8 MB）：' + name)
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const opened = fs.fstatSync(fd)
    if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size || opened.nlink !== 1 || fs.realpathSync(file) !== file)
      throw new Error('分段工作稿已变化，请完成保存后再交稿')
    const bytes = Buffer.alloc(opened.size)
    let offset = 0
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset)
      if (!count) break
      offset += count
    }
    const end = fs.fstatSync(fd)
    if (offset !== opened.size || end.size !== opened.size || end.ctimeMs !== opened.ctimeMs)
      throw new Error('分段工作稿已变化，请完成保存后再交稿')
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } finally { fs.closeSync(fd) }
}

export const miniMaxDraftInstructions =
  '全剧拆资产时，把本段完整 JSON 保存到当前工作目录，文件名取 start 或 next 回执里的 workspaceSubmit.path。将 workspaceSubmit 原样作为 oxlyc_drama_analysis 的参数即可交稿，宿主直接校验文件。'

function draftFilename(taskId: unknown, unitId: unknown) {
  if (isDramaTaskId(taskId) && typeof unitId === 'string' && /^unit-[1-9]\d{0,9}$/u.test(unitId))
    return `dopi-${taskId}-${unitId}.json`
}

/** MiniMax can pass the exact draft it wrote without regenerating it in a tool call. */
export function withMiniMaxDraftSubmission(client: CanvasMcpClient, workspace: string): CanvasMcpClient {
  const root = fs.realpathSync(workspace)
  return {
    listTools: () => client.listTools(),
    async callTool(tool, input) {
      const args = input as Record<string, unknown> | null
      if (tool !== DRAMA_ANALYSIS_TOOL) return client.callTool(tool, input)
      if (args?.action === 'start' || args?.action === 'next') {
        const result = await client.callTool(tool, input)
        const first = result.content?.[0]
        if (result.isError || first?.type !== 'text' || !first.text) return result
        try {
          const unit = JSON.parse(first.text)
          const path = draftFilename(unit?.taskId, unit?.nextUnit?.unitId)
          if (!path) return result
          unit.workspaceSubmit = { action: 'submit', taskId: unit.taskId, unitId: unit.nextUnit.unitId, path }
          return { ...result, content: [{ ...first, text: JSON.stringify(unit) }, ...result.content!.slice(1)] }
        } catch { /* Preserve receipts that do not contain a JSON task. */ }
        return result
      }
      if (args?.action !== 'submit' || args.path === undefined)
        return client.callTool(tool, input)
      const { taskId, unitId, path: filename, ...rest } = args
      if (typeof filename !== 'string' || filename !== draftFilename(taskId, unitId) || args.payload !== undefined)
        return { isError: true, content: [{ type: 'text', text: '文件交稿须提供本段 taskId、unitId 和对应的 dopi-<taskId>-<unitId>.json 文件名，并省略 payload。' }] }
      let payload: unknown
      try {
        payload = JSON.parse(readWorkspaceDraft(root, filename))
      } catch (error) {
        const text = error instanceof SyntaxError || error instanceof TypeError ? '工作稿须为有效 UTF-8 JSON，请检查后按同一文件名重交。'
          : '无法读取本段工作稿，请确认当前工作目录已保存完整的普通 JSON 文件（最多 8 MB）：' + filename
        return { isError: true, content: [{ type: 'text', text }] }
      }
      return client.callTool(tool, { ...rest, taskId, unitId, payload })
    },
  }
}

function deliveries(workspace: string) {
  const files = new Map<string, string>()
  for (const entry of fs.readdirSync(workspace, { withFileTypes: true })) {
    if (!entry.isFile() || !deliveryName.test(entry.name)) continue
    const stat = fs.lstatSync(path.join(workspace, entry.name), { bigint: true, throwIfNoEntry: false })
    if (stat?.isFile() && stat.nlink === 1n) files.set(entry.name, [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':'))
  }
  return files
}

/** A MiniMax turn can explicitly deliver the definitive JSON as a workspace file. */
export function watchBreakdownDelivery(workspace: string) {
  const root = fs.realpathSync(workspace)
  const before = deliveries(workspace)
  return (reply: string): string => {
    const updated = [...deliveries(workspace)].filter(([name, stamp]) => stamp !== before.get(name)
      && (name === 'dopi-segment.json' || reply.includes(name)))
    if (updated.length !== 1) return reply
    try {
      const text = readWorkspaceDraft(root, updated[0][0])
      const parsed = JSON.parse(text)
      return parsed?.assets && Array.isArray(parsed.rows) && Array.isArray(parsed.scene_index) && parsed.source_check ? text : reply
    } catch { return reply }
  }
}
