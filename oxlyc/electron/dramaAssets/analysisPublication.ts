import { ensureCharacterBases } from '../shared/drama/characterBases'
import { updateVisualAnalysis } from '../shared/drama/visualAnalysis'
import { assetNeedsWriting, importDramaMasterTable, type DramaAsset, type DramaLibrary } from '../shared/drama/model'
import { splitBreakdownUnits, type BreakdownUnit } from '../shared/drama/originalBreakdownUnits'
import { linkKnownCanvases } from '../shared/drama/sceneCanvasLinks'
import { readPublicationMode, type AnalysisPublicationMode, type AnalysisPublicationReceipt } from '../shared/drama/publicationMode'
import { priorReplacement, replacementDocument } from './analysisReplacement'
import { reconcileAnalysisIdentities } from './analysisIdentity'
import { notifyAnalysisCardsPublished } from './analysisEvents'
import { readBoundAnalysisSource } from './analysisSource'
import { digest, requireAnalysis, withAnalysisLock, type AnalysisTask } from './analysisStore'
import { readDramaDocument, writeDramaDocument } from './libraryStore'

export function verifyTaskScript(root: string, task: AnalysisTask) {
  const { script, canvases } = readBoundAnalysisSource(root, task.projectId, task.sourceRef, task.units)
  const signature = (unit: BreakdownUnit) => JSON.stringify([unit.episode, unit.label, unit.text.trim()])
  const expected = task.units.map(signature)
  const keys = new Set(expected)
  // Keep both previous boundary rules for tasks started before screenplay and location heading support.
  for (const recognizeLocationHeadings of [true, 'legacy', false] as const) {
    const sourceUnits = splitBreakdownUnits(script, recognizeLocationHeadings)
    const selected = task.isWhole ? sourceUnits : sourceUnits.filter(u => keys.has(signature(u)))
    if (digest(selected.map(signature)) === digest(expected)) return { sourceUnits, selected, script, canvases }
  }
  throw new Error('所选范围的剧本已经修改。请按最新正文重新发起分析，旧结果仍可查看和导出。')
}

function appendUnique<T>(before: T[] = [], next: T[] = []) {
  const values = new Map(before.map(item => [JSON.stringify(item), item]))
  for (const item of next) values.set(JSON.stringify(item), item)
  return [...values.values()]
}

function attachUsages(old: DramaAsset, asset: DramaAsset) {
  // Keep the original card, including its approved prompt, dependencies and production decisions.
  const usages = appendUnique(old.usages, asset.usages)
  const sameLook = !old.identityReview && !asset.identityReview && old.subjectId === asset.subjectId &&
    old.dependencies.length === 1 && old.dependencies[0].sourceName === asset.dependencies[0]?.sourceName
  return { ...old, usages, states: appendUnique(old.states, asset.states),
    ...(!old.ageStage && asset.ageStage && { ageStage: asset.ageStage }),
    ...(!old.identityFeatures && asset.identityFeatures && { identityFeatures: asset.identityFeatures }),
    ...(sameLook && !old.outfitSuggestions && asset.outfitSuggestions && { outfitSuggestions: asset.outfitSuggestions }),
    ...(old.subjectId.startsWith('role:supplement:') && { subjectId: asset.subjectId }),
    scope: usages.length === old.usages.length ? old.scope : [...new Set(usages.map(u => u.sceneId))].join('、') }
}

/** This is an additive card operation, not replacement of a master table. */
export function appendAnalysisCards(incoming: DramaLibrary, previous?: DramaLibrary) {
  if (previous) incoming = reconcileAnalysisIdentities(incoming, previous)
  const scenes = new Map(previous?.scenes.map(s => [s.id, s]))
  for (const scene of incoming.scenes) {
    const old = scenes.get(scene.id)
    if (old && old.name !== scene.name) throw new Error('场号「' + scene.id + '」已有其他场景，请先核对剧本范围。')
    scenes.set(scene.id, old ? { ...old, fragments: appendUnique(old.fragments, scene.fragments) } : scene)
  }
  const cast = new Map(previous?.cast?.map(role => [role.key, role]))
  for (const role of incoming.cast ?? []) {
    const old = cast.get(role.key)
    if (!old) cast.set(role.key, role)
    else if (old.name === role.name) cast.set(role.key, { ...role, ...old })
  }
  const cards = new Map(previous?.assets.map(a => [a.id, a]))
  const existing = new Set(cards.keys())
  for (const asset of incoming.assets) {
    const old = cards.get(asset.id)
    if (old) cards.set(asset.id, attachUsages(old, asset))
    else {
      // The explicit "one card per asset" action includes undecided props. Existing choices are never reset.
      const prop = asset.propProduction
      cards.set(asset.id, prop?.status === 'review' && !prop.decision
        ? { ...asset, propProduction: { ...prop, decision: 'independent' } } : asset)
    }
  }
  const visualProfile = updateVisualAnalysis(previous?.visualProfile, incoming.visualProfile, 'segment')
  const library = ensureCharacterBases({
    ...(previous ?? incoming), cast: [...cast.values()], scenes: [...scenes.values()], assets: [...cards.values()],
    ...(visualProfile && { visualProfile }),
    todos: appendUnique(previous?.todos, incoming.todos),
    characterRelations: appendUnique(previous?.characterRelations, incoming.characterRelations),
  }, previous, true)
  // Derive base links only for new cards. A publication must never re-plan existing looks.
  library.assets = library.assets.map(card => existing.has(card.id) ? cards.get(card.id)! : card)
  const review = new Set(incoming.assets.filter(a => cards.get(a.id)?.identityReview).map(a => a.id))
  return { library, added: cards.size - existing.size, reviewCount: review.size }
}

