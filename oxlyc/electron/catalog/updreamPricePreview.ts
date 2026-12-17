import { absolutePathFromLocalAssetUrlAnyProject } from '../assets/localAssetFile'
import { probeMediaMetadata } from '../export/mediaProbe'
import { hardenedFetchText } from '../hardenedFetch'
import { firstString, isJsonRecord, type JsonRecord } from '../jsonUtils'
import type { TaskRequest } from '../runtime'
import type { GenerationCost } from '../shared/generationCost'
import { readCatalog } from './catalogStore'
import { decryptApiKeyRecord } from './secrets'
import { taskTemplateParams } from './taskParams'
import { billingKindForTaskKind, selectExecutableModel, selectTaskMapping } from './types'
import { prepareUpdreamGeneration } from './updreamArguments'
import { UPDREAM_VENDOR } from './updreamContract'
import { UPDREAM_BASE_URL } from './updreamInstaller'
import { assertUpdreamIdentity, type UpdreamIdentity } from './updreamProcess'

type Prepared = ReturnType<typeof prepareUpdreamGeneration>
type BillingInput = {
  model_name: string
  service_type: 'IMAGE' | 'VIDEO' | 'AUDIO'
  quality: string
  quantity: number
  num_ref_images: number
  has_sound: number
  has_ref_video: number
  ref_video_seconds: number
  mode?: string
  generate_type?: string
  special_has_audio?: boolean
  free_ref_video?: boolean
}

// The catalog and the published billing table use different identifiers.
const billingNames = new Map([
  ['sed2', 'doubao-seedance-2-0'], ['sed2-fast', 'doubao-seedance-2-0-fast'],
  ['sed2-mini', 'doubao-seedance-2-0-mini'], ['sed2-5', 'doubao-seedance-2-5'],
  ['sed2-5-flash', 'doubao-seedance-2-5-flash'], ['b-pro', 'banana-pro'],
  ['b-2', 'banana-2'], ['b-2-lite', 'banana-2-lite'], ['b-2.1', 'banana-2.1'],
  ['wan-3.0-enhanced', 'wan-3.0-prime'],
])

function selection(request: TaskRequest) {
  const key = firstString(request.extras?.modelKey, request.extras?.modelAlias)
  const state = readCatalog()
  const marker = state.apiKeysByVendor[UPDREAM_VENDOR]
  if (!key || !marker?.enabled || !state.vendors.some(v => v.key === UPDREAM_VENDOR && v.enabled && v.baseUrlHint === 'local://updream')) return null
  const selected = selectExecutableModel(state.models, UPDREAM_VENDOR, key, billingKindForTaskKind(request.kind))
  if (!selected || selected.customCall?.script?.trim() || !isJsonRecord(selected.meta)) return null
  const op = selectTaskMapping(state.mappings, UPDREAM_VENDOR, request.kind, key)?.create
  if (op?.process?.parser !== 'updream-cli' || op.process.args[0] !== 'create' || op.paramMap) return null
  const { updreamScope: scope, updreamAvailable } = selected.meta
  if (typeof scope !== 'string' || !scope || updreamAvailable !== true || decryptApiKeyRecord(marker) !== 'updream-session:' + scope) return null
  return { selected, identity: assertUpdreamIdentity(scope) }
}

async function referenceDuration(urls: string[]): Promise<number | null> {
  let seconds = 0
  for (const url of urls) {
    const file = absolutePathFromLocalAssetUrlAnyProject(url)
    if (!file) return null
    const media = await probeMediaMetadata(file)
    if (media.kind !== 'video' || !media.durationSeconds || !Number.isFinite(media.durationSeconds)) return null
    seconds += media.durationSeconds
  }
  return Math.trunc(seconds)
}

