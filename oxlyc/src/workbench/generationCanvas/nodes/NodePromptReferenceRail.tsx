import React from 'react'
import { useTranslation } from 'react-i18next'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { inlineReferenceDock } from './inlineComposerLayout'
import './nodePromptReferenceRail.css'

export function ReferenceDockToggle({ node }: { node: GenerationCanvasNode }): React.JSX.Element {
  const { t } = useTranslation()
  const dock = inlineReferenceDock(node)
  return <button type="button" className="node-prompt-reference-rail__toggle"
    data-inline-reference-toggle aria-label={t('generationCommon.composer.switchReferenceRailPosition')}
    title={t('generationCommon.composer.switchReferenceRailPosition')} aria-pressed={dock === 'bottom'}
    onClick={() => {
      const store = useGenerationCanvasStore.getState()
      const latest = store.nodes.find(item => item.id === node.id)
      if (latest) store.updateNode(node.id, { meta: { ...latest.meta, inlineReferenceDock: dock === 'left' ? 'bottom' : 'left' } })
    }}><DotMatrixIcon name="transform" size={18} /></button>
}

/** Same scroll boundary for live references, inactive previews and the expanded editor. */
export function NodePromptReferenceRail({ orientation, children, toggle, expanded = false }: {
  orientation: 'vertical' | 'horizontal'
  children: React.ReactNode
  toggle?: React.ReactNode
  expanded?: boolean
}): React.JSX.Element {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const element = ref.current
    if (!element) return
    const wheel = (event: WheelEvent) => {
      if (expanded && event.ctrlKey) return // The expanded editor owns font/tile zoom.
      // Portaled pickers own their scrolling; only handle the rail's physical DOM.
      event.stopPropagation()
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) return
      const content = element.querySelector<HTMLElement>('[data-reference-scroll]')
      if (!content) return
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? (orientation === 'vertical' ? content.clientHeight : content.clientWidth) : 1
      if (orientation === 'vertical') content.scrollTop += delta * unit
      else content.scrollLeft += delta * unit
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [orientation, expanded])
  return <div ref={ref} className="node-prompt-reference-rail" data-reference-rail-orientation={orientation}
    data-expanded-reference-rail={expanded || undefined} data-canvas-wheel-lock="true">
    <div className="node-prompt-reference-rail__scroll" data-reference-scroll>{children}</div>
    {toggle}
  </div>
}
