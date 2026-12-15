import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { crewDelivery } from './crewDelivery'
import { atomicJson, digest, readState, scopeKey, type CrewScope, type CrewState } from './crewDeliveryStore'
import { analysisTrace, resolveDirectorAnalysis } from './crewAnalysis'
import { bindWork, boundWork, readWork, saveWork, serializeWork, sha256, workCaller, workPath, workRoot, type CrewWork, type WorkCaller } from './crewWorkStore'
import type { ProjectGateway } from './gateway'
import { canvasScriptSource } from './canvasScriptSource'
import { legacyWorkChoices } from './crewWorkLegacy'
import { numberCreativePayload } from './crewWorkPayload'
import { assembleShotParts, cameraDraftProgress, checkShotAssembly, stageShots } from './crewShotParts'
import { crewWorkView } from './crewWorkView'
import { sourceDialogueCoverage } from './crewSourceDialogue'
import { directorReferences } from './crewReferenceNames'
import type { Issue } from './crewDeliveryContract'

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const directoryFor = (root: string, scope: CrewScope) => resolveWorkspaceRelativePath(root, `.oxlyc/crew-deliveries/${scopeKey(scope)}`)
function readText(root: string, relative: string, extensions: RegExp): string {
  const file = resolveWorkspaceRelativePath(root, relative)
  if (!extensions.test(file) || fs.statSync(file).size > 4 * 1024 * 1024) throw new Error('请选择项目内不超过4MiB的文本稿件')
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
}
function sourceInputs(root: string) {
  const dir = resolveWorkspaceRelativePath(root, '.oxlyc/crew-inputs')
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => /^[a-f0-9]{64}\.txt$/.test(name)).map(name => {
    const relative = `.oxlyc/crew-inputs/${name}`
    return { path: relative, preview: readText(root, relative, /\.txt$/i).slice(0, 180) }
  }) : []
}
function discovery(root: string, projectId: string) {
  const legacy = legacyWorkChoices(root, projectId)
  const refs = workPath(root, 'refs')
  const unavailable: string[] = []
  const works = fs.existsSync(refs) ? fs.readdirSync(refs).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).flatMap(name => {
    const workRef = name.slice(0, -5)
    try {
      const row = readWork(root, projectId, workRef)
      return [{ workRef, scene: row.sceneLabel, source: row.source, roles: Object.keys(row.sources), createdAt: row.createdAt }]
    } catch { unavailable.push(workRef); return [] }
  }) : []
  return { inputs: sourceInputs(root), works, legacy, unavailable, note: '按当前任务选择原文或固定制作引用；程序不会猜测最近一轮。旧成果只提供固定引用，不修改旧轮次或要求重创作。损坏引用单独列出，不影响健康资料。' }
}
async function start(root: string, caller: WorkCaller, params: Record<string, unknown>, gateway: ProjectGateway) {
  if (caller.role !== 'director') throw new Error('制作由导演开始；本岗使用收到的固定制作引用读取创作依据')
  const input = params.source
  if (!record(input) || (input.nodeId === undefined && (typeof input.path !== 'string' || !input.path.trim()))) {
    return { status: 'needs_source', saved: false, note: '尚未开始制作。在 start 顶层传 source。画布剧本用 {nodeId,targetCanvasId?,version?}，程序直接保存完整文本。项目文件用 {path}，填写项目内相对路径。可加 startLine、endLine 选场。无需转抄原文，不自动选择最近一项。' }
  }
  if (input.path !== undefined && (input.nodeId !== undefined || input.targetCanvasId !== undefined || input.version !== undefined)) {
    throw new Error('source 请选择项目内文件 path 或画布文本节点 nodeId，不能混用')
  }
  const script = typeof input.path === 'string'
    ? { path: input.path, title: path.basename(input.path) }
    : await canvasScriptSource(root, gateway, input)
  const original = readText(root, script.path, /\.(txt|md|markdown)$/i), lines = original.split(/\r?\n/)
  const startLine = input.startLine ?? 1, endLine = input.endLine ?? lines.length
  if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || Number(startLine) < 1 || Number(endLine) < Number(startLine) || Number(endLine) > lines.length) throw new Error('本场原文行范围无效')
  const source = { path: script.path, startLine: Number(startLine), endLine: Number(endLine) }
  const sourceText = lines.slice(source.startLine - 1, source.endLine).join('\n')
  const sceneLabel = typeof params.sceneLabel === 'string' && params.sceneLabel.trim() ? params.sceneLabel.trim() : script.title
  // One identical start in a native turn is idempotent. A new turn/request creates its own run.
  const startKey = sha256(JSON.stringify([caller.projectId, caller.role, caller.turnId, source, sha256(sourceText), sceneLabel]))
  const index = workPath(root, `starts/${startKey}.json`)
  if (fs.existsSync(index)) {
    const { workRef } = JSON.parse(fs.readFileSync(index, 'utf8')) as { workRef: string }
    const work = readWork(root, caller.projectId, workRef)
    const currentRef = boundWork(root, caller)
    if (currentRef) {
      const current = readWork(root, caller.projectId, currentRef)
      if (scopeKey(current.scope) === scopeKey(work.scope)) return view(root, caller, currentRef, current)
    }
    bindWork(root, caller, workRef)
    return view(root, caller, workRef, work)
  }
  const snapshotPath = `.oxlyc/crew-work/sources/${sha256(sourceText)}.txt`
  const snapshotFile = resolveWorkspaceRelativePath(root, snapshotPath)
  fs.mkdirSync(path.dirname(snapshotFile), { recursive: true })
  if (!fs.existsSync(snapshotFile)) fs.writeFileSync(snapshotFile, sourceText, 'utf8')
  const work: CrewWork = { schema: 'crew-work/v1', scope: { projectId: caller.projectId, sceneId: `scene-${sha256(JSON.stringify([source.path, source.startLine, source.endLine, sceneLabel])).slice(0, 16)}`, runId: randomUUID() },
    source, sourceText, snapshotPath, sceneLabel, sources: {}, createdAt: new Date().toISOString(), templateVersion: 2, coverageVersion: 1, continuityVersion: 1 }
  const workRef = saveWork(root, work)
  atomicJson(index, { workRef }); bindWork(root, caller, workRef)
  return view(root, caller, workRef, work)
}
function currentWork(root: string, work: CrewWork) {
  // Exact project/scene/run only. Historical snapshots remain immutable and
  // selecting one never silently rebinds a caller to a newer or unrelated run.
  const state = readState(directoryFor(root, work.scope), work.scope)
  const snapshotIsCurrent = digest(state.sources) === digest(work.sources)
  const workRef = saveWork(root, { ...work, sources: structuredClone(state.sources), ...(state.handoffId ? { handoffId: state.handoffId } : {}) })
  return { status: state.status, workRef, roles: Object.keys(state.sources), snapshotIsCurrent, issues: state.issues }
}
function view(root: string, caller: WorkCaller, workRef: string, work: CrewWork, sourceOnly = false) {
  const current = currentWork(root, work)
  const { full, content, note } = sourceOnly
    ? { full: work.sourceText, content: work.sourceText.slice(0, 16_000), note: '固定版本原文，全文已保存到 path。' }
    : crewWorkView(work, caller.role, current)
  const relative = `.oxlyc/crew-work/views/${workRef}-${sourceOnly ? 'source' : caller.role}.md`
  const file = resolveWorkspaceRelativePath(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, full, 'utf8')
  return { workRef, current, source: work.source, path: relative, content, complete: content === full, totalCharacters: full.length, note }
}

