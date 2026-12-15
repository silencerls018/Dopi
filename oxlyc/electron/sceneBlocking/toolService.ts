import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { blockingCanvasName } from '../shared/blockingCanvasName'
import { canvasShotBlockingDrawingGuidance } from '../shared/shotBlockingPreparationGuidance'
import { app } from 'electron'
import { requestRenderer } from '../capabilityCore/rendererBridge'
import { blockingPlanDraftNodes, readBlockingShotDirectory, readBlockingShots } from '../dramaAssets/analysisSource'
import { scenePlanReview } from '../capabilityCore/canvasAssistantScope'
import { assertReviewedCanvasTargets } from '../shared/canvasRequestIntent'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { parseBlockingShotNumberKey, resolveBlockingShotUsage } from '../shared/blockingShot'
import { resolveBlockingColors } from '../shared/sceneBlocking'
import type { BlockingScriptSource } from '../shared/sceneBlocking'
import type { SceneBlockingPatch, SceneBlockingSnapshot } from '../shared/sceneBlocking'
import { blockingGuidance, blockingRequest, type BlockingToolRequest } from '../shared/sceneBlockingTool'
import { inspectSceneBlocking, listSceneBlocking, readShotPenColors, saveSceneBlocking } from './store'
import { inspectEditorScene, inspectSceneForShot, prepareSceneBlocking } from './prepare'
import { readBlockingNodeExcerpt } from '../shared/blockingNodeExcerpt'
import { blockingSceneCast, blockingSceneContentKey, blockingScriptCatalog, type BlockingScriptScene } from './scriptCatalog'
import { listChatScripts, registerChatScript } from './chatScripts'
import { effectiveProjectPromptSkill } from '../dramaAssets/writingSettings'
import { readWritingSkillPackage } from '../dramaAssets/skillBinding'
import { sceneBlockingPromptCast } from './prepareDraft'

function sceneOrigin(root: string, projectId: string, scene: BlockingScriptScene, saved?: BlockingScriptSource, selected?: Omit<BlockingScriptSource,'revision'>) {
  if (
    saved &&
    (saved.sourceKey !== selected?.sourceKey ||
      saved.sourceCanvasId !== selected?.sourceCanvasId ||
      saved.sourceNodeId !== selected?.sourceNodeId)
  ) {
    // A document and a chat/canvas copy of the same scene can share its adopted images.
    // Keep its original identity/revision; changing the source key would invalidate those images.
    const conflict = '场号「' + scene.sceneId + '」已属于另一份剧本，请区分剧本的集号或场号后再制作。'
    try {
      const original = blockingScriptCatalog(root, projectId, saved)
      const same = original.status === 'ready' && original.scenes.find(s => s.sceneId === scene.sceneId)
      if (same && blockingSceneContentKey(same) === blockingSceneContentKey(scene))
        return { source: { ...original.ref, revision: same.sourceRevision } }
    } catch { /* An unavailable origin cannot be verified against this copy. */ }
    return { conflict }
  }
  return { source: { ...selected, revision: scene.sourceRevision } }
}

function skillRules() {
  return fs.readFileSync(
    path.join(
      app.getAppPath(),
      'resources',
      'standalone-storyboard',
      'skills',
      'cinematic-storyboard-design',
      'references',
      'scene-blocking.md',
    ),
    'utf8',
  )
}

function sceneWritingSkill(root: string, projectId: string, offset: number) {
  try {
    const id = effectiveProjectPromptSkill(root, projectId)
    if (!id) return undefined
    const skill = readWritingSkillPackage(id)
    // Share the selected package's instructions and textual references with both writing routes.
    // The package may also contain binaries or executables which are not writing instructions.
    const resources = skill.files.filter(file =>
      file.relativePath === 'SKILL.md' || /^(?:references|templates)\/.+\.(?:md|txt|json|ya?ml)$/iu.test(file.relativePath))
      .sort((a, b) => Number(b.relativePath === 'SKILL.md') - Number(a.relativePath === 'SKILL.md') || a.relativePath.localeCompare(b.relativePath))
    const text = resources.map(file => file.relativePath + '\n' + Buffer.from(file.bytes).toString('utf8')).join('\n\n')
    const content = text.slice(offset, offset + 10000)
    return { name: skill.name, content, nextOffset: offset + content.length < text.length ? offset + content.length : null }
  } catch (error) {
    return { unavailable: true, message: '项目写词 Skill 暂不可用。' + (error instanceof Error ? error.message : '') }
  }
}

