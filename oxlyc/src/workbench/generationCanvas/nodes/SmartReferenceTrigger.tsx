import { useEffect, useRef, type ButtonHTMLAttributes, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { SemanticDotIcon } from '../../../ui/animation/SemanticDotIcon'
import { cn } from '../../../utils/cn'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  node: GenerationCanvasNode
  buttonRef?: Ref<HTMLButtonElement>
  compact?: boolean
  busy?: boolean
  animated?: boolean
  expanded?: boolean
}

export function SmartReferenceTrigger({ node, buttonRef, compact = false, busy = false, animated = false, expanded, onClick, ...props }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const enabled = useCanvasComposerPreference(state => state.automaticReferences)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const toggled = useRef(false)
  const cancel = () => clearTimeout(timer.current)
  useEffect(() => cancel, [node.id])
  const begin = () => {
    cancel()
    toggled.current = false
    const owner = useProjectCanvasStore.getState()
    timer.current = setTimeout(() => {
      const current = useProjectCanvasStore.getState()
      if (current.projectId !== owner.projectId || current.activeCanvasId !== owner.activeCanvasId) return
      const store = useGenerationCanvasStore.getState()
      const live = store.nodes.find(item => item.id === node.id)
      if (!live || live.locked) return
      toggled.current = true
      const preference = useCanvasComposerPreference.getState()
      preference.setAutomaticReferences(!preference.automaticReferences)
    }, 3000)
  }
  return <button type="button" ref={buttonRef} {...props}
    data-smart-reference-trigger data-automatic={enabled} aria-pressed={enabled} aria-busy={busy}
    aria-label={t('generationCommon.composer.magicReference')}
    title={t('generationCommon.composer.magicReferenceHint')}
    disabled={props.disabled || node.locked}
    onPointerDown={event => { event.stopPropagation(); if (event.button === 0) begin() }}
    onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel} onBlur={cancel}
    onContextMenu={event => event.preventDefault()}
    onKeyDown={event => { if (event.key === ' ') { event.stopPropagation(); if (!event.repeat) begin() } }}
    onKeyUp={cancel}
    onClick={event => {
      cancel()
      if (toggled.current) { toggled.current = false; event.stopPropagation(); return }
      onClick?.(event)
    }}
    className={cn(compact ? 'node-inline-composer__smart' : 'generation-canvas-v2-node__magic-reference-button', busy && 'is-busy')}>
    <SemanticDotIcon kind="lightning" size={compact ? 14 : 18} active={animated && !busy && !props.disabled} />
    {expanded && <span className="expanded-prompt__action-label">{t('generationCommon.composer.magicReference')}</span>}
  </button>
}