function draftPayload(root: string, params: Record<string, unknown>): Record<string, unknown> {
  if (params.payload !== undefined && params.payloadPath !== undefined) throw new Error('payload 与 payloadPath 只使用一种')
  const payload = typeof params.payloadPath === 'string' ? JSON.parse(readText(root, params.payloadPath, /\.json$/i)) : structuredClone(params.payload)
  if (!record(payload)) throw new Error('请提供本岗创作字段 payload，或项目内JSON稿件 payloadPath')
  return payload
}
async function submit(root: string, caller: WorkCaller, workRef: string, work: CrewWork, params: Record<string, unknown>, gateway: ProjectGateway) {
  const draft = draftPayload(root, params), savedPath = workPath(root, `drafts/${randomUUID()}.json`)
  atomicJson(savedPath, { caller, workRef, ...(params.action === 'stage' ? { part: params.part } : {}), payload: draft })
  try {
    if (params.action === 'stage') {
      const stage = stageShots(root, caller, workRef, work, params.part, draft)
      if (stage.status === 'staged') bindWork(root, caller, workRef)
      return { saved: true, savedPath, workRef, ...stage }
    }
    if (params.part !== undefined) throw new Error('暂存单批镜头用 action=stage 和 part；最终 submit 在 payload 中填 shotParts 与 groups')
    const staged = draft.shotParts !== undefined
    const input = staged ? assembleShotParts(root, caller, workRef, work, draft) : draft
    const payload = numberCreativePayload(input, caller.role, work.sources)
    let sourceDialogueNotices: Issue[] = []
    // Version values are exclusively supplied from this immutable input, never from "latest".
    delete payload.planVersion; delete payload.actingRevision; delete payload.templateVersion; delete payload.coverageVersion; delete payload.continuityVersion
    if (work.templateVersion === 2 || work.sources.director?.payload.templateVersion === 2) payload.templateVersion = 2
    if (work.coverageVersion === 1) payload.coverageVersion = 1
    if (work.continuityVersion === 1) payload.continuityVersion = 1
    if (caller.role === 'director') {
      if (!record(payload.handoff)) throw new Error('导演稿需要梗概、完整阐述和有原文依据的分析')
      if (readText(root, work.snapshotPath, /\.txt$/i) !== work.sourceText) throw new Error('固定原文快照已被改动，原稿已保留；请恢复该快照后继续，不套用当前剧本或其他轮次')
      payload.handoff.source = { path: work.snapshotPath }
      payload.handoff.sourceOrigin = work.source
      payload.handoff.analysis = resolveDirectorAnalysis(payload.handoff.analysis, payload.parentShotIds ?? [], work)
    } else if (caller.role !== 'art') {
      if (!work.sources.director) throw new Error('本次固定交接尚无正式导演成果，请由导演交接该场创作依据')
      payload.planVersion = work.sources.director.payload.planVersion
      if (caller.role === 'acting' && work.continuityVersion === 1 && payload.events
        && work.sources.director.payload.handoff?.source.path === work.snapshotPath) {
        const names = directorReferences(work.sources.director.payload).flatMap(ref => ref.category === 'character' && ref.name ? [ref.name] : [])
        const { missing, notices } = sourceDialogueCoverage(work.sourceText, work.source.startLine, names, payload.events)
        // Later edits can implement a user-authorized change to the original line.
        if (missing.length && !work.sources.acting) {
          return { saved: true, savedPath, status: 'needs_fields', workRef, issues: missing, sourceDialogueNotices: notices }
        }
        sourceDialogueNotices = [...missing, ...notices]
      }
      if (caller.role === 'cinematography') {
        if (!work.sources.acting) throw new Error('本次固定交接尚无正式表演成果，请取得表演完成后的交接引用')
        payload.actingRevision = work.sources.acting.revision
        if (staged) {
          const issues = checkShotAssembly(work, payload)
          if (issues.length) return { status: 'needs_fields', saved: true, savedPath, workRef, issues,
            note: '已暂存的批次仍在。只改分组或时间线可直接重新 submit，镜头变更用原 part 号修订对应批次。' }
        }
      }
    }
    const result = await crewDelivery('submit', { ...work.scope, role: caller.role, payload }, gateway, scope => directoryFor(root, scope),
      { autoRevision: true, expectedRevision: work.sources[caller.role]?.revision ?? 0,
        ...(caller.role === 'director' ? { expectedSourcesHash: digest(work.sources) } : {}) }) as CrewState & { saved?: boolean; receipt?: string; deliveredUnits?: string[]; waitingAssets?: string[] }
    // Invalid/stale drafts stay recoverable but must never rebind to an unrelated newer authoring task.
    if (['needs_fields', 'revision_conflict', 'stale_submission'].includes(result.status)) return { saved: true, savedPath, status: result.status, issues: result.issues, workRef, current: currentWork(root, work) }
    const state = readState(directoryFor(root, work.scope), work.scope)
    const next = { ...work, sources: structuredClone(state.sources), ...(state.handoffId ? { handoffId: state.handoffId } : {}) }
    const nextRef = saveWork(root, next); bindWork(root, caller, nextRef)
    return { saved: true, status: state.status, workRef: nextRef, issues: state.issues, deliveredUnits: result.deliveredUnits,
      ...(sourceDialogueNotices.length ? { sourceDialogueNotices } : {}),
      waitingAssets: result.waitingAssets, analysis: analysisTrace(state.sources, work.source),
      note: '本岗创作已保存；编号、版本、机械校验、画布读回与有界重试由程序处理。仅创作内容缺项或真实依赖变化需要本岗补充，不增加审核回合。' }
  } catch (error) {
    return { saved: true, savedPath, status: 'needs_fields', workRef, issues: [{ path: 'payload', message: error instanceof Error ? error.message : String(error) }] }
  }
}

