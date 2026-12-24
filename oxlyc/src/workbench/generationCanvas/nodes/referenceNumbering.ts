/**
 * 参考编号与措辞的**唯一真相源**（2026-11-01）。
 *
 * 背景：同一个节点在画布上会出现在**五个地方**，此前每处各算各的：
 *   ① 画布节点上的提示词行（useNodeDisplayPrompt）→ 自己数一遍槽位
 *   ② 参考栏徽标（AssetReference）→ 按槽内下标
 *   ③ 文本框里的 @ chip（AssetMentionDisplay）→ 写死中文「图片N」
 *   ④ 打 @ 的候选列表 → i18n 写死「图片N」
 *   ⑤ 真正发出去的请求（projectPromptForSend）→ 档案 mentionLabels（「@图N」）
 * 同一张图在 ①③ 里叫「图片1」，在 ⑤ 里叫「@图1」——用户点的是面板①，发出去却是 @图2（张冠李戴）。
 *
 * 这里一次算清：按**面板顺序**（resolveReferenceSlots 的位置语义，与参考栏渲染同一来源）
 * 给出每个参考的 { url, kind, index(同 kind 内序号), label(档案措辞), token(展示串) }。
 * ①②③④⑤ 全部只认这一份，顺序与措辞从此不可能再漂。
 *
 * **档案边界**：措辞只在档案自己声明了 mentionLabels 时才跟着档案走（6home：@图N / @音频N）；
 * 没声明的档案一律回落通用 i18n（图片N / Image N），**既有行为一个字不变**。
 */
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveReferenceSlots } from '../runner/referenceSlots'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { blockingDiagramUrls } from '../../../../electron/shared/blockingVideoReferences'
import { explicitShotDiagramReferenceUrls } from '../../../../electron/shared/shotBlockingMentions'
import { promptMediaEdgeInputs } from '../../../../electron/shared/promptMediaEdges'
import { videoPromptReferenceMedia } from '../../../../electron/shared/drama/videoCardSubmission'
import { referenceInputMode, referenceSlotStorage } from './controls/archetypeMeta'
import { shotVideoReferenceMode } from '../runner/shotVideoReferenceMode'
import type { PromptMentionKind, PromptMentionReference } from '../../assets/promptMentions'

export type ReferenceNumberingEntry = {
  url: string
  kind: PromptMentionKind
  /** 同 kind 内的序号（1 起）——面板徽标、chip、@ 候选、请求里的 @N 共用这一个数。 */
  index: number
  /** 档案声明的措辞前缀（6home：图 / 音频）。没声明 = undefined，消费方回落 i18n 通用措辞。 */
  label?: string
  /** 展示串：「图1」「音频1」。label 缺省时用通用中文（图片1 / 音频1）。 */
  token: string
}

/** 没有档案措辞时的通用中文前缀（英文环境由各消费方的 i18n 覆盖）。 */
const GENERIC_KIND_LABEL: Record<PromptMentionKind, string> = { image: '图片', video: '视频', audio: '音频' }

/** 槽 kind → mention kind（首尾帧也是图，源视频按视频算）。与发送投影同一口径。 */
export function mentionKindForSlot(slotKind: string): PromptMentionKind | null {
  if (slotKind === 'audio_ref') return 'audio'
  if (slotKind === 'video_ref' || slotKind === 'source_video') return 'video'
  if (slotKind === 'image_ref' || slotKind === 'first_frame' || slotKind === 'last_frame') return 'image'
  return null
}

/**
 * 档案声明的 @ 措辞（6home：图 / 音频）。**没声明就返回 undefined** ——
 * 消费方据此回落 i18n，保证其余档案一个字都不变。
 */
export function archetypeMentionLabel(node: GenerationCanvasNode, kind: PromptMentionKind): string | undefined {
  const label = archetypeForNode(node)?.mentionLabels?.[kind]
  return label && label.trim() ? label.trim() : undefined
}

/** 该档案是否声明了自己的 @ 措辞（目前只有 6home）。 */
export function usesArchetypeMentionLabels(node: GenerationCanvasNode): boolean {
  const labels = archetypeForNode(node)?.mentionLabels
  return Boolean(labels && (labels.image || labels.video || labels.audio))
}

/**
 * 节点当前参考的编号表（单一真相源）：面板顺序 + 同 kind 内序号 + 档案措辞。
 * 面板徽标、画布提示词行、文本框 chip、@ 候选、发送投影全部以它为准。
 */
