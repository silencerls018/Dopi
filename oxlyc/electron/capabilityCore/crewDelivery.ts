import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { nextShotIndex } from '../shared/canvasNodeDefaults'
import { arrangeCanvasDrafts, connectDraftAssets, createCanvasDraft, connectNodes, type CanvasSnapshot, type CanvasNode } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { validateSubmission, type Submission } from './crewDeliveryContract'
import { composeCrewPrompts, referenceLineV2, type AssetView } from './crewPromptComposer'
import { validateArtReferenceNames } from './crewReferenceNames'
import { readCrewHandoff, saveCrewHandoff } from './crewHandoff'
import { atomicJson, crewDeliveryRoot, deliveryDirectory, digest, readState, saveState, scopeKey, serializeCrew, validateScope, type CrewScope, type CrewState } from './crewDeliveryStore'
import { authoredPayloadHash, crewCompositionSources, directorCreativeHash, prepareAutomaticSubmission, rememberCrewDependencies } from './crewDeliveryDependencies'
import { CrewDeliveryDeferred } from './crewDeliveryResume'
import { crewVideoPromptDuration } from '../kanban/swsPromptLayout'

export const CREW_DELIVERY_MAX_ATTEMPTS = 3
export type CrewDeliveryOptions = { autoRevision?: boolean; expectedRevision?: number; expectedSourcesHash?: string; resumePending?: boolean; isResumeCurrent?: () => boolean }
class PublicationBlocked extends Error {}

const titleFor = (a: { name: string; variant: string; view: string }) => [a.name, a.variant, a.view].filter(Boolean).join('｜')
function imageUrl(node?: CanvasNode): string | undefined {
  const r = node?.result as { type?: string; url?: string } | undefined
  return r?.type === 'image' && typeof r.url === 'string' && r.url ? r.url : undefined
}
function protectedNode(node: CanvasNode): boolean {
  return Boolean(node.locked || node.result || (Array.isArray(node.history) && node.history.length) || (Array.isArray(node.runs) && node.runs.length)
    || (node.status && node.status !== 'idle') || node.contentJson
    || (typeof node.meta?.crewSourcePrompt === 'string' ? node.meta.crewSourcePrompt !== node.prompt : node.meta?.crewSourceHash !== digest(node.prompt ?? '')))
}

const numberedTitle = (sequence: number, title: string) => `第${String(sequence).padStart(2, '0')}段 · ${title}`
function managedUnitTitle(node: CanvasNode, priorTitle?: string): string | undefined {
  if (node.meta && Object.hasOwn(node.meta, 'crewManagedTitle')) {
    return typeof node.meta.crewManagedTitle === 'string' ? node.meta.crewManagedTitle : undefined
  }
  // Before the title baseline existed, recognize only the exact title we previously produced.
  const sequence = (node.meta?.crewContinuity as {sequence?: number} | undefined)?.sequence
  if (priorTitle && sequence && node.title === numberedTitle(sequence, priorTitle)) return node.title
  return undefined
}
const visibleSequence = (title: string) => Number(/^第(\d+)段(?:\s|[·｜]|$)/u.exec(title)?.[1])

