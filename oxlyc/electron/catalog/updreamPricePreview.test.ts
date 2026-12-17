import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskRequest } from '../runtime'
import { previewGenerationCost } from './generationCost'
import { UPDREAM_MAPPINGS, UPDREAM_VENDOR_SEED } from './updreamCatalog'
import { updreamPricePreview } from './updreamPricePreview'
import { parseUpdreamModels, updreamModelKey, type UpdreamModel } from './updreamSchema'

const mocks = vi.hoisted(() => ({
  read: vi.fn(), fetch: vi.fn(), identity: vi.fn(), mediaPath: vi.fn(), metadata: vi.fn(),
}))
vi.mock('./catalogStore', () => ({ readCatalog: mocks.read }))
vi.mock('./updreamProcess', () => ({ assertUpdreamIdentity: mocks.identity }))
vi.mock('./updreamInstaller', () => ({ UPDREAM_BASE_URL: 'https://www.updream.cn/api' }))
vi.mock('./secrets', () => ({ decryptApiKeyRecord: (row: { apiKey: string }) => row.apiKey }))
vi.mock('./tapnowPricePreview', () => ({ tapnowPricePreview: vi.fn() }))
vi.mock('../hardenedFetch', () => ({ hardenedFetchText: mocks.fetch }))
vi.mock('../assets/localAssetFile', () => ({ absolutePathFromLocalAssetUrlAnyProject: mocks.mediaPath }))
vi.mock('../export/mediaProbe', () => ({ probeMediaMetadata: mocks.metadata }))

const base = 'https://www.updream.cn/api/'
const identity = { scope: 'fixture', apiKey: 'sk-fixture', teamId: '25', baseUrl: base.slice(0, -1) }
const video = parseUpdreamModels('video', { models: [{
  value: 'sed2-5', operations: ['text_to_video', 'reference_to_video'],
  operation_constraints: { reference_to_video: { videos: { max: 3 }, images: { max: 4 } } },
  durations: [5, 10], supports_auto_duration: true, default_duration: 10, resolutions: ['720p', '1080p'], default_resolution: '1080p',
  supports_audio: true, default_audio: false,
}] })[0]
const image = parseUpdreamModels('image', { models: [{
  value: 'gpt-image-2', resolutions: ['1k'], qualities: ['medium'], max_reference_images: 4,
}] })[0]
const policies = [
  { service_type: 'VIDEO', model_name: 'doubao-seedance-2-5', quality: '720p', has_ref_video: false,
    has_sound: false, input_credit_weight: '195', ref_image_credit_weight: '0', ref_video_credit_weight: '135' },
  { service_type: 'IMAGE', model_name: 'gpt-image-2', quality: '1k/medium', has_ref_video: false,
    has_sound: false, input_credit_weight: '40', ref_image_credit_weight: '20', ref_video_credit_weight: '0' },
]
function catalog() {
  return {
    vendors: [{ ...UPDREAM_VENDOR_SEED }],
    models: [image, video].map(model => ({
      modelKey: updreamModelKey(model), vendorKey: 'updream', enabled: true, kind: model.kind,
      meta: { updreamModel: model, updreamAvailable: true, updreamScope: identity.scope },
    })),
    mappings: UPDREAM_MAPPINGS.map(row => ({ ...row, vendorKey: 'updream', enabled: true })),
    apiKeysByVendor: { updream: { enabled: true, apiKey: 'updream-session:' + identity.scope } },
  }
}
function request(model: UpdreamModel, input: Record<string, unknown> = {}): TaskRequest {
  return {
    kind: model.kind === 'video' ? 'text_to_video' : 'text_to_image',
    prompt: 'private-script', negativePrompt: 'private-negative',
    extras: {
      modelKey: updreamModelKey(model), projectId: 'private-project', grantId: 'private-grant',
      duration: 10, resolution: '1080p', archetypeInput: { hidden: 'private-extra', ...input },
    },
  }
}
const videoRequest = () => request(video, { duration: 5, resolution: '720p' })
const imageRequest = () => ({
  ...request(image, {
    resolution: '1k', image_quality: 'medium', updream_mode: 'reference',
    updream_image_ref: ['oxlyc-local://asset/p/private-reference.png', 'https://example.invalid/private-url'],
  }),
  kind: 'image_edit' as const,
})
const reply = (body: unknown, status = 200) => ({ status, truncated: false, text: JSON.stringify(body) })
function responses(quote = reply({ estimated_credits: 20 }), balance: unknown = '100', rows = policies) {
  mocks.fetch.mockImplementation(async (url: string) => {
    if (url.startsWith(base + 'credit/estimate?')) return quote
    if (url === base + 'user/account') return reply({ data: { balance_credits: balance } })
    if (url === base + 'credit/billing/policies') return reply({ data: rows })
    throw new Error('Unexpected endpoint')
  })
}
function estimateQuery() {
  const call = mocks.fetch.mock.calls.find(([url]) => url.startsWith(base + 'credit/estimate?'))
  return Object.fromEntries(new URL(call![0]).searchParams)
}
let now = Date.now()
beforeEach(() => {
  vi.resetAllMocks()
  // Keep the public price cache scoped to each test, without resetting the real request builders.
  now += 360_000
  vi.spyOn(Date, 'now').mockReturnValue(now)
  mocks.read.mockReturnValue(catalog())
  mocks.identity.mockImplementation((scope: string) => {
    if (scope !== identity.scope) throw new Error('Stale account')
    return identity
  })
  mocks.mediaPath.mockImplementation((url: string) => url.startsWith('oxlyc-local:') ? 'private-local-file' : null)
  mocks.metadata.mockResolvedValue({ kind: 'video', durationSeconds: 5 })
  responses()
})
afterEach(() => { vi.restoreAllMocks() })

