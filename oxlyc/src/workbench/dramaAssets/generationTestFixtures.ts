import { vi } from 'vitest'
import type { DramaAsset } from './model'
import type { DramaGenerationRecord, DramaImageRef } from './generation'

export function asset(id: string, upstream: string | null = '', isLead = false): DramaAsset {
  return { id, name: id, canonicalName: id, category: 'character', prompt: '画 ' + id, subject: id, subjectId: id,
    sourceName: id, sourcePrompt: '', scope: '', usages: [], variant: '', states: [], archived: false, isLead,
    dependencies: upstream === '' ? [] : [{ sourceId: upstream, sourceName: upstream || 'outside.png', editPrompt: '保持面部特征' }] }
}

export const image = (id: string): DramaImageRef => ({ mediaKey: id, url: 'oxlyc-local://media/' + id, name: id, projectId: 'p' })

export function session(assets: DramaAsset[]) {
  const records: Record<string, DramaGenerationRecord> = {}
  return { projectId: 'p', assets, readRecords: () => records,
    onUpdate: async (id: string, value: DramaGenerationRecord) => { records[id] = value },
    bindImage: vi.fn(async (_projectId: string, url: string, name: string) => ({ ...image(name), url })) }
}
