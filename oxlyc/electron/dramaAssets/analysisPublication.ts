import { ensureCharacterBases } from '../shared/drama/characterBases'
import { assetNeedsWriting, importDramaMasterTable, type DramaAsset, type DramaLibrary } from '../shared/drama/model'
import { splitBreakdownUnits, type BreakdownUnit } from '../shared/drama/originalBreakdownUnits'
import { linkKnownCanvases } from '../shared/drama/sceneCanvasLinks'
import { matchingSceneAsset } from '../shared/drama/sceneSupplements'
import { notifyAnalysisCardsPublished } from './analysisEvents'
import { readBoundAnalysisSource } from './analysisSource'
import { digest, requireAnalysis, withAnalysisLock, type AnalysisTask } from './analysisStore'
import { readDramaDocument, writeDramaDocument } from './libraryStore'

export function verifyTaskScript(root: string, task: AnalysisTask) {
  const { script, canvases } = readBoundAnalysisSource(root, task.projectId, task.sourceRef, task.units)
  const signature = (unit: BreakdownUnit) => JSON.stringify([unit.episode, unit.label, unit.text.trim()])
  const expected = task.units.map(signature)
  const keys = new Set(expected)
  // A task saved before bare location headings were recognized can legitimately have one larger unit.
  for (const recognizeLocationHeadings of [true, false]) {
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
  if (old.archived || old.category !== asset.category || old.canonicalName !== asset.canonicalName ||
      (old.category === 'character' && old.subjectId !== asset.subjectId && !old.subjectId.startsWith('role:supplement:')))
    throw new Error('「' + asset.name + '」与已有资产身份冲突，请先在全剧资产库核对名称和归属。')
  // Keep the original card, including its approved prompt, dependencies and production decisions.
  const usages = appendUnique(old.usages, asset.usages)
  return { ...old, usages, states: appendUnique(old.states, asset.states),
    ...(old.subjectId.startsWith('role:supplement:') && { subjectId: asset.subjectId }),
    scope: usages.length === old.usages.length ? old.scope : [...new Set(usages.map(u => u.sceneId))].join('、') }
}

/** This is an additive card operation, not replacement of a master table. */
export function appendAnalysisCards(incoming: DramaLibrary, previous?: DramaLibrary) {
  const scenes = new Map(previous?.scenes.map(s => [s.id, s]))
  for (const scene of incoming.scenes) {
    const old = scenes.get(scene.id)
    if (old && old.name !== scene.name) throw new Error('场号「' + scene.id + '」已有其他场景，请先核对剧本范围。')
    scenes.set(scene.id, old ? { ...old, fragments: appendUnique(old.fragments, scene.fragments) } : scene)
  }
  const cast = new Map(previous?.cast?.map(role => [role.key, role]))
  for (const role of incoming.cast ?? []) {
    const old = cast.get(role.key)
    if (old && old.name !== role.name) throw new Error('角色编号「' + role.key + '」与已有角色冲突，请先核对。')
    if (!old) cast.set(role.key, role)
  }
  const cards = new Map(previous?.assets.map(a => [a.id, a]))
  const removed = new Set(previous?.assets.filter(a => a.userDeleted).map(a => a.category + ':' + a.canonicalName))
  const start = cards.size
  for (const asset of incoming.assets) {
    const old = cards.get(asset.id)
    // Additive analysis must respect a deliberate removal while still publishing unrelated new rows.
    if (old?.userDeleted || removed.has(asset.category + ':' + asset.canonicalName)) continue
    const match = previous && matchingSceneAsset(previous, { category: asset.category, name: asset.canonicalName })
    if (match && match.id !== asset.id)
      throw new Error('「' + asset.canonicalName + '」与现有名称或别名冲突，请在全剧资产库核对。')
    if (old) cards.set(asset.id, attachUsages(old, asset))
    else {
      // The explicit "one card per asset" action includes undecided props. Existing choices are never reset.
      const prop = asset.propProduction
      cards.set(asset.id, prop?.status === 'review' && !prop.decision
        ? { ...asset, propProduction: { ...prop, decision: 'independent' } } : asset)
    }
  }
  const library = ensureCharacterBases({
    ...(previous ?? incoming), cast: [...cast.values()], scenes: [...scenes.values()], assets: [...cards.values()],
    todos: appendUnique(previous?.todos, incoming.todos),
    characterRelations: appendUnique(previous?.characterRelations, incoming.characterRelations),
  }, previous, true)
  return { library, added: cards.size - start }
}

export function publishAnalysisCards(root: string, projectId: string, id: unknown, revision: unknown) {
  return withAnalysisLock(root, async () => {
    const task = requireAnalysis(root, projectId, id)
    const current = readDramaDocument(root, projectId)
    const doc = current.document
    const applied = doc?.appliedAnalysisTasks ?? []
    const previous = doc?.library as DramaLibrary | undefined
    if (!Array.isArray(applied) || (doc && (doc.version !== 1 || !previous || previous.version !== 1 ||
        !Array.isArray(previous.assets) || !Array.isArray(previous.scenes) || !doc.layout || !doc.generation)))
      throw new Error('资产库文件格式无法识别，请从项目备份恢复。')
    if (task.revision !== revision) throw new Error('分析草稿已变化，请先读取最新状态。')
    if (applied.includes(task.taskId))
      return { task, added: 0, total: previous?.assets.filter(a => !a.archived).length ?? 0, alreadyPublished: true }
    if (task.status === 'ready') throw new Error('完整工作稿请在全剧资产库预览并确认入库。')
    if (task.status !== 'analysis' || task.mode !== 'analysis' || !task.raw || !task.total ||
        task.completed !== task.total || task.failedFinal || task.failedUnit || task.error)
      throw new Error('请先完成全部剧本分段的拆解和校验。')
    const { script, canvases } = verifyTaskScript(root, task)
    const incoming = importDramaMasterTable(task.raw, undefined, true)
    if (!incoming.assets.length || !incoming.scenes.length) throw new Error('分析草稿中没有可入库的资产。')
    if (!incoming.assets.some(assetNeedsWriting)) throw new Error('提示词已齐，请先校核工作稿并预览入库。')
    const { library, added } = appendAnalysisCards(incoming, previous)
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
    return { task, added, total: library.assets.filter(a => !a.archived).length, alreadyPublished: false }
  })
}