function canvasNameForScene(sceneId: string) {
  return blockingCanvasName(sceneId, createHash('sha256').update(sceneId).digest('hex'))
}

function shotBindings<T>(values: Record<string, T | null> | undefined, lookup: (key: string, historical: boolean) => string[],
  saved: Record<string, unknown> = {}) {
  if (!values) return undefined
  const patch: Record<string, T | null> = Object.create(null)
  for (const [key, value] of Object.entries(values)) {
    const matches = lookup(key, Object.hasOwn(saved, key))
    if (!matches.length) {
      if (value === null && Object.hasOwn(saved, key)) { patch[key] = null; continue }
      throw new Error('无法在本场唯一定位镜头「' + key + '」，请用 read 返回的真实节点 ID；预留未建镜头请使用 shot-number:镜号。')
    }
    const canonical = parseBlockingShotNumberKey(key) ? key : matches[0]
    if (Object.hasOwn(patch, canonical) && JSON.stringify(patch[canonical]) !== JSON.stringify(value)) {
      throw new Error('同一镜头收到不同的站位设置，请使用一个节点 ID 保存。')
    }
    patch[canonical] = value
    if (canonical !== key && Object.hasOwn(saved, key)) patch[key] = null
  }
  return patch
}

function shotLookup(root: string, projectId: string, scene: SceneBlockingSnapshot, shotKey: string, offset = 0) {
  const directory = readBlockingShotDirectory(root, projectId, scene.canvasId, scene.sceneId!, scene.canvasUnlinked)
  const keys = directory.lookup(shotKey, Object.hasOwn(scene.record?.bindings ?? {}, shotKey) || Object.hasOwn(scene.record?.shotPositions ?? {}, shotKey) || Object.hasOwn(scene.record?.shotEndpoints ?? {}, shotKey))
  const node = directory.shotNode(keys)
  const excerpt = readBlockingNodeExcerpt(node?.prompt || '')
  const text = excerpt.slice(offset, offset + 4000)
  const usage = resolveBlockingShotUsage(scene, keys, node, directory.sceneNodes)
  return { ...scene, shotDirection: usage.cue, shotDirectionSource: usage.source, shotEndpoints: usage.endpoints,
    ...(usage.endSource && { shotEndSource: usage.endSource }), ...(usage.endPending && { shotEndPending: true }),
    ...(excerpt && { shotExcerpt: { text, nextOffset: offset + text.length < excerpt.length ? offset + text.length : null } }) }
}

