import { annotateModelProps } from '../shared/drama/productionRules'
import { mergeBreakdownUnit, record, type RawProject } from '../shared/drama/originalBreakdownMerge'
import type { BreakdownUnit } from '../shared/drama/originalBreakdownUnits'
import { DramaSubmissionRepair } from '../shared/dramaSubmissionRepair'
import { includeProjectReferences } from './analysisCatalog'
import { digest, saveAnalysisTask, type AnalysisTask } from './analysisStore'
import { renderVerifiedMasterTable } from './originalSkill'

function merge(task: AnalysisTask, before: RawProject | null, unit: BreakdownUnit, payload: RawProject) {
  const base = includeProjectReferences(payload, before, task.existingRaw, task.profile)
  return mergeBreakdownUnit(base, annotateModelProps(payload, base), unit.text, task.profile, task.mode === 'analysis', true).raw
}

function savedUnitDraft(task: AnalysisTask, unitId: string) {
  if (task.failedUnit) return task.failedUnit.unitId === unitId ? task.failedUnit.payload : undefined
  return task.submissions?.[unitId] ?? (task.units[task.completed]?.id === unitId ? task.failedFinal?.payload : undefined)
}

export function recoveryInfo(task: AnalysisTask) {
  if (task.failedUnit) {
    const { unitId, error } = task.failedUnit
    return { revision: task.revision, reason: error,
      units: [{ unitId, draftPath: 'repair/' + unitId + '/draft.json', sourcePath: 'repair/' + unitId + '/source.txt' }],
      guide: '本段校验失败，工作稿已保存。按 reason 核对出错字段，需要时用 material 读取本段 draftPath 和 sourcePath。' +
        '用同一 taskId 和 unitId 提交 payload:{repairRevision:revision,fields:{字段名:该字段的完整新值}}。保留该字段内其余条目，程序会从草稿取回其他字段。' }
  }
  if (!task.failedFinal) return
  const reason = task.failedFinal.error
  const scene = /第\s*([^\s]+)\s*场/u.exec(reason)?.[1] ?? /source_check\[([^\]]+)\]/u.exec(reason)?.[1]
  const units = task.units.flatMap(unit => {
    const payload = savedUnitDraft(task, unit.id)
    if (!payload) return []
    const matchesScene = scene && Array.isArray(payload.scene_index) && payload.scene_index.some(s => String(s?.sc) === scene)
    return [{ unitId: unit.id, ...(matchesScene && { matchesScene: scene }),
      draftPath: 'repair/' + unit.id + '/draft.json', sourcePath: 'repair/' + unit.id + '/source.txt' }]
  })
  const affected = units.filter(unit => unit.matchesScene).map(unit => unit.unitId)
  const latestError = task.error?.endsWith(recoveryHint) ? task.error.slice(0, -recoveryHint.length) : task.error
  return { revision: task.revision, reason, units,
    ...(latestError && latestError !== reason && { lastAttemptError: latestError }),
    ...(!task.submissions && task.completed > 0 && { legacyDraft: '旧版任务仅保存了已交各段的合并结果。可修订此处列出的末段；若报错属于更早的段，请说明卡点并结束本轮。' }),
    guide: [
      '末段工作稿已保存，当前步骤是修订总表校验发现的问题。' +
        (affected.length ? '第 ' + scene + ' 场对应 ' + affected.join('、') + '。' : '根据 reason 和各段资料确定要修订的分段。'),
      '在当前 taskId 用 material 按页读完该段的 draftPath 与 sourcePath。以 draft.json 中的完整分段稿为底稿，按原文只修正出错字段，保留其他字段。',
      'source_check 是以原场号为键的对象，每个值为本场摘句记录数组。保留原始对象及记录结构。' +
        (latestError && latestError !== reason ? '同时核对 lastAttemptError 所示的上次提交错误。' : ''),
      '局部修订用 submit(taskId,unitId,payload:{repairRevision:revision,fields:{要更正的字段:该字段的完整新值}})。例如仅补摘句时只传 fields.source_check，保留该字段已有的全部场号和摘句。程序从已保存的分段稿取回其余字段及其他分段，再用已保存的末段校验。',
      '校验中的“工作稿多列”表示登记表与摘句清单不一致。回读原文：有登场或使用依据就保留原登记并补相应摘句及清单；原文确无依据时才修正登记。需要整段替换时仍可传 payload:{repairRevision:revision,draft:修正后的完整分段对象}。',
      '相同修订再次被拒绝且缺少新的原文依据时，告知用户具体卡点和已保存进度。',
    ].join(' ') }
}

