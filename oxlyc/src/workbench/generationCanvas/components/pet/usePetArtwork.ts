import React from 'react'
import { getDesktopActiveProjectId } from '../../../../desktop/activeProject'
import { toast } from '../../../../ui/toast'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { useWorkbenchStore } from '../../../workbenchStore'
import type { CanvasAssistantPreferences } from '../../agent/canvasAssistantPreferences'
import { FOCUS_CANVAS_CHAT_REFERENCE_EVENT } from '../../agent/canvasChatReferences'
import { useCanvasOpeningStore } from '../../loading/canvasOpeningStore'
import { categoryAllowsCreation } from '../../model/categoryCreationPolicy'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { petArtTitle } from './petArtBrief'
import type { Drawing } from './petPost'

const keyOf = (page: Drawing) => page.kind + '-' + page.variant
type Entry = { prompt: string; nodeId?: string } | { error: string }
type Writing = { key: string; author: string; characters: number }
type Origin = { projectId: string; canvasId: string; categoryId: string }

function currentOrigin(): Origin {
  const { projectId, activeCanvasId } = useProjectCanvasStore.getState()
  return { projectId: projectId || '', canvasId: activeCanvasId || '', categoryId: useWorkbenchStore.getState().activeCategoryId }
}

function canPlace(host: HTMLElement | null, origin: Origin) {
  const { projectId, canvasId, categoryId } = currentOrigin()
  const canvas = useGenerationCanvasStore.getState()
  return !!projectId && !!canvasId && projectId === getDesktopActiveProjectId() &&
    projectId === origin.projectId && canvasId === origin.canvasId && categoryId === origin.categoryId &&
    categoryAllowsCreation(categoryId, 'image') && !useCanvasOpeningStore.getState().reading &&
    canvas.isReady && !canvas.pendingConnectionSourceId &&
    !!host?.querySelector('.generation-canvas-v2[data-oxlyc-generation-canvas-import-target="true"][data-viewport-ready="true"]')
}

// The pet is keyed by project, canvas and history reset. Only a live page
// can hand off a result. Closing the book parks the draft until it is reopened.
export function usePetArtwork(host: HTMLElement | null, page: Drawing | undefined, en: boolean, close: () => void) {
  const [entries, setEntries] = React.useState<Record<string, Entry>>({})
  const [writing, setWriting] = React.useState<Writing>()
  const [bookmark, setBookmark] = React.useState<Drawing>()
  const active = React.useRef<AbortController>(undefined)
  const shown = React.useRef('')
  const key = page ? keyOf(page) : ''
  const entry = entries[key]
  React.useLayoutEffect(() => {
    shown.current = key
    if (bookmark && key === keyOf(bookmark)) setBookmark(undefined)
  }, [key, bookmark])
  React.useLayoutEffect(() => () => {
    active.current?.abort()
    active.current = undefined
  }, [host])

  function cancel() {
    active.current?.abort()
    active.current = undefined
    setWriting(undefined)
  }
  function save(value: Entry) {
    setEntries(previous => ({ ...previous, [key]: value }))
  }
  function focus(nodeId: string, origin: Pick<Origin, 'projectId' | 'canvasId'>) {
    const open = currentOrigin()
    const canvas = useGenerationCanvasStore.getState()
    if (open.projectId !== origin.projectId || open.canvasId !== origin.canvasId ||
        open.projectId !== getDesktopActiveProjectId() || !canvas.isReady || useCanvasOpeningStore.getState().reading ||
        !canvas.nodes.some(node => node.id === nodeId && node.kind === 'image')) return
    close()
    window.dispatchEvent(new CustomEvent(FOCUS_CANVAS_CHAT_REFERENCE_EVENT, {
      detail: { kind: 'node', id: nodeId, projectId: origin.projectId, canvasId: origin.canvasId },
    }))
  }
  function place(prompt: string, origin: Origin) {
    if (!page || !canPlace(host, origin)) {
      save({ prompt })
      toast(en ? 'Draft ready. Open this drawing on an editable image canvas.' : '提示词写好啦。回到可添加图片的画布，再打开这张小画就能用。', 'info')
      return
    }
    // Use the regular image composer for model selection, parameter checks,
    // price previews and the actual Generate click. Never mint a grant here.
    const node = useGenerationCanvasStore.getState().addNode({
      kind: 'image', title: petArtTitle(page, en), prompt, categoryId: origin.categoryId,
      meta: { generationVariantCount: 1 },
    })
    save({ prompt, nodeId: node.id })
    focus(node.id, origin)
    toast(en ? 'Prompt ready! Check the model and click Generate when you’re ready.' : '写好啦！看看提示词和模型，喜欢就点「生成」。', 'success')
  }
  async function write(preferences: CanvasAssistantPreferences, author: string) {
    if (active.current || !page) return
    const origin = currentOrigin()
    if (!canPlace(host, origin)) {
      toast(en ? 'Open an editable image canvas first.' : '请先打开可以添加图片的画布。', 'info')
      return
    }
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setWriting({ key, author, characters: 0 })
    try {
      const { writePetArtPrompt } = await import('./petArtWriter')
      const prompt = await writePetArtPrompt({
        ...origin, page, en, preferences, signal,
        onProgress: characters => { if (!signal.aborted) setWriting({ key, author, characters }) },
      })
      if (signal.aborted) return
      if (shown.current === key && !document.hidden && document.hasFocus()) place(prompt, origin)
      else {
        save({ prompt })
        setBookmark(page)
        toast(en ? 'Your prompt is waiting in the sketchbook.' : '写好啦，提示词夹在画册里，等你来拿。', 'info')
      }
    } catch (error) {
      if (signal.aborted) return
      const message = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
      save({ error: message || (en ? 'No prompt received.' : '没有收到提示词。') })
      if (shown.current !== key) toast(message, 'error')
    } finally {
      if (active.current === controller) {
        active.current = undefined
        setWriting(undefined)
      }
    }
  }

  return {
    entry, writing, bookmark, preparing: !!writing && writing.key === key, write, cancel,
    place: (prompt: string) => place(prompt, currentOrigin()),
    focus,
  }
}

export type PetArtwork = ReturnType<typeof usePetArtwork>
