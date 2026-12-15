import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import type { CharacterGroup } from './characterLooks'
import { continuityLabel } from './characterContinuity'
import { dramaReferenceInputs, type DramaReferenceOverrides } from './generationReferences'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'

type ScopeRow = { asset: DramaAsset; title: string; scenes: string[]; states: string[]; sources: string[]; checkPortrait: boolean }
export type ScopeGroup = { key: string; title: string; character: boolean; rows: ScopeRow[] }

export function groupProjectGenerationScope(doc: LibraryDocument, characters: CharacterGroup[], ids: Iterable<string>,
  references: DramaReferenceOverrides, outfits: DramaReferenceOverrides): ScopeGroup[] {
  const included = new Set(ids)
  function row(asset: DramaAsset, character?: CharacterGroup, scenes?: string[]): ScopeRow {
    const record = doc.generation[asset.id]
    const replay = record?.status === 'running' && !!record.runId
    const inputs = dramaReferenceInputs(asset, doc.generation, references, outfits)
    const hasPortrait = inputs.some(input => input.role !== 'outfit' &&
      (input.pinned || character?.looks.some(look => look.asset.id === input.sourceId)))
    const title = character ? asset.variant || asset.name : asset.name
    return { asset, title, scenes: scenes?.length ? scenes : [...new Set(asset.usages.map(use => use.sceneId).filter(Boolean))],
      states: [...new Set([...asset.states.map(state => state.label), ...(character ? asset.usages.map(use => use.state) : [])].map(continuityLabel).filter(Boolean))],
      sources: replay ? ['续接原任务，沿用原参考图'] : inputs.map(input => (input.role === 'outfit' ? '服装：' : '参考：') + input.sourceName),
      checkPortrait: !!character && character.looks.length > 1 && !replay && !hasPortrait }
  }
  const groups: ScopeGroup[] = []
  for (const character of characters) {
    const looks = character.looks.filter(look => included.has(look.asset.id))
    if (looks.length) groups.push({ key: character.key, title: character.name, character: true,
      rows: looks.map(look => row(look.asset, character, look.episodes.flatMap(ep => ep.scenes.map(scene => scene.id)))) })
  }
  for (const category of ['scene', 'prop'] as const) {
    const rows = doc.library.assets.filter(asset => included.has(asset.id) && isProductionAsset(asset) && asset.category === category).map(asset => row(asset))
    if (rows.length) groups.push({ key: category, title: category === 'scene' ? '场景' : '道具', character: false, rows })
  }
  return groups
}
