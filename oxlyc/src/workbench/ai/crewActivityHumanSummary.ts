import type { CrewActivityEvent } from './crewActivityModel'

function parseRecord(source: string): Record<string, unknown> | null {
  const text = source.trim()
  const candidates = [text]
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1))
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      /* keep the original machine content available above the summary */
    }
  }
  return null
}

function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0
}

function childRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function readable(value: unknown, english: boolean): string {
  const text = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''
  return text || (english ? 'Missing' : '缺失')
}

function chineseShotOrdinal(index: number): string {
  const ordinals = ['第一个', '第二个', '第三个', '第四个', '第五个', '第六个', '第七个', '第八个', '第九个', '第十个']
  return ordinals[index] ?? `第 ${index + 1} 个`
}

function cleanExcerpt(source: string, max = 90): string {
  const compact = source.replace(/```[\s\S]*?```/g, '').replace(/\s+/g, ' ').trim()
  return compact.length > max ? `${compact.slice(0, max)}…` : compact
}

function assignmentPurpose(roleId: string, english: boolean): string {
  const purposes: Record<string, [string, string]> = {
    cinematographer: ['需要以中文/English说明画幅比例/aspect ratio、景别/shot size、构图/composition、摄影机运动/camera movement、焦点/focus与景深/depth of field的选择、戏剧理由和可见结果。', 'Explain aspect ratio, shot size, composition, camera movement, focus, and depth of field with Chinese/English terms, dramatic reasons, and visible results.'],
    gaffer: ['需要以中文/English说明光源动机/lighting motivation、光向/light direction、光质/light quality、光比/lighting ratio、曝光/exposure、色温/color temperature，并逐关键戏剧节拍/key dramatic beat评估光线变化/lighting change或保持稳定/hold的理由和可见结果。', 'Explain lighting motivation, direction, quality, ratio, exposure, and color temperature with Chinese/English terms. Assess lighting change versus hold at each key dramatic beat, with reasons and visible results.'],
    'production-designer': ['需要提交场景、道具、材质、服装外观和资产提示词方案。', 'The handoff should cover sets, props, materials, costume appearance, and asset prompts.'],
    'art-director': ['需要提交场景、道具、材质、服装外观和资产提示词方案。', 'The handoff should cover sets, props, materials, costume appearance, and asset prompts.'],
    screenwriter: ['需要提交剧情、对白、人物动机与关键戏剧节拍/key dramatic beat，并指出叙事视点/point of view、揭示/reveal对光线、构图和运镜的要求，交导演协调专业评估。', 'Cover story, dialogue, motivation, and key dramatic beats. Identify how point of view and reveals need lighting, composition, or camera support for the director to coordinate.'],
    'film-director': ['需要整合各部门结果并完成最终方案。', 'The director should combine the department handoffs into the final plan.'],
    director: ['需要整合各部门结果并完成最终方案。', 'The director should combine the department handoffs into the final plan.'],
  }
  const purpose = purposes[roleId]
  return purpose ? purpose[english ? 1 : 0] : (english ? 'A concrete work result is expected.' : '需要提交对应岗位的工作结果。')
}

