import { decodePromptMentionUrl } from './drama/cardReference'
import { legacyShotDiagramRefs, withoutLegacyShotDiagramTemplate } from './shotBlockingDraft'
import { annotateSubmittedDiagrams } from './shotDiagramInstruction'

type RefNode = { id: string; meta?: Record<string, unknown>; result?: unknown; history?: unknown }

export function isSceneShotImage(node: { categoryId?: string; meta?: Record<string, unknown> }) {
  return node.categoryId === 'shots' && !node.meta?.sceneBlockingSlot && !node.meta?.stagingComposition
}

/** Only the saved diagram media identity or an explicitly identified A/B drawing node establishes provenance. */
export function blockingDiagramUrls(saved: readonly string[], nodes: readonly RefNode[]): string[] {
  const urls = new Set(saved)
  const savedIdentities = new Set(saved.map(identity))
  for (const node of nodes) {
    const tagged = (!!node.meta?.sceneBlockingSceneId && ['A', 'B'].includes(String(node.meta.sceneBlockingSlot))) ||
      typeof node.meta?.blockingForVideoNodeId === 'string'
    if (tagged) urls.add(node.id)
    const history = Array.isArray(node.history) ? node.history : []
    const active = node.result || history[0]
    for (const result of [node.result, ...history]) {
      if (!result || typeof result !== 'object') continue
      const row = result as Record<string, unknown>
      const aliases = [row.url, row.providerUrl, row.thumbnailUrl].filter((s): s is string => typeof s === 'string' && !!s)
      if (!tagged && !aliases.some(url => savedIdentities.has(identity(url)))) continue
      if (result === active) urls.add(node.id)
      if (typeof row.id === 'string') urls.add(node.id + ':' + row.id)
      for (const value of aliases) urls.add(value)
    }
  }
  return [...urls]
}

/** Historic video nodes sometimes reference an independently uploaded diagram with no graph edge. */
export function videoDiagramIdentities(prompt: string, meta: Record<string, unknown> | undefined, known: readonly string[] = [], canvasId?: string) {
  const saved = Array.isArray(meta?.shotBlockingDiagramRefs) ? meta.shotBlockingDiagramRefs.filter((item): item is string => typeof item === 'string') : []
  const aliases = Array.isArray(meta?.magicReferenceBindings) ? meta.magicReferenceBindings.flatMap(binding =>
    canvasId && binding?.canvasId === canvasId && typeof binding.nodeId === 'string' && known.includes(binding.nodeId) && typeof binding.url === 'string'
      ? [binding.url] : []) : []
  return [...new Set([...known, ...saved, ...aliases, ...legacyShotDiagramRefs(prompt)])]
}

function decode(value: string) {
  try { return decodeURIComponent(value) } catch { return value }
}

function identity(value: string) {
  if (/^file:\/\//i.test(value)) {
    try {
      const file = new URL(value)
      value = (file.hostname ? '//' + file.hostname : '') + decode(file.pathname).replace(/^\/(?=[a-z]:\/)/i, '')
    } catch { return value }
  }
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(value)) return value.replace(/\\/g, '/').toLowerCase()
  return value
}

export function diagramUrlMatcher(urls: readonly string[]) {
  const known = new Set(urls.map(identity))
  return (value: unknown) => typeof value === 'string' && known.has(identity(value))
}

type Protection = {
  diagramUrls: readonly string[]
  explicitDiagramUrls?: readonly string[]
  imageOrder: readonly string[]
  // Renderer supplies the active mode's frame URLs. MCP calls can use direct first/last parameters.
  frames?: readonly string[]
  checkFrameParameters?: boolean
  minimumImages?: number
  imageLabel?: string
}

const marker = '\u0000blocking-diagram\u0000'
const diagramInstruction = new RegExp(String.raw`(?:所有)?人物站位参考图[，,:：]?\s*${marker}\s*只作为人物站位[，,]?\s*不要出现[。.]?`, 'g')
function removeDiagramInstruction(text: string) {
  // Older generated shots contain a whole diagram-only instruction alongside real team/actor refs.
  return text.replace(diagramInstruction, '')
    .split(marker).join('文字站位说明')
}

