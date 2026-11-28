import { createHash } from 'node:crypto'
import { savedVendorConnection } from '../ai/onboarding/savedVendorConnection'
import { discoverSavedVendorModels } from '../ai/onboarding/modelDiscovery'
import type { ModelListMetadata } from '../providerAdapter/modelListMetadata'
import type { BotModelCapabilities } from './desktopBotModelCapabilities'

const cache = new Map<string, { until: number; pending: Promise<ModelListMetadata[] | undefined> }>()

/** DeepSeek publishes its real scale in /models. One bounded, shared GET per connection;
 * model switching and sending reuse it. A changed key/endpoint never reuses another account's result.
 * Contract: https://api-docs.deepseek.com/api/list-models/ and /guides/thinking_mode/.
 */
export async function discoveredTextModelReasoning(vendorKey: string, model: string): Promise<BotModelCapabilities | undefined> {
  try {
    const connection = savedVendorConnection(vendorKey)
    const url = new URL(connection.baseUrl)
    if (url.protocol !== 'https:' || url.hostname !== 'api.deepseek.com' || !['', '/', '/v1', '/v1/'].includes(url.pathname)) return undefined
    const key = createHash('sha256').update(JSON.stringify(connection)).digest('hex')
    let entry = cache.get(key)
    if (!entry || entry.until <= Date.now()) {
      if (cache.size > 32) cache.clear()
      const pending = discoverSavedVendorModels(vendorKey, undefined, AbortSignal.timeout(4_000))
        .then(result => result.ok ? result.metadata : undefined).catch(() => undefined)
      entry = { until: Date.now() + 5 * 60_000, pending }
      cache.set(key, entry)
      const current = entry
      void pending.then(rows => { if (!rows) current.until = Date.now() + 15_000 })
    }
    const item = (await entry.pending)?.find(row => row.id === model)
    return item?.reasoningEfforts ? { reasoning: item.reasoningEfforts.length > 0, efforts: item.reasoningEfforts, can_disable_reasoning: true } : undefined
  } catch { return undefined }
}
