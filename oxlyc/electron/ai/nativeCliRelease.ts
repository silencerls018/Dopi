import { Agent, fetch, ProxyAgent, type Response } from 'undici'
import type { CanvasSetupClient } from '../shared/canvasClientSetup'
import { compareVersions } from '../catalog/libtvRelease'
import { createSocksDispatcher, parseSocksProxyUrl } from '../socksDispatcher'
import { nativeAccountProxyUrl } from './nativeAccountNetwork'
import type { NativeNetworkProvider } from './nativeAccountNetworkTypes'

type VersionedClient = Exclude<CanvasSetupClient, 'gemini' | 'zcode'>
const releaseUrls: Record<VersionedClient, string> = {
  doubaocli: 'https://registry.npmjs.org/@bytedance%2fdoubao-cli/latest',
  codex: 'https://releases.openai.com/codex/channels/latest',
  workbuddy: 'https://acc-1258344699.cos.accelerate.myqcloud.com/@tencent-ai/codebuddy-code/releases/latest',
  minimax: 'https://registry.npmjs.org/@minimax-ai%2fcode/latest',
  qoder: 'https://qoder-ide.oss-accelerate.aliyuncs.com/qodercli/channels/manifest.json',
  trae: 'https://lf-cdn.trae.com.cn/obj/trae-com-cn/trae-cli/v2/public/stable/latest.json',
}

/** Only main-process vendor URLs reach this reader. Use the same route as the client. */
async function withOfficialResponse<T>(provider: NativeNetworkProvider, url: string, method: 'GET' | 'HEAD',
  read: (response: Response) => Promise<T>): Promise<T> {
  const proxy = nativeAccountProxyUrl(provider)
  const socks = proxy && parseSocksProxyUrl(proxy)
  const dispatcher = socks ? createSocksDispatcher(socks) : proxy ? new ProxyAgent(proxy) : new Agent()
  const signal = AbortSignal.timeout(30_000)
  try {
    for (let redirects = 0; redirects <= 4; redirects++) {
      if (new URL(url).protocol !== 'https:') throw new Error('官方发布地址需要 HTTPS。')
      const response = await fetch(url, { method, dispatcher, signal, redirect: 'manual' })
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location')
        await response.body?.cancel()
        if (!location) throw new Error('官方发布地址重定向无效。')
        url = new URL(location, url).href
        continue
      }
      if (!response.ok) throw new Error(`无法下载官方发布文件（HTTP ${response.status}）。`)
      return await read(response)
    }
    throw new Error('官方发布地址重定向过多。')
  } finally { await dispatcher.destroy() }
}

export async function readOfficialCliFile(provider: NativeNetworkProvider, url: string, limit: number): Promise<Buffer> {
  return withOfficialResponse(provider, url, 'GET', async response => {
    if (!response.body) throw new Error('官方下载内容为空。')
    const total = response.headers.get('content-encoding') ? undefined : Number(response.headers.get('content-length')) || undefined
    if (total && total > limit) throw new Error('官方发布文件超出大小限制。')
    const chunks: Uint8Array[] = []
    let bytes = 0
    for await (const chunk of response.body) {
      bytes += chunk.length
      if (bytes > limit) throw new Error('官方发布文件超出大小限制。')
      chunks.push(chunk)
    }
    if (!bytes || total && total !== bytes) throw new Error('下载不完整，请重试。')
    return Buffer.concat(chunks, bytes)
  })
}

export async function latestCanvasCliVersion(client: VersionedClient): Promise<string> {
  const body = (await readOfficialCliFile(client, releaseUrls[client], 1024 * 1024)).toString('utf8').trim()
  const field = client === 'codex' ? 'tag_name' : client === 'qoder' ? 'latest' : 'version'
  const value: unknown = client === 'workbuddy' ? body : JSON.parse(body)[field]
  const version = typeof value === 'string' && /^(?:rust-v|v)?(\d+\.\d+\.\d+)$/.exec(value)?.[1]
  if (!version) throw new Error('官方渠道暂未返回有效的稳定版本。')
  return version
}

/** The published channel is stable. A prerelease at the same numeric version can upgrade to it. */
export function hasCanvasCliUpdate(current: string, latest: string): boolean {
  const numeric = current.split(/[-+]/)[0]
  const difference = compareVersions(numeric, latest)
  return difference < 0 || difference === 0 && current.slice(numeric.length).startsWith('-')
}

/** Match the archive written by the official installer. Some CDNs omit Content-Length. */
export async function officialArchiveSize(client: VersionedClient, name: string, latest: () => Promise<string>) {
  let url: string
  if (client === 'workbuddy' && /^codebuddy-code_[\w-]+\.(?:zip|tar\.gz)$/.test(name)) {
    url = `https://acc-1258344699.cos.accelerate.myqcloud.com/@tencent-ai/codebuddy-code/releases/download/${await latest()}/${name}`
  } else if (client === 'codex' && /^codex-(?:package|npm)-[\w.-]+\.(?:tar\.gz|tgz)$/.test(name)) {
    url = `https://releases.openai.com/codex/releases/${await latest()}/${name}`
  } else if (client === 'minimax' && /^node-(v\d+\.\d+\.\d+)-[\w-]+\.(?:zip|tar\.gz)$/.test(name)) {
    url = `https://nodejs.org/dist/${name.split('-')[1]}/${name}`
  } else return undefined
  return withOfficialResponse(client, url, 'HEAD', async response => Number(response.headers.get('content-length')) || undefined)
}