/** Strip diagram chips even when the image slot cap would drop them as orphaned before projection. */
export function withoutDiagramChips(prompt: string, diagramUrls: readonly string[], explicitUrls:readonly string[] = []) {
  const allowed=diagramUrlMatcher(explicitUrls)
  const diagram = diagramUrlMatcher(diagramUrls.filter(url=>!allowed(url)))
  return removeDiagramInstruction(withoutLegacyShotDiagramTemplate(prompt,url=>!allowed(url)).replace(/@\[(?:asset|node):([^\]]+)\]|@(?:人物)?站位(?:线稿|参考图|图)?(?=$|[\s，,。；;：:！？!?、）)])/gu,
    (token, encoded?: string) => !encoded || diagram(decodePromptMentionUrl(encoded)) ? marker : token))
}

export function protectShotReferences(prompt: string, extras: Record<string, unknown>, options: Protection) {
  const explicit=options.explicitDiagramUrls??[]
  if (!options.diagramUrls.length && !explicit.length) return { prompt, extras }
  const allDiagrams=diagramUrlMatcher([...options.diagramUrls,...explicit])
  const allowed=diagramUrlMatcher(explicit)
  const diagram = diagramUrlMatcher(options.diagramUrls.filter(url=>!allowed(url)))
  if (options.frames?.some(allDiagrams)) throw new Error('首帧或尾帧使用了人物站位图。请选择实际镜头画面后再生成视频。')
  const remaining = options.imageOrder.filter(url => !diagram(url))
  if (remaining.length !== options.imageOrder.length && remaining.length < (options.minimumImages ?? 1)) {
    throw new Error('人物站位图只用于确定空间关系。请补充当前模式所需的角色、场景或镜头参考图后再生成。')
  }

  // Clean both standard fields and vendor-specific archetype parameters, before localization/upload.
  let removed = false
  const frameParameter = (key: string) => (options.checkFrameParameters ?? !options.frames) &&
    /^(?:first|last|start|end)_?frame(?:_?(?:image|ref|reference))?(?:_?urls?)?$/i.test(key)
  function clean(value: unknown, key: string): unknown {
    if (allDiagrams(value) && frameParameter(key)) throw new Error('首帧或尾帧使用了人物站位图。请选择实际镜头画面后再生成视频。')
    if (value && typeof value==='object' && !Array.isArray(value)) {
      const row=value as Record<string,unknown>
      const nested=(row.image_url as Record<string,unknown>|undefined)?.url
      if ((frameParameter(key) || ['first_frame','last_frame','start_frame','end_frame'].includes(String(row.role))) &&
          (allDiagrams(row.url) || allDiagrams(nested))) throw new Error('首帧或尾帧使用了人物站位图。请选择实际镜头画面后再生成视频。')
    }
    if (diagram(value) || (value && typeof value === 'object' && key && diagram((value as Record<string, unknown>).url))) {
      if (frameParameter(key))
        throw new Error('首帧或尾帧使用了人物站位图。请选择实际镜头画面后再生成视频。')
      removed = true
      return undefined
    }
    if (Array.isArray(value)) return value.map(item => clean(item, key)).filter(item => item !== undefined)
    if (value && typeof value === 'object') {
      const row = value as Record<string, unknown>
      return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, clean(v, k)]).filter(([, v]) => v !== undefined))
    }
    return value
  }
  const cleaned = clean(extras, '') as Record<string, unknown>
  let referenced = false
  const mark = () => { referenced = true; return marker }
  // Match entire numbers once; cascading replace('@图6','@图5') across a second reference is unsafe.
  let text = prompt.replace(/@(图片|图|image)([1-9]\d*)(?!\d)/gi, (token, label, number) => {
    const url = options.imageOrder[Number(number) - 1]
    if (!url) return token
    if (diagram(url)) return mark()
    return '@' + label + (remaining.indexOf(url) + 1)
  })
  text = text.replace(/@\[(asset|node):([^\]]+)\]/g, (token, kind, encoded) => {
    const url = decodePromptMentionUrl(encoded)
    if (diagram(url)) return mark()
    if (kind === 'node') return token
    const index = remaining.indexOf(url)
    return options.imageLabel && index >= 0 ? '@' + options.imageLabel + (index + 1) : token
  })
  if (!removed && !referenced && remaining.length === options.imageOrder.length && !explicit.length) return { prompt, extras }
  text = removeDiagramInstruction(text).trim()
  if (explicit.length && options.imageLabel) {
    const mentions = remaining.flatMap((url, index) => allowed(url) ? ['@' + options.imageLabel + (index + 1)] : [])
    text = annotateSubmittedDiagrams(text, mentions)
  }
  return { prompt: text, extras: removed ? cleaned : extras }
}