function cinematographyReplyDetail(event: CrewActivityEvent, source: Record<string, unknown>, english: boolean): string {
  const missing = english ? 'Missing' : '缺失'
  const cuts = Array.isArray(source.cuts) ? source.cuts : []
  const overallCamera = childRecord(source.camera)
  const emotionsByShot = new Map((event.directorShots ?? []).map((shot) => [shot.shotId, shot]))
  const overallEmotions = [...new Set((event.directorShots ?? []).map((shot) => shot.emotionalPressure).filter(Boolean))]

  if (english) {
    const lines = [
      `The cinematography plan contains ${cuts.length || missing} shot(s).`,
      `Overall approach: ${readable(source.shot_intent, true)}. Overall framing: ${readable(overallCamera?.framing, true)}; movement: ${readable(overallCamera?.movement, true)}; director's emotional direction: ${overallEmotions.join('; ') || missing}.`,
      `Aspect ratio: ${readable(overallCamera?.aspect_ratio, true)}. Source and reason: ${readable(overallCamera?.aspect_ratio_basis, true)}. Composition: ${readable(overallCamera?.composition, true)}.`,
    ]
    if (!cuts.length) lines.push(`Shot-by-shot plan: ${missing}.`)
    cuts.forEach((value, index) => {
      const cut = childRecord(value)
      const camera = childRecord(cut?.camera)
      const sourceShotId = readable(cut?.emotion_source_shot_id, true)
      const emotion = emotionsByShot.get(sourceShotId)
      lines.push(
        `${index + 1}. Shot ${index + 1} (${readable(cut?.cut_id, true)}): framing ${readable(camera?.framing, true)}; camera position ${readable(camera?.position, true)}; movement ${readable(camera?.movement, true)}; focus ${readable(cut?.focus_depth, true)}. Director's emotional direction: ${emotion?.emotionalPressure || missing}; intended audience effect: ${emotion?.audienceEffect || missing}; visible beat to capture: ${emotion?.visibleBeatChange || missing}. Why: ${readable(cut?.movement_rationale, true)}.`,
      )
    })
    return lines.join('\n\n')
  }

  const lines = [
    `这场戏一共规划了 ${cuts.length || missing} 个镜头。`,
    `整体摄影思路：${readable(source.shot_intent, false)}。整体景别：${readable(overallCamera?.framing, false)}；整体运镜：${readable(overallCamera?.movement, false)}；导演给出的情绪方向：${overallEmotions.join('；') || missing}。`,
    `画幅比例/aspect ratio：${readable(overallCamera?.aspect_ratio, false)}。设定来源与理由：${readable(overallCamera?.aspect_ratio_basis, false)}。构图/composition：${readable(overallCamera?.composition, false)}。`,
  ]
  if (!cuts.length) lines.push(`逐镜头方案：${missing}。`)
  cuts.forEach((value, index) => {
    const cut = childRecord(value)
    const camera = childRecord(cut?.camera)
    const sourceShotId = readable(cut?.emotion_source_shot_id, false)
    const emotion = emotionsByShot.get(sourceShotId)
    lines.push(
      `${index + 1}. ${chineseShotOrdinal(index)}镜头（${readable(cut?.cut_id, false)}）：景别用${readable(camera?.framing, false)}，机位放在${readable(camera?.position, false)}，运镜采用${readable(camera?.movement, false)}，焦点处理是${readable(cut?.focus_depth, false)}。导演对这个镜头的情绪要求是“${emotion?.emotionalPressure || missing}”，希望观众感受到“${emotion?.audienceEffect || missing}”，镜头里需要抓住的变化是“${emotion?.visibleBeatChange || missing}”。这样设计的原因是：${readable(cut?.movement_rationale, false)}。`,
    )
  })
  return lines.join('\n\n')
}

function lightingReplyDetail(source: Record<string, unknown>, english: boolean): string {
  const fields: Array<[string, string, string]> = [
    ['光源动机/lighting motivation', 'Lighting motivation', 'motivation'],
    ['光向/light direction', 'Light direction', 'key_direction'],
    ['光质与光比/light quality and lighting ratio', 'Light quality and lighting ratio', 'quality_contrast'],
    ['曝光/exposure', 'Exposure', 'exposure'],
    ['色温/color temperature', 'Color temperature', 'color_temperature'],
  ]
  const lines = fields.map(([zh, en, key]) => `${english ? en : zh}：${readable(source[key], english)}`)
  const assessments = Array.isArray(source.dramatic_change_assessments) ? source.dramatic_change_assessments : []
  if (!assessments.length) lines.push(english ? 'Lighting-change assessment: Missing.' : '关键戏剧节拍的光变评估：缺失。')
  assessments.forEach((value) => {
    const item = childRecord(value)
    const choice = item?.recommendation === 'hold' ? (english ? 'hold' : '保持稳定/hold')
      : item?.recommendation === 'change' ? (english ? 'lighting change' : '光线变化/lighting change')
        : readable(undefined, english)
    lines.push(english
      ? `${readable(item?.lighting_beat_id, true)} (${readable(item?.time_range, true)}): ${choice}. Reason: ${readable(item?.reason, true)}. Motivated source: ${readable(item?.motivated_source, true)}. Visible result: ${readable(item?.visible_change, true)}. Continuity: ${Array.isArray(item?.continuity_locks) && item.continuity_locks.length ? item.continuity_locks.join('; ') : 'Missing'}.`
      : `${readable(item?.lighting_beat_id, false)}（${readable(item?.time_range, false)}）：${choice}。戏剧理由：${readable(item?.reason, false)}。动机光源/motivated source：${readable(item?.motivated_source, false)}。可见结果：${readable(item?.visible_change, false)}。连续性/continuity：${Array.isArray(item?.continuity_locks) && item.continuity_locks.length ? item.continuity_locks.join('；') : '缺失'}。`)
  })
  const cuts = Array.isArray(source.cuts) ? source.cuts : []
  cuts.forEach((value) => {
    const cut = childRecord(value)
    lines.push(english
      ? `${readable(cut?.cut_id, true)}: light direction ${readable(cut?.key_direction, true)}; exposure ${readable(cut?.exposure, true)}.`
      : `${readable(cut?.cut_id, false)}：光向/light direction ${readable(cut?.key_direction, false)}；曝光/exposure ${readable(cut?.exposure, false)}。`)
  })
  return lines.join('\n\n')
}

