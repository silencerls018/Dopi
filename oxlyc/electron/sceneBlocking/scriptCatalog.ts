import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { selectAnalysisSource } from '../dramaAssets/analysisSource'
import { readDramaDocument } from '../dramaAssets/libraryStore'
import type { DramaLibrary } from '../shared/drama/model'
import { splitBreakdownUnits } from '../shared/drama/originalBreakdownUnits'
import { chatScriptFolder, listChatScripts, readChatScript } from './chatScripts'
import { blockingIdentityContext, type BlockingRole } from './draftCast'

type SourceSelection = { sourceCanvasId?: string; sourceNodeId?: string; sourceKey?: string }
type LibrarySource = {
  importedScript?: string
  library?: DramaLibrary
  sceneCanvases?: Record<string, string>
  skillSource?: { script?: string; raw?: { scene_index?: { sc?: string; source_heading?: string }[] } }
}
export type BlockingScriptScene = {
  sceneId: string
  heading: string
  episode: string
  locationAsset?: string
  text: string
  sourceRevision: string
}
export function blockingSceneContentKey(scene: BlockingScriptScene) {
  const normalize = (s: string) => s.replace(/\r\n?/gu, '\n').replace(/[ \t]+$/gmu, '').trim()
  return JSON.stringify([normalize(scene.heading), normalize(scene.episode), normalize(scene.text)])
}
const fingerprint = (value: string) => createHash('sha256').update(value).digest('hex')
const numberKey = (value: string) => value.replace(/(^|-)0+(?=\d)/g, '$1')

