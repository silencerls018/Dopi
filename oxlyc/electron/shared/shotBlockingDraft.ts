import { videoAssetReferenceRange } from './assetReferenceName'
import { decodePromptMentionUrl } from './drama/cardReference'
import { describeShotBlockingImage } from './shotBlockingDescription'
import { assertContinuityEditable, separateShotHeadings } from './shotBlockingContinuity'
import { conditionalDiagramInstruction, layoutShotDiagramSection } from './shotDiagramInstruction'

type ShotNode = { id: string; kind: string; meta?: Record<string, unknown> }

export type ShotBlockingPending = { mode:'edit'|'reuse'; sourceVideoId:string }
export function shotBlockingPendingOf(meta?: Record<string,unknown>): ShotBlockingPending | undefined {
  const value=meta?.shotBlockingPending
  if(value===undefined) return
  const p=value as Partial<ShotBlockingPending> | null
  if(!p || (p.mode!=='edit' && p.mode!=='reuse') || typeof p.sourceVideoId!=='string' || !p.sourceVideoId.trim())
    throw new Error('站位草稿的前镜计划不完整。')
  return {mode:p.mode,sourceVideoId:p.sourceVideoId}
}

/** A flashback or a reverse cut may use a higher-numbered shot. Verify identity and lineage rather than numbering. */
export function assertBlockingContinuitySource(nodes: readonly ShotNode[], targetVideoId: string, sourceVideoId: string, canvasId?: string) {
  assertBlockingVideo(nodes, targetVideoId)
  const visited = new Set<string>()
  const active = new Set([targetVideoId])
  function visit(videoId: string) {
    if (active.has(videoId)) throw new Error('站位图不能以本镜为来源，或形成复用、底图循环。')
    if (visited.has(videoId)) return
    assertBlockingVideo(nodes, videoId)
    const image = nodes.find(n => n.meta?.sceneDraftKey === shotBlockingDraftKey(videoId))
    assertShotBlockingDraft(nodes, image?.id, videoId)
    active.add(videoId)
    const pending=shotBlockingPendingOf(image?.meta)
    if(pending) visit(pending.sourceVideoId)
    const link = image?.meta?.shotBlockingReuse as { videoId?: unknown; imageNodeId?: unknown; canvasId?: unknown } | undefined
    if (link) {
      if (typeof link.videoId !== 'string' || (canvasId && link.canvasId !== canvasId)) throw new Error('站位复用来源不属于本场，请核对原图。')
      assertShotBlockingDraft(nodes, link.imageNodeId, link.videoId)
      visit(link.videoId)
    }
    const baseId = image?.meta?.blockingBaseImageNodeId
    if (baseId !== undefined) {
      const base = nodes.find(n => n.id === baseId)
      const baseVideoId = base?.meta?.blockingForVideoNodeId
      if (typeof baseVideoId !== 'string') throw new Error('站位底图绑定缺失，请核对原图。')
      assertShotBlockingDraft(nodes, baseId, baseVideoId)
      visit(baseVideoId)
    }
    active.delete(videoId)
    visited.add(videoId)
  }
  visit(sourceVideoId)
}

export const shotBlockingDraftKey = (videoNodeId: string) => 'shot-blocking:' + videoNodeId

export type ShotBlockingCue = {
  actors: { name: string; color: string; position: string; facing?: string; endPosition?: string }[]
  appliesTo?: string
}