async function placePlans(
  root: string,
  projectId: string,
  request: Extract<BlockingToolRequest, { action: 'place' }>,
  expectedCanvasId: unknown,
  place: typeof requestRenderer,
) {
  const { sceneId } = request
  let snapshot = inspectSceneBlocking(root, { projectId, sceneId })
  if (!snapshot.record || snapshot.record.revision !== request.expectedRevision)
    throw new Error('先 read 本场最新站位和修订号，再创建节点。')
  if (snapshot.sourceIssue) throw new Error(snapshot.sourceIssue)
  if (snapshot.canvasUnlinked) throw new Error('本场尚未关联画布，请先在按场制作中选择本场画布。')
  if (!snapshot.record.movement && inspectEditorScene(root, { projectId, sceneId }).record?.movement)
    snapshot = await prepareSceneBlocking(root, projectId, sceneId)
  const record = snapshot.record!
  const slots = record.movement ? (['A', 'B'] as const) : (['A'] as const)
  const drafts = slots
    .filter((slot) => !(slot === 'A' ? snapshot.readyA : snapshot.readyB))
    .map((slot) => {
      if (!record[slot].prompt.trim()) throw new Error('请先补齐本场 ' + slot + ' 的绘图提示词。')
      return {
        key: 'blocking:' + sceneId + ':' + slot,
        kind: 'image',
        blocking: { sceneId, slot },
        title: sceneId + (slot === 'A' ? ' · 起始站位' : ' · 调度后站位'),
        prompt: record[slot].prompt,
      }
    })
  if (!drafts.length && record.canvasId) return { status: 'ready', ...snapshot }
  const scene = snapshot.canvasId || canvasNameForScene(sceneId)
  let delivery: { canvasId?: string; placed?: string[] }
  try {
    delivery = (await place(
      'canvas.scene',
      { projectId, expectedCanvasId, blockingPlacement: true, request: { action: 'place', scene, drafts } },
      20000,
    )) as typeof delivery
  } catch (err) {
    throw new Error(
      '站位计划已保存。请检查对应项目的画布后重试 place；相同草稿会复用。' +
        (err instanceof Error ? err.message : ''),
      { cause: err },
    )
  }
  if (!delivery?.canvasId) throw new Error('尚未取得目标画布，站位计划已保存。请打开此项目的画布后重试 place。')
  const saved = saveSceneBlocking(root, {
    projectId,
    sceneId,
    expectedRevision: record.revision,
    patch: { canvasId: delivery.canvasId },
  })
  return { status: drafts.length ? 'drafts_placed' : 'ready', placed: delivery.placed, ...saved }
}

function reviewPlanSave(root: string, projectId: string, sceneId: string, params: Record<string, unknown>,
  saved: SceneBlockingSnapshot | null, patch: SceneBlockingPatch) {
  if (!params.canvasIntentCheck) return
  const review = scenePlanReview(params)
  if (!review?.nodeIds) return
  const canvasId = saved?.canvasId
  if (!canvasId || saved.canvasUnlinked || canvasId !== params.expectedCanvasId)
    throw new CanvasOperationRejected('本场站位计划与当前已核对的画布不一致。请先读取并核对该场的画布。', 'target_out_of_scope', review)

  const prior = saved.record
  const drafts = blockingPlanDraftNodes(root, projectId, canvasId, sceneId)
  const sourceChanged = !!prior?.source && !isDeepStrictEqual(prior.source, patch.source)
  const movementChanged = patch.movement !== undefined && patch.movement.trim() !== (prior?.movement ?? '')
  const slots = (['A', 'B'] as const).filter(slot => {
    if (patch[slot]) return true
    const frame = prior?.[slot]
    const exists = frame?.prompt || frame?.image || drafts.some(draft => draft.slot === slot)
    return exists && (sourceChanged || slot === 'B' && movementChanged)
  })
  const targets = slots.flatMap(slot => {
    const matching = drafts.filter(draft => draft.slot === slot).map(draft => draft.nodeId)
    return matching.length ? matching : ['']
  })
  const fields = ['bindings', 'shotPositions', 'shotEndpoints'] as const
  const writtenKeys = new Set(fields.flatMap(field => Object.entries(patch[field] ?? {})
    .filter(([key, value]) => !isDeepStrictEqual(value, prior?.[field]?.[key] ?? null)).map(([key]) => key)))
  if (writtenKeys.size) {
    const { entries } = readBlockingShotDirectory(root, projectId, canvasId, sceneId)
    for (const key of writtenKeys) {
      const matches = entries.filter(entry => entry.keys.includes(key))
      targets.push(...(matches.length ? matches.map(entry => entry.nodeId) : ['']))
    }
  }
  assertReviewedCanvasTargets(review, targets)
  return drafts.filter(draft => slots.includes(draft.slot))
}

