import type { Client } from '@modelcontextprotocol/sdk/client/index.js'

type Connection = { resource: URL; signal: AbortSignal; token: (rejected?: string) => Promise<string> }

/** No SDK auto-login or replay. Only a rejected initialization may refresh and retry. */
export async function withTapnowClient<T>(connection: Connection, kind: 'read' | 'upload' | 'invoke', action: (client: Client) => Promise<T>): Promise<T> {
  const { resource, signal, token } = connection
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'), import('@modelcontextprotocol/sdk/client/streamableHttp.js'),
  ])
  const client = new Client({ name: 'DOPI', version: '1.0.0' })
  let failure = ''
  let initialized = false
  let submitted = false
  const transport = new StreamableHTTPClientTransport(resource, {
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      if (url.href !== resource.href) throw new Error('Invalid TapNow server')
      const invoking = initialized && kind === 'invoke' && init?.method === 'POST'
      const timeout = init?.method === 'DELETE' ? 3_000 : invoking || (initialized && kind === 'upload') ? 5 * 60_000 : 30_000
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(timeout), ...(init?.signal ? [init.signal] : [])])
      const headers = new Headers(init?.headers)
      const send = async (rejected?: string) => {
        requestSignal.throwIfAborted()
        const value = await token(rejected).catch(() => {
          failure = 'TapNow 授权刷新失败，请检查网络后重试或重新连接。'
          throw new Error(failure)
        })
        requestSignal.throwIfAborted()
        headers.set('Authorization', 'Bearer ' + value)
        if (invoking) submitted = true
        const response = await fetch(input, { ...init, headers, redirect: 'error', signal: requestSignal })
        return { response, value }
      }
      const first = await send()
      let response = first.response
      if (response.status === 401 && !initialized && init?.method === 'POST') {
        await response.body?.cancel()
        response = (await send(first.value)).response
      }
      if (response.status === 401) failure = 'TapNow 授权失效，请重新连接。'
      else if (response.status === 403) failure = 'TapNow 拒绝访问，请检查账号和团队权限。'
      else if (response.status === 429) failure = 'TapNow 请求过于频繁，请稍后再试。'
      return response
    },
  })
  try {
    signal.throwIfAborted()
    await client.connect(transport, { timeout: 30_000, signal })
    initialized = true
    signal.throwIfAborted()
    const result = await action(client)
    signal.throwIfAborted()
    return result
  } catch {
    if (signal.aborted) throw new Error(failure || 'TapNow 请求已取消或账号已切换，请检查授权状态。')
    if (failure) throw new Error(failure)
    if (submitted) throw new Error('未能确认 TapNow 任务结果，请先在 TapNow 画布查看进度，以免重复生成。')
    if (initialized && kind === 'upload') throw new Error('TapNow 图片上传失败，请检查网络和图片格式或大小。')
    if (initialized && kind === 'read') throw new Error('未能读取 TapNow 数据，请检查网络后重试。')
    throw new Error('无法连接 TapNow，请检查网络和所选站点。')
  } finally {
    await transport.terminateSession().catch(() => undefined)
    await client.close().catch(() => undefined)
  }
}