/** Fill in the cast and their positions when the drawing brief omits details already specified for this image. */
export function shotBlockingDrawingPrompt(prompt: string, cue: ShotBlockingCue,
  existing?: { prompt?: string; result?: unknown; locked?: boolean; status?: string }, phase: 'start' | 'end' = 'start') {
  if (!prompt.trim()) return prompt
  if (existing?.prompt === prompt && (existing.result || existing.locked || ['queued', 'running', 'recoverable'].includes(existing.status ?? ''))) return prompt
  const missing = cue.actors.flatMap(actor => {
    const { name, color } = actor
    const line = color.endsWith('线') ? color : color + '线'
    const label = name + '（' + line + '）'
    const variants = [label, name + '(' + line + ')', name + '（线色：' + color + '）', name + '用' + line, color + '＝' + name]
    const description = describeShotBlockingImage({ actors: [actor] }, phase).replace(/。$/u, '')
    if (prompt.includes(description)) return []
    const position = phase === 'end' && actor.endPosition || actor.position
    const mentionsFacing = !actor.facing || ['朝', '面向', '面对', '正对', '向'].some(prefix => prompt.includes(prefix + actor.facing))
    if (!prompt.includes(position) || !mentionsFacing) return [description]
    return variants.some(pair => prompt.includes(pair)) ? [] : [label]
  })
  return missing.length ? prompt.trimEnd() + (prompt.includes('\r\n') ? '\r\n' : '\n') + missing.join('；') + '。' : prompt
}

/** Treat case, spacing and the suffix in 红/红色 as spelling differences within one shot. */
export function shotBlockingCueConflict(cue: ShotBlockingCue): string | undefined {
  const names = new Set<string>()
  const colors = new Map<string,string>()
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/gu,'').toLowerCase()
  for (const actor of cue.actors) {
    const name = normalize(actor.name)
    const color = normalize(actor.color).replace(/色$/u,'')
    if (names.has(name)) return '本镜姓名重复：「' + actor.name + '」。请把同一人物的起止位置写在同一项。'
    if (!color) return '请为「' + actor.name + '」填写具体线色。'
    if (colors.has(color)) return '本镜线色重复：「' + colors.get(color) + '」与「' + actor.name + '」共用「' + actor.color + '」，请为两人分别指定线色。'
    names.add(name)
    colors.set(color,actor.name)
  }
}

const cuePrefix = '本镜站位（逐镜线稿）：'
const legacyCuePlaceholder = /^[ \t]*(?:@(?:人物)?站位(?:图|线稿)?|@\[(?:asset|node):([^\]\r\n]+)\][ \t]*(?:人物)?站位(?:图|线稿)?)[ \t]*作为[^@。；;\r\n]{1,180}的站位参考图[。.！!]?[ \t]*$/u

/** Trust the link only inside the old template sentence in the references section, never a filename alone. */
export function legacyShotDiagramRefs(prompt: string) {
  const range = videoAssetReferenceRange(prompt)
  if (!range) return []
  return prompt.slice(range.start, range.end).split(/\r?\n/u).flatMap(line => {
    const url = legacyCuePlaceholder.exec(line)?.[1]
    return url ? [decodePromptMentionUrl(url)] : []
  })
}

export function withoutLegacyShotDiagramTemplate(prompt: string, matches?: (url: string | undefined) => boolean) {
  const range = videoAssetReferenceRange(prompt)
  if (!range) return prompt
  const safe = prompt.slice(range.start, range.end).replace(/[^\r\n]+/gu, line => {
    const template = legacyCuePlaceholder.exec(line)
    return template && (!matches || matches(template[1] && decodePromptMentionUrl(template[1])))
      ? '站位只用于角色空间关系，成片不显示线稿、姓名、色标或箭头。' : line
  })
  return prompt.slice(0,range.start) + safe + prompt.slice(range.end)
}

export function formatShotBlockingCue(cue: ShotBlockingCue, legacy = false) {
  const conflict = shotBlockingCueConflict(cue)
  if (conflict) throw new Error(conflict)
  const cast = cue.actors.map(actor => actor.name + '（线色：' + actor.color + '）位于' + actor.position + (actor.facing ? '，面向' + actor.facing : '') +
    (actor.endPosition && actor.endPosition !== actor.position ? '，结束时位于' + actor.endPosition : ''))
  const scope = cue.appliesTo ? '适用范围：' + cue.appliesTo.replace(/[。；;]+$/u,'') + '。' : ''
  const body = cuePrefix + (cast.length ? cast.join('；') + '。' : '本镜无人入画。') + scope
  if (legacy) return body + (cast.length ? '本图仅供角色位置与朝向接戏，成片沿用原造型，不显示线稿、姓名、色标或箭头。' : '成片不显示线稿、姓名、色标或箭头。')
  return body + conditionalDiagramInstruction + (cast.length ? '成片沿用原造型，不显示线稿、姓名、色标或箭头。' : '成片不显示线稿、姓名、色标或箭头。')
}