/** Only billing fields may leave the device on hover. Never pass through user extras or media URLs. */
async function billingInput({ model, params, refs }: Prepared, prompt: string): Promise<BillingInput | null> {
  const input: BillingInput = {
    model_name: model.key, service_type: 'AUDIO', quality: '720p', quantity: 1,
    num_ref_images: 0, has_sound: 0, has_ref_video: 0, ref_video_seconds: 0,
  }
  if (model.type === 'image') {
    if (params.output_format === 'gif') return null
    const quality = [params.image_resolution, params.image_quality].filter(Boolean).join('/')
    return { ...input, service_type: 'IMAGE', quality: quality || '720p', num_ref_images: refs.image.length,
      quantity: Number(params.num_images ?? 1) }
  }
  if (model.type === 'music') return input
  if (model.type === 'audio') {
    if (model.key === 'seed-audio-1.0') return { ...input, quantity: model.maxDuration ?? 120 }
    if (model.key === 'sd-audio-1.5') return { ...input, quality: 'generate', quantity: model.maxDuration ?? 360 }
    if (!model.key.startsWith('speech-2.8-')) return null
    return { ...input, quantity: prompt.length }
  }
  if (model.type !== 'video') return null
  const name = billingNames.get(model.key) ?? model.key
  const timedReference = /^(doubao-seedance-2-5(-flash)?|kling-v4(-flash)?|wan-3\.0(-prime)?|happywan|wonder-ultra|hailuo-h3|minimax-h3)$/.test(name)
  const videos = name.startsWith('kling-v4') ? refs.video : [...new Set(refs.video)]
  const sourceLength = params.generate_type === 'video_edit' && ['gemini-omni-1.1-flash', 'wan-3.0', 'wan-3.0-prime'].includes(name)
  const seconds = timedReference || sourceLength ? await referenceDuration(videos) : 0
  if (seconds === null) return null
  let quantity = Number(params.duration)
  if (sourceLength) quantity = name === 'gemini-omni-1.1-flash' ? Math.max(1, seconds) : seconds
  else if (quantity === -1) {
    // Match the official editor's upper bounds only for known automatic-duration models.
    if (name === 'happywan') quantity = 45
    else if (['doubao-seedance-2-5', 'doubao-seedance-2-5-flash', 'wonder-ultra'].includes(name)) quantity = 30
    else return null
  }
  const mode = firstString(params.mode)
  const generateType = firstString(params.generate_type)
  const quality = firstString(params.resolution, params.quality) || (mode === 'pro' ? '1080p' : mode === '4k' ? '4k' : '720p')
  return {
    ...input, service_type: 'VIDEO', quality, quantity,
    has_sound: Number(params.audio === true || params.sound === true),
    special_has_audio: name !== 'kling-v4-5' && Boolean(params.sound ?? params.audio ?? true),
    has_ref_video: Number(videos.length > 0 && (!timedReference || name === 'kling-v4')),
    free_ref_video: videos.length > 0, ref_video_seconds: timedReference ? seconds : 0,
    ...(mode && { mode }), ...(generateType && { generate_type: generateType }),
  }
}

function amount(value: unknown): number | null {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(\.\d+)?$/.test(value))) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

async function readJson(endpoint: string, identity?: UpdreamIdentity): Promise<JsonRecord | null> {
  const headers: Record<string, string> = {}
  if (identity) {
    headers.Authorization = 'Bearer ' + identity.apiKey
    if (identity.teamId) headers['X-Workspace'] = 'team:' + identity.teamId
  }
  const result = await hardenedFetchText(UPDREAM_BASE_URL + '/' + endpoint, {
    headers, allowRedirect: false, maxBytes: 1024 * 1024, timeoutMs: 6500, allowContentTypes: ['application/json'],
  })
  if (result.truncated || result.status !== 200) return null
  const body: unknown = JSON.parse(result.text)
  return isJsonRecord(body) ? body : null
}

