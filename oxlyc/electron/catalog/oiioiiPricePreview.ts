import type { TaskRequest } from '../runtime'
import { firstString, isJsonRecord } from '../jsonUtils'
import { readCatalog } from './catalogStore'
import { toUrlList } from './dreaminaInputFiles'
import { OIIOII_VENDOR } from './oiioiiContract'
import { oiioiiGenerationArgs } from './oiioiiJobs'
import { assertOiioiiIdentity, runOiioiiCli } from './oiioiiProcess'
import { oiioiiAllowed, oiioiiModelKey, parseOiioiiModel } from './oiioiiSchema'
import { decryptApiKeyRecord } from './secrets'
import { taskTemplateParams } from './taskParams'
import { billingKindForTaskKind, selectExecutableModel, selectTaskMapping } from './types'

type PricePreview = { amount: number; unit: 'points'; insufficient?: boolean }

function selection(request: TaskRequest) {
  const key = firstString(request.extras?.modelKey, request.extras?.modelAlias)
  if (!key) return null
  const state = readCatalog()
  const marker = state.apiKeysByVendor[OIIOII_VENDOR]
  if (!marker?.enabled || !state.vendors.some(v => v.key === OIIOII_VENDOR && v.enabled)) return null
  const selected = selectExecutableModel(state.models, OIIOII_VENDOR, key, billingKindForTaskKind(request.kind))
  if (!selected || selected.customCall?.script?.trim() || !isJsonRecord(selected.meta)) return null
  const mapping = selectTaskMapping(state.mappings, OIIOII_VENDOR, request.kind, key)
  const op = mapping?.create
  if (op?.process?.parser !== 'oiioii-cli' || op.process.args[0] !== 'create' || op.paramMap) return null
  const { oiioiiScope: scope, oiioiiAvailable, oiioiiModel } = selected.meta
  const model = parseOiioiiModel(oiioiiModel)
  if (!model || oiioiiAvailable !== true || selected.kind !== model.domain || oiioiiModelKey(model) !== key) return null
  if (typeof scope !== 'string' || !scope || decryptApiKeyRecord(marker) !== 'oiioii-session:' + scope) return null
  return { model, identity: assertOiioiiIdentity(scope) }
}

/** CLI points quote accounts for the user's tier and promotions. The catalog's points_cost is only a base price. */
export async function oiioiiPricePreview(request: TaskRequest, variants = 1): Promise<PricePreview | null> {
  try {
    if (!Number.isSafeInteger(variants) || variants < 1) return null
    const target = selection(request)
    if (!target) return null
    const { model, identity } = target
    const params = taskTemplateParams(request)
    // Reference video duration is billed too. A URL alone cannot establish that duration.
    if (toUrlList([params.oiioii_videos, params.reference_video_urls, params.source_video_url]).length) return null
    const image = toUrlList(params.oiioii_images)
    if ((request.kind === 'image_edit' || request.kind === 'image_to_video') && !image.length) return null
    // Validate the same input contract as submission, without touching or sending any media.
    oiioiiGenerationArgs(model, request.prompt, params, { image, audio: toUrlList(params.oiioii_audios), video: [] })
    const args = ['points', 'quote', '--model-id', String(model.id)]
    const duration = model.domain === 'video' ? Number(params.duration) : undefined
    if (duration !== undefined) {
      if (!['number', 'string'].includes(typeof params.duration) || !Number.isFinite(duration) || duration <= 0) return null
      args.push('--duration', String(duration))
    }
    if (model.domain !== 'audio') {
      const resolution = params.resolution
      if (resolution) {
        if (typeof resolution !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,49}$/.test(resolution)) return null
        args.push('--resolution', resolution)
      } else if (model.sizes?.length) return null
    }
    // Only these flags affect generation on the current adapter. No prompt, workspace, paths or reference URLs.
    const quote = await runOiioiiCli(args, identity, 12_000)
    if (selection(request)?.identity.scope !== identity.scope) return null
    const { estimated_points: amount, available_points: balance, sufficient } = quote
    if (quote.estimate !== true || quote.model_id !== model.id || !isJsonRecord(quote.model) ||
        quote.model.model_id !== model.id || quote.model.key !== model.key || !oiioiiAllowed(model, quote)) return null
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 ||
        typeof balance !== 'number' || !Number.isFinite(balance) || sufficient !== (balance >= amount)) return null
    // OiiOii returns a unit price for per-second audio without a duration and assumes 10s for unspecified video.
    if (duration === undefined ? quote.billing_unit !== 'request' :
        quote.billing_unit !== 'second' || quote.billed_duration !== duration) return null
    // Keep the displayed unit price separate from the balance needed for the whole batch.
    if (!Number.isFinite(amount * variants)) return null
    return balance >= amount * variants ? { amount, unit: 'points' } : { amount, unit: 'points', insufficient: true }
  } catch {
    // A missing CLI, expired login or offline estimate must not start a task or expose command errors.
    return null
  }
}
