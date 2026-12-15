import type { CrewRole } from './crewDeliveryContract'
import { crewTemplateGuide } from './crewTemplateGuide'
import type { CrewWork } from './crewWorkStore'

// Hermes read_file limits individual lines. Keep short records together, but
// break large records at JSON boundaries without changing any authored string.
function compactJson(value: unknown): string {
  const text = JSON.stringify(value)
  if (text.length <= 1_800) return text
  if (Array.isArray(value)) return '[' + value.map(compactJson).join(',\n') + ']'
  return JSON.stringify(value, null, 1).replace(/^ +/gm, '')
}

// A parent can be discussed by several analysis rows. List its links once,
// using one-based analysis positions. Full analysisTrace stays on submit.
function traceIndex({ sources }: CrewWork) {
  const rows = new Map<string, { parentShotId: string; analysis: number[]; eventIds: string[]; shotIds: string[] }>()
  sources.director?.payload.handoff?.analysis?.forEach(({ parentShotIds }, index) => {
    for (const parentShotId of parentShotIds) {
      if (!rows.has(parentShotId)) rows.set(parentShotId, { parentShotId, analysis: [], eventIds: [], shotIds: [] })
      rows.get(parentShotId)!.analysis.push(index + 1)
    }
  })
  for (const event of sources.acting?.payload.events ?? []) rows.get(event.parentShotId)?.eventIds.push(event.id)
  for (const shot of sources.cinematography?.payload.shots ?? []) rows.get(shot.parentShotId)?.shotIds.push(shot.id)
  return [...rows.values()]
}

export function crewWorkView(work: CrewWork, role: CrewRole, current: object) {
  const director = work.sources.director?.payload
  const parts = [`# ${work.sceneLabel}\n\n原文：${work.source.path}，第${work.source.startLine}–${work.source.endLine}行。`]
  if (work.templateVersion === 2 || director?.templateVersion === 2) {
    parts.push('# 本轮模板与本岗填写范围\n\n' + crewTemplateGuide(role, work.coverageVersion, work.continuityVersion))
  }
  parts.push(
    '# 同一制作的当前状态（下文为所选固定快照）\n\n' + compactJson(current) +
    '\n\n旧快照中的空字段不表示岗位当前尚未交付。已交付且无新创作要求时汇报完成，不重开、补派或为校对旧文重交。需要当前成果时读取 current.workRef；历史原文与本快照保持不变。',
    '# 导演梗概与阐述\n\n' + (director?.handoff?.synopsis ?? '导演尚未提交') + '\n\n' + (director?.handoff?.notes ?? ''),
    '# 原文依据与表达意图\n\n' + compactJson(director?.handoff?.analysis ?? []),
    '# 导演分镜与空间\n\n' + compactJson({ parentShotIds: director?.parentShotIds, contexts: director?.contexts, shotBriefs: director?.shotBriefs }),
  )
  if (role === 'director' || role === 'acting') parts.push('# 本场准确原文\n\n' + work.sourceText)
  if (role === 'director' || role === 'cinematography') {
    parts.push('# 表演成果\n\n' + compactJson(work.sources.acting?.payload.events ?? null),
      '# 美术成果\n\n' + compactJson(work.sources.art?.payload.assets ?? null))
  }
  const own = work.sources[role]?.payload
  if (role !== 'director' && own) {
    const {
      planVersion: _planVersion, actingRevision: _actingRevision, templateVersion: _templateVersion,
      coverageVersion: _coverageVersion, continuityVersion: _continuityVersion, ...creative
    } = own
    parts.push('# 本岗已保存创作\n\n' + compactJson(creative))
  }
  if (director?.handoff?.analysis?.length) {
    parts.push('# 原文到表演及镜头的落实记录\n\nanalysis 对应上方原文依据的顺序，从 1 起。\n' + compactJson(traceIndex(work)))
  }
  const full = parts.join('\n\n')
  // Avoid making a medium-length scene take two tools. For larger views only
  // include complete sections and point to the exact first unread file line.
  if (full.length <= 24_000) return { full, content: full, note: '本次交接已完整提供，无需重读文件。派工由项目插件自动附此引用。' }
  let end = 0
  for (const part of parts) {
    if (end + part.length + 2 > 16_000) break
    end += part.length + 2
  }
  const content = full.slice(0, end)
  const nextLine = content.split('\n').length
  return { full, content, note: `资料未完，使用 read_file 从 path 第 ${nextLine} 行起接着读（offset=${nextLine}）。已展示部分无需重读。派工由项目插件自动附此引用。` }
}
