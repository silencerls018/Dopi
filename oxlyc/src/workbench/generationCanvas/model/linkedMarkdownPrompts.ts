import { markdownToTiptapContent } from '../../creation/markdownToTiptap'
import type { GenerationCanvasEdge, GenerationCanvasNode } from './generationCanvasTypes'
import { getGenerationNodeExecutionKind, getGenerationNodeFootprintSize, getNodeSize } from './generationNodeKinds'

export type LinkedMarkdownPromptKind = 'image' | 'video' | 'audio'

export type LinkedMarkdownPromptOption = {
  id: string
  title: string
  text: string
  kind: LinkedMarkdownPromptKind
  scene?: string
}

type MarkdownLinkMeta = Record<string, unknown> & {
  markdownLinkUrl?: string
  markdownPromptOptions?: LinkedMarkdownPromptOption[]
  markdownSelectedPromptId?: string
}

function stableHash(value: string): string {
  let hash = 2166136261
  for (const char of value) {
    hash ^= char.codePointAt(0) || 0
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function optionId(title: string, occurrence: number): string {
  return `prompt-${stableHash(title.trim().toLocaleLowerCase())}-${occurrence}`
}

export function sanitizeLinkedMarkdownPromptText(value: string): string {
  const cleaned = String(value || '')
    .replace(/\r\n/g, '\n')
    // 双保险：旧项目的 meta 可能已经存过围栏，读取/填充时也必须净化，不能只靠新解析器。
    .replace(/^\s*(?:`{3,}|~{3,})[^\n]*\n?/gm, '')
    .replace(/^\s*<!--[^]*?-->\s*$/gm, '')
    .replace(/^\s*(?:type|类型)\s*[:：]\s*(?:image|video|audio|图片|图像|视频|音频|声音)\s*$/gim, '')
    .replace(/^(?:\s*---+\s*)$/gm, '')
    .trim()
  // 兼容旧解析结果只残留语言名、围栏已被部分剥掉的情况。
  return cleaned.replace(/^\s*(?:text|markdown|md)\s*\n/i, '').trim()
}

function promptKind(title: string, body: string): LinkedMarkdownPromptKind {
  const directive = body.match(/^\s*(?:type|类型)\s*[:：]\s*([^\n]+)$/im)?.[1] || ''
  const fenceLanguage = body.match(/^\s*(?:```|~~~)\s*([a-z\u4e00-\u9fff-]+)/im)?.[1] || ''
  // 类型只看标题或明确声明，避免普通提示词正文里的 “image quality / 声音” 误改节点种类。
  const hint = `${title}\n${directive}\n${fenceLanguage}`
  if (/(?:音频|声音|配音|旁白|音乐|音效|\baudio\b|\bsound\b|\bvoice\b|\bmusic\b)/i.test(hint)) return 'audio'
  if (/(?:图片|图像|生图|插画|海报|照片|\bimage\b|\bphoto\b|\billustration\b)/i.test(hint)) return 'image'
  return 'video'
}

/**
 * Markdown 提示词约定：只有 fenced code block（``` / ~~~）内部才是提示词。
 * 普通标题、说明和“修正版衔接”等正文仍展示在文档中，但绝不进入选择器或生成节点。
 */
export function parseLinkedMarkdownPrompts(markdown: string): LinkedMarkdownPromptOption[] {
  const source = String(markdown || '').replace(/\r\n/g, '\n')
  if (!source) return []
  const lines = source.split('\n')
  const occurrences = new Map<string, number>()
  const options: LinkedMarkdownPromptOption[] = []
  let nearestHeading = ''
  const headings: string[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const heading = lines[index].match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      nearestHeading = heading[2].trim()
      headings.length = heading[1].length
      headings[headings.length - 1] = nearestHeading
      continue
    }
    const opening = lines[index].trim().match(/^(`{3,}|~{3,})\s*([^\s]*)?.*$/)
    if (!opening) continue
    const marker = opening[1]
    const language = opening[2] || ''
    let closingIndex = index + 1
    for (; closingIndex < lines.length; closingIndex += 1) {
      const candidate = lines[closingIndex].trim()
      if (!candidate || candidate[0] !== marker[0]) continue
      if (
        candidate.split(marker[0]).length - 1 >= marker.length &&
        new RegExp(`^${marker[0]}{${marker.length},}\\s*$`).test(candidate)
      )
        break
    }
    if (closingIndex >= lines.length) continue
    const rawBody = lines.slice(index + 1, closingIndex).join('\n')
    const text = sanitizeLinkedMarkdownPromptText(rawBody)
    index = closingIndex
    if (!text) continue
    const title = nearestHeading || `Prompt ${options.length + 1}`
    const key = title.toLocaleLowerCase()
    const occurrence = (occurrences.get(key) || 0) + 1
    occurrences.set(key, occurrence)
    const displayTitle = occurrence > 1 ? `${title} · ${occurrence}` : title
    const scene = markdownSceneHeading(headings)
    options.push({
      id: optionId(title, occurrence),
      title: displayTitle,
      text,
      kind: promptKind(title, `\`\`\`${language}\n${rawBody}`),
      ...(scene ? { scene } : {}),
    })
  }
  return options
}