describe('Updream pre-generation price preview', () => {
  it('uses the projected duration and the account estimate once per variant, checking the whole batch against the team balance', async () => {
    responses(reply({ estimated_credits: '45', list_price_credits: 975 }), '90')
    expect(await updreamPricePreview(videoRequest(), 2)).toEqual({ state: 'price', unit: 'points', amount: 90, variants: 2 })
    expect(await previewGenerationCost({ vendor: 'updream', request: videoRequest(), variants: 3 }))
      .toEqual({ state: 'price', unit: 'points', amount: 135, variants: 3, insufficient: true })
    expect(estimateQuery()).toMatchObject({ model_name: 'sed2-5', service_type: 'VIDEO', quantity: '5', quality: '720p', generate_type: 't2v' })
    for (const [url, options] of mocks.fetch.mock.calls) {
      expect(new URL(url).pathname).toMatch(/^\/api\/(credit\/estimate|user\/account)$/)
      expect(options).toMatchObject({ allowRedirect: false, headers: { Authorization: 'Bearer sk-fixture', 'X-Workspace': 'team:25' } })
      expect(options.method ?? 'GET').toBe('GET')
      expect(options.body).toBeUndefined()
      expect(url).not.toContain('sk-fixture')
    }
    expect(JSON.stringify(mocks.fetch.mock.calls)).not.toContain('private-')
  })

  it('marks the maximum for automatic video duration and leaves the submission set to auto', async () => {
    responses(reply({}, 403))
    const task = request(video, { duration: -1, resolution: '720p' })
    expect(await updreamPricePreview(task, 1)).toEqual({
      state: 'price', amount: 5850, upperBound: true, unit: 'points', variants: 1, listPriceOnly: true,
    })
    expect(estimateQuery().quantity).toBe('30')
    expect(task.extras?.archetypeInput).toMatchObject({ duration: -1 })
  })

  it('quotes the published five output seconds plus five seconds of reference video when account quotes are denied', async () => {
    responses(reply({ detail: 'not allowed' }, 403), '1')
    const task = request(video, {
      updream_mode: 'ref2v', duration: 5, resolution: '720p',
      updream_video_ref: ['oxlyc-local://asset/p/private-video.mp4'],
    })
    expect(await updreamPricePreview(task, 2)).toEqual({
      state: 'price', amount: 3300, unit: 'points', variants: 2, listPriceOnly: true,
    })
    expect(estimateQuery()).toMatchObject({ quantity: '5', ref_video_seconds: '5', generate_type: 'ref2v' })
    expect(mocks.metadata).toHaveBeenCalledWith('private-local-file')
    expect(mocks.fetch).toHaveBeenCalledWith(base + 'credit/billing/policies', expect.objectContaining({ headers: {}, allowRedirect: false }))
    expect(JSON.stringify(mocks.fetch.mock.calls)).not.toContain('private-')
  })

  it('counts reference images without sending their contents, file names or addresses', async () => {
    responses(reply({}, 401))
    expect(await updreamPricePreview(imageRequest(), 1)).toEqual({
      state: 'price', amount: 80, unit: 'points', variants: 1, listPriceOnly: true,
    })
    expect(estimateQuery()).toMatchObject({ service_type: 'IMAGE', quality: '1k/medium', quantity: '1', num_ref_images: '2' })
    expect(mocks.mediaPath).not.toHaveBeenCalled()
    expect(JSON.stringify(mocks.fetch.mock.calls)).not.toMatch(/private-|example\.invalid|oxlyc-local/)
  })

  it('never extrapolates a single free generation to an entire batch', async () => {
    responses(reply({ estimated_credits: 0, is_special_free: true }), 0)
    expect(await updreamPricePreview(videoRequest(), 1)).toEqual({ state: 'price', unit: 'points', variants: 1, amount: 0, free: true })
    expect(await updreamPricePreview(videoRequest(), 3)).toEqual({
      state: 'price', unit: 'points', variants: 3, amount: 2925, listPriceOnly: true,
    })
  })

  it('discards a reply if the account was disconnected while reading its price', async () => {
    const state = catalog()
    mocks.read.mockReturnValue(state)
    mocks.fetch.mockImplementation(async () => {
      state.apiKeysByVendor.updream.enabled = false
      return reply({ estimated_credits: 20 })
    })
    expect(await updreamPricePreview(videoRequest(), 1)).toBeNull()
  })

  it('discards the previous workspace quote even when the new account has the same model enabled', async () => {
    const state = catalog()
    mocks.read.mockReturnValue(state)
    mocks.fetch.mockImplementation(async () => {
      state.apiKeysByVendor.updream.apiKey = 'updream-session:another'
      for (const row of state.models) row.meta.updreamScope = 'another'
      mocks.identity.mockReturnValue({ ...identity, scope: 'another', teamId: '42' })
      return reply({ estimated_credits: 20 })
    })
    expect(await previewGenerationCost({ vendor: 'updream', request: videoRequest(), variants: 1 }))
      .toEqual({ state: 'unavailable' })
  })

  it('keeps a valid quote when balance is unavailable, without reporting insufficient funds', async () => {
    responses(reply({ estimated_credits: 35 }), 'not-a-balance')
    expect(await updreamPricePreview(videoRequest(), 1)).toEqual({ state: 'price', unit: 'points', variants: 1, amount: 35 })
  })

  it('does not send a quote for a stale session marker, unsupported batch size or unknown reference duration', async () => {
    const state = catalog()
    mocks.read.mockReturnValue(state)
    state.apiKeysByVendor.updream.apiKey = 'updream-session:previous'
    expect(await updreamPricePreview(videoRequest(), 1)).toBeNull()
    state.apiKeysByVendor.updream.apiKey = 'updream-session:' + identity.scope
    expect(await updreamPricePreview(videoRequest(), 9)).toBeNull()
    expect(await updreamPricePreview(request(video, {
      updream_mode: 'ref2v', updream_video_ref: ['https://example.invalid/private-video.mp4'],
    }), 1)).toBeNull()
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('returns unavailable for malformed amounts and ambiguous policy matches, and keeps transport errors private', async () => {
    const preview = () => previewGenerationCost({ vendor: 'updream', request: videoRequest(), variants: 1 })
    responses(reply({ estimated_credits: -1 }), 0, [policies[0], policies[0]])
    expect(await preview()).toEqual({ state: 'unavailable' })
    mocks.fetch.mockRejectedValue(new Error('private-error sk-fixture'))
    vi.spyOn(Date, 'now').mockReturnValue(now + 360_000)
    expect(await preview()).toEqual({ state: 'unavailable' })
  })
})
