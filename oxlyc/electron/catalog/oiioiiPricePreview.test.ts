import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskRequest } from '../runtime'
import { OIIOII_MAPPINGS } from './oiioiiCatalog'
import type { OiioiiModel } from './oiioiiContract'
import { oiioiiPricePreview } from './oiioiiPricePreview'

const mocks = vi.hoisted(() => ({ catalog: vi.fn(), cli: vi.fn(), identity: vi.fn(), decrypt: vi.fn() }))
vi.mock('./catalogStore', () => ({ readCatalog: mocks.catalog }))
vi.mock('./oiioiiProcess', () => ({ assertOiioiiIdentity: mocks.identity, runOiioiiCli: mocks.cli }))
vi.mock('./secrets', () => ({ decryptApiKeyRecord: mocks.decrypt }))

const identity = { scope: 'test-scope', apiKey: 'fixture-only', baseUrl: 'https://api.oiioii.ai' }
const image: OiioiiModel = {
  id: 17, key: 'seedream45', domain: 'image', name: 'Image', sizes: ['2k', '4k'], points_cost: 999,
  generation_input_contract: { media: { image: true }, prompt_only_supported: true },
}
const video: OiioiiModel = {
  ...image, id: 20, key: 'seedance20', domain: 'video', name: 'Video', sizes: ['720p'], durations: ['4-6'],
  generation_input_contract: { media: { image: true, video: true }, prompt_only_supported: true },
}
const audio: OiioiiModel = { ...image, id: 31, key: 'suno', domain: 'audio', name: 'Audio', sizes: [] }
const key = (row: OiioiiModel) => 'oiioii-' + row.id
const catalog = () => ({
  vendors: [{ key: 'oiioii', enabled: true }],
  apiKeysByVendor: { oiioii: { enabled: true, apiKey: 'opaque-marker' } },
  models: [image, video, audio].map(row => ({
    enabled: true, vendorKey: 'oiioii', modelKey: key(row), kind: row.domain,
    meta: { oiioiiModel: row, oiioiiScope: identity.scope, oiioiiAvailable: true },
  })),
  mappings: OIIOII_MAPPINGS.map(mapping => ({ ...mapping, vendorKey: 'oiioii', enabled: true })),
})
const request = (model: OiioiiModel = image, params: Record<string, unknown> = {}): TaskRequest => ({
  kind: model.domain === 'video' ? 'text_to_video' : model.domain === 'audio' ? 'text_to_audio' : 'text_to_image',
  prompt: 'Private prompt', extras: { modelKey: key(model), resolution: model.sizes?.[0], ...params },
})
const quote = (model: OiioiiModel, extra: Record<string, unknown> = {}) => ({
  estimate: true, estimated_points: 4, unit_points: 8, available_points: 42, sufficient: true, tier: 'member',
  billing_unit: model.domain === 'video' ? 'second' : 'request', model_id: model.id,
  model: { model_id: model.id, key: model.key }, promo_applied: true, ...extra,
})

beforeEach(() => {
  vi.resetAllMocks()
  mocks.catalog.mockImplementation(catalog)
  mocks.identity.mockImplementation((scope: string) => {
    if (scope !== identity.scope) throw new Error('Stale account')
    return identity
  })
  mocks.decrypt.mockReturnValue('oiioii-session:' + identity.scope)
  mocks.cli.mockResolvedValue(quote(image))
})

