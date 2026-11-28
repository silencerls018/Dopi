import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('./savedVendorConnection', () => ({ savedVendorConnection: vi.fn() }))
import { savedVendorConnection } from './savedVendorConnection'
import { discoverSavedVendorModels, fetchModelList, modelListPageUrl } from './modelDiscovery'
import { cachedModelMetadata } from '../../providerAdapter/modelListMetadata'

const connection = (overrides: Partial<ReturnType<typeof savedVendorConnection>> = {}) => ({
  vendorKey: 'custom', vendorName: 'Custom', baseUrl: 'https://models.example/v1', apiKey: 'fixture-secret',
  authType: 'bearer' as const, providerKind: 'openai-compatible' as const, headers: {}, authHeader: undefined, authQueryParam: undefined,
  ...overrides,
})
const response = (body: unknown) => new Response(JSON.stringify(body))
beforeEach(() => { vi.mocked(savedVendorConnection).mockReset(); vi.mocked(savedVendorConnection).mockReturnValue(connection()) })
afterEach(() => vi.unstubAllGlobals())

describe('saved model catalogs', () => {
  it('reads KIE public IDs without sending the saved key, charging or changing settings', async () => {
    vi.mocked(savedVendorConnection).mockReturnValue(connection({ vendorKey: 'kie', baseUrl: 'https://api.kie.ai' }))
    const fetch = vi.fn(async () => response({ code: 200, data: ['image-v2/text-to-image', 'text-v3', 'text-v3'] }))
    vi.stubGlobal('fetch', fetch)
    expect(await discoverSavedVendorModels('kie')).toEqual({ ok: true, models: ['image-v2/text-to-image', 'text-v3'] })
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://api.kie.ai/api/v1/playground/model-paths', expect.objectContaining({ method: 'GET', headers: {}, redirect: 'error' }))
  })

  it('loads Replicate owner/name IDs one page at a time with the saved credential', async () => {
    vi.mocked(savedVendorConnection).mockReturnValue(connection({ vendorKey: 'replicate', baseUrl: 'https://api.replicate.com/v1' }))
    const next = 'https://api.replicate.com/v1/models?cursor=page2'
    const fetch = vi.fn().mockResolvedValueOnce(response({ results: [{ owner: 'owner', name: 'image-v2' }], next }))
      .mockResolvedValueOnce(response({ results: [{ owner: 'owner', name: 'video-v3' }, { owner: 'https://bad', name: 'bad' }], next: null }))
    vi.stubGlobal('fetch', fetch)
    expect(await discoverSavedVendorModels('replicate')).toEqual({ ok: true, models: ['owner/image-v2'], nextCursor: next })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await discoverSavedVendorModels('replicate', next)).toEqual({ ok: true, models: ['owner/video-v3'] })
    expect(fetch).toHaveBeenLastCalledWith(next, expect.objectContaining({ method: 'GET', headers: { authorization: 'Bearer fixture-secret' }, redirect: 'error' }))
  })

  it.each(['https://evil.example/v1/models', 'https://api.replicate.com/v1/predictions', 'https://user:secret@api.replicate.com/v1/models'])('rejects unsafe pagination before sending credentials: %s', async cursor => {
    vi.mocked(savedVendorConnection).mockReturnValue(connection({ vendorKey: 'replicate', baseUrl: 'https://api.replicate.com/v1' }))
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
    expect(await discoverSavedVendorModels('replicate', cursor)).toMatchObject({ ok: false })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('supports Anthropic pagination without duplicating /v1 or dropping earlier schemas', async () => {
    const baseUrl = 'https://anthropic.example/v1'
    vi.mocked(savedVendorConnection).mockReturnValue(connection({ baseUrl, providerKind: 'anthropic', authType: 'x-api-key' }))
    const fetch = vi.fn().mockResolvedValueOnce(response({ data: [{ id: 'claude-new', category: 'text' }], has_more: true, last_id: 'claude-new' }))
      .mockResolvedValueOnce(response({ data: [{ id: 'claude-next', category: 'text' }], has_more: false }))
    vi.stubGlobal('fetch', fetch)
    const first = await discoverSavedVendorModels('custom')
    expect(first).toMatchObject({ ok: true, models: ['claude-new'], nextCursor: `${baseUrl}/models?after_id=claude-new` })
    expect(fetch).toHaveBeenCalledWith(`${baseUrl}/models`, expect.objectContaining({ headers: { 'x-api-key': 'fixture-secret', 'anthropic-version': '2023-06-01' } }))
    expect(await discoverSavedVendorModels('custom', first.ok ? first.nextCursor : undefined)).toMatchObject({ ok: true, models: ['claude-next'] })
    expect(cachedModelMetadata(baseUrl).map(m => m.id)).toEqual(['claude-new', 'claude-next'])
  })

  it('uses query auth without returning the secret in the continuation', async () => {
    vi.mocked(savedVendorConnection).mockReturnValue(connection({ authType: 'query', authQueryParam: 'key' }))
    const fetch = vi.fn(async () => response({ data: ['next-model'], next: '?page=2&key=fixture-secret' }))
    vi.stubGlobal('fetch', fetch)
    expect(await discoverSavedVendorModels('custom')).toEqual({ ok: true, models: ['next-model'], nextCursor: 'https://models.example/v1/models?page=2' })
    expect(fetch).toHaveBeenCalledWith('https://models.example/v1/models?key=fixture-secret', expect.objectContaining({ headers: {}, method: 'GET' }))
  })

  it('reads Bailian native metadata and paginates on the same saved host', async () => {
    const baseUrl = 'https://dashscope.aliyuncs.com/compatible-mode/v1'
    vi.mocked(savedVendorConnection).mockReturnValue(connection({ baseUrl }))
    const fetch = vi.fn(async () => response({ code: null, success: true, output: {
      page_no: 1, page_size: 100, total: 101,
      models: [{ model: 'wan-next', inference_metadata: { request_modality: ['Text'], response_modality: ['Video'] } }],
    } }))
    vi.stubGlobal('fetch', fetch)
    expect(await discoverSavedVendorModels('custom')).toEqual({ ok: true, models: ['wan-next'], metadata: [{ id: 'wan-next', category: 'video' }], nextCursor: 'https://dashscope.aliyuncs.com/api/v1/models?page_no=2&page_size=100' })
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://dashscope.aliyuncs.com/api/v1/models?page_no=1&page_size=100', expect.objectContaining({ method: 'GET' }))
  })

  it('rejects stale results when credentials change during the request', async () => {
    vi.mocked(savedVendorConnection).mockReturnValueOnce(connection()).mockReturnValue(connection({ apiKey: 'new-secret' }))
    vi.stubGlobal('fetch', vi.fn(async () => response({ data: ['new-model'] })))
    expect(await discoverSavedVendorModels('custom')).toEqual({ ok: false, error: '连接配置已更改，请重新刷新模型。' })
  })

  it('tries /v1/models when a bare site root serves HTML at /models', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('<html>Landing page</html>'))
      .mockResolvedValueOnce(response({ data: [{ id: 'new-text' }] }))
    vi.stubGlobal('fetch', fetch)
    expect(await fetchModelList('openai-compatible', 'https://models.example', {}, AbortSignal.timeout(1000))).toEqual({ ok: true, models: ['new-text'] })
    expect(fetch.mock.calls.map(call => call[0])).toEqual(['https://models.example/models', 'https://models.example/v1/models'])
  })

  it('reports unauthorized and API error envelopes rather than an empty success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('private server detail', { status: 401 })))
    const result = await discoverSavedVendorModels('custom')
    expect(result).toMatchObject({ ok: false, status: 401 })
    expect(JSON.stringify(result)).not.toContain('private server detail')
    vi.stubGlobal('fetch', vi.fn(async () => response({ code: 401, data: [] })))
    expect(await discoverSavedVendorModels('custom')).toMatchObject({ ok: false })
  })

  it('never follows a pagination URL to a different resource', () => {
    expect(modelListPageUrl('?cursor=2', 'https://models.example/v1/models')).toBe('https://models.example/v1/models?cursor=2')
    expect(() => modelListPageUrl('/v1/generations', 'https://models.example/v1/models')).toThrow('分页地址无效')
  })

  it('does not leak an encoded query credential in a network error', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { throw new Error(`Cannot GET ${url}`) }))
    const result = await fetchModelList('openai-compatible', 'https://models.example', {}, AbortSignal.timeout(1000), undefined, { name: 'key', value: 'secret+/' })
    expect(result).toMatchObject({ ok: false })
    expect(JSON.stringify(result)).not.toContain('secret')
  })
})
