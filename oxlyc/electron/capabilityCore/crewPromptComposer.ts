import type { Asset, Context, CrewRole, Issue, Reference, Shot, Submission } from './crewDeliveryContract'
import { CREW_MAX_UNIT_SECONDS } from './crewDeliveryContract'
import { groupContextId, resolveCrewUnitContext } from './crewUnitContext'
import { resolveNamedReference } from './crewReferenceNames'
import { CREW_EDITABLE_SOUND_POLICY, CREW_SOUND_POLICY, CREW_SOUND_POLICY_FIELD } from '../shared/crewSoundPolicy'
import { CREW_FRAME_GLOBAL_HEADINGS, CREW_FRAME_PARTS, CREW_INITIAL_STATE_FIELD, CREW_INITIAL_STATE_SCOPE, CREW_COMPACT_PARTS } from '../shared/crewPromptPresentation'
import { composePerformanceTimeline } from './crewPerformanceTimeline'
import { checkPerformanceSegments } from './crewPerformanceSegments'
import { renderSpatialContinuity, validateCrewSpatialContinuity } from './crewSpatialContinuity'
import { resolveWorldContinuity } from './crewWorldContinuity'
import { lookKey, renderClosingChanges, renderWorldState } from './crewWorldPresentation'
import { compactShot } from './crewCompactShot'

export type AssembledUnit = { id: string; title: string; prompt: string; duration: number; modelKey?: string; continuity?: { previousUnitId?: string }; references: Reference[]; issues: Issue[] }
export type CrewSources = Partial<Record<CrewRole, Submission>>
export type AssetView = { id: string; title: string; url?: string }
const label = (r: Reference) => ({ scene: '场景', character: '人物', prop: '道具' })[r.category]
export const referenceLine = (r: Reference, assets: AssetView[]) => {
  const asset = assets.find(a => a.id === r.assetId)
  return asset?.url ? `- @[asset:${encodeURIComponent(asset.url)}]：${r.description}` : `- ${label(r)}（文字设定）：${r.description}`
}
const referenceDescriptions = (r: Reference, authored: Asset[]) => r.assetId
  ? [authored.find(a => a.id === r.assetId)?.description ?? '【等待美术可见造型描述】', r.description]
  : [r.description]
