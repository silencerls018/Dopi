import React from 'react'
import { AssetThumbnail } from '../../../media/AssetThumbnail'
import { useTranslation } from 'react-i18next'
import { createPortal } from 'react-dom'
import { IconX } from '@tabler/icons-react'
import { OxlycLogoMark } from '../../../design'
import { addUserPrompt, type PromptMediaType, type PromptReferenceImage } from '../../api/promptLibraryApi'
import { toast } from '../../../ui/toast'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import {
  SELECTION_PROMPT_SAVE_REQUEST_EVENT,
  type SelectionPromptSaveRequest,
} from './selectionPromptSaveRequest'

// 提示词只此一家（素材面收敛 2026-07-22）：画布选中文字直存主提示词库，类型收敛 image|video。
// label 由 savePrompt.imageType/videoType 在渲染处翻译。
const PROMPT_TYPE_OPTIONS: { id: PromptMediaType; labelKey: string }[] = [
  { id: 'image', labelKey: 'savePrompt.imageType' },
  { id: 'video', labelKey: 'savePrompt.videoType' },
]

type DraftState = {
  text: string
  promptType: PromptMediaType
  referenceImages: PromptReferenceImage[]
}

type Props = {
  nodes: readonly GenerationCanvasNode[]
  disabled?: boolean
}

function promptTypeFromNode(node: GenerationCanvasNode | null): PromptMediaType {
  return node && getGenerationNodeExecutionKind(node.kind) === 'video' ? 'video' : 'image'
}

function referenceImagesFromNode(node: GenerationCanvasNode | null): DraftState['referenceImages'] {
  if (!node?.result?.url) return []
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  if (executionKind !== 'image' && executionKind !== 'video') return []
  return [{
    url: node.result.thumbnailUrl || node.result.url,
    title: node.title,
    sourceUrl: node.result.providerUrl,
  }]
}

export function SelectionPromptSaveController({ nodes, disabled = false }: Props): React.JSX.Element | null {
  const { t } = useTranslation()
  const nodeById = React.useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes])
  const [draft, setDraft] = React.useState<DraftState | null>(null)

  React.useEffect(() => {
    if (disabled) return undefined
    const handleRequest = (event: Event): void => {
      const { nodeId, text: requestedText } = (event as CustomEvent<SelectionPromptSaveRequest>).detail
      const text = requestedText.trim()
      const node = nodeById.get(nodeId) ?? null
      const executionKind = node ? getGenerationNodeExecutionKind(node.kind) : undefined
      if (!text || (executionKind !== 'text' && executionKind !== 'image' && executionKind !== 'video')) return
      setDraft({
        text,
        promptType: promptTypeFromNode(node),
        referenceImages: referenceImagesFromNode(node),
      })
    }
    window.addEventListener(SELECTION_PROMPT_SAVE_REQUEST_EVENT, handleRequest)
    return () => window.removeEventListener(SELECTION_PROMPT_SAVE_REQUEST_EVENT, handleRequest)
  }, [disabled, nodeById])

  const closeDraft = React.useCallback(() => {
    setDraft(null)
  }, [])

  const saveDraft = React.useCallback(() => {
    const text = draft?.text.trim()
    if (!draft || !text) return
    void addUserPrompt({
      title: text.slice(0, 24),
      prompt: text,
      promptType: draft.promptType,
      tags: ['画布选中'],
      referenceImages: draft.referenceImages,
    })
      .then(() => {
        toast(t('generationCommon.savePrompt.saved'), 'success')
        setDraft(null)
        window.getSelection()?.removeAllRanges()
      })
      .catch((error) => {
        toast(t('generationCommon.savePrompt.saveFailed', { message: error instanceof Error ? error.message : String(error) }), 'error')
      })
  }, [draft, t])

  if (typeof document === 'undefined') return null

  return createPortal(
    <>
      {draft ? (
        <div
          data-selection-prompt-ui="true"
          className="fixed inset-0 z-[101] grid place-items-center bg-black/20"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) closeDraft()
          }}
        >
          <section
            className="flex max-h-[min(680px,calc(100vh-48px))] w-[min(560px,calc(100vw-40px))] flex-col overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg"
            aria-label={t('generationCommon.savePrompt.title')}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <header className="flex h-14 shrink-0 items-center justify-between border-b border-oxlyc-line-soft px-5">
              <div className="flex items-center gap-2.5 text-body font-semibold text-oxlyc-ink">
                <OxlycLogoMark size={22} />
                {t('generationCommon.savePrompt.title')}
              </div>
              <button type="button" className="grid size-8 place-items-center rounded-oxlyc-sm border-0 bg-transparent text-oxlyc-ink-45 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink" onClick={closeDraft}>
                <IconX size={17} stroke={1.8} aria-hidden />
              </button>
            </header>
            <div className="grid min-h-0 gap-4 overflow-y-auto p-5">
              {draft.referenceImages.length > 0 ? (
                <div className="relative overflow-hidden rounded-oxlyc-sm bg-oxlyc-bg">
                  <AssetThumbnail url={draft.referenceImages[0].url} profile="canvas" className="block aspect-video max-h-56 w-full object-cover" />
                  <button
                    type="button"
                    className="absolute right-2 top-2 grid size-7 place-items-center rounded-full border-0 bg-black/55 text-white hover:bg-black/70"
                    aria-label={t('generationCommon.savePrompt.removeReference')}
                    onClick={() => setDraft((current) => current ? { ...current, referenceImages: [] } : current)}
                  >
                    <IconX size={14} stroke={2} aria-hidden />
                  </button>
                </div>
              ) : null}
              <label className="grid gap-1.5">
                <span className="text-caption font-medium text-oxlyc-ink-60">{t('generationCommon.savePrompt.type')}</span>
                <select
                  className="h-11 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-bg px-3 text-body-sm text-oxlyc-ink outline-none"
                  value={draft.promptType}
                  onChange={(event) =>
                    setDraft((current) => current ? { ...current, promptType: event.target.value === 'video' ? 'video' : 'image' } : current)
                  }
                >
                  {PROMPT_TYPE_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>{t(`generationCommon.${option.labelKey}`)}</option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5">
                <span className="text-caption font-medium text-oxlyc-ink-60">{t('generationCommon.savePrompt.selectedText')}</span>
                <textarea
                  className="h-44 min-h-44 resize-none overflow-y-auto rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-bg p-3 text-body leading-7 text-oxlyc-ink outline-none"
                  value={draft.text}
                  onChange={(event) => setDraft((current) => current ? { ...current, text: event.target.value } : current)}
                />
              </label>
              <div className="flex items-center justify-end gap-3 pt-1">
                <button type="button" className="h-10 rounded-oxlyc-sm border border-oxlyc-line bg-transparent px-4 text-body-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05" onClick={closeDraft}>
                  {t('generationCommon.savePrompt.cancel')}
                </button>
                <button type="button" className="h-10 rounded-oxlyc-sm border-0 bg-oxlyc-ink px-5 text-body-sm font-semibold text-oxlyc-paper hover:bg-oxlyc-accent" onClick={saveDraft}>
                  {t('generationCommon.savePrompt.save')}
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </>,
    document.body,
  )
}