/** Persisted receipts, deterministic assembly, recoverable canvas publication. */
export async function crewDelivery(
  operation: 'submit' | 'status' | 'retry', params: Record<string, unknown>, gateway: ProjectGateway,
  directory: (scope: CrewScope) => string = deliveryDirectory,
  options: CrewDeliveryOptions = {},
): Promise<unknown> {
  const scope = validateScope(params)
  return serializeCrew(scope.projectId, async () => {
    const dir = directory(scope)
    const state = readState(dir, scope)
    if (options.resumePending && options.isResumeCurrent && !options.isResumeCurrent()) return { ...state, savedPath: dir }
    if (operation === 'status') return params.view === 'handoff' || params.view === 'source' ? readCrewHandoff(state, dir, params) : { ...state, savedPath: dir }
    // The project may have progressed while a recovery scan waited for this lock.
    if (options.resumePending && (!['received', 'assembled', 'delivery_pending'].includes(state.status)
      || state.deliveryAttempt?.phase === 'blocked' || (state.deliveryAttempt?.attempts ?? 0) >= CREW_DELIVERY_MAX_ATTEMPTS)) return { ...state, savedPath: dir }
    rememberCrewDependencies(state)
    if (operation === 'submit') {
      let input = { role: params.role, revision: params.revision, payload: params.payload }
      if (options.autoRevision && params.payload && typeof params.payload === 'object') input = prepareAutomaticSubmission(state, input as Submission)
      const issues = validateSubmission(input)
      const candidate = input as Submission
      if (state.sources.director?.payload.coverageVersion === 1 && candidate.role !== 'art' && candidate.payload?.coverageVersion !== 1) {
        issues.push({ path: 'payload.coverageVersion', message: '本制作已绑定声画与空间对照，不能通过旧接口省略标记降级；原稿已保留' })
      }
      if (state.sources.director && candidate.role !== 'art' && state.sources.director.payload.continuityVersion !== candidate.payload?.continuityVersion) {
        issues.push({ path: 'payload.continuityVersion', message: '沿用本次制作已绑定的现场状态协议；旧稿不自动升级，新稿不能省略标记降级' })
      }
      if (!issues.length && candidate.role === 'art') issues.push(...validateArtReferenceNames(state.sources.director?.payload, candidate.payload.assets ?? []))
      const existing = state.sources[candidate.role]
      const staleContext = options.expectedSourcesHash !== undefined && options.expectedSourcesHash !== digest(state.sources)
      const stale = staleContext || (options.expectedRevision !== undefined && options.expectedRevision !== (existing?.revision ?? 0))
      if (stale && existing && !issues.length && authoredPayloadHash(candidate.payload) === authoredPayloadHash(existing.payload)) input = existing
      else if (stale) issues.push({ path: 'revision', message: staleContext
        ? '同一制作已有下游新成果；旧快照不能改写导演依据并撤销交付。迟到稿已保留；无新创作要求时直接汇报当前结果，确需修订先读取当前交接引用'
        : '本岗成果已有更新；迟到稿已保留，请读取新的交接引用后定向修订，不能覆盖新稿' })
      // Even malformed submissions remain recoverable, but never replace the last valid version.
      const receipt = `${Date.now()}-${randomUUID()}`
      atomicJson(path.join(dir, 'submissions', receipt + '.json'), { ...scope, ...input, issues, receivedAt: new Date().toISOString() })
      if (issues.length) return { status: stale ? 'stale_submission' : 'needs_fields', saved: true, receipt, savedPath: dir, issues }
      const submission = input as Submission
      const prior = state.sources[submission.role]
      const knownPlan = submission.payload.planVersion ? state.dependencies?.directorVersions[submission.payload.planVersion] : undefined
      if (submission.role === 'director' && knownPlan && knownPlan !== directorCreativeHash(submission.payload)) {
        return { status: 'revision_conflict', saved: true, receipt, savedPath: dir, issues: [{ path: 'payload.planVersion', message: '导演前期事实或空间依据已改变，请更新 planVersion，避免摄影沿用旧依据；原稿已保存' }] }
      }
      if (prior && (submission.revision < prior.revision || (submission.revision === prior.revision && digest(submission.payload) !== digest(prior.payload)))) {
        return { status: 'revision_conflict', saved: true, receipt, savedPath: dir, issues: [{ path: 'revision', message: '旧版本或同版本不同内容已保留为收据；请使用更高修订号，不覆盖现有交付' }] }
      }
      if (prior && submission.role === 'director' && digest(prior.payload.handoff ?? null) !== digest(submission.payload.handoff ?? null)) {
        state.reviewNotices = [{ path: 'director.handoff', message: '导演分析说明或原文引用已更新，请相关岗位核对意图是否影响本岗创作；程序保留既有成果，不要求仅为版本号原样重交' }]
      }
      state.sources[submission.role] = submission
      rememberCrewDependencies(state, submission.role)
      state.status = 'received'
      saveState(dir, state) // Durable before any gateway access or validation of cross-role relations.
      try {
        state.handoffId = saveCrewHandoff(state, dir)
        delete state.handoffError
      } catch {
        delete state.handoffId
        state.handoffError = '正式成果已保存，交接引用暂未生成；请读取本轮正式成果与原文，不能以旧引用代替本次提交'
      }
      saveState(dir, state)
    }
    return publishWithRetry(state, dir, gateway, operation === 'retry' && !options.resumePending)
  })
}