function replyDetail(event: CrewActivityEvent, record: Record<string, unknown> | null, roleId: string, english: boolean): string {
  if (roleId === 'cinematographer' && !record) return cinematographyReplyDetail(event, {}, english)
  if (!record) return english ? 'The result has been returned to the requesting role.' : '工作结果已经回复给发起任务的角色。'
  const groups = arrayLength(record.asset_groups)
  const variants = record.variants && typeof record.variants === 'object' ? record.variants as Record<string, unknown> : null
  const promptUnits = variants ? Object.values(variants).reduce<number>((sum, value) => sum + arrayLength(value), 0) : 0
  if (roleId === 'cinematographer') {
    return cinematographyReplyDetail(event, record, english)
  }
  if (roleId === 'gaffer') {
    return lightingReplyDetail(record, english)
  }
  if (roleId === 'production-designer' || roleId === 'art-director') {
    return english
      ? `The production-design handoff is complete${groups ? ` with ${groups} asset group(s)` : ''}.`
      : `美术方案已完成${groups ? `，整理了 ${groups} 组画布资产` : ''}，包含可供后续生成使用的设计信息。`
  }
  if (roleId === 'film-director' || roleId === 'director') {
    return english
      ? `The director has completed the final synthesis${promptUnits ? ` and delivered ${promptUnits} prompt unit(s)` : ''}.`
      : `导演已完成最终整合${promptUnits ? `，交付了 ${promptUnits} 个提示词单元` : ''}。`
  }
  return english ? 'The requested work has been completed and returned.' : '该角色已经完成并回复了本次工作。'
}

/** Local deterministic presentation only: this function never calls a model. */
export function humanReadableCrewSummary(
  event: CrewActivityEvent,
  names: { from: string; to: string; language?: string },
): string {
  const english = names.language?.toLowerCase().startsWith('en') ?? false
  if (event.kind === 'assignment') {
    return english
      ? `${names.from} assigned “${event.title}” to ${names.to}. ${assignmentPurpose(event.toRoleId, true)}`
      : `${names.from}安排${names.to}处理“${event.title}”。${assignmentPurpose(event.toRoleId, false)}`
  }
  if (event.kind === 'reply') {
    return english
      ? `${names.from} replied to ${names.to}:\n${replyDetail(event, parseRecord(event.content), event.fromRoleId, true)}`
      : `${names.from}回复${names.to}：\n${replyDetail(event, parseRecord(event.content), event.fromRoleId, false)}`
  }
  const excerpt = cleanExcerpt(event.content)
  if (event.kind === 'a2a-request') {
    return english ? `${names.from} asked ${names.to}: ${excerpt}` : `${names.from}向${names.to}询问：${excerpt}`
  }
  return english ? `${names.from} replied to ${names.to}: ${excerpt}` : `${names.from}回复${names.to}：${excerpt}`
}
