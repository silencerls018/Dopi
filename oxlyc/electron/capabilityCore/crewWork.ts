import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { crewDelivery } from './crewDelivery'
import { atomicJson, digest, readState, scopeKey, type CrewScope, type CrewState } from './crewDeliveryStore'
import { analysisTrace, resolveDirectorAnalysis } from './crewAnalysis'
import { bindWork, boundWork, readWork, saveWork, serializeWork, sha256, workCaller, workPath, workRoot, type CrewWork, type WorkCaller } from './crewWorkStore'
import type { ProjectGateway } from './gateway'
import { legacyWorkChoices } from './crewWorkLegacy'
import { numberCreativePayload } from './crewWorkPayload'
import { crewTemplateGuide } from './crewTemplateGuide'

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
function start(root: string, caller: WorkCaller, params: Record<string, unknown>) {
  if (caller.role !== 'director') throw new Error('制作由导演开始；本岗使用收到的固定制作引用读取创作依据')
  if (!record(params.source) || typeof params.source.path !== 'string') throw new Error('请选择本次剧本的真实项目内路径及所需行范围')
  const original = readText(root, params.source.path, /\.(txt|md|markdown)$/i), lines = original.split(/\r?\n/)
  const startLine = params.source.startLine ?? 1, endLine = params.source.endLine ?? lines.length
  if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || Number(startLine) < 1 || Number(endLine) < Number(startLine) || Number(endLine) > lines.length) throw new Error('本场原文行范围无效')
  const source = { path: params.source.path, startLine: Number(startLine), endLine: Number(endLine) }
  const sourceText = lines.slice(source.startLine - 1, source.endLine).join('\n')
  const sceneLabel = typeof params.sceneLabel === 'string' && params.sceneLabel.trim() ? params.sceneLabel.trim() : path.basename(source.path)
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
    source, sourceText, snapshotPath, sceneLabel, sources: {}, createdAt: new Date().toISOString(), templateVersion: 2, coverageVersion: 1 }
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
  const director = work.sources.director?.payload
  const parts = [`# ${work.sceneLabel}`, `原文：${work.source.path}，第${work.source.startLine}–${work.source.endLine}行。`,
    '# 同一制作的当前状态（下文为所选固定快照）', JSON.stringify(current),
    '旧快照中的空字段不表示岗位当前尚未交付。已交付且无新创作要求时汇报完成，不重开、补派或为校对旧文重交。需要当前成果时读取 current.workRef；历史原文与本快照保持不变。',
    '# 导演梗概与阐述', director?.handoff?.synopsis ?? '导演尚未提交', director?.handoff?.notes ?? '',
    '# 原文依据与表达意图', JSON.stringify(director?.handoff?.analysis ?? [], null, 2),
    '# 导演分镜与空间', JSON.stringify({ parentShotIds: director?.parentShotIds, contexts: director?.contexts, shotBriefs: director?.shotBriefs }, null, 2)]
  if (caller.role === 'director' || caller.role === 'acting') parts.push('# 本场准确原文', work.sourceText)
  if (caller.role === 'director' || caller.role === 'cinematography') parts.push('# 表演成果', JSON.stringify(work.sources.acting?.payload.events ?? null, null, 2), '# 美术成果', JSON.stringify(work.sources.art?.payload.assets ?? null, null, 2))
  if (caller.role !== 'director' && work.sources[caller.role]) {
    const own = structuredClone(work.sources[caller.role]!.payload)
    delete own.planVersion; delete own.actingRevision; delete own.templateVersion; delete own.coverageVersion
    parts.push('# 本岗已保存创作', JSON.stringify(own, null, 2))
  }
  if (work.templateVersion === 2 || director?.templateVersion === 2) parts.push('# 本轮模板与本岗填写范围', crewTemplateGuide(caller.role, work.coverageVersion))
  if (director?.handoff?.analysis?.length) parts.push('# 原文到表演及镜头的落实记录', JSON.stringify(analysisTrace(work.sources, work.source), null, 2))
  const content = sourceOnly ? work.sourceText : parts.join('\n\n'), relative = `.oxlyc/crew-work/views/${workRef}-${sourceOnly ? 'source' : caller.role}.md`
  const file = resolveWorkspaceRelativePath(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content, 'utf8')
  return { workRef, current, source: work.source, path: relative, content: content.slice(0, 16_000), complete: content.length <= 16_000,
    totalCharacters: content.length, note: '固定版本创作资料；较长全文已保存到 path，可直接读文件，无需维护分页或版本参数。派工由项目插件自动附此引用。' }
}

function draftPayload(root: string, params: Record<string, unknown>): Record<string, unknown> {
  if (params.payload !== undefined && params.payloadPath !== undefined) throw new Error('payload 与 payloadPath 只使用一种')
  const payload = typeof params.payloadPath === 'string' ? JSON.parse(readText(root, params.payloadPath, /\.json$/i)) : structuredClone(params.payload)
  if (!record(payload)) throw new Error('请提供本岗创作字段 payload，或项目内JSON稿件 payloadPath')
  return payload
}
async function submit(root: string, caller: WorkCaller, workRef: string, work: CrewWork, params: Record<string, unknown>, gateway: ProjectGateway) {
  const draft = draftPayload(root, params), savedPath = workPath(root, `drafts/${randomUUID()}.json`)
  atomicJson(savedPath, { caller, workRef, payload: draft })
  try {
    const payload = numberCreativePayload(draft, caller.role, work.sources)
    // Version values are exclusively supplied from this immutable input, never from "latest".
    delete payload.planVersion; delete payload.actingRevision; delete payload.templateVersion; delete payload.coverageVersion
    if (work.templateVersion === 2 || work.sources.director?.payload.templateVersion === 2) payload.templateVersion = 2
    if (work.coverageVersion === 1) payload.coverageVersion = 1
    if (caller.role === 'director') {
      if (!record(payload.handoff)) throw new Error('导演稿需要梗概、完整阐述和有原文依据的分析')
      if (readText(root, work.snapshotPath, /\.txt$/i) !== work.sourceText) throw new Error('固定原文快照已被改动，原稿已保留；请恢复该快照后继续，不套用当前剧本或其他轮次')
      payload.handoff.source = { path: work.snapshotPath }
      payload.handoff.sourceOrigin = work.source
      payload.handoff.analysis = resolveDirectorAnalysis(payload.handoff.analysis, payload.parentShotIds ?? [], work)
    } else if (caller.role !== 'art') {
      if (!work.sources.director) throw new Error('本次固定交接尚无正式导演成果，请由导演交接该场创作依据')
      payload.planVersion = work.sources.director.payload.planVersion
      if (caller.role === 'cinematography') {
        if (!work.sources.acting) throw new Error('本次固定交接尚无正式表演成果，请取得表演完成后的交接引用')
        payload.actingRevision = work.sources.acting.revision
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
    if (params.action === 'start') return start(root, caller, params)
    const workRef = typeof params.workRef === 'string' ? params.workRef : boundWork(root, caller)
    if (!workRef) {
      if (params.action === 'read') return discovery(root, caller.projectId)
      throw new Error('当前原生任务没有固定制作引用，未提交；请读取该任务交接资料，不使用最近一轮猜测')
    }
    const work = readWork(root, caller.projectId, workRef)
    if (params.action === 'read') { bindWork(root, caller, workRef); return view(root, caller, workRef, work, params.view === 'source') }
    if (params.action === 'submit') return submit(root, caller, workRef, work, params, gateway)
    throw new Error('创作工具 action 使用 start、read 或 submit')
  })
}