async function publishWithRetry(state: CrewState, dir: string, gateway: ProjectGateway, reset: boolean): Promise<unknown> {
  const sourceHash = digest(state.sources)
  if (reset || !state.deliveryAttempt || state.deliveryAttempt.sourceHash !== sourceHash) state.deliveryAttempt = { sourceHash, attempts: 0, phase: 'pending' }
  const attempt = state.deliveryAttempt
  if (attempt.phase === 'complete') { attempt.phase = 'pending'; attempt.attempts = 0 } // A deliberate repeat may bind newly generated assets.
  while (attempt.attempts < CREW_DELIVERY_MAX_ATTEMPTS && attempt.phase !== 'blocked') {
    attempt.attempts++
    attempt.phase = 'running'
    saveState(dir, state) // A crash resumes this same bounded attempt budget after reopening the project.
    try {
      const publication = await publish(state, dir, gateway)
      attempt.phase = 'complete'
      attempt.verifiedAt = new Date().toISOString()
      delete attempt.lastError
      saveState(dir, state)
      return { ...publication, ...state, saved: true, savedPath: dir, retryTool: 'oxlyc_retry_crew_delivery' }
    } catch (error) {
      if (error instanceof CrewDeliveryDeferred) {
        attempt.attempts--
        attempt.phase = 'pending'
        state.status = 'delivery_pending'
        saveState(dir, state)
        return { ...state, saved: true, savedPath: dir, retryTool: 'oxlyc_retry_crew_delivery' }
      }
      const message = error instanceof Error ? error.message : String(error)
      attempt.lastError = message
      attempt.phase = error instanceof PublicationBlocked || attempt.attempts >= CREW_DELIVERY_MAX_ATTEMPTS ? 'blocked' : 'pending'
      state.status = 'delivery_pending'
      state.issues = state.issues.filter(issue => issue.path !== 'canvas')
      state.issues.push({ path: 'canvas', message: `成果已保存，画布交付待恢复：${message}` })
      saveState(dir, state)
      if (attempt.phase === 'pending') await new Promise(resolve => setTimeout(resolve, 100 * attempt.attempts))
    }
  }
  state.status = 'delivery_pending'
  saveState(dir, state)
  return { ...state, saved: true, savedPath: dir, retryTool: 'oxlyc_retry_crew_delivery' }
}

