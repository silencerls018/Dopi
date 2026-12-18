import fs from 'node:fs'
import path from 'node:path'
import { projectDirById } from '../projects/repository'

export type AudioClassifications = Record<string, 'music' | 'voice' | 'sound' | null>
// Use the same project identity as audio import and trimming, including projects
// recovered by their manifest after the workspace registry lost their location.
let resolveProject = (id: string): string | null => projectDirById(id)
export function setAudioClassificationResolverForTests(resolver: typeof resolveProject): void { resolveProject = resolver }
function filePath(projectId: string): string {
  const root = projectId && resolveProject(projectId)
  if (!root) throw new Error('Project directory not found')
  return path.join(root, '.oxlyc', 'audio-classifications.json')
}
function normalize(input: unknown): AudioClassifications {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid audio classifications')
  return Object.fromEntries(Object.entries(input).filter(([key, value]) => key && key.length < 8192 &&
    (value === null || value === 'music' || value === 'voice' || value === 'sound')))
}
export function getAudioClassifications({ projectId }: { projectId: string }): AudioClassifications {
  const file = filePath(projectId)
  if (!fs.existsSync(file)) return {}
  // Do not silently overwrite a damaged metadata file on the next edit.
  return normalize(JSON.parse(fs.readFileSync(file, 'utf8')))
}
export function patchAudioClassifications({ projectId, updates, onlyMissing = false }: {
  projectId: string; updates: AudioClassifications; onlyMissing?: boolean
}): AudioClassifications {
  const state = getAudioClassifications({ projectId })
  const previous = JSON.stringify(state)
  for (const [key, tag] of Object.entries(normalize(updates))) {
    if (!onlyMissing || !Object.hasOwn(state, key)) state[key] = tag
  }
  if (JSON.stringify(state) === previous) return state
  const file = filePath(projectId), temporary = `${file}.tmp`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(temporary, JSON.stringify(state, null, 2), 'utf8')
  fs.renameSync(temporary, file)
  return state
}