function buildCatalog(root: string, projectId: string, selection: SourceSelection) {
  const doc = readDramaDocument(root, projectId, { readOnly: true }).document as LibrarySource | null
  const explicit = selection.sourceCanvasId || selection.sourceNodeId
  const imported = doc?.skillSource?.script?.trim() || doc?.importedScript?.trim()
  const loadSource = () => {
    const registered = (key: string) => {
      const { title, script } = readChatScript(root, projectId, key)
      return { title, script, ref: { sourceKey: key } }
    }
    if (selection.sourceKey) {
      if (explicit) throw new Error('请只选择一个剧本来源。')
      return registered(selection.sourceKey)
    }
    if (!explicit && imported)
      return { title: doc?.library?.title || '已导入剧本', script: imported, ref: undefined }
    try {
      return selectAnalysisSource(root, projectId, selection)
    } catch (error) {
      if (explicit || !(error instanceof Error) || !error.message.includes('剧本正文为空')) throw error
      const sources = listChatScripts(root, projectId)
      if (!sources.length) throw error
      return sources.length === 1 ? registered(sources[0].sourceKey) : { sources }
    }
  }
  const source = loadSource()
  if ('sources' in source) return { status: 'source_required' as const, sources: source.sources }
  const library = doc?.library
  const units = splitBreakdownUnits(source.script)
  const importedSource = source.script.trim() === imported
  const scenes: BlockingScriptScene[] = []
  const used = new Set<string>()
  for (const unit of units) {
    const heading = unit.label
    const number = /^(?:SC(?:ENE)?\.?\s*[-#]?\s*|第\s*|场(?:次|景)\s*[：:]?\s*)?(\d+(?:[-－—]\d+)?[a-z]?)/iu
      .exec(heading)?.[1]
      ?.replace(/[－—]/g, '-')
    const ep = /(?:第\s*|EP(?:ISODE)?\.?\s*)(\d+)/iu.exec(unit.episode)?.[1]
    const scoped = number && ep && !number.includes('-') ? ep + '-' + number : number
    const exact = library?.scenes.filter(
      (s) =>
        s.name === heading &&
        (!ep || !s.id.includes('-') || s.id.split('-')[0].replace(/^0+/, '') === ep.replace(/^0+/, '')),
    )
    const matches = scoped ? library?.scenes.filter((s) => numberKey(s.id) === numberKey(scoped)) : []
    const sourceIds = importedSource
      ? doc?.skillSource?.raw?.scene_index?.filter(
          (s) => s.source_heading === heading && typeof s.sc === 'string' && s.sc,
        )
      : undefined
    // Never collapse repeated scene numbers across episodes or ambiguous source headings.
    const sceneId =
      (sourceIds?.length === 1 && sourceIds[0].sc) ||
      (exact?.length === 1 && exact[0].id) ||
      (matches?.length === 1 && matches[0].id) ||
      (unit.episode && !ep && number && !number.includes('-') ? unit.episode + '-' + number : scoped) ||
      [unit.episode, heading].filter(Boolean).join(' · ')
    if (used.has(sceneId))
      throw new Error('剧本场号重复，无法区分「' + sceneId + '」，请为重号场次注明集号或区分场号。')
    used.add(sceneId)
    const locations = new Set((library?.assets || []).filter(asset => !asset.archived && asset.category === 'scene' &&
      asset.usages?.some(usage => usage.sceneId === sceneId)).map(asset => asset.subject || asset.name).filter(Boolean))
    scenes.push({
      sceneId,
      heading,
      ...(locations.size === 1 && { locationAsset: [...locations][0] }),
      episode: unit.episode,
      text: unit.text,
      sourceRevision: fingerprint(
        JSON.stringify([
          source.ref ?? (importedSource ? 'imported-script' : 'project-script'),
          sceneId,
          unit.text,
        ]),
      ),
    })
  }
  return {
    status: 'ready' as const,
    scenes,
    identityContext: blockingIdentityContext(source.script),
    library,
    links: doc?.sceneCanvases,
    source: source.title,
    ref: source.ref,
  }
}

// A video batch can check many shots in the same project. Share one parsed script
// until the project or asset document changes (including atomic replacement).
const cache = new Map<string, { stamp: string; catalog: ReturnType<typeof buildCatalog> }>()
export function blockingScriptCatalog(root: string, projectId: string, selection: SourceSelection) {
  const key = JSON.stringify([
    root,
    projectId,
    selection.sourceCanvasId,
    selection.sourceNodeId,
    selection.sourceKey,
  ])
  const chatDir = path.join(root, chatScriptFolder)
  const files = [
    path.join(root, '.oxlyc', 'project.json'),
    path.join(root, '.oxlyc', 'drama-assets.json'),
    path.join(root, '.oxlyc', 'drama-assets.backup.json'),
    chatDir,
  ]
  if (selection.sourceKey && /^[a-f0-9]{64}$/.test(selection.sourceKey))
    files.push(path.join(chatDir, selection.sourceKey + '.json'))
  const stamp = files
    .map((name) => {
      const stat = fs.statSync(name, { bigint: true, throwIfNoEntry: false })
      return stat ? [stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join(':') : '-'
    })
    .join('|')
  const cached = cache.get(key)
  if (cached?.stamp === stamp) return cached.catalog
  const catalog = buildCatalog(root, projectId, selection)
  if (cache.size >= 8 && !cached) cache.delete(cache.keys().next().value!)
  cache.set(key, { stamp, catalog })
  return catalog
}

export function lookupBlockingSourceRevision(
  root: string,
  projectId: string,
  sceneId: string,
  source: SourceSelection & { revision: string },
): string | null {
  try {
    const catalog = blockingScriptCatalog(root, projectId, source)
    return catalog.status === 'ready'
      ? (catalog.scenes.find((s) => s.sceneId === sceneId)?.sourceRevision ?? null)
      : null
  } catch {
    return null
  }
}

export function blockingSceneCast(library: DramaLibrary | undefined, sceneId: string) {
  const cast = new Map<string, BlockingRole>()
  for (const asset of library?.assets ?? []) {
    if (asset.archived || asset.category !== 'character') continue
    for (const use of asset.usages.filter((u) => u.sceneId === sceneId)) {
      const name = asset.subject || use.roleName || asset.name
      const id = asset.subjectId || use.roleKey || asset.subject || asset.id
      const aliases = new Set([...(cast.get(id)?.aliases || []), use.roleName].filter(value => value && value !== name))
      const coach = cast.get(id)?.coach || /教练|\bcoach\b/iu.test([asset.canonicalName, asset.variant, use.roleName].join(' '))
      cast.set(id, { id, name, ...(aliases.size && { aliases: [...aliases] }), ...(coach && { coach: true }) })
    }
  }
  return [...cast.values()]
}