/** Only scene/episode headings identify the reference scope. Shot, node and duration numbers do not. */
function markdownSceneHeading(headings: string[]): string | undefined {
  let episode = ''
  let scene: string | undefined
  for (const heading of headings) {
    if (!heading) continue
    const ep = heading.match(/(?:第\s*(\d+)\s*集|\bEP(?:ISODE)?\s*(\d+)\b)/i)
    if (ep) { episode = ep[1] || ep[2]; scene = undefined }
    const pair = heading.match(/(?:^\s*|(?:场次|\bSC(?:ENE)?)\s*[:：#]?\s*|第\s*)(\d+)\s*[-－–—]\s*(\d+)(?=\s*(?:场|[:：｜|·]|$|\s\S))/i)
    if (pair) { scene = pair[1] + '-' + pair[2]; continue }
    const sc = heading.match(/(?:\bSC(?:ENE)?\s*[-:：#]?\s*(\d+)|场次\s*[:：]?\s*(\d+)|第\s*(\d+)\s*场)/i)
    if (sc) { const n = sc[1] || sc[2] || sc[3]; scene = episode ? episode + '-' + n : 'SCENE ' + n }
  }
  return scene
}

export function linkedMarkdownPromptOptions(node: GenerationCanvasNode): LinkedMarkdownPromptOption[] {
  const raw = (node.meta as MarkdownLinkMeta | undefined)?.markdownPromptOptions
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) =>
    item && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.text === 'string'
      ? [
          {
            id: item.id,
            title: item.title,
            text: sanitizeLinkedMarkdownPromptText(item.text),
            kind: item.kind === 'image' || item.kind === 'audio' ? item.kind : 'video',
            ...(typeof item.scene === 'string' && item.scene ? { scene: item.scene } : {}),
          },
        ]
      : [],
  )
}

export function selectedLinkedMarkdownPrompt(node: GenerationCanvasNode): LinkedMarkdownPromptOption | null {
  const options = linkedMarkdownPromptOptions(node)
  if (!options.length) return null
  const selectedId = (node.meta as MarkdownLinkMeta | undefined)?.markdownSelectedPromptId
  return options.find((option) => option.id === selectedId) || options[0]
}

export function linkedMarkdownNodePatch(
  node: Pick<GenerationCanvasNode, 'meta'>,
  markdown: string,
  link?: { url?: string; fileName?: string; workspaceRelativePath?: string },
): Pick<GenerationCanvasNode, 'prompt' | 'contentJson' | 'meta'> {
  const previousMeta = (node.meta || {}) as MarkdownLinkMeta
  const previousOptions = Array.isArray(previousMeta.markdownPromptOptions) ? previousMeta.markdownPromptOptions : []
  const previousSelection = previousOptions.find((option) => option.id === previousMeta.markdownSelectedPromptId)
  const options = parseLinkedMarkdownPrompts(markdown)
  const selected =
    options.find((option) => option.id === previousSelection?.id) ||
    options.find((option) => option.title === previousSelection?.title) ||
    options[0]
  return {
    prompt: markdown,
    contentJson: { type: 'doc', content: markdownToTiptapContent(markdown) },
    meta: {
      ...previousMeta,
      ...(link?.url ? { markdownLinkUrl: link.url } : {}),
      ...(link?.fileName ? { fileName: link.fileName } : {}),
      ...(link?.workspaceRelativePath ? { workspaceRelativePath: link.workspaceRelativePath } : {}),
      markdownPromptOptions: options,
      markdownSelectedPromptId: selected?.id || '',
      markdownLastRefreshedAt: Date.now(),
    },
  }
}

type LinkedPromptStore = {
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  updateNode: (nodeId: string, patch: Partial<GenerationCanvasNode>) => void
}

export function linkedMarkdownPromptForTarget(
  source: GenerationCanvasNode,
  target: GenerationCanvasNode,
): LinkedMarkdownPromptOption | null {
  const assignedSource =
    typeof target.meta?.markdownPromptSourceNodeId === 'string' ? target.meta.markdownPromptSourceNodeId : ''
  const assignedId = typeof target.meta?.markdownPromptOptionId === 'string' ? target.meta.markdownPromptOptionId : ''
  if (assignedSource === source.id && assignedId) {
    return (
      linkedMarkdownPromptOptions(source).find((option) => option.id === assignedId) ||
      selectedLinkedMarkdownPrompt(source)
    )
  }
  return selectedLinkedMarkdownPrompt(source)
}

/** 连线仅首次填充。刷新必须显式使用 assigned，并以持久化的同步快照检测手动修改。 */
export function syncLinkedMarkdownPromptTarget(
  store: LinkedPromptStore,
  sourceNodeId: string,
  targetNodeId: string,
  selectionMode: 'current' | 'assigned' = 'current',
  overwriteConflict = false,
  preparedVideos?: PreparedMarkdownVideos,
): boolean {
  const source = store.nodes.find((node) => node.id === sourceNodeId)
  const target = store.nodes.find((node) => node.id === targetNodeId)
  const currentSelection = source ? selectedLinkedMarkdownPrompt(source) : null
  const targetKind = target ? getGenerationNodeExecutionKind(target.kind) : null
  if (!source || !target || !targetKind || !['image', 'video', 'audio'].includes(targetKind))
    return false
  const previousSource =
    typeof target.meta?.markdownPromptSourceNodeId === 'string' ? target.meta.markdownPromptSourceNodeId : ''
  if (selectionMode === 'current' && ((target.prompt || '').trim() || previousSource)) return false
  if (selectionMode === 'assigned' && previousSource !== source.id) return false
  const assignedId = typeof target.meta?.markdownPromptOptionId === 'string' ? target.meta.markdownPromptOptionId : ''
  const assignedSelection =
    selectionMode === 'assigned' && previousSource === source.id && assignedId
      ? linkedMarkdownPromptOptions(source).find((option) => option.id === assignedId)
      : null
  if (selectionMode === 'assigned' && previousSource === source.id && assignedId && !assignedSelection) {
    // 删除或改名时保留用户内容和绑定，不能清空或偷换成第一条。
    store.updateNode(target.id, {
      meta: {
        ...(target.meta || {}),
        markdownPromptSyncStatus: 'missing',
      },
    })
    return false
  }
  const selected = assignedSelection || currentSelection
  if (!selected || (selectionMode === 'assigned' && !assignedId)) return false
  const prepared = targetKind === 'video' ? preparedVideos?.get(target.id) ?? preparedVideos?.get(selected.id) : undefined
  const prompt = prepared?.prompt ?? selected.text
  const baseline = target.meta?.markdownLastSyncedPrompt
  if (selectionMode === 'assigned' && !overwriteConflict &&
      (target.prompt || '') !== prompt &&
      (typeof baseline !== 'string' || (target.prompt || '') !== baseline)) {
    store.updateNode(target.id, { meta: { ...(target.meta || {}), markdownPromptSyncStatus: 'conflict' } })
    return false
  }
  store.updateNode(target.id, {
    prompt,
    meta: {
      ...(target.meta || {}),
      ...prepared?.meta,
      markdownPromptSourceNodeId: source.id,
      markdownPromptOptionId: selected.id,
      markdownLastSyncedPrompt: prompt,
      markdownPromptSyncStatus: 'synced',
    },
  })
  return true
}

type DerivePromptStore = LinkedPromptStore & {
  addNode: (input: {
    kind: LinkedMarkdownPromptKind
    title: string
    prompt?: string
    position: { x: number; y: number }
    categoryId?: string
    exactPosition?: boolean
    select?: boolean
    meta?: Record<string, unknown>
  }) => GenerationCanvasNode
  connectNodes: (sourceNodeId: string, targetNodeId: string, mode?: GenerationCanvasEdge['mode']) => void
  selectNodes: (nodeIds: readonly string[]) => void
}

export type DeriveLinkedMarkdownResult = { created: number; reused: number; nodeIds: string[] }

export type PreparedMarkdownVideos = ReadonlyMap<string, { prompt: string; meta: Record<string, unknown> }>

export type DeriveLinkedMarkdownOptions = {
  kind?: LinkedMarkdownPromptKind
  aspectRatio?: string
  modelMeta?: Record<string, unknown>
  preparedVideos?: PreparedMarkdownVideos
}

function deriveLinkedMarkdownOptions(
  store: DerivePromptStore,
  source: GenerationCanvasNode,
  indexedOptions: { option: LinkedMarkdownPromptOption; index: number }[],
  deriveOptions: DeriveLinkedMarkdownOptions = {},
): DeriveLinkedMarkdownResult {
  if (indexedOptions.length === 0) return { created: 0, reused: 0, nodeIds: [] }
  const connectedTargetIds = new Set(
    store.edges.flatMap((edge) =>
      edge.source === source.id && (edge.mode ?? 'reference') === 'reference' ? [edge.target] : [],
    ),
  )
  const existingByPrompt = new Map(
    store.nodes.flatMap((candidate) => {
      const sourceId =
        typeof candidate.meta?.markdownPromptSourceNodeId === 'string' ? candidate.meta.markdownPromptSourceNodeId : ''
      const promptId =
        typeof candidate.meta?.markdownPromptOptionId === 'string' ? candidate.meta.markdownPromptOptionId : ''
      const expectedKind =
        deriveOptions.kind || linkedMarkdownPromptOptions(source).find((option) => option.id === promptId)?.kind
      return sourceId === source.id &&
        promptId &&
        connectedTargetIds.has(candidate.id) &&
        candidate.kind === expectedKind
        ? [[promptId, candidate] as const]
        : []
    }),
  )
  const allOptions = linkedMarkdownPromptOptions(source)
  const sourceSize = getNodeSize(source)
  const originX = source.position.x + sourceSize.width + 120
  const originY = source.position.y
  const rowCount = 4
  // Keep the original slot for single-item creation, using the same ratio as the new nodes.
  const slots = allOptions.map((option) => {
    const targetKind = deriveOptions.kind || option.kind
    const prepared = targetKind === 'video' ? deriveOptions.preparedVideos?.get(option.id) : undefined
    const prompt = prepared?.prompt ?? option.text
    const configuredMeta = {
      ...(targetKind === 'video' ? { preferredArchetypeModeId: 'omni' } : {}),
      ...(deriveOptions.modelMeta || {}),
      ...prepared?.meta,
      ...(deriveOptions.aspectRatio && targetKind !== 'audio'
        ? { aspect_ratio: deriveOptions.aspectRatio, aspect_ratio_user_set: true, pendingAspectRatio: undefined } : {}),
    }
    const footprint = getGenerationNodeFootprintSize(targetKind, undefined, {
      categoryId: source.categoryId, meta: configuredMeta, prompt,
    })
    return { targetKind, prompt, configuredMeta, footprint }
  })
  const columnWidth = Math.max(...slots.map(({ footprint }) => footprint.width)) + 32
  const rowHeight = Math.max(...slots.map(({ footprint }) => footprint.height)) + 32
  let created = 0
  let reused = 0
  const nodeIds: string[] = []

  indexedOptions.forEach(({ option, index }) => {
    const { targetKind, prompt, configuredMeta } = slots[index]
    let target = existingByPrompt.get(option.id)
    if (target) {
      reused += 1
      nodeIds.push(target.id)
      return
    } else {
      target = store.addNode({
        kind: targetKind,
        title: option.title,
        prompt,
        position: {
          x: Math.round(originX + Math.floor(index / rowCount) * columnWidth),
          y: Math.round(originY + (index % rowCount) * rowHeight),
        },
        categoryId: source.categoryId,
        exactPosition: true,
        select: false,
        ...(Object.keys(configuredMeta).length ? { meta: configuredMeta } : {}),
      })
      store.connectNodes(source.id, target.id, 'reference')
      created += 1
    }
    store.updateNode(target.id, {
      title: option.title,
      prompt,
      meta: {
        ...(target.meta || {}),
        ...configuredMeta,
        markdownPromptSourceNodeId: source.id,
        markdownPromptOptionId: option.id,
        markdownLastSyncedPrompt: prompt,
        markdownPromptSyncStatus: 'synced',
      },
    })
    nodeIds.push(target.id)
  })
  store.selectNodes(nodeIds)
  return { created, reused, nodeIds }
}

/** 一条提示词对应一个生成节点；重复点击复用已连接节点，并保留每条提示词的稳定绑定。 */
export function deriveLinkedMarkdownPromptNodes(
  store: DerivePromptStore,
  sourceNodeId: string,
  options: DeriveLinkedMarkdownOptions = {},
): DeriveLinkedMarkdownResult {
  const source = store.nodes.find((node) => node.id === sourceNodeId)
  if (!source) return { created: 0, reused: 0, nodeIds: [] }
  return deriveLinkedMarkdownOptions(
    store,
    source,
    linkedMarkdownPromptOptions(source).map((option, index) => ({ option, index })),
    options,
  )
}

/** 下拉菜单按单项派生；已有对应连线时直接复用，供界面聚焦。 */
export function deriveLinkedMarkdownPromptNode(
  store: DerivePromptStore,
  sourceNodeId: string,
  optionId: string,
  options: DeriveLinkedMarkdownOptions = {},
): DeriveLinkedMarkdownResult {
  const source = store.nodes.find((node) => node.id === sourceNodeId)
  if (!source) return { created: 0, reused: 0, nodeIds: [] }
  const indexedOptions = linkedMarkdownPromptOptions(source)
    .map((option, index) => ({ option, index }))
    .filter(({ option }) => option.id === optionId)
  return deriveLinkedMarkdownOptions(store, source, indexedOptions, options)
}

export function syncLinkedMarkdownPromptTargets(store: LinkedPromptStore, sourceNodeId: string, preparedVideos?: PreparedMarkdownVideos): number {
  const targetIds = Array.from(
    new Set(
      store.edges
        .filter((edge) => edge.source === sourceNodeId && (edge.mode ?? 'reference') === 'reference')
        .map((edge) => edge.target),
    ),
  )
  return targetIds.filter((targetId) => syncLinkedMarkdownPromptTarget(store, sourceNodeId, targetId, 'assigned', false, preparedVideos))
    .length
}