/** Creative-only entry point; trusted native hook supplies caller identity and the exact turn's reference. */
export async function crewWork(params: Record<string, unknown>, gateway: ProjectGateway, rootFor = workRoot): Promise<unknown> {
  const caller = workCaller(params), root = rootFor(caller.projectId)
  return serializeWork(caller.projectId, async () => {
    if (params.action === 'start') return start(root, caller, params, gateway)
    const workRef = typeof params.workRef === 'string' ? params.workRef : boundWork(root, caller)
    if (!workRef) {
      if (params.action === 'read') return discovery(root, caller.projectId)
      throw new Error('当前原生任务没有固定制作引用，未提交；请读取该任务交接资料，不使用最近一轮猜测')
    }
    const work = readWork(root, caller.projectId, workRef)
    if (params.action === 'read') {
      const draft = params.view !== 'source' && cameraDraftProgress(root, caller, workRef, work, params.resumeDraft)
      bindWork(root, caller, workRef)
      return { ...view(root, caller, workRef, work, params.view === 'source'), ...(draft ? { staged: draft } : {}) }
    }
    if (params.action === 'stage' || params.action === 'submit') return submit(root, caller, workRef, work, params, gateway)
    throw new Error('创作工具 action 使用 start、read、stage 或 submit')
  })
}
