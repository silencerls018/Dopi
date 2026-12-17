import { linkedMarkdownPromptOptions, selectedLinkedMarkdownPrompt, syncLinkedMarkdownPromptTarget, type LinkedMarkdownPromptOption, type PreparedMarkdownVideos } from '../generationCanvas/model/linkedMarkdownPrompts'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from './projectCanvasStore'
import { hasVideoAssetSection, prepareVideoAssetPrompts } from './videoAssetPrompts'
import { toast } from '../../ui/toast'

/** Snapshot the live source before reading the project asset library. Recheck after every dialog or async read. */
export function captureMarkdownSource(sourceId: string) {
  const { projectId, activeCanvasId } = useProjectCanvasStore.getState()
  const original = useGenerationCanvasStore.getState().nodes.find(n => n.id === sourceId)
  if (!original) throw new Error('原 MD 节点已移除，请重新选择。')
  const assertCurrent = () => {
    const state = useProjectCanvasStore.getState()
    const current = useGenerationCanvasStore.getState().nodes.find(n => n.id === sourceId)
    if (state.projectId !== projectId || state.activeCanvasId !== activeCanvasId || !current
      || current.prompt !== original.prompt || current.meta?.markdownPromptOptions !== original.meta?.markdownPromptOptions)
      throw new Error('MD 文档、项目或场次已变化，请在当前画布重试。')
    return current
  }
  return { projectId, canvasId: activeCanvasId, assertCurrent }
}

type Origin = ReturnType<typeof captureMarkdownSource>
export async function prepareMarkdownVideoAssets(origin: Origin, source: GenerationCanvasNode, input: {
  kind?: 'image' | 'video'
  optionId?: string
  refresh?: boolean
}): Promise<PreparedMarkdownVideos> {
  const options = linkedMarkdownPromptOptions(source)
  const store = useGenerationCanvasStore.getState()
  const connected = new Set(store.edges.filter(e => e.source === source.id && (!e.mode || e.mode === 'reference')).map(e => e.target))
  const videos = store.nodes.filter(n => connected.has(n.id) && n.kind === 'video' && n.meta?.markdownPromptSourceNodeId === source.id)
  const entries: { key: string; option: LinkedMarkdownPromptOption; bindings?: unknown; pendingChoices?: unknown }[] = []
  for (const option of options) {
    if (input.optionId && option.id !== input.optionId) continue
    const existing = videos.filter(n => n.meta?.markdownPromptOptionId === option.id)
    if (input.refresh) {
      for (const node of existing) entries.push({ key: node.id, option, bindings: node.meta?.videoAssetBindings,
        pendingChoices: node.meta?.magicReferencePendingChoices })
    } else if (!existing.length && (input.kind ?? option.kind) === 'video') {
      entries.push({ key: option.id, option })
    }
  }
  if (!entries.length) return new Map()
  const results = await prepareVideoAssetPrompts(origin.projectId, origin.canvasId, entries.map(({ option, bindings, pendingChoices }) => ({
    prompt: option.text, scene: option.scene, bindings, pendingChoices,
  })), 'draft')
  origin.assertCurrent()
  return new Map(entries.map(({ key }, index) => [key, results[index]]))
}

/** Manual connections use the same asset resolver as bulk creation, before filling the empty target. */
export function fillConnectedMarkdownPrompt(get: typeof useGenerationCanvasStore.getState, sourceId: string, targetId: string) {
  const store = get()
  const source = store.nodes.find(n => n.id === sourceId)
  const target = store.nodes.find(n => n.id === targetId)
  if (!source || !target || target.prompt?.trim() || target.meta?.markdownPromptSourceNodeId) return
  const option = selectedLinkedMarkdownPrompt(source)
  if (!option || target.kind !== 'video' || !hasVideoAssetSection(option.text)) {
    syncLinkedMarkdownPromptTarget(store, sourceId, targetId)
    return
  }
  const origin = captureMarkdownSource(sourceId)
  void prepareVideoAssetPrompts(origin.projectId, origin.canvasId, [{ prompt: option.text, scene: option.scene,
    pendingChoices: target.meta?.magicReferencePendingChoices }], 'draft')
    .then(([prepared]) => {
      const latest = get()
      if (selectedLinkedMarkdownPrompt(origin.assertCurrent())?.id !== option.id ||
        !latest.edges.some(e => e.source === sourceId && e.target === targetId)) return
      syncLinkedMarkdownPromptTarget(latest, sourceId, targetId, 'current', false, new Map([[targetId, prepared]]))
    }).catch(error => toast(error instanceof Error ? error.message : String(error), 'error'))
}