export function publishAnalysisCards(root: string, projectId: string, id: unknown, revision: unknown, assertActive?: () => void,
  requested: AnalysisPublicationMode = 'append', expectedLibraryRevision?: number): Promise<AnalysisPublicationReceipt & { task: AnalysisTask }> {
  return withAnalysisLock(root, async () => {
    assertActive?.()
    const mode = readPublicationMode(requested)
    const task = requireAnalysis(root, projectId, id)
    const current = readDramaDocument(root, projectId)
    const doc = current.document
    const applied = doc?.appliedAnalysisTasks ?? []
    const previous = doc?.library as DramaLibrary | undefined
    if (!Array.isArray(applied) || (doc && (doc.version !== 1 || !previous || previous.version !== 1 ||
        !Array.isArray(previous.assets) || !Array.isArray(previous.scenes) || !doc.layout || !doc.generation)))
      throw new Error('资产库文件格式无法识别，请从项目备份恢复。')
    if (task.revision !== revision) throw new Error('分析草稿已变化，请先读取最新状态。')
    const prior = priorReplacement(current, task, mode)
    const empty = { preservedCards: 0, preservedImages: 0, unmatchedCards: 0 }
    if (applied.includes(task.taskId) && (mode === 'append' || (prior && applied.length === 1))) {
      return { task, ...(prior ?? empty), mode, libraryRevision: current.revision, added: 0, reviewCount: 0,
        total: previous?.assets.filter(a => !a.archived).length ?? 0, alreadyPublished: true }
    }
    if (expectedLibraryRevision !== undefined && expectedLibraryRevision !== current.revision)
      throw new Error('资产库已更新，请重新核对最新的卡片和图片再入库。')
    if (mode !== 'append' && !task.isWhole) throw new Error('整剧替换需要全剧范围的拆解结果。分场分析可选择追加。')
    if (task.status === 'ready' && mode === 'append') throw new Error('完整工作稿请在全剧资产库预览并确认入库。')
    const complete = task.status === 'ready' ? !!task.html : task.status === 'analysis' && task.mode === 'analysis'
    if (!complete || !task.raw || !task.total ||
        task.completed !== task.total || task.failedFinal || task.failedUnit || task.error)
      throw new Error('请先完成全部剧本分段的拆解和校验。')
    const { script, canvases } = verifyTaskScript(root, task)
    const incoming = importDramaMasterTable(task.raw, undefined, task.status === 'analysis')
    if (!incoming.assets.length || !incoming.scenes.length) throw new Error('分析草稿中没有可入库的资产。')
    if (task.status === 'analysis' && !incoming.assets.some(assetNeedsWriting)) throw new Error('提示词已齐，请先校核工作稿并预览入库。')
    if (mode !== 'append') {
      const { library, added, reviewCount } = appendAnalysisCards(incoming)
      const next = replacementDocument(root, current, task, library, script, canvases, mode)
      assertActive?.()
      const saved = writeDramaDocument(root, projectId, current.revision, next)
      if (!saved.ok) throw new Error('资产库刚刚更新，请刷新后重试。')
      notifyAnalysisCardsPublished(projectId)
      return { task, mode, ...next.replacement.stats, added, reviewCount, libraryRevision: saved.revision,
        total: library.assets.filter(a => !a.archived).length, alreadyPublished: false }
    }
    const { library, added, reviewCount } = appendAnalysisCards(incoming, previous)
    const links = doc?.sceneCanvases as Record<string, string> | undefined
    // Keep the checked HTML source separate. A promptless list uses the editable library report.
    const saved = writeDramaDocument(root, projectId, current.revision, {
      version: 1, layout: {}, generation: {}, ...doc, library,
      ...(!doc?.skillSource && !doc?.importedScript && { importedScript: script }),
      appliedAnalysisTasks: [...applied, task.taskId],
      sceneCanvases: { ...linkKnownCanvases(library.scenes, canvases, links), ...links },
    })
    if (!saved.ok) throw new Error('资产库刚刚更新，请刷新后重试。')
    notifyAnalysisCardsPublished(projectId)
    return { task, mode, ...empty, added, reviewCount, libraryRevision: saved.revision,
      total: library.assets.filter(a => !a.archived).length, alreadyPublished: false }
  })
}