/** Reopening one project resumes unfinished writes, never unrelated projects or paid generation. */
export async function resumePendingCrewDeliveries(projectId: string, gateway: ProjectGateway, root = crewDeliveryRoot(projectId), isCurrent: () => boolean = () => true): Promise<unknown[]> {
  if (!fs.existsSync(root)) return []
  const results: unknown[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!isCurrent()) break
    if (!entry.isDirectory() || !/^[a-f0-9]{24}$/.test(entry.name)) continue
    const dir = path.join(root, entry.name)
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')) as CrewState
      if (raw.scope?.projectId !== projectId || scopeKey(raw.scope) !== entry.name) continue
      const state = readState(dir, raw.scope)
      const unfinished = ['received', 'assembled', 'delivery_pending'].includes(state.status)
      if (!unfinished || state.deliveryAttempt?.phase === 'blocked' || (state.deliveryAttempt?.attempts ?? 0) >= CREW_DELIVERY_MAX_ATTEMPTS) continue
      results.push(await crewDelivery('retry', state.scope, gateway, () => dir, { resumePending: true, isResumeCurrent: isCurrent }))
    } catch (error) {
      results.push({ status: 'delivery_pending', savedPath: dir, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return results
}

async function publish(state: CrewState, dir: string, gateway: ProjectGateway) {
  // Save authored previews even when the running canvas is unavailable.
  const compositionSources = crewCompositionSources(state)
  const priorUnits = new Map(state.units.map(unit => [`unit:${unit.id}`, unit]))
  const initial = composeCrewPrompts(compositionSources)
  state.units = initial.units; state.issues = initial.issues; state.status = 'assembled'
  saveState(dir, state)
  const original = await gateway.readDoc()
  if (state.canvasId && state.canvasId !== original.capabilityCanvasId) throw new PublicationBlocked('当前画布不是本轮交付的目标画布，请返回原画布重试')
  if (original.capabilityCanvasId) { state.canvasId = original.capabilityCanvasId; saveState(dir, state) }
  let snapshot: CanvasSnapshot = structuredClone(original)
  const key = scopeKey(state.scope)
  const nextNodeIds = { ...state.nodeIds }
  let nextShot = nextShotIndex(original.nodes)
  let created = 0
  const issues = state.issues
  const upsert = (id: string, kind: string, title: string, prompt: string, metadata: Record<string, unknown>) => {
    const matches = snapshot.nodes.filter(n => n.meta?.crewKey === key && n.meta.crewItemId === id)
    if (matches.length > 1) { issues.push({ path: id, message: '存在多个相同身份的节点，已保留预览，需核对后重试' }); return undefined }
    let node = matches[0]
    if (node) nextNodeIds[id] = node.id
    if (!node && state.nodeIds[id]) {
      issues.push({ path: id, message: '已交付节点不在当前画布，可能切换了画布或节点已删除；不会重建副本，请返回原画布重试' })
      return undefined
    }
    if (node?.meta && kind === 'video') {
      const priorDuration = node.meta.crewAuthoredDuration ?? crewVideoPromptDuration(node.meta, String(node.meta.crewSourcePrompt ?? node.prompt ?? '')) ?? priorUnits.get(id)?.duration
      if (priorDuration !== undefined && node.meta.duration != null && Number(node.meta.duration) !== Number(priorDuration)) delete metadata.duration
      const priorModel = node.meta.crewRecommendedModelKey ?? priorUnits.get(id)?.modelKey
      if (node.meta.modelKey && node.meta.modelKey !== priorModel) delete metadata.modelKey
    }
    const managed = Boolean(metadata.crewContinuity)
    const sourceTitle = node && managed ? managedUnitTitle(node, priorUnits.get(id)?.title) : undefined
    const ownsTitle = !node || node.title === sourceTitle
    const nextManagedTitle = ownsTitle ? title : null
    const updateTitle = Boolean(node && managed && ownsTitle && node.title !== title)
    const exact = node && !updateTitle && (!managed || !node.meta?.crewSuperseded) && node.prompt === prompt && Object.entries(metadata).every(([k, v]) => JSON.stringify(node.meta?.[k]) === JSON.stringify(v))
    if (exact) {
      if (managed && node.meta && !protectedNode(node) && node.meta.crewManagedTitle !== nextManagedTitle) node.meta.crewManagedTitle = nextManagedTitle
      return { node, writable: !protectedNode(node), current: true }
    }
    if (node && protectedNode(node)) {
      issues.push({ path: id, message: '节点已手改、锁定或执行，保留现有内容；新版本保存在组装预览中' })
      return { node, writable: false, current: false }
    }
    const meta = { ...metadata, ...(managed ? {crewManagedTitle: nextManagedTitle} : {}), crewKey: key, crewItemId: id, crewSourceHash: digest(prompt), crewSourcePrompt: prompt, crewSceneId: state.scope.sceneId, crewRunId: state.scope.runId }
    if (!node) {
      node = createCanvasDraft({ kind, title, prompt, meta })
      // Art references and their translations share the board but never consume shot numbers.
      if (kind === 'video') node.shotIndex = nextShot++
      snapshot.nodes.push(node)
      created++
    } else {
      // Preserve a user-renamed title and existing position, model selection and manual parameters.
      Object.assign(node, { ...(updateTitle ? {title} : {}), prompt, meta: { ...node.meta, ...meta } })
      if (managed) delete node.meta!.crewSuperseded
    }
    nextNodeIds[id] = node.id
    return { node, writable: true, current: true }
  }
  const views: AssetView[] = []
  for (const a of state.sources.art?.payload.assets ?? []) {
    const named = state.sources.art?.payload.templateVersion === 2
    const title = named ? a.name : titleFor(a)
    const metadata = {
      assetId: `${key}:${a.id}`, assetType: a.category, crewAssetId: a.id,
      ...(named ? { referenceTag: `@${a.name}`, crewAssetName: a.name, crewAssetView: a.view, crewAssetVariant: a.variant } : {}),
      ...(a.modelKey ? { modelKey: a.modelKey } : {}),
    }
    const result = upsert(`asset:${a.id}`, 'image', title, a.prompt, metadata)
    // English is a standalone prompt for the user. It has no asset identity,
    // reference tag or automatic connection into the crew's reference flow.
    if (a.promptEn) upsert(`asset-en:${a.id}`, 'image', `${title}（英文版）`, a.promptEn, {
      assetType: a.category, crewPromptLanguage: 'en', crewTranslationOf: a.id,
      ...(a.modelKey ? { modelKey: a.modelKey } : {}),
    })
    if (result) views.push({ id: a.id, title: result.node.title, url: imageUrl(result.node) })
  }
  const composed = composeCrewPrompts(compositionSources, views)
  state.units = composed.units
  // Rendering previews is independent of delivery eligibility.
  atomicJson(path.join(dir, 'previews', digest({ sources: state.sources, units: state.units }) + '.json'), { scope: state.scope, sources: state.sources, units: state.units, issues })
  saveState(dir, state)
  const waitingAssets: string[] = []
  const delivered: string[] = []
  const currentUnitNodes = new Map<string, string>()
  for (const [index, unit] of state.units.entries()) {
    if (composed.issues.length || unit.issues.length) continue
    const previousId = unit.continuity?.previousUnitId
    const previousNodeId = previousId && currentUnitNodes.get(previousId)
    if (previousId && !previousNodeId) {
      issues.push({ path: `units.${unit.id}.continuity`, message: `前一节点 ${previousId} 的当前稿尚未交付，已保留本段预览，待接戏依据一致后再交付` })
      continue
    }
    const title = unit.continuity ? numberedTitle(index + 1, unit.title) : unit.title
    const result = upsert(`unit:${unit.id}`, 'video', title, unit.prompt, {
      duration: unit.duration, crewAuthoredDuration: unit.duration, crewRecommendedModelKey: unit.modelKey ?? null,
      ...(unit.continuity ? { crewContinuity: { sequence: index + 1, previousNodeId: previousNodeId ?? null } } : {}),
      ...(unit.modelKey ? { modelKey: unit.modelKey } : {}),
      crewReferenceRequests: unit.references.flatMap((r, referenceIndex) => r.assetId ? [{
        assetId: `${key}:${r.assetId}`, category: r.category, description: r.description, referenceIndex, ...(r.mode ? { mode: r.mode } : {}),
        ...(state.sources.director?.payload.templateVersion === 2 && r.name
          ? { name: r.name, unresolvedLine: referenceLineV2(r, [], state.sources.art?.payload.assets ?? [], Boolean(unit.continuity)) } : {}),
      }] : []),
    })
    if (!result) continue
    if (result.current && result.node.meta?.duration != null && Number(result.node.meta.duration) !== unit.duration) {
      issues.push({ path: `units.${unit.id}.duration`, message: `本段分镜为 ${unit.duration} 秒，画布现有时长设置为 ${result.node.meta.duration} 秒。请核对后生成。` })
    }
    if (unit.continuity) {
      // A protected or user-edited predecessor can still exist on the canvas with an older ending.
      // Resume from it only if its actual prompt matches the current authored delivery.
      if (!result.current) continue
      if (result.node.contentJson) {
        issues.push({ path: `units.${unit.id}.continuity`, message: '当前节点已有富文本编辑，新版接戏依据已保存在预览中' })
        continue
      }
      const label = visibleSequence(result.node.title)
      if (Number.isFinite(label) && label !== index + 1) {
        issues.push({path: `units.${unit.id}.title`, message: `保留自定义标题“${result.node.title}”；该节点当前为第${index + 1}段，请核对标题段号。`})
      }
      currentUnitNodes.set(unit.id, result.node.id)
    }
    for (const ref of unit.references) if (ref.assetId && !views.find(a => a.id === ref.assetId)?.url) waitingAssets.push(ref.assetId)
    if (result.writable) {
      // Remove only edges owned by this exact unit, preserving manually added edges.
      const prefix = `crew-${key}-${digest(unit.id).slice(0, 12)}-`
      snapshot.edges = snapshot.edges.filter(edge => !edge.id.startsWith(prefix))
      for (const [index, ref] of unit.references.entries()) {
        if (!ref.assetId) continue
        const source = snapshot.nodes.find(n => n.meta?.crewKey === key && n.meta.crewAssetId === ref.assetId)
        if (!source) continue
        const mode = ref.mode ?? 'reference'
        const connected = connectNodes(snapshot, [{ source: source.id, target: result.node.id, mode }])
        snapshot = connected.snapshot
        const edge = snapshot.edges.find(e => e.id === connected.edgeIds[0])
        if (edge) { edge.id = prefix + index; edge.order = index }
      }
    }
    delivered.push(unit.id)
  }
  issues.push(...state.units.flatMap(u => u.issues))
  // Only a fully publishable new sequence can supersede older groups. Keep all nodes and edges.
  const publishedSequence = state.units.length > 0 && state.units.every(unit => unit.continuity && currentUnitNodes.has(unit.id))
  if (publishedSequence && issues.length === 0 && waitingAssets.length === 0) {
    for (const node of snapshot.nodes) {
      const meta = node.meta
      if (node.kind !== 'video' || meta?.crewKey !== key || typeof meta.crewItemId !== 'string' || !meta.crewItemId.startsWith('unit:')) continue
      if (currentUnitNodes.has(meta.crewItemId.slice(5))) continue
      if (meta.crewSuperseded && !meta.crewContinuity && !Number.isFinite(visibleSequence(node.title))) continue
      if (protectedNode(node)) {
        issues.push({path: meta.crewItemId, message: `本次分组已替换“${node.title}”。该节点已手改、锁定或执行，画布保留原稿，请核对旧段号。`})
        continue
      }
      if (!meta.crewSuperseded && node.title === managedUnitTitle(node, priorUnits.get(meta.crewItemId)?.title)) {
        node.title = '已替换 · ' + node.title
        meta.crewManagedTitle = node.title
      }
      meta.crewSuperseded = true
      delete meta.crewContinuity
      if (Number.isFinite(visibleSequence(node.title))) {
        issues.push({path: meta.crewItemId, message: `已将“${node.title}”标记为已替换并保留其自定义标题；标题仍带有旧段号，请核对。`})
      }
    }
  }
  // Ownership in node metadata makes retry safe even if apply succeeded but its reply was lost.
  if (JSON.stringify(snapshot) !== JSON.stringify(original)) {
    if (created && !await gateway.confirmPlan({ projectId: state.scope.projectId, nodeCount: created, titles: snapshot.nodes.filter(n => n.meta?.crewKey === key).map(n => n.title) })) throw new PublicationBlocked('节点方案尚未确认')
    // Re-read before write to detect an intervening change, then let gateway apply atomically.
    if (JSON.stringify(await gateway.readDoc()) !== JSON.stringify(original)) {
      throw new Error('画布在组装期间发生变化，请重试交付')
    }
    const drafts = snapshot.nodes.slice(original.nodes.length)
    const ids = drafts.map(node => node.id)
    connectDraftAssets(snapshot, drafts)
    arrangeCanvasDrafts(snapshot, ids)
    await gateway.apply(snapshot, original, undefined, ids)
  }
  const applied = await gateway.readDoc()
  const expectedNodes = snapshot.nodes.filter(n => n.meta?.crewKey === key)
  const expectedEdges = snapshot.edges.filter(e => e.id.startsWith(`crew-${key}-`))
  if (applied.capabilityCanvasId !== snapshot.capabilityCanvasId
    || applied.nodes.filter(n => n.meta?.crewKey === key).length !== expectedNodes.length
    || applied.edges.filter(e => e.id.startsWith(`crew-${key}-`)).length !== expectedEdges.length
    || expectedNodes.some(n => !applied.nodes.some(a => a.id === n.id && a.meta?.crewKey === key && a.prompt === n.prompt
      && (!n.meta?.crewContinuity && !n.meta?.crewSuperseded || (a.title === n.title
        && a.meta.crewManagedTitle === n.meta.crewManagedTitle && a.meta.crewSuperseded === n.meta.crewSuperseded
        && digest(a.meta.crewContinuity ?? null) === digest(n.meta.crewContinuity ?? null)))
      && (n.kind !== 'video' || !n.meta?.crewAuthoredDuration || (a.meta?.crewAuthoredDuration === n.meta.crewAuthoredDuration
        && String(a.meta?.duration) === String(n.meta.duration)))
      && a.meta?.crewItemId === n.meta?.crewItemId && a.meta?.crewSourceHash === n.meta?.crewSourceHash && a.meta?.crewSourcePrompt === n.meta?.crewSourcePrompt))
    || expectedEdges.some(e => !applied.edges.some(a => a.id === e.id && a.source === e.source && a.target === e.target && a.mode === e.mode && a.order === e.order))) {
    throw new Error('画布读回的本轮节点正文、身份或参考边与写入内容不一致；成果已保存，程序将安全重试')
  }
  state.nodeIds = nextNodeIds
  state.status = issues.length ? 'waiting' : waitingAssets.length ? 'waiting_assets' : delivered.length ? 'delivered' : 'waiting'
  saveState(dir, state)
  return { ...state, saved: true, savedPath: dir, deliveredUnits: delivered, waitingAssets: [...new Set(waitingAssets)], retryTool: 'oxlyc_retry_crew_delivery' }
}