export function readRecoveryMaterial(task: AnalysisTask, path: string) {
  if (!task.failedFinal && !task.failedUnit) return
  const unit = task.units.find(u => path === 'repair/' + u.id + '/draft.json' || path === 'repair/' + u.id + '/source.txt')
  if (!unit) return
  const draft = savedUnitDraft(task, unit.id)
  if (!draft) return
  return path.endsWith('source.txt') ? unit.text : JSON.stringify(draft)
}

const recoveryHint = ' 保留本次任务与剧本原文，用同一 taskId 查询 status.recovery 以修正出错分段；相同稿件无需重交。'
const segmentFields = new Set(['meta', 'roles', 'scene_index', 'rows', 'assets', 'source_check', 'looks', 'canon', 'asset_versions', 'look_edits', 'prop_edits'])

function fieldRepairHint(revision: number) {
  return ' 用同一 taskId、unitId 提交 payload:{repairRevision:' + revision +
    ',fields:{出错的顶层字段:完整新值}}。需要草稿和原文时读取 status.recovery。'
}

function prepareSubmission(task: AnalysisTask, unit: BreakdownUnit, input: unknown) {
  const envelope = record(input, '本段工作稿')
  const repairing = Object.hasOwn(envelope, 'repairRevision')
  const fieldEdit = Object.hasOwn(envelope, 'fields')
  if (fieldEdit && !repairing) throw new Error('局部修订需要原任务的 repairRevision，请读取 status.recovery')
  if (repairing && Object.keys(envelope).some(key => key !== 'repairRevision' && key !== 'draft' && key !== 'fields'))
    throw new Error('修订字段请放在 payload.fields 内；整段稿请放在 payload.draft 内')
  const repairDigest = repairing ? digest(envelope) : undefined
  if (repairing && task.lastUnitRepair?.unitId === unit.id && task.lastUnitRepair.digest === repairDigest) return
  const currentRevision = (task.failedFinal || task.failedUnit) && task.revision === envelope.repairRevision
  if (fieldEdit && !currentRevision) throw new Error('修订版本已变化，请读取同一任务的 status.recovery')
  if (repairing && task.failedUnit && task.failedUnit.unitId !== unit.id)
    throw new Error('只能修订 status.recovery 中的当前分段')
  let payload = envelope
  if (fieldEdit) {
    if (Object.hasOwn(envelope, 'draft')) throw new Error('一次修订只能提交 fields 或 draft 其中之一')
    const base = savedUnitDraft(task, unit.id)
    if (!base) throw new Error('这段没有已保存的独立工作稿，请读取 status.recovery 核对可修订分段')
    const fields = record(envelope.fields, '修订字段 fields')
    const keys = Object.keys(fields)
    if (!keys.length || keys.some(key => ['__proto__', 'constructor', 'prototype'].includes(key) ||
      (!Object.hasOwn(base, key) && !(task.failedUnit && segmentFields.has(key)))))
      throw new Error('fields 只接受分段稿的顶层字段，请读取 recovery 的 draftPath 核对')
    payload = { ...base, ...fields }
  } else if (repairing) {
    payload = record(envelope.draft, '修订后的完整分段稿')
  }
  if (Buffer.byteLength(JSON.stringify(payload)) > 8 * 1024 * 1024) throw new Error('单段工作稿超过 8 MB')
  const receipt = digest(payload)
  if (task.receipts[unit.id] === receipt) {
    if (repairing && task.failedFinal) throw new Error(task.failedFinal.error + recoveryHint)
    return
  }
  if (repairing && !currentRevision) throw new Error('修订版本已变化，请读取同一任务的 status.recovery')
  const pending = task.units[task.completed]
  const prior = unit.id !== pending?.id
  if (!pending || task.status !== 'collecting' || (prior && (!repairing || !task.submissions?.[unit.id])))
    throw new Error('该分段已提交或顺序有变化，请先读取当前进度')
  if (!prior && task.failedFinal && digest(task.failedFinal.payload) === receipt)
    throw new Error(task.failedFinal.error + recoveryHint)
  return { payload, pending, prior, receipt, repairDigest, repairing }
}

