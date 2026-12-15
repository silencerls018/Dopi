import fs from 'node:fs'
import { atomicJson, digest } from './crewDeliveryStore'
import { validateShotDraft, validateSubmission, type CrewPayload, type Issue } from './crewDeliveryContract'
import { composeCrewPrompts } from './crewPromptComposer'
import { workPath, type CrewWork, type WorkCaller } from './crewWorkStore'
import { numberCreativePayload } from './crewWorkPayload'

type Row = Record<string, unknown>
const record = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const validPart = (v: unknown): v is Row[] => Array.isArray(v) && v.length > 0 && v.every(record)
const partFile = (root: string, caller: WorkCaller, workRef: string) =>
  workPath(root, `parts/${workRef}/${digest(caller)}.json`)

function readParts(root: string, caller: WorkCaller, workRef: string, work: CrewWork): Row[][] {
  if (caller.role !== 'cinematography' || work.continuityVersion !== 1 || !work.sources.acting || !work.sources.director) {
    throw new Error('分批摄影需读取本轮正式导演及表演成果，仅供接戏格式的摄影岗位使用')
  }
  const file = partFile(root, caller, workRef)
  if (!fs.existsSync(file)) return []
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (saved?.workRef !== workRef || !record(saved.caller) || digest(saved.caller) !== digest(caller)
    || !Array.isArray(saved.parts) || !saved.parts.every(validPart)) throw new Error('摄影暂存与本轮身份不符或数据损坏，原稿已保留')
  return saved.parts
}

function summary(parts: Row[][]) {
  let count = 0, seconds = 0
  const ranges = parts.map((rows, i) => {
    const first = count + 1
    count += rows.length
    seconds += rows.reduce((sum, shot) => sum + Number(shot.duration), 0)
    return { part: i + 1, first, last: count }
  })
  return { shotParts: parts.length, shots: count, seconds, ranges }
}

// A new Hermes turn (including a compressed session) may explicitly resume
// an exact draft of this immutable work. Never choose a "latest" branch.
export function cameraDraftProgress(root: string, caller: WorkCaller, workRef: string, work: CrewWork, resume?: unknown) {
  if (resume !== undefined && (caller.role !== 'cinematography' || typeof resume !== 'string' || !/^[a-f0-9]{64}$/.test(resume))) {
    throw new Error('请由摄影使用该次交接 read 列出的准确 resumeDraft')
  }
  if (!['cinematography', 'director'].includes(caller.role) || !work.sources.acting || work.continuityVersion !== 1) return
  const directory = workPath(root, 'parts/' + workRef)
  const candidates = []
  let parts = caller.role === 'cinematography' ? readParts(root, caller, workRef, work) : []
  if (!parts.length || resume !== undefined) {
    let selected: Row[][] | undefined
    for (const name of fs.existsSync(directory) ? fs.readdirSync(directory) : []) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue
      const file = workPath(root, `parts/${workRef}/${name}`)
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (saved?.workRef !== workRef || saved.caller?.projectId !== caller.projectId || saved.caller.role !== 'cinematography'
          || digest(saved.caller) + '.json' !== name || !Array.isArray(saved.parts) || !saved.parts.every(validPart)) continue
        const resumeDraft = digest(saved)
        candidates.push({ resumeDraft, ...summary(saved.parts), updatedAt: fs.statSync(file).mtime.toISOString() })
        if (resumeDraft === resume) selected = saved.parts
      } catch { /* A damaged alternate draft must not prevent reading the fixed brief. */ }
    }
    if (resume !== undefined) {
      if (!selected) throw new Error('找不到该版本暂存稿，请重新 read 核对本次交接的草稿')
      if (parts.length && digest(parts) !== digest(selected)) throw new Error('当前轮次已有不同的摄影暂存，不能覆盖')
      parts = selected
    }
  }
  if (!parts.length) return candidates.length ? { candidates, note: '仅暂存，未交付。摄影确认是同一任务后用 read 加 resumeDraft 接续，不重复派工。' } : undefined
  const shots = numberCreativePayload({ shots: parts.flat() }, 'cinematography', work.sources).shots!
  if (resume !== undefined) atomicJson(partFile(root, caller, workRef), { caller, workRef, parts })
  return { ...summary(parts), nextPart: parts.length + 1,
    timing: shots.map(s => ({ id: s.id, duration: s.duration, eventIds: s.eventIds })),
    lastEnd: shots.at(-1)?.worldContinuity?.end, lastAxis: shots.at(-1)?.spatialContinuity }
}

/** Batches are authoring boundaries only. Validate the whole prefix on replacement
 * so a change in an earlier batch cannot silently invalidate a later handoff. */
