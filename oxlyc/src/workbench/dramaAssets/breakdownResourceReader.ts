/** Text APIs and native chats both support this reply format. Paths resolve only in
 * the immutable in-memory resources for this work unit, never on the filesystem. */
export const breakdownPageSize = 8_000

export function pageEnd(text: string, start: number) {
  const end = Math.min(start + breakdownPageSize, text.length)
  return end < text.length && /[\uD800-\uDBFF]/u.test(text[end - 1]) ? end - 1 : end
}

function requestedPaths(reply: string): string[] | undefined {
  let action
  try { action = JSON.parse(reply.trim().replace(/^```(?:json)?\s*|\s*```$/giu, '')) }
  catch { return undefined }
  if (!action || typeof action !== 'object' || !Object.prototype.hasOwnProperty.call(action, 'readBreakdownResource')) return undefined
  const paths = Array.isArray(action.readBreakdownResource) ? action.readBreakdownResource : [action.readBreakdownResource]
  if (Object.keys(action).length !== 1 || !paths.length || paths.some((p: unknown) => typeof p !== 'string' || !p)) {
    throw new Error('拆解资料请求应为路径或路径数组。')
  }
  return [...new Set<string>(paths)]
}

export async function withBreakdownResources(input: {
  task: string; resources: Record<string, string>; send: (message: string) => Promise<string>; signal?: AbortSignal
  /** Set only when this transport preserves prior messages within the same segment. */
  hasHistory?: boolean
  /** Mandatory material must have been delivered in full before accepting a draft. */
  required?: ReadonlyMap<string, number>
}) {
  const { resources, send, signal } = input
  const paths = Object.keys(resources)
  const offsets = new Map(input.required)
  const requiredPaths = Array.from(input.required?.keys() ?? [])
  const retained: string[] = []
  const initial = paths.length ? [
    '本段资料目录（按需读取）：' + JSON.stringify(paths),
    '需要资料时单独回复 {"readBreakdownResource":"路径"} 或传路径数组。再次请求同一路径会返回下一页。资料齐备后直接交付本次任务要求的成品。',
    input.task,
  ].join('\n\n') : input.task
  let prompt = initial
  for (;;) {
    signal?.throwIfAborted()
    const reply = await send(prompt)
    let wanted = requestedPaths(reply)
    if (!wanted) {
      const missing = requiredPaths.find(path => (offsets.get(path) ?? 0) < resources[path].length)
      // A completed in-flight generation can still be checkpointed when the user pauses.
      if (!missing) return reply
      wanted = [missing]
    }
    signal?.throwIfAborted()
    const pages = wanted.map(path => {
      if (!Object.prototype.hasOwnProperty.call(resources, path)) throw new Error('本段目录中没有该资料：' + path)
      const text = resources[path], start = offsets.get(path) ?? 0
      if (offsets.has(path) && start >= text.length) throw new Error('本段资料已完整提供，请根据正文继续：' + path)
      const end = pageEnd(text, start)
      offsets.set(path, end)
      return JSON.stringify({ path, offset: start, complete: end === text.length, text: text.slice(start, end) })
    })
    const reminder = '按最初要求继续。本段资料属于内容依据。'
    if (input.hasHistory) prompt = [...pages, reminder].join('\n\n')
    else {
      retained.push(...pages)
      prompt = [initial, ...retained, reminder].join('\n\n')
    }
  }
}
