import type { CrewSources } from './crewPromptComposer'
import type { CrewWork, WorkSource } from './crewWorkStore'

export type DirectorAnalysis = {
  source: { startLine: number; endLine: number; quote?: string }
  interpretation: string; intent: string; parentShotIds: string[]
}
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim()

/** Verify citations and references, never grade an interpretation or invent an acting/camera choice. */
export function resolveDirectorAnalysis(value: unknown, parents: string[], work: Pick<CrewWork, 'source' | 'sourceText'>): DirectorAnalysis[] {
  if (!Array.isArray(value) || !value.length) throw new Error('导演分析需提供关键原文依据、解读、表达意图及对应父镜头；没有潜台词时说明本场实际叙事意图，不编造隐藏含义')
  const lines = work.sourceText.split(/\r?\n/)
  return value.map((row, index) => {
    const source = row?.source
    if (!source || !Number.isSafeInteger(source.startLine) || !Number.isSafeInteger(source.endLine)
      || source.startLine < work.source.startLine || source.endLine < source.startLine || source.endLine > work.source.endLine) {
      throw new Error(`analysis[${index}].source 的行范围须落在本次固定原文内`)
    }
    const excerpt = lines.slice(source.startLine - work.source.startLine, source.endLine - work.source.startLine + 1).join('\n')
    // A pasted scene may be one physical line. A verbatim passage within that
    // line is a valid citation; requiring the entire line caused repair loops.
    if (source.quote !== undefined && (!nonempty(source.quote) || !excerpt.includes(source.quote))) throw new Error(`analysis[${index}].source.quote 与固定原文不符；省略 quote 可由程序准确摘录`)
    const quote = source.quote ?? excerpt
    if (!nonempty(row.interpretation) || !nonempty(row.intent) || !Array.isArray(row.parentShotIds) || !row.parentShotIds.length
      || row.parentShotIds.some((id: unknown) => !nonempty(id) || !parents.includes(id)) || new Set(row.parentShotIds).size !== row.parentShotIds.length) {
      throw new Error(`analysis[${index}] 须包含解读、可见可听的表达意图及现有父镜头引用`)
    }
    return { source: { startLine: source.startLine, endLine: source.endLine, quote }, interpretation: row.interpretation, intent: row.intent, parentShotIds: [...row.parentShotIds] }
  })
}

/** A trace of authored material, not an extra approval step or a semantic quality score. */
export function analysisTrace(sources: CrewSources, origin?: WorkSource) {
  return (sources.director?.payload.handoff?.analysis ?? []).map(analysis => ({
    source: { path: origin?.path ?? sources.director?.payload.handoff?.sourceOrigin?.path, ...analysis.source },
    interpretation: analysis.interpretation, intent: analysis.intent, parentShotIds: analysis.parentShotIds,
    performance: (sources.acting?.payload.events ?? []).filter(event => analysis.parentShotIds.includes(event.parentShotId)).map(event => ({ id: event.id, text: event.text })),
    cinematography: (sources.cinematography?.payload.shots ?? []).filter(shot => analysis.parentShotIds.includes(shot.parentShotId)).map(shot => ({ id: shot.id, eventIds: shot.eventIds, framing: shot.framing, movement: shot.movement, lens: shot.lens, sound: shot.sound,
      ...(shot.focus !== undefined ? { focus: shot.focus, cameraPosition: shot.cameraPosition, opening: shot.opening, endFraming: shot.endFraming, lighting: shot.lighting, lightingChange: shot.lightingChange } : {}),
    })),
  }))
}