export function stageShots(root: string, caller: WorkCaller, workRef: string, work: CrewWork, part: unknown, draft: Row) {
  const parts = readParts(root, caller, workRef, work)
  if (!Number.isSafeInteger(part) || Number(part) < 1 || Number(part) > parts.length + 1) {
    throw new Error(`part 从1顺序暂存，下一批为 ${parts.length + 1}，修订请重交原批号`)
  }
  if (!validPart(draft.shots) || Object.keys(draft).some(key => key !== 'shots')) throw new Error('stage 仅交 payload={shots:[本批镜头]}，groups 在最终 submit 时一次提交')
  parts[Number(part) - 1] = draft.shots
  let payload: CrewPayload
  try { payload = numberCreativePayload({ shots: parts.flat() }, 'cinematography', work.sources) }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const path = /^payload\.shots\[\d+\][^\s]*/.exec(message)?.[0] ?? 'payload'
    return { status: 'needs_fields', issues: locateIssues([{ path, message }], parts) }
  }
  const issues = validateShotDraft({ ...payload, templateVersion: 2, coverageVersion: 1, continuityVersion: 1,
    planVersion: work.sources.director!.payload.planVersion, actingRevision: work.sources.acting!.revision })
  if (!issues.length) {
    const events = work.sources.acting!.payload.events ?? []
    const parents = work.sources.director!.payload.parentShotIds ?? []
    let next = 0, parent = -1
    for (const [i, shot] of payload.shots!.entries()) {
      const at = `payload.shots[${i}]`
      const position = parents.indexOf(shot.parentShotId)
      if (position < 0 || position < parent) issues.push({ path: at + '.parentShotId', message: '按导演父镜头顺序创作，核对所属父镜' })
      parent = position
      if (!shot.environmentOnly && !shot.spatialContinuity) issues.push({ path: at + '.spatialContinuity', message: '人物镜需要机位侧及视线依据' })
      for (const id of shot.eventIds) {
        if (events[next]?.id !== id) {
          issues.push({ path: at + '.eventIds', message: `表演须按顺序唯一归属。此处应接 ${events[next]?.id ?? '[]'}，跨镜续演无新事件填 []` })
          break
        }
        if (events[next].parentShotId !== shot.parentShotId) issues.push({ path: at + '.parentShotId', message: `事件 ${id} 归属于 ${events[next].parentShotId}` })
        next++
      }
      if (issues.length) break
    }
  }
  if (issues.length) return { status: 'needs_fields', issues: locateIssues(issues, parts) }
  // Keep the original shorthand so earlier edits flow through later cuts.
  // Freeze auto-assigned ownership and ids across subsequent appends.
  let index = 0
  for (const rows of parts) for (const row of rows) {
    const shot = payload.shots![index++]
    row.id ??= shot.id
    row.eventIds ??= shot.eventIds
  }
  atomicJson(partFile(root, caller, workRef), { caller, workRef, parts })
  return { status: 'staged', ...summary(parts), nextPart: parts.length + 1,
    note: '已暂存，尚未上画布。继续 stage 下一批，或 submit 只交 payload={shotParts:已存批数,groups:[...]}，shotIndexes 采用全场镜号。' }
}

function locateIssues(issues: Issue[], parts: Row[][]) {
  const { ranges } = summary(parts)
  return issues.map(issue => {
    const match = /^payload\.shots\[(\d+)\]/.exec(issue.path)
    if (!match) return issue
    const number = Number(match[1]) + 1
    const range = ranges.find(r => r.last >= number)
    return range ? { ...issue, part: range.part, shotInPart: number - range.first + 1 } : issue
  })
}

export function assembleShotParts(root: string, caller: WorkCaller, workRef: string, work: CrewWork, draft: Row) {
  const parts = readParts(root, caller, workRef, work)
  if (!parts.length || draft.shotParts !== parts.length || 'shots' in draft) throw new Error(
    `当前固定交接已暂存 ${parts.length} 批。shotParts 要等于已存批数，不能与 shots 混用`)
  const { shotParts: _count, ...rest } = draft
  return { ...rest, shots: parts.flat() }
}

// A bad final timeline must not publish half a scene or advance the immutable
// reference that owns the saved shots. Asset readiness is still handled on delivery.
export function checkShotAssembly(work: CrewWork, payload: CrewPayload): Issue[] {
  const cinematography = { role: 'cinematography' as const, revision: (work.sources.cinematography?.revision ?? 0) + 1, payload }
  const issues = validateSubmission(cinematography)
  if (issues.length) return issues
  const scene = composeCrewPrompts({ ...work.sources, cinematography })
  return [...scene.issues, ...scene.units.flatMap(unit => unit.issues)]
    .filter(issue => /^(?:cinematography|shots|payload)\./.test(issue.path))
}