// Only the public table is shared between users. Account quotes can change with each submission.
let published: { until: number; rows: Promise<JsonRecord[]> } | undefined
function publishedPolicies() {
  if (published && published.until > Date.now()) return published.rows
  const rows = readJson('credit/billing/policies').then(body => Array.isArray(body?.data) ? body.data.filter(isJsonRecord) : [])
  published = { until: Date.now() + 5 * 60_000, rows }
  void rows.then(list => {
    if (!list.length && published?.rows === rows) published = undefined
  }, () => { if (published?.rows === rows) published = undefined })
  return rows
}

export function updreamListPrice(input: BillingInput, policies: JsonRecord[]): number | null {
  let name = billingNames.get(input.model_name) ?? input.model_name
  if (name === 'happywan' && input.mode === 'prime') name = 'happywan-prime'
  const matches = policies.filter(row => row.service_type === input.service_type &&
    firstString(row.model_name) === name && firstString(row.quality).toLowerCase() === input.quality.toLowerCase())
  const hasSound = matches.some(row => row.has_sound === true) && !!input.has_sound
  const rows = matches.filter(row => row.has_sound === hasSound && row.has_ref_video === !!input.has_ref_video)
  if (rows.length !== 1) return null
  const base = amount(rows[0].input_credit_weight)
  const image = amount(rows[0].ref_image_credit_weight)
  const video = amount(rows[0].ref_video_credit_weight)
  if (base === null || image === null || video === null) return null
  let units = input.quantity
  if (name.startsWith('speech-2.8-')) units = Math.ceil(units / 100)
  if (name === 'gemini-omni-flash' || name.startsWith('midjourney')) units = 1
  const total = base * units + image * input.num_ref_images + video * input.ref_video_seconds
  return total > 0 && Number.isFinite(total) ? Math.ceil(total) : null
}

export async function updreamPricePreview(request: TaskRequest, variants: number): Promise<GenerationCost | null> {
  if (!Number.isInteger(variants) || variants < 1 || variants > 8) return null
  const target = selection(request)
  if (!target) return null
  const { selected, identity } = target
  const prepared = prepareUpdreamGeneration(selected.modelKey, selected.meta, request.prompt, taskTemplateParams(request))
  if (prepared.model.kind !== selected.kind) return null
  if ((request.kind === 'image_edit' || request.kind === 'image_to_video') && !prepared.refs.image.length) return null
  const input = await billingInput(prepared, request.prompt)
  if (!input || !Number.isSafeInteger(input.quantity) || input.quantity <= 0) return null
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(input)) {
    if (!/^[a-zA-Z0-9._:/-]{1,128}$/.test(String(value))) return null
    query.set(key, String(value))
  }
  assertUpdreamIdentity(identity.scope)
  const [quote, account] = await Promise.all([
    readJson('credit/estimate?' + query, identity).catch(() => null),
    readJson('user/account', identity).catch(() => null),
  ])
  const price = amount(quote?.estimated_credits)
  const limitedOffer = price === 0 || quote?.is_free_h3 === true || quote?.is_special_free === true || quote?.is_magi2_campaign_free === true
  const listPriceOnly = price === null || (limitedOffer && variants > 1)
  const unit = listPriceOnly ? updreamListPrice(input, await publishedPolicies()) : price
  if (unit === null || !Number.isFinite(unit * variants)) return null
  const upperBound = Number(prepared.params.duration) === -1 || ['seed-audio-1.0', 'sd-audio-1.5'].includes(prepared.model.key)
    || input.generate_type === 'video_edit' && ['wan-3.0', 'wan-3.0-enhanced'].includes(prepared.model.key)
  const balance = !listPriceOnly && isJsonRecord(account?.data) ? amount(account.data.balance_credits) : null
  if (selection(request)?.identity.scope !== identity.scope) return null
  const total = unit * variants
  return { state: 'price', unit: 'points', variants, amount: total,
    ...(upperBound && { upperBound: true }), ...(listPriceOnly && { listPriceOnly: true }), ...(total === 0 && { free: true }),
    ...(balance !== null && balance < total && { insufficient: true }) }
}