// Only omit an opening appearance if this node actually prints it on that actor's card.
// A different costume, an absent card, or a shot-specific description remains explicit.
function characterLookCards(references: Reference[], authored: Asset[]) {
  const cards = new Map<string, Set<string>>()
  for (const ref of references) {
    if (ref.category !== 'character') continue
    const name = ref.name ?? authored.find(asset => asset.id === ref.assetId)?.name
    if (!name) continue
    const phrases = cards.get(name) ?? new Set<string>()
    for (const description of referenceDescriptions(ref, authored)) {
      if (!description || /镜头\d+[^：\n]*：/u.test(description)) continue
      const body = description.trim().replace(new RegExp('^' + escapeRegExp(name) + '[：:]\\s*', 'u'), '')
      for (const phrase of [body, ...body.split(/[。！？；;\n]/u)]) phrases.add(lookKey(phrase))
    }
    cards.set(name, phrases)
  }
  return cards
}
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
export const referenceLineV2 = (r: Reference, assets: AssetView[], authored: Asset[], compact = false) => {
  const asset = assets.find(a => a.id === r.assetId), design = authored.find(a => a.id === r.assetId)
  const name = r.name ?? design?.name ?? asset?.title
  let descriptions = referenceDescriptions(r, authored)
  if (compact && name) {
    // Remove only this asset's leading label. Other mentions are creative content.
    const escaped = escapeRegExp(name)
    const prefix = new RegExp('^(?:(?:@' + escaped + '(?:[ \\t]+' + escaped + ')?|' + escaped + ')[ \\t]*[：:][ \\t]*)+', 'u')
    descriptions = descriptions.filter(text => typeof text === 'string').map(text => text.trimStart().replace(prefix, ''))
  }
  const description = [...new Set(descriptions.filter(Boolean))].join('；')
  if (!name) return `- ${label(r)}（文字设定）：${description}`
  if (compact && !asset?.url) return `- @${name}：${description}`
  const mention = asset?.url ? `@[asset:${encodeURIComponent(asset.url)}]` : `@${name}`
  return `- ${mention} ${name}：${description}`
}
const shotBodyV2 = (shot: Shot, number: string, elapsed: number, performance: string, firstFrame?: string) => [
  `镜头${number} / Shot ${number}：${shot.title ?? '【缺少镜头标题】'}`, '',
  `- ${elapsed}s–${elapsed + shot.duration}s（${shot.duration}秒）`,
  '- 起幅画面 / Opening Frame：',
  `  - 机位与角度：${shot.cameraPosition}`,
  `  - 景别与构图：${shot.framing}`,
  '  - 空间层次 / Spatial Layers：',
  `    - 前景 / Foreground：${shot.foreground}`,
  `    - 中间层 / Middle Ground：${shot.midground}`,
  `    - 背景 / Background：${shot.background}`,
  `  - 起始状态：${shot.opening}`,
  ...(shot.spatialContinuity ? [`  - 空间衔接对照：\n${renderSpatialContinuity(shot.spatialContinuity).split('\n').map(line => `    ${line}`).join('\n')}`] : []),
  ...(firstFrame ? [`  - 首帧素材：${firstFrame}（已绑定）`] : []),
  `- 动作与表演 / Action & Performance：${performance}`,
  '- 运镜与焦点 / Camera Movement & Focus：',
  `  - 镜头类型：${shot.lens}`,
  `  - 摄影机运动与变焦：${shot.movement}`,
  `  - 焦点调度：${shot.focus}`,
  '- 落幅画面 / Ending Frame：',
  `  - 结束构图与状态：${shot.endFraming}`,
  '- 声音细节 / Sound Details：',
  `  - 拟音/声画关系：${shot.sound}`,
  '- 灯光设计 / Lighting：',
  `  - 基础布光：${shot.lighting}`,
  `  - 光影变化：${shot.lightingChange}`,
].join('\n')

/** Exact quoted dialogue is checked, never extracted into or rewritten as camera prose. */
const quotedDialogue = (texts: string[]) => [...new Set(texts.flatMap(text =>
  [...text.matchAll(/“([^”\r\n]+)”|「([^」\r\n]+)」|『([^』\r\n]+)』|‘([^’\r\n]+)’|"([^"\r\n]+)"/gu)]
    .filter(match => /(?:[:：]|说|说出|问|回答|喊|喊出|说道|念出|低语)\s*$/u.test(text.slice(0, match.index)))
    .map(match => match.slice(1).find(Boolean)!)))]
const repeatsDialogue = (value: string, line: string) => [...line].length >= 4 ? value.includes(line)
  : [`“${line}”`, `「${line}」`, `『${line}』`, `‘${line}’`, `"${line}"`].some(quoted => value.includes(quoted))
    || new RegExp(`(?:说|说出|问|回答|喊|喊出|道|念出|台词|对白)\\s*[:：]?\\s*${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s，。！？；,.!?;])`, 'u').test(value)

