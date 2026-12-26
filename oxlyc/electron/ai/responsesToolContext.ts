type Row = Record<string, unknown>
type OpaqueItem = { type: 'reasoning'; encrypted_content: string; summary: never[] }
const maxEvent = 8 * 1024 * 1024

/** AI SDK v4 serializes only calls and results. In stateless Responses mode
 * OpenAI also returns opaque items paired with those calls. Keep them for
 * this one tool loop only, out of messages, diagnostics and persisted chat. */
export class ResponsesToolContext {
  private readonly beforeCall = new Map<string, OpaqueItem[]>()

  private remember(output: Row[]) {
    let items: OpaqueItem[] = []
    for (const item of output) {
      if (item?.type === 'reasoning' && typeof item.encrypted_content === 'string' && item.encrypted_content)
        items.push({ type: 'reasoning', encrypted_content: item.encrypted_content, summary: [] })
      if (item?.type === 'function_call' && typeof item.call_id === 'string' && items.length) {
        this.beforeCall.set(item.call_id, items)
        items = []
      }
    }
  }

  private replay(input: Row[]) {
    const used = new Set<string>()
    const next: Row[] = []
    for (const item of input) {
      if (item?.type === 'function_call' && typeof item.call_id === 'string') {
        const items = this.beforeCall.get(item.call_id)
        if (items && !used.has(item.call_id)) {
          next.push(...items)
          used.add(item.call_id)
        }
      }
      next.push(item)
    }
    // Long breakdowns prune completed segments. Drop their state as well.
    for (const id of this.beforeCall.keys()) if (!used.has(id)) this.beforeCall.delete(id)
    return next
  }

  async send(url: Parameters<typeof fetch>[0], init: RequestInit, body: Row) {
    if (body.store !== false || !Array.isArray(body.input) || !body.stream || !Array.isArray(body.tools) || !body.tools.length)
      return fetch(url, { ...init, body: JSON.stringify(body) })
    const response = await fetch(url, { ...init, body: JSON.stringify({ ...body, input: this.replay(body.input) }) })
    if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream')) return response

    // Observe the final single-line Responses event before handing the same
    // bytes to the SDK. It still handles all streaming, errors and cancellation.
    const decoder = new TextDecoder()
    let tail = ''
    const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, controller) => {
        const lines = (tail + decoder.decode(chunk, { stream: true })).split('\n')
        tail = lines.pop()!
        if (tail.length > maxEvent) tail = ''
        for (const line of lines) {
          if (!line.startsWith('data:') || line.length > maxEvent || !line.includes('response.completed')) continue
          try {
            const event = JSON.parse(line.slice(5))
            if (event?.type === 'response.completed' && Array.isArray(event.response?.output)) this.remember(event.response.output)
          } catch { /* The SDK reports malformed events. */ }
        }
        controller.enqueue(chunk)
      },
    }))
    return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
}
