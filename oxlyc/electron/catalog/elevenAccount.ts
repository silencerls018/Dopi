import { record } from './elevenLabsSchema'
import type { CatalogState } from './types'

export function activeElevenCli(state: CatalogState) {
  if (!state.elevenConnection || state.elevenConnection.mode === 'api') return undefined
  if (state.elevenConnection.mode !== 'cli') return 'disconnected' as const
  return state.elevenConnection.account?.fingerprint ? 'connected' as const : 'disconnected' as const
}

/** Account-specific discovery data. Never edit user projects or their saved voice choices. */
export function clearElevenVoiceCache(state: CatalogState) {
  for (const model of state.models) {
    if (model.vendorKey !== 'elevenlabs') continue
    const spec = record(record(model.meta).elevenLabs)
    delete spec.voices
    delete spec.deletedVoiceIds
  }
  for (const mapping of state.mappings) {
    if (mapping.vendorKey !== 'elevenlabs' || mapping.create?.audioResponse !== 'elevenlabs') continue
    delete record(mapping.create.defaultParams).voice_id
  }
}
