import type { IpcRenderer } from 'electron'
import type { CreationAgentBridge } from '../../shared/creationAgent'
import { creationIpc, type CreationAgentEvent, type CreationAgentResponse } from './protocol'

export function createCreationAgentBridge(
  ipc: Pick<IpcRenderer, 'invoke' | 'send' | 'on' | 'removeListener'>,
): CreationAgentBridge {
  const active = new Set<string>()
  return {
    async run(request, handlers = {}) {
      const id = request.requestId
      if (active.has(id)) throw new Error('此消息正在处理')
      const channel = creationIpc.event(id)
      const receive = async (_event: unknown, event: CreationAgentEvent) => {
        if (event.kind === 'delta') return handlers.onDelta?.(event.text)
        if (event.kind === 'activity') return handlers.onActivity?.(event.activity)
        const reply = creationIpc.reply(event.nonce)
        try {
          const data = event.kind === 'scene'
            ? await handlers.readScene?.(event.code)
            : await handlers.queryCanvas?.(event.query)
          if (active.has(id)) ipc.send(reply, { data })
        } catch (error) {
          if (active.has(id)) ipc.send(reply, { error: error instanceof Error ? error.message : '无法读取当前项目' })
        }
      }
      active.add(id)
      // Listening before invoke also covers synchronous first tokens and tool requests.
      ipc.on(channel, receive)
      try {
        const response: CreationAgentResponse = await ipc.invoke(creationIpc.run, request, {
          canvas: typeof handlers.queryCanvas === 'function',
          scene: typeof handlers.readScene === 'function',
        })
        if (!response.ok) throw new Error(response.message)
        return response.result
      } finally {
        active.delete(id)
        ipc.removeListener(channel, receive)
      }
    },
    async cancel(id) {
      if (active.has(id)) await ipc.invoke(creationIpc.cancel, id)
    },
  }
}