export function resolveReferencePanel(
  target: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
) {
  const known = target.kind === 'video' && target.prompt?.includes('@[asset:') ? blockingDiagramUrls([],nodes) : []
  const explicit = known.length ? explicitShotDiagramReferenceUrls(target.prompt ?? '',known) : []
  const connected = target.kind === 'video' ? promptMediaEdgeInputs(target,nodes,edges).connectedDiagramUrls : []
  const allowedDiagrams = new Set([...explicit,...connected])
  const storedMedia = target.kind === 'video' && target.prompt?.includes('@[asset:') ? videoPromptReferenceMedia(target.prompt) : []
  const archetype = allowedDiagrams.size || storedMedia.length ? archetypeForNode(target) : undefined
  const mode = archetype && (allowedDiagrams.size ? shotVideoReferenceMode(archetype,target.meta ?? {}) : referenceInputMode(archetype,target.meta))
  if (allowedDiagrams.size && mode && archetype) {
    const meta = target.meta ?? {}
    target = {...target,meta:{...meta,archetype:{...meta.archetype as object,id:archetype.id,modeId:mode.id}}}
  }
  const slots = resolveReferenceSlots(target, nodes as GenerationCanvasNode[], edges as GenerationCanvasEdge[], storedMedia).map(slot => {
    const kind = mentionKindForSlot(slot.slotKind)
    const fills = slot.fills.flatMap(fill => fill.url ? [fill.url] : [])
    // Automatic slots already include these uploads after the connected images.
    const legacyImages = slot.slotKind === 'image_ref' && mode && !archetype?.automaticReferenceModeId && Array.isArray(target.meta?.referenceImages)
      ? target.meta.referenceImages.filter((url):url is string => typeof url === 'string' && !!url) : []
    const urls = legacyImages.length ? [...new Set([...legacyImages,...fills])].slice(0, slot.max) : fills
    const visible = mode && kind === 'image' ? urls.filter(url => !known.includes(url) || allowedDiagrams.has(url)) : urls
    return { slot, kind, urls: visible, pending: slot.fills.filter(fill => !fill.url).length }
  })
  if (mode) {
    const media = [...storedMedia,...Array.from(allowedDiagrams,url=>({url,kind:'image' as const}))]
    for (const {url,kind} of media) {
      if (known.includes(url) && !allowedDiagrams.has(url)) continue
      const destination = slots.find(item => item.slot.slotKind === kind + '_ref')
      if (!destination || slots.some(item => item.kind === kind && item.urls.includes(url))) continue
      const count = slots.reduce((total, item) => total + (item.kind === kind ? item.urls.length : 0), 0)
      if (count >= destination.slot.max) continue
      destination.urls.push(url)
    }
  }
  return { target, slots }
}

/** 用存储键区分同类型素材的不同用途，例如参考图和首帧。 */
export function referencePanelSlot(panel: ReturnType<typeof resolveReferencePanel> | undefined, key: string) {
  return panel?.slots.find(({ slot }) => referenceSlotStorage({ kind: slot.slotKind })?.metaKey === key)
}

export function resolveReferenceNumbering(
  target: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[], edges: readonly GenerationCanvasEdge[],
): ReferenceNumberingEntry[] {
  return numberReferencePanel(resolveReferencePanel(target, nodes, edges))
}

/** Callers that need both numbers and fill origins must read the same panel snapshot. */
export function numberReferencePanel({ target, slots }: ReturnType<typeof resolveReferencePanel>): ReferenceNumberingEntry[] {
  const counts: Record<PromptMentionKind, number> = { image: 0, video: 0, audio: 0 }
  return slots.flatMap(({kind,urls}) => {
    if (!kind) return []
    const label = archetypeMentionLabel(target,kind)
    return urls.map(url => {
      const index = ++counts[kind]
      return {url,kind,index,...(label && {label}),token:(label || GENERIC_KIND_LABEL[kind])+index}
    })
  })
}

/** 编号表 → 提示词 @ 引用的形状（url / kind / index / 档案措辞）。 */
export function referenceNumberingToMentions(entries: readonly ReferenceNumberingEntry[]): PromptMentionReference[] {
  return entries.map((entry) => ({
    url: entry.url,
    kind: entry.kind,
    index: entry.index,
    ...(entry.label ? { label: entry.label } : {}),
  }))
}

/** 面板顺序的图片 url 列表（发送数组要按它排，否则面板① ≠ 请求@图1）。 */
export function orderedReferenceImageUrls(
  target: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): string[] {
  return resolveReferenceSlots(target, nodes as GenerationCanvasNode[], edges as GenerationCanvasEdge[])
    .filter((slot) => slot.slotKind === 'image_ref')
    .flatMap((slot) => slot.fills.map((fill) => fill.url).filter((url): url is string => Boolean(url)))
}
