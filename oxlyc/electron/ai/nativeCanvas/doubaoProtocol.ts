import crypto from 'node:crypto'
import type { CanvasMcpClient, CanvasMcpResult, CanvasMcpTool } from './mcpClient'
import { readCanvasRunArguments } from './canvasDirectory'

export const doubaoCanvasOutputContract = '只返回一个 JSON 对象：{"content":"给用户的回复或简短进度","tool_calls":[{"name":"工具名","arguments":{}}]}。需要工具时先提出请求并结束，等下一条真实工具结果；完成时 tool_calls 为 []。不得把 JSON 外层当成用户正文格式要求。'

export const doubaoBreakdownOutputContract = doubaoCanvasOutputContract + ' 向资产库索取资料时，将单独的 readBreakdownResource 请求 JSON 作为 content 字符串返回，tool_calls 为空。'

// Some chat models answer directly despite receiving a tool catalog. Only
// accept unstructured prose. Never salvage a call from a broken envelope.
function isPlainReply(text: string) {
  return !!text.trim() && !/^\s*(?:[{[]|\x60{3,}\s*json\b)/iu.test(text)
    && !/(?:tool[\s_-]*calls?\b|function[\s_-]*calls?\b|oxlyc_|readBreakdownResource|DSML|["'](?:arguments|content)["']\s*:)/iu.test(text)
}

export function parseDoubaoCanvasDecision(text: string, tools: CanvasMcpTool[], breakdown = false, allowPlainReply = false) {
  if (text.length > 512_000) throw new Error('豆包回复超出画布工具接口限制，未执行该回复中的工具')
  if (!tools.length) {
    if (!text.trim()) throw new Error('豆包返回了空回复')
    return { content: text, calls: [] }
  }
  if (allowPlainReply && !breakdown && isPlainReply(text)) return { content: text, calls: [] }
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(text.trim())
  let value: { content?: unknown; tool_calls?: unknown; readBreakdownResource?: unknown }
  try { value = JSON.parse(fenced ? fenced[1] : text) }
  catch { throw new Error('豆包未返回有效的画布工具 JSON；没有执行该回复中的操作，请重试') }
  if (breakdown && value && Object.keys(value).length === 1 && Object.hasOwn(value, 'readBreakdownResource')) {
    const paths = Array.isArray(value.readBreakdownResource) ? value.readBreakdownResource : [value.readBreakdownResource]
    if (paths.length && paths.every(path => typeof path === 'string' && path.length > 0)) {
      return { content: JSON.stringify(value), calls: [] }
    }
  }
  if (!value || typeof value.content !== 'string' || !Array.isArray(value.tool_calls) || value.tool_calls.length > 32) throw new Error('豆包画布回复格式无效，未执行该回复中的工具')
  const allowed = new Set(tools.map(tool => tool.name))
  // Validate the WHOLE batch before any call, so a bad later call cannot cause a partial batch.
  const calls = value.tool_calls.map((raw: unknown) => {
    const call = raw as { name?: unknown; arguments?: unknown } | null
    if (!call || typeof call.name !== 'string' || !allowed.has(call.name)) throw new Error('豆包请求了本条消息未提供的工具，未执行该回复中的操作')
    if (!call.arguments || typeof call.arguments !== 'object' || Array.isArray(call.arguments)) throw new Error('豆包画布工具参数必须是对象，未执行该回复中的操作')
    return { id: crypto.randomUUID(), name: call.name, arguments: call.arguments as Record<string, unknown> }
  })
  if (!calls.length && !value.content.trim()) throw new Error('豆包返回了空回复')
  return { content: value.content, calls }
}

/** Check the whole proposal before committing the first canvas change. */
export async function validateDoubaoCanvasCalls(calls: ReturnType<typeof parseDoubaoCanvasDecision>['calls'],
  scope: { projectId: string; canvasId: string }, scoped: CanvasMcpClient) {
  let available: Set<string> | undefined
  for (const call of calls) {
    let args = call.arguments
    if (call.name === 'oxlyc_canvas_run') {
      if (typeof args.name !== 'string' || Object.keys(args).some(key => key !== 'name' && key !== 'arguments')) throw new Error('豆包画布操作参数无效')
      const nested = readCanvasRunArguments(args.arguments)
      available ??= new Set((await scoped.listTools()).map(tool => tool.name))
      if (!available.has(args.name)) throw new Error('豆包请求了本条消息未提供的工具，未执行该回复中的操作')
      args = nested
    }
    if (args.projectId !== undefined && args.projectId !== scope.projectId) throw new Error('不能操作其他项目')
    if (args.canvasId !== undefined && args.canvasId !== scope.canvasId) throw new Error('不能操作其他画布')
  }
}

/** Chat mode supports text only: do not forward opaque image bytes as pretend vision input. */
export function doubaoCanvasToolReceipt(result: CanvasMcpResult) {
  return { isError: result.isError === true, content: (result.content || []).map(part => part.type === 'text'
    ? { type: 'text', text: part.text || '' }
    : { type: 'unsupported', originalType: part.type, message: '豆包画布接入只支持文本，未向模型提供此非文本内容；不能声称已看过图片/听过音频。' }) }
}