/** No LLM, no creative gate: preserve exact authored strings and expose missing data. */
export function composeCrewPrompts(sources: CrewSources, assets: AssetView[] = []): { units: AssembledUnit[]; issues: Issue[] } {
  const issues: Issue[] = []
  for (const role of ['director', 'acting', 'cinematography'] as const) {
    if (!sources[role]) issues.push({ path: role, message: `等待 ${role} 正式交付` })
  }
  const director = sources.director?.payload
  const acting = sources.acting?.payload
  const dp = sources.cinematography?.payload
  const v2 = director?.templateVersion === 2
  const explicitCoverage = director?.coverageVersion === 1
  if (director && dp && director.templateVersion !== dp.templateVersion) issues.push({ path: 'cinematography.templateVersion', message: '导演和摄影须使用同一模板版本；保留旧轮次格式，不混用新旧字段' })
  for (const role of ['acting', 'cinematography'] as const) {
    if (sources[role] && director && sources[role]!.payload.planVersion !== director.planVersion) issues.push({ path: `${role}.planVersion`, message: '导演计划版本已变化，须复核该岗位成果' })
    if (sources[role] && director && sources[role]!.payload.coverageVersion !== director.coverageVersion) issues.push({ path: `${role}.coverageVersion`, message: '须使用本轮绑定的声画与空间对照版本，不能省略标记降级或自动升级历史制作' })
  }
  if (dp && sources.acting && dp.actingRevision !== sources.acting.revision) issues.push({ path: 'cinematography.actingRevision', message: '摄影引用的表演修订已变化，须复核' })
  const parents = director?.parentShotIds ?? []
  const events = acting?.events ?? []
  const shots = dp?.shots ?? []
  const groups = dp?.groups ?? []
  const segments = director?.continuityVersion === 1 ? checkPerformanceSegments(groups, shots, events) : undefined
  if (segments) issues.push(...segments.issues)
  const world = director?.continuityVersion === 1 ? resolveWorldContinuity(shots) : undefined
  if (world) issues.push(...world.issues)
  for (const role of ['acting', 'cinematography'] as const) {
    if (director && sources[role] && sources[role]!.payload.continuityVersion !== director.continuityVersion) {
      issues.push({ path: `${role}.continuityVersion`, message: '本轮岗位须沿用相同的接戏格式' })
    }
  }
  issues.push(...validateCrewSpatialContinuity(director, shots, events, explicitCoverage, groups))
  const dialogue = v2 ? quotedDialogue(events.map(event => event.text)) : []
  const checkDialogue = (value: unknown, path: string, target: Issue[]) => {
    if (typeof value === 'string' && dialogue.some(line => repeatsDialogue(value, line))) target.push({ path, message: '该字段重复了表演中的已知台词；准确台词仅保留在表演正文，原稿已保留' })
  }
  const planned = groups.flatMap(g => g.shotIds)
  if (dp && (planned.length !== shots.length || new Set(planned).size !== planned.length || planned.some((id, i) => id !== shots[i]?.id))) issues.push({ path: 'cinematography.groups', message: '分组须按顺序覆盖全部镜头一次，不能遗漏或重复' })
  const usedEvents = shots.flatMap(s => s.eventIds)
  if (dp && acting && (usedEvents.length !== events.length || new Set(usedEvents).size !== usedEvents.length || usedEvents.some((id, i) => id !== events[i]?.id))) issues.push({ path: 'cinematography.shots.eventIds', message: explicitCoverage ? 'eventIds 按原顺序唯一归属。声音或动作跨镜请用 performanceTimeline，续镜无新事件填 []，不重复台词或动作' : '表演事件须按原顺序完整覆盖一次，不能重复台词或动作' })
  const parentOrder = shots.map(s => parents.indexOf(s.parentShotId))
  if (director && dp && (parentOrder.some((n, i) => n < 0 || (i > 0 && n < parentOrder[i - 1])) || parents.some(id => !shots.some(s => s.parentShotId === id)))) issues.push({ path: 'cinematography.shots.parentShotId', message: '细拆须覆盖导演全部父镜头且保持次序' })
  for (const event of events) if (director && !parents.includes(event.parentShotId)) issues.push({ path: `acting.events.${event.id}`, message: '事件引用的导演镜头不存在' })
  const continuity = new Map<string, Set<string>>()
  for (const group of groups) for (const id of group.shotIds) for (const eventId of shots.find(s => s.id === id)?.eventIds ?? []) {
    const key = events.find(e => e.id === eventId)?.continuityGroup
    if (key) { const units = continuity.get(key) ?? new Set<string>(); units.add(group.id); continuity.set(key, units) }
  }
  for (const [key, units] of continuity) if (units.size > 1) issues.push({ path: 'cinematography.groups', message: `不可中断表演 ${key} 跨越生成单元 ${[...units].join('、')}，请摄影在完整台词或动作边界调整分组` })
  const units = groups.map((group, groupIndex) => {
    const local: Issue[] = []
    const context = resolveCrewUnitContext(director, group, shots, local)
    const field = (key: keyof Context) => context ? String(context[key]) : '【缺少对应的导演前期依据】'
    const references = (context?.references ?? []).map((ref, index) => v2
      ? resolveNamedReference(ref, sources.art?.payload.assets ?? [], `units.${group.id}.references[${index}]`, local) : ref)
    const looks = world ? characterLookCards(references, sources.art?.payload.assets ?? []) : undefined
    const firstFrameReference = references.find(ref => ref.mode === 'first_frame' && assets.some(asset => asset.id === ref.assetId && asset.url))
    const firstFrameName = firstFrameReference ? sources.art?.payload.assets?.find(asset => asset.id === firstFrameReference.assetId)?.name ?? assets.find(asset => asset.id === firstFrameReference.assetId)?.title : undefined
    for (const ref of references) if (ref.assetId && !assets.some(a => a.id === ref.assetId)) local.push({ path: `units.${group.id}.references.${ref.assetId}`, message: '等待美术提交指定资产，已保存名称与描述预览' })
    if (v2) {
      if (references.filter(ref => ref.mode === 'first_frame').length > 1) local.push({ path: `units.${group.id}.references`, message: '每条生成单元只能绑定一个真实首帧素材；其他素材使用参考模式' })
      if (references.filter(ref => ref.mode === 'last_frame').length > 1) local.push({ path: `units.${group.id}.references`, message: '同一个节点只能指定一张尾帧；请选择本段结束时使用的素材' })
      for (const ref of references) if (ref.assetId && !sources.art?.payload.assets?.find(asset => asset.id === ref.assetId)?.description?.trim()) local.push({ path: `art.assets.${ref.assetId}.description`, message: '新模板需要本素材独立的可见造型描述，不能从图片提示词自动改写' })
      if (world && group.initialState !== undefined) {
        local.push({path: `cinematography.groups.${group.id}.initialState`, message: '本段起始状态由首镜接戏记录提供，请移除独立起始站位。'})
      } else if (!world) checkDialogue(group.initialState, `cinematography.groups.${group.id}.initialState`, local)
      if (!world) for (const key of ['air', 'activity', 'ambience', 'axis', 'eyelines'] as const) checkDialogue(context?.[key], `units.${group.id}.${key}`, local)
      references.forEach((ref, index) => checkDialogue(referenceDescriptions(ref, sources.art?.payload.assets ?? []).join('；'), `units.${group.id}.references[${index}].description`, local))
    }
    let elapsed = 0
    const sound: string[] = []
    const body: string[] = []
    const timeline = composePerformanceTimeline(group, shots, events, explicitCoverage, segments?.splitEvents, Boolean(world))
    local.push(...timeline.issues)
    const first = world?.byShot.get(group.shotIds[0])?.start
    let closingBase = first
    group.shotIds.forEach((id, index) => {
      const shot = shots.find(s => s.id === id)
      if (!shot) { local.push({ path: `units.${group.id}.${id}`, message: '镜头不存在' }); return }
      if (!Number.isSafeInteger(shot.duration) || shot.duration < 1 || shot.duration > CREW_MAX_UNIT_SECONDS) local.push({ path: `cinematography.shots.${id}.duration`, message: `镜头实际时长须为1–${CREW_MAX_UNIT_SECONDS}秒；超长镜头请摄影设计安全交接，不删减或加速表演` })
      const number = String(index + 1).padStart(2, '0')
      const originalPerformance = shot.eventIds.map(eventId => {
        const event = events.find(e => e.id === eventId)
        if (!event || event.parentShotId !== shot.parentShotId) {
          local.push({ path: `shots.${id}.eventIds.${eventId}`, message: '缺少同一父镜头的表演事件' })
          return '【等待表演事件】'
        }
        return event.text
      }).join('\n')
      const performance = timeline.performanceByShot.get(id) ?? originalPerformance
      if (v2) for (const key of ['title', 'summary', 'opening', 'focus', 'cameraPosition', 'lens', 'framing', 'foreground', 'midground', 'background', 'movement', 'endFraming', 'sound', 'lighting', 'lightingChange'] as const) checkDialogue(shot[key], `cinematography.shots.${id}.${key}`, local)
      if (v2 && shot.spatialContinuity) checkDialogue(renderSpatialContinuity(shot.spatialContinuity), `cinematography.shots.${id}.spatialContinuity`, local)
      const boundary = world?.byShot.get(id)
      const transition = shot.worldContinuity?.transition
      if (boundary) {
        checkDialogue(transition?.basis, `cinematography.shots.${id}.worldContinuity.transition`, local)
        if (Array.isArray(shot.worldContinuity?.movements)) {
          for (const move of shot.worldContinuity.movements) checkDialogue(move?.basis, `cinematography.shots.${id}.worldContinuity.movements`, local)
        }
        checkDialogue(renderWorldState(boundary.start), `cinematography.shots.${id}.worldContinuity.start`, local)
        checkDialogue(renderWorldState(boundary.end), `cinematography.shots.${id}.worldContinuity.end`, local)
      }
      if (world) {
        if (transition) closingBase = boundary?.start
        body.push(compactShot(shot, number, elapsed, performance, boundary, index === 0 ? firstFrameName : undefined,
          index === 0, index === group.shotIds.length - 1, looks, timeline.finalActionsByShot?.get(id)))
        elapsed += shot.duration
        return
      }
      sound.push(`  - 镜头${number}：${shot.sound}`)
      body.push(v2 ? shotBodyV2(shot, number, elapsed, performance, index === 0 ? firstFrameName : undefined) : `镜头${number} / Shot ${number}\n\n- ${elapsed}s–${elapsed + shot.duration}s（${shot.duration}秒）\n- 镜头与景深 / Lens & Depth of Field：${shot.lens}\n- 镜头构图与运动 / Framing & Camera Movement：\n  - 景别与构图：${shot.framing}；前景：${shot.foreground}；中景：${shot.midground}；后景：${shot.background}。\n  - 镜头运动：${shot.movement}\n${index === 0 ? '  - 起幅参考：画面起幅首帧参考@首帧图片\n' : ''}  - 落幅构图：${shot.endFraming}\n- 人物动作与表演 / Character Action & Performance：${performance}\n- 照明设计 / Lighting Design：\n  - 基础布光：${shot.lighting}\n  - 光影状态与变化：${shot.lightingChange}`)
      elapsed += shot.duration
    })
    if (!Number.isSafeInteger(elapsed) || elapsed < 1 || elapsed > CREW_MAX_UNIT_SECONDS) local.push({ path: `cinematography.groups.${group.id}`, message: `本条实际${elapsed}秒，单次生成最多${CREW_MAX_UNIT_SECONDS}秒；请摄影调整本组，原始成果和预览已保留` })
    const previous = groups[groupIndex - 1]
    const contextId = groupContextId(director, group, shots)
    if (previous && contextId && groupContextId(director, previous, shots) === contextId && !group.splitReason?.trim()) {
      const previousDuration = previous.shotIds.reduce((sum, id) => sum + (shots.find(s => s.id === id)?.duration ?? 0), 0)
      if (previousDuration + elapsed <= CREW_MAX_UNIT_SECONDS) local.push({ path: `cinematography.groups.${group.id}.splitReason`, message: `相邻同语境两组共${previousDuration + elapsed}秒，可在${CREW_MAX_UNIT_SECONDS}秒内合并；请摄影合并或说明保护台词、动作或场次边界的具体拆分原因` })
    }
    const last = world?.byShot.get(group.shotIds[group.shotIds.length - 1])
    const worldPrompt = world ? [
      CREW_COMPACT_PARTS[0], first ? renderWorldState(first, looks) : '【等待本段起始状态】',
      CREW_COMPACT_PARTS[1], references.map(r => referenceLineV2(r, assets, sources.art?.payload.assets ?? [], true)).join('\n') || '【等待参考素材或场景文字设定】',
      '- 声音规则：' + CREW_EDITABLE_SOUND_POLICY,
      CREW_COMPACT_PARTS[2], ...body,
      CREW_COMPACT_PARTS[3], closingBase && last ? renderClosingChanges(closingBase, last.end, last.start) : '【等待本段结束状态】',
    ].join('\n\n') : undefined
    const prompt = worldPrompt ?? (v2 ? `${CREW_FRAME_PARTS[0]}\n\n1. 分镜顺场 / Shot List Overview\n\n${field('summary')}\n\n2. 场景与角色设定 / Set & Character Setup (Active References)\n\n${references.map(r => referenceLineV2(r, assets, sources.art?.payload.assets ?? [])).join('\n') || '【等待参考素材或场景文字设定】'}\n\n3. 现场气氛与环境活动 / Atmosphere & Environmental Activity\n\n- 空气与天气效果：${field('air')}${context?.activity?.trim() ? `\n- 场景元素与环境活动：${context.activity}` : ''}\n\n4. ${CREW_FRAME_GLOBAL_HEADINGS[3]}\n\n- ${CREW_INITIAL_STATE_FIELD}：${field('opening')}\n${CREW_INITIAL_STATE_SCOPE}\n- 轴线基准 / 180-Degree Rule：${field('axis')}\n- 视线基准 / Master Eye-lines：${field('eyelines')}\n\n5. 声音设计 / Sound Design\n\n- ${CREW_SOUND_POLICY_FIELD}：${CREW_SOUND_POLICY}\n- 环境声 / Ambience：${field('ambience')}\n\n${timeline.header ? timeline.header + '\n\n' : ''}第二部分：逐镜描述\n\n${body.join('\n\n')}` : `剧情概述 / Scene Summary\n\n${field('summary')}\n\n当前有效参考素材 / ACTIVE REFERENCES\n\n${references.map(r => referenceLine(r, assets)).join('\n') || '【等待参考素材或场景文字设定】'}\n\n环境氛围与空间层次 / Atmosphere & Spatial Layers\n\n- 空气与天气效果：${field('air')}\n- 场景元素与环境活动：${field('activity')}\n- 前景安排与空间层次：${field('foreground')}\n\n声音 / AUDIO\n\n- 固定要求：${CREW_SOUND_POLICY}\n- 跨镜头贯穿声 / Continuous Ambience：${field('ambience')}\n- 镜头专属声音 / Shot-specific Sound：\n${sound.join('\n')}\n\n全场空间基准 / Master Spatial Blocking\n\n- 人物站位与空间关系 / Positions & Spatial Relationships：${field('positions')}\n- 轴线基准 / 180-Degree Rule：${field('axis')}\n- 视线基准 / Master Eye-lines：${field('eyelines')}\n\n${timeline.header ? timeline.header + '\n\n' : ''}${body.join('\n\n')}`)
    const firstShot = shots.find(shot => shot.id === group.shotIds[0])
    const predecessor = previous && !firstShot?.worldContinuity?.transition ? previous.id : undefined
    return { ...(world ? { continuity: predecessor ? { previousUnitId: predecessor } : {} } : {}), id: group.id, title: context?.title ?? group.id, prompt, duration: elapsed, modelKey: group.modelKey, references, issues: local }
  })
  return { units, issues }
}
