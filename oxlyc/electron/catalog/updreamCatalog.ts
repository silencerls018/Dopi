import type { HttpOperation, Model, Vendor } from './types'
import { isJsonRecord } from '../jsonUtils'

type CanvasTextModel = Model & { kind: 'text' }

// Updream text is a paid, asynchronous canvas task. It cannot serve as a
// general-purpose chat endpoint for bots, onboarding or the default text API.
export function updreamCanvasTextModels(vendor?: Pick<Vendor, 'key' | 'baseUrlHint' | 'meta'>): CanvasTextModel[] {
  if (vendor?.key !== 'updream' || vendor.baseUrlHint !== 'local://updream' || !isJsonRecord(vendor.meta)) return []
  const models = vendor.meta.updreamTextModels
  if (!Array.isArray(models)) return []
  return models.filter((row): row is CanvasTextModel => isJsonRecord(row) && row.kind === 'text' && row.vendorKey === 'updream'
    && typeof row.modelKey === 'string' && row.modelKey.startsWith('updream-text-') && isJsonRecord(row.meta)
    && row.meta.updreamAvailable === true && isJsonRecord(row.meta.updreamModel) && row.meta.updreamModel.type === 'text')
}

export const UPDREAM_VENDOR_SEED = {
  key: 'updream', name: 'Updream', baseUrl: 'local://updream', baseUrlHint: 'local://updream', authType: 'bearer' as const, enabled: true,
}

function operation(action: 'create' | 'query'): HttpOperation {
  return {
    method: 'PROCESS',
    path: 'updream:generate',
    process: { bin: 'updream', parser: 'updream-cli', args: [action] },
    response_mapping: {
      task_id: 'submit_id', status: 'gen_status', error_message: 'fail_reason',
      image_url: 'urls', video_url: 'urls', audio_url: 'urls',
    },
    provider_meta_mapping: { task_id: 'submit_id' },
  }
}

const tasks = ['text_to_image', 'image_edit', 'text_to_video', 'image_to_video', 'text_to_audio', 'chat'] as const
export const UPDREAM_MAPPINGS = tasks.map(taskKind => ({
  id: `seed-updream-${taskKind}`, name: `Updream · ${taskKind}`, taskKind,
  create: operation('create'), query: operation('query'),
  statusMapping: { succeeded: ['succeeded'], failed: ['failed'], running: ['running'], queued: ['queued'] },
}))