export async function runBlockingTool(
  root: string,
  projectId: string,
  params: Record<string, unknown>,
  place = requestRenderer,
) {
  const request = blockingRequest.parse(params.request)
  if (request.action === 'sources') return {
    registered: listChatScripts(root, projectId),
    guidance: { planning: blockingGuidance, requestedCanvasDiagrams: canvasShotBlockingDrawingGuidance },
  }
  if (request.action === 'register')
    return registerChatScript(
      root,
      projectId,
      request.title,
      request.script.replace(/\r\n/g, '\n'),
      request.expectedSourceRevision,
    )
  const explicitSource = !!(request.sourceKey || request.sourceCanvasId || request.sourceNodeId)
  if (request.action === 'place' && !explicitSource)
    return placePlans(root, projectId, request, params.expectedCanvasId, place)
  const inspect = request.action === 'read' ? (request.shotKey ? inspectSceneForShot : inspectEditorScene) : inspectSceneBlocking
  const savedScene = request.action === 'list' ? null : inspect(root, { projectId, sceneId: request.sceneId })
  const requestedPens = () => {
    if (request.action !== 'read' || !request.roleIds) return
    const colors = resolveBlockingColors(savedScene?.colors || {}, request.roleIds)
    return readShotPenColors(root, projectId, request.sceneId, savedScene?.canvasId, colors, request.roleIds.map(id => ({ id })))
  }
  if (request.action === 'read' && request.shotKey && !explicitSource && savedScene)
    return { ...shotLookup(root, projectId, savedScene, request.shotKey, request.offset), ...requestedPens() }
  const selection =
    request.sourceKey || request.sourceCanvasId || request.sourceNodeId
      ? request
      : (savedScene?.record?.source ?? {})
  let catalog: ReturnType<typeof blockingScriptCatalog>
  try {
    catalog = blockingScriptCatalog(root, projectId, selection)
  } catch (error) {
    if (request.action === 'save' || request.action === 'place' || explicitSource) throw error
    const saved = savedScene ? [savedScene] : listSceneBlocking(root, projectId)
    const pens = requestedPens()
    if (!saved.some((row) => row.record) && !pens) throw error
    return {
      status: 'source_unavailable',
      ...pens,
      message: error instanceof Error ? error.message : '无法读取剧本原文',
      scenes: saved.map(({ sceneId, record, readyA, readyB }) => ({
        sceneId,
        revision: record?.revision ?? 0,
        readyA,
        readyB,
      })),
      ...(savedScene && { snapshot: savedScene }),
    }
  }
  if (catalog.status === 'source_required')
    return {
      ...catalog,
      ...requestedPens(),
      savedScenes: listSceneBlocking(root, projectId)
        .filter((row) => row.record)
        .map((row) => ({ sceneId: row.sceneId, source: row.record!.source, revision: row.record!.revision })),
    }
  if (request.action === 'list') {
    const records = new Map(listSceneBlocking(root, projectId).map((s) => [s.sceneId, s]))
    const offset = request.offset ?? 0
    const page = catalog.scenes.slice(offset, offset + 60)
    return {
      source: catalog.source,
      total: catalog.scenes.length,
      nextOffset: offset + page.length < catalog.scenes.length ? offset + page.length : null,
      scenes: page.map(scene => {
        const { sceneId, heading, episode } = scene
        const saved = records.get(sceneId)
        const { conflict } = sceneOrigin(root, projectId, scene, saved?.record?.source, catalog.ref)
        if (conflict)
          return {
            sceneId,
            heading,
            episode,
            status: 'source_conflict',
            message: conflict,
            readyA: false,
            readyB: false,
          }
        return {
          sceneId,
          heading,
          episode,
          canvasId: saved?.canvasId,
          revision: saved?.record?.revision ?? 0,
          readyA: saved?.readyA ?? false,
          requiresB: !!saved?.record?.movement,
          readyB: saved?.readyB ?? false,
        }
      }),
    }
  }
  const scene = catalog.scenes.find((s) => s.sceneId === request.sceneId)
  if (!scene) {
    const pens = !explicitSource && requestedPens()
    if (pens) return { status: 'scene_not_found', sceneId: request.sceneId, ...pens }
    throw new Error('无法在本次剧本中找到该场，先用 list 核对真实场号。')
  }
  const origin = sceneOrigin(root, projectId, scene, savedScene?.record?.source, catalog.ref)
  if (!origin.source) throw new Error(origin.conflict)
  if (request.action === 'place') return placePlans(root, projectId, request, params.expectedCanvasId, place)
  if (request.action === 'read' && request.shotKey && savedScene)
    return { ...shotLookup(root, projectId, savedScene, request.shotKey, request.offset), ...requestedPens() }
  if (request.action === 'save') {
    if (origin.source.revision !== request.sourceRevision) throw new Error('剧本原文已更改，请重新读取这一场。')
    const patch = { ...request.patch, source: origin.source }
    if (request.patch.bindings || request.patch.shotPositions || request.patch.shotEndpoints) {
      const { lookup, entries } = readBlockingShotDirectory(root, projectId, savedScene?.canvasId, scene.sceneId, savedScene?.canvasUnlinked)
      patch.bindings = shotBindings(request.patch.bindings, lookup, savedScene?.record?.bindings)
      patch.shotPositions = shotBindings(request.patch.shotPositions, lookup, savedScene?.record?.shotPositions)
      patch.shotEndpoints = shotBindings(request.patch.shotEndpoints, lookup, savedScene?.record?.shotEndpoints)
      for (const [key, row] of Object.entries(patch.shotEndpoints ?? {})) {
        if (key === 'scene-default' && row) throw new Error('逐镜端点需要具体镜号或视频节点 ID。')
        if (row?.start && typeof row.start === 'object' && entries.find(shot => shot.nodeId === key)?.previousNodeId !== row.start.fromShotId)
          throw new Error('请先在本场镜头目录核对相邻镜号，再沿用上一镜结尾。')
      }
    }
    const drafts = reviewPlanSave(root, projectId, scene.sceneId, params, savedScene, patch)
    const saved = saveSceneBlocking(root, {
      projectId,
      sceneId: scene.sceneId,
      expectedRevision: request.expectedRevision,
      patch,
    })
    return drafts?.length ? { ...saved, drafts, guidance:
      '已保存本场计划。需要生成时，用 record 中对应 A/B 的 prompt 更新 drafts 中的草稿节点后再提交。只有用户要求修改逐镜设置时才保存各镜头的绑定。' } : saved
  }
  const offset = request.offset ?? 0
  const sourceText = scene.text.slice(offset, offset + 18000)
  const cast = blockingSceneCast(catalog.library, scene.sceneId)
  const onScreen = sceneBlockingPromptCast(scene, cast, catalog.identityContext)
  const colors = resolveBlockingColors(savedScene?.colors || {}, [
    ...onScreen.map(role => role.id),
    ...cast.map((role) => role.id),
    ...(request.roleIds || []),
  ])
  const pens = readShotPenColors(root, projectId, scene.sceneId, savedScene?.canvasId, colors,
    [...(request.roleIds || []).map(id => ({id})), ...cast, ...onScreen])
  const requestedIds = request.roleIds && new Set(request.roleIds)
  return {
    ...savedScene,
    revision: savedScene?.record?.revision ?? 0,
    sourceRevision: origin.source.revision,
    heading: scene.heading,
    episode: scene.episode,
    sourceText,
    nextOffset: offset + sourceText.length < scene.text.length ? offset + sourceText.length : null,
    colors,
    ...pens,
    ...(requestedIds && { penColors: Object.fromEntries(Object.entries(pens.penColors).filter(([id]) => requestedIds.has(id))),
      ...(pens.penColorOptions && { penColorOptions: Object.fromEntries(Object.entries(pens.penColorOptions).filter(([id]) => requestedIds.has(id))) }) }),
    shots: savedScene?.canvasUnlinked ? { entries: [], total: 0, nextOffset: null } : readBlockingShots(
      root,
      projectId,
      savedScene?.canvasId,
      scene.sceneId,
      request.shotOffset ?? 0,
    ),
    cast: cast.map((role) => ({ ...role, color: colors[role.id], penColor: pens.penColors[role.id] })),
    suggestedOnScreenCast: onScreen.map(role => ({ ...role, color: colors[role.id], penColor: pens.penColors[role.id] })),
    skill: skillRules(),
    writingSkill: sceneWritingSkill(root, projectId, offset),
  }
}
