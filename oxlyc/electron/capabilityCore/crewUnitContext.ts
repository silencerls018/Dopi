import type { Context, CrewPayload, Issue, Reference, Shot, ShotBrief, Unit } from './crewDeliveryContract'

/** Project only authored facts for this group; never ask the director to name output units. */
export function resolveCrewUnitContext(director: CrewPayload | undefined, group: Unit, shots: Shot[], issues: Issue[]): Context | undefined {
  if (!director?.contexts && !director?.shotBriefs) {
    const legacy = director?.units?.find(c => c.id === group.id)
    if (!legacy) issues.push({ path: `director.units.${group.id}`, message: '历史轮次缺少已编写的单元语境；新轮次请在导演首次交付中使用 contexts 和 shotBriefs' })
    return legacy
  }
  const selected = group.shotIds.map(id => shots.find(s => s.id === id)).filter((s): s is Shot => !!s)
  // State changes persist from their authored parent shot onwards, including when
  // that parent is in an earlier generation unit. Never pull a later state back.
  const states = new Map((director.contexts ?? []).map(c => [c.id, c]))
  const scoped = new Map<string, ShotBrief>()
  for (const brief of director.shotBriefs ?? []) {
    const previous = states.get(brief.contextId)
    if (!previous) continue
    const next = { ...previous, positions: brief.positions ?? previous.positions,
      axis: brief.axis ?? previous.axis, eyelines: brief.eyelines ?? previous.eyelines,
      references: brief.references ?? previous.references }
    states.set(brief.contextId, next)
    scoped.set(brief.id, { ...brief, positions: next.positions, axis: next.axis, eyelines: next.eyelines, references: next.references })
  }
  const briefs = selected.map(s => scoped.get(s.parentShotId))
  if (!briefs.length || briefs.some(b => !b)) {
    issues.push({ path: `cinematography.groups.${group.id}.shotIds`, message: '本组镜头缺少导演前期分镜依据，请核对 parentShotId；无需按组另写导演语境' })
    return undefined
  }
  const rows = briefs as ShotBrief[]
  const context = director.contexts?.find(c => c.id === rows[0].contextId)
  if (!context || rows.some(b => b.contextId !== context.id)) {
    issues.push({ path: `cinematography.groups.${group.id}.shotIds`, message: '本组跨越不同导演场景语境或引用不存在；请摄影在语境边界分组' })
    return undefined
  }
  const span = (indexes: number[]) => indexes.map(i => `镜头${String(i + 1).padStart(2, '0')}`).join('、')
  const project = (value: (b: ShotBrief) => string): string => {
    const values = new Map<string, number[]>()
    rows.forEach((b, i) => values.set(value(b), [...(values.get(value(b)) ?? []), i]))
    return values.size === 1 ? values.keys().next().value! : [...values].map(([text, indexes]) => `${span(indexes)}：${text}`).join('\n')
  }
  const refs = new Map<string, { reference: Reference; descriptions: Map<string, number[]> }>()
  rows.forEach((b, i) => {
    for (const ref of b.references ?? context.references) {
      const key = JSON.stringify([ref.name ?? ref.assetId ?? ref.description, ref.category, ref.mode ?? 'reference'])
      const entry = refs.get(key) ?? { reference: ref, descriptions: new Map<string, number[]>() }
      if (ref.assetRequired) entry.reference = { ...entry.reference, assetRequired: true }
      entry.descriptions.set(ref.description, [...(entry.descriptions.get(ref.description) ?? []), i])
      refs.set(key, entry)
    }
  })
  return {
    ...context, id: group.id, title: `${context.title}｜${group.id}`,
    // A split parent can span several generated clips. Only photography knows
    // each clip's actual visible beat; do not leak the whole parent's later action.
    summary: director.templateVersion === 2 ? selected.map((shot, i) => `镜头${String(i + 1).padStart(2, '0')}：${shot.summary ?? '【缺少本镜事实概述】'}`).join('\n') : project(b => b.summary),
    // Authored full starting state can include offscreen people; old deliveries
    // retain their first-shot fallback without inventing or merging spatial facts.
    ...(director.templateVersion === 2 ? { opening: group.initialState ?? selected[0]?.opening } : {}),
    positions: project(b => b.positions ?? context.positions),
    axis: project(b => b.axis ?? context.axis),
    eyelines: project(b => b.eyelines ?? context.eyelines),
    references: [...refs.values()].map(({ reference, descriptions }) => ({ ...reference,
      description: descriptions.size === 1 ? descriptions.keys().next().value! : [...descriptions].map(([text, indexes]) => `${span(indexes)}：${text}`).join('；'),
    })),
  }
}

export function groupContextId(director: CrewPayload | undefined, group: Unit, shots: Shot[]): string | undefined {
  const ids = group.shotIds.map(id => director?.shotBriefs?.find(b => b.id === shots.find(s => s.id === id)?.parentShotId)?.contextId)
  return ids.length && ids[0] && ids.every(id => id === ids[0]) ? ids[0] : undefined
}
