import React, { useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { resolveNodeVisualSize } from '../../nodes/nodeSizing'
import type { CanvasViewportSource } from '../canvasViewportCommitter'
import { focusCategoryNode } from '../categoryMoveFeedback'
import { useCompletionNotices } from './useCompletionNotices'
import { CompletionBurst, WingedStar } from './CompletionArt'
import './canvasCelebrations.css'

type Props = {
  stage: RefObject<HTMLElement | null>
  nodes: ReadonlyMap<string, GenerationCanvasNode>
  collapsed: ReadonlySet<string>
  viewport: CanvasViewportSource
  size: { width: number; height: number }
  quiet: boolean
  onLocate: (point: { x: number; y: number }) => void
}

// The camera moves between React commits. Position only these bounded, screen-
// space marks on its paint signal, without measuring nodes or forcing layout.
export function CanvasCelebrations({ stage, nodes, collapsed, viewport, size, quiet, onLocate }: Props) {
  const notices = useCompletionNotices(stage)
  const layer = useRef<HTMLDivElement>(null)
  const locate = useRef<HTMLButtonElement>(null)
  const { t } = useTranslation()
  const items = useMemo(() => notices.flatMap(notice => {
    const node = nodes.get(notice.id) ?? notice.source
    if (node.result?.id !== notice.resultId || node.status !== 'success') return []
    const elsewhere = !nodes.has(node.id) || collapsed.has(node.id)
    return [{ ...notice, ...resolveNodeVisualSize(node), ...node.position, media: node.result.type, title: node.title, elsewhere }]
  }), [notices, nodes, collapsed])

  useLayoutEffect(() => {
    const root = layer.current
    const button = locate.current
    if (!root || !button) return
    const targets = Array.from(root.querySelectorAll<HTMLElement>('[data-generation-complete]'))
    const arrow = button.querySelector('svg')!
    const count = button.querySelector('small')!
    const paint = () => {
      const { zoom, offset } = viewport.read()
      let outside = 0
      let destination: typeof items[number] | undefined
      items.forEach((item, i) => {
        const el = targets[i]
        const x = item.x * zoom + offset.x
        const y = item.y * zoom + offset.y
        const width = item.width * zoom
        const height = item.height * zoom
        const hidden = item.elsewhere || x + width <= 0 || y + height <= 0 || x >= size.width || y >= size.height
        if (el.hidden !== hidden) el.hidden = hidden
        if (hidden) {
          // Don't ping-pong between the two latest results in a large batch.
          if (el.dataset.located) return
          outside++
          destination = item
          return
        }
        el.style.transform = 'translate(' + x + 'px,' + y + 'px)'
        el.style.width = width + 'px'
        el.style.height = height + 'px'
        el.style.borderRadius = Math.max(4, 10 * zoom) + 'px'
        el.style.setProperty('--art-scale', String(Math.min(1, Math.max(.45, Math.min(width, height) / 150))))
        el.style.setProperty('--star-x', Math.max(24 - x, Math.min(width, size.width - 28 - x)) + 'px')
        el.style.setProperty('--star-y', Math.min(size.height - 20 - y, Math.max(23 - y, -9)) + 'px')
      })
      if (button.hidden !== !outside) button.hidden = !outside
      if (destination) {
        const dx = (destination.x + destination.width / 2) * zoom + offset.x - size.width / 2
        const dy = (destination.y + destination.height / 2) * zoom + offset.y - size.height / 2
        arrow.style.transform = 'rotate(' + (destination.elsewhere ? -.78 : Math.atan2(dy, dx)) + 'rad)'
        if (button.dataset.completionLocate !== destination.id) button.dataset.completionLocate = destination.id
        const title = t('generationCommon.node.categoryReference', { target: destination.title || t('generationCommon.lightweightNode.untitled') })
        if (button.title !== title) button.title = title
      } else if (button.dataset.completionLocate) delete button.dataset.completionLocate
      const label = outside > 1 ? String(outside) : ''
      if (count.textContent !== label) count.textContent = label
    }
    const host = stage.current
    const answerDance = (event: Event) => {
      if (quiet || !(event.target instanceof HTMLElement)) return
      const id = event.target.dataset.nodeId
      const target = targets.find(el => el.dataset.generationComplete === id)
      if (target && !target.hidden) target.dataset.chorus = 'true'
    }
    host?.addEventListener('dopi:result-dance', answerDance)
    paint()
    const unsubscribe = viewport.subscribe(paint)
    return () => {
      host?.removeEventListener('dopi:result-dance', answerDance)
      unsubscribe()
    }
  }, [items, size, viewport, t, stage, quiet])

  if (!items.length) return null
  return <div ref={layer} className="canvas-celebrations" data-quiet={quiet || undefined}>
    {items.map(({ id, resultId, media, burst }) => (
      <div key={JSON.stringify([id, resultId])} data-generation-complete={id} data-media={media}
        data-burst={(!quiet && burst) || undefined} className="completion-mark" aria-hidden="true">
        {!quiet && burst && <CompletionBurst media={media} />}
        <WingedStar />
      </div>
    ))}
    <button type="button" className="completion-locate" ref={locate} onClick={event => {
      const target = items.find(item => item.id === event.currentTarget.dataset.completionLocate)
      if (!target) return
      const mark = layer.current?.querySelector<HTMLElement>('[data-generation-complete="' + CSS.escape(target.id) + '"]')
      if (mark) mark.dataset.located = 'true'
      if (target.elsewhere) focusCategoryNode(target.id)
      else onLocate({ x: target.x + target.width / 2, y: target.y + target.height / 2 })
    }}>
      <span>✓</span>{t('generationCommon.lightweightNode.success')}<small />
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M2 8h11m-5-5 5 5-5 5" />
      </svg>
    </button>
  </div>
}