/** Update only the exact line saved by the previous placement. Other sections and line endings are user content. */
export function applyShotBlockingCue(prompt: string, cue: ShotBlockingCue, previousLine?: string, previousContinuity?: unknown) {
  prompt = separateShotHeadings(prompt)
  assertContinuityEditable(prompt, previousContinuity)
  const line = formatShotBlockingCue(cue)
  const range = videoAssetReferenceRange(prompt)
  if (!range) return layoutShotDiagramSection(prompt,[line])
  const body = prompt.slice(range.start, range.end)
  const marked = [...body.matchAll(/[^\r\n]+/gu)].filter(match => match[0].trimStart().startsWith(cuePrefix) || legacyCuePlaceholder.test(match[0]))
  if (marked.length) {
    const old = marked[0]
    if (marked.length !== 1 || (old[0] !== line && old[0] !== previousLine && old[0] !== formatShotBlockingCue(cue,true) && !legacyCuePlaceholder.test(old[0])))
      throw new Error('视频的逐镜站位文字已经人工修改，请先核对原节点中的站位行。')
    const index = range.start + old.index!
    return layoutShotDiagramSection(prompt.slice(0,index) + line + prompt.slice(index + old[0].length))
  }
  return layoutShotDiagramSection(prompt,[line])
}

export function assertBlockingVideo(nodes: readonly ShotNode[], videoNodeId: string) {
  const matches = nodes.filter(node => node.id === videoNodeId)
  const video = matches[0]
  if (matches.length !== 1 || video.kind !== 'video' || video.meta?.projectReferenceProxy || video.meta?.classificationMirrorOf)
    throw new Error('目标场次中找不到唯一的原视频节点，请重新核对画布和视频节点 ID。')
}

export function assertShotBlockingDraft(nodes: readonly ShotNode[], imageNodeId: unknown, videoNodeId: string) {
  assertBlockingVideo(nodes, videoNodeId)
  const images = nodes.filter(node => node.meta?.sceneDraftKey === shotBlockingDraftKey(videoNodeId))
  const image = images[0]
  if (images.length !== 1 || image.id !== imageNodeId || image.kind !== 'image' || image.meta?.blockingForVideoNodeId !== videoNodeId ||
    image.meta.projectReferenceProxy || image.meta.classificationMirrorOf)
    throw new Error('只能向目标画布中明确绑定该视频的站位图片节点提交。请先用 scene_canvas place 创建或复用该镜站位草稿。')
  return image
}

// Only expose model controls here. Transport, grants, file destinations and routing remain host-owned.
const generationControlKeys = new Set(['aspect_ratio', 'aspectRatio', 'resolution', 'resolution_type', 'image_size', 'imageSize',
  'size', 'width', 'height', 'seed', 'quality', 'detail_level', 'count', 'output_format', 'negative_prompt', 'steps', 'guidance_scale',
  'codex_prompt_aspect_ratio', 'codex_prompt_resolution'])
export function generationModelControls(value: unknown, singleShot = false): Record<string, string | number | boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('params 须为模型参数对象')
  const params: Record<string, string | number | boolean> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!generationControlKeys.has(key) || !(typeof item === 'string' || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))))
      throw new Error('不支持此生成参数：' + key)
    if (singleShot && key === 'count' && Number(item) !== 1) throw new Error('逐镜站位图每个视频只提交 1 张')
    params[key] = item
  }
  return params
}

export function shotBlockingControls(meta: Record<string, unknown> | undefined) {
  return generationModelControls(Object.fromEntries(Object.entries(meta ?? {}).filter(([key]) => generationControlKeys.has(key))))
}