export async function submitAnalysisUnit(root: string, task: AnalysisTask, unitId: unknown, input: unknown) {
  const unit = task.units.find(unit => unit.id === unitId)
  if (!unit) throw new Error('分段编号无效')
  const repair = (message: string, performed: DramaSubmissionRepair['performed'], cause: unknown) =>
    new DramaSubmissionRepair(message, task.taskId, unit.id, task.revision, performed, cause)
  let prepared
  try {
    prepared = prepareSubmission(task, unit, input)
  } catch (error) {
    // Pure input checks made no changes. Never infer recoverability from an error string.
    if (error instanceof Error && task.status === 'collecting' && (task.failedUnit || task.failedFinal) && savedUnitDraft(task, unit.id))
      throw repair(error.message, 'draft_retained', error)
    throw error
  }
  if (!prepared) return
  const { payload, pending, prior, receipt, repairDigest, repairing } = prepared
  const finalPayload = prior ? task.failedFinal!.payload : payload
  let before = task.raw
  let raw: RawProject | undefined
  // Only cache segment validation here. Renderer timeouts and I/O failures must remain retryable.
  if (!task.failedFinal) {
    try {
      raw = merge(task, before, pending, finalPayload)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      // A draft rejected by an older checker can now be valid. Only recheck on
      // explicit submission, and never bump the revision for an unchanged failure.
      if (task.failedUnit && digest(task.failedUnit.payload) === receipt)
        throw repair(reason + ' 本段工作稿已保存。' + fieldRepairHint(task.revision), 'draft_retained', error)
      // A partial probe sent as a fresh draft must not overwrite the draft being repaired.
      if (task.failedUnit && !repairing)
        throw repair(reason + ' 已保留上次的分段工作稿。' + fieldRepairHint(task.revision), 'draft_retained', error)
      task.failedUnit = { unitId: pending.id, payload: finalPayload, error: reason }
      task.error = reason
      saveAnalysisTask(root, task)
      throw repair(reason + ' 本段工作稿已保存。' + fieldRepairHint(task.revision), 'draft_saved', error)
    }
  }
  // A rejected re-merge leaves the last saved draft untouched. The renderer
  // must independently confirm a checker rejection before issuing a repair receipt.
  let draftOutcome: DramaSubmissionRepair['performed'] | undefined = task.failedFinal ? 'draft_retained' : undefined
  try {
    if (prior) {
      before = null
      for (const accepted of task.units.slice(0, task.completed)) {
        const draft = accepted.id === unit.id ? payload : task.submissions![accepted.id]
        before = merge(task, before, accepted, draft)
      }
    }
    raw ??= merge(task, before, pending, finalPayload)
    draftOutcome = undefined
    const last = task.completed + 1 === task.total
    if (last && task.mode === 'full') {
      try {
        const verified = await renderVerifiedMasterTable(raw, task.units.map(u => u.text).join(''))
        raw = verified.raw
        task.html = verified.html
      } catch (error) {
        // Only cache checker rejections. Timeouts and runtime errors remain retryable.
        if (!(error instanceof Error) || !/\[ERROR\]|原文标题找不到|工作稿漏列原文场次|原文场号 .+ 重复/u.test(error.message)) throw error
        if (prior) {
          task.raw = before
          task.submissions![unit.id] = payload
          task.receipts[unit.id] = receipt
        }
        task.failedFinal = { payload: finalPayload, error: error.message }
        delete task.failedUnit
        draftOutcome = 'draft_saved'
        throw new Error(error.message + recoveryHint, { cause: error })
      }
    }
    if (repairDigest) task.lastUnitRepair = { unitId: unit.id, digest: repairDigest }
    task.raw = raw
    delete task.failedUnit
    task.completed++
    task.receipts[unit.id] = receipt
    task.receipts[pending.id] = digest(finalPayload)
    if (last) {
      task.status = task.mode === 'full' ? 'ready' : 'analysis'
      delete task.submissions
      delete task.failedFinal
    } else if (task.submissions) {
      task.submissions[unit.id] = payload
    }
    delete task.error
  } catch (error) {
    task.error = error instanceof Error ? error.message : String(error)
    saveAnalysisTask(root, task)
    const message = repairing && task.failedFinal
      ? task.error + ' 当前修订号 ' + task.revision + '，请读取 status.recovery 后按最新版本提交。' : task.error
    if (draftOutcome) throw repair(message, draftOutcome, error)
    if (repairing && task.failedFinal) throw new Error(message, { cause: error })
    throw error
  }
  saveAnalysisTask(root, task)
}