describe('OiiOii non-billable price preview', () => {
  it('quotes the precise model and projected edit resolution without sending private inputs or uploading', async () => {
    const edit = request(image, { archetypeInput: { resolution: '4k', oiioii_images: ['oxlyc-local://asset/p/secret.png'] } })
    edit.kind = 'image_edit'
    expect(await oiioiiPricePreview(edit)).toEqual({ amount: 4, unit: 'points' })
    expect(mocks.cli).toHaveBeenCalledTimes(1)
    expect(mocks.cli).toHaveBeenCalledWith(['points','quote','--model-id','17','--resolution','4k'],identity,12_000)
    expect(mocks.identity).toHaveBeenCalledTimes(2)
  })
  it('uses the CLI total after promotions rather than multiplying a base price by seconds', async () => {
    mocks.cli.mockResolvedValue(quote(video, { billed_duration: 6, estimated_points: 50, sufficient: false }))
    const task = request(video,{ duration: 4, archetypeInput: { duration: 6 } })
    expect(await oiioiiPricePreview(task)).toEqual({ amount: 50, unit: 'points', insufficient: true })
    expect(mocks.cli).toHaveBeenCalledWith(['points','quote','--model-id','20','--duration','6','--resolution','720p'],identity,12_000)
  })
  it('checks the whole batch against the available amount while returning the unit estimate once', async () => {
    mocks.cli.mockResolvedValue(quote(image,{available_points:8}))
    expect(await oiioiiPricePreview(request(),2)).toEqual({amount:4,unit:'points'})
    expect(await oiioiiPricePreview(request(),3)).toEqual({amount:4,unit:'points',insufficient:true})
  })
  it('permits a valid zero estimate and hides per-second audio without a billable duration', async () => {
    mocks.cli.mockResolvedValueOnce(quote(audio,{ estimated_points: 0 })).mockResolvedValueOnce(quote(audio,{ billing_unit:'second' }))
    expect(await oiioiiPricePreview(request(audio))).toEqual({amount:0,unit:'points'})
    expect(await oiioiiPricePreview(request(audio))).toBeNull()
    expect(mocks.cli).toHaveBeenCalledWith(['points','quote','--model-id','31'],identity,12_000)
  })
  it.each([
    request(video), request(video,{duration:'0'}), request(video,{duration:NaN}),
    request(video,{duration:5,archetypeInput:{oiioii_videos:['hogi://video/unknown.mp4']}}),
    request(video,{duration:5,referenceVideoUrls:['https://example.invalid/unknown.mp4']}),
    request(image,{resolution:'--help'}), request(image,{resolution:''}), request(image,{oiioii_reference_mode:true}),
    request(image,{modelKey:'oiioii-999'}), {...request(image),kind:'image_edit' as const},
  ])('does not quote an incomplete or unsupported request %#', async task => {
    expect(await oiioiiPricePreview(task)).toBeNull()
    expect(mocks.cli).not.toHaveBeenCalled()
  })
  it('does not quote custom transports, disabled models or stale credentials', async () => {
    const state = catalog()
    mocks.catalog.mockReturnValue(state)
    state.mappings[0].enabled = false
    expect(await oiioiiPricePreview(request())).toBeNull()
    state.mappings[0].enabled = true
    state.models[0].enabled = false
    expect(await oiioiiPricePreview(request())).toBeNull()
    state.models[0].enabled = true
    state.models[0].meta.oiioiiScope = 'different-account'
    expect(await oiioiiPricePreview(request())).toBeNull()
    state.models[0].meta.oiioiiScope = identity.scope
    mocks.decrypt.mockReturnValue('wrong-marker')
    expect(await oiioiiPricePreview(request())).toBeNull()
    expect(mocks.cli).not.toHaveBeenCalled()
  })
  it('discards a late reply after sign-out or an account switch', async () => {
    mocks.identity.mockReturnValueOnce(identity).mockImplementationOnce(()=>{ throw new Error('other login') })
    expect(await oiioiiPricePreview(request())).toBeNull()
    mocks.catalog.mockReturnValueOnce(catalog()).mockReturnValueOnce({...catalog(),apiKeysByVendor:{}})
    expect(await oiioiiPricePreview(request())).toBeNull()
  })
  it.each([
    {estimate:false}, {estimated_points:'5'}, {estimated_points:-1}, {estimated_points:Infinity},
    {estimated_points:NaN}, {model_id:23}, {model:{model_id:17,key:'other'}}, {sufficient:false},
    {billing_unit:'second'}, {billing_unit:'unknown'}, {available_points:undefined},
  ])('discards unverified CLI response %#', async change => {
    mocks.cli.mockResolvedValue(quote(image,change))
    expect(await oiioiiPricePreview(request())).toBeNull()
  })
  it('rejects a mismatched billed duration and a CLI error without retries', async () => {
    mocks.cli.mockResolvedValueOnce(quote(video,{billed_duration:10})).mockRejectedValueOnce(new Error('private stderr'))
    expect(await oiioiiPricePreview(request(video,{duration:6}))).toBeNull()
    expect(await oiioiiPricePreview(request())).toBeNull()
    expect(mocks.cli).toHaveBeenCalledTimes(2)
  })
})
