import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useWorkDotPreference } from '../../../ui/animation/workDotMatrixPreference'
import type { CostDisplay } from './useGenerationCost'
import './generationCostBubble.css'

type Props = { id: string; anchor: React.RefObject<HTMLButtonElement | null>; value: CostDisplay; pinned: boolean; advisory?: boolean }

export function GenerationCostBubble({ id, anchor, value, pinned, advisory }: Props) {
  const { t, i18n } = useTranslation()
  const box = React.useRef<HTMLDivElement>(null)
  const animate = useWorkDotPreference().enabled
  // One visible tooltip follows the transformed canvas, even at very low zoom.
  React.useLayoutEffect(() => {
    const target = anchor.current,
      tip = box.current
    if (!target || !tip) return
    let frame = 0
    let previous = ''
    const position = () => {
      const rect = target.getBoundingClientRect()
      const w = tip.offsetWidth,
        h = tip.offsetHeight,
        gap = 12
      const cy = rect.top + rect.height / 2
      // Keep clear of the vertical strip of other tools above the button.
      const right = rect.right + w + gap + 8 <= window.innerWidth
      const x = Math.max(8, Math.min(window.innerWidth - w - 8, right ? rect.right + gap : rect.left - w - gap))
      const y = Math.max(8, Math.min(window.innerHeight - h - 8, cy - h / 2))
      const offset = Math.min(h - 14, Math.max(14, cy - y))
      const key = [x, y, offset, right].join(':')
      if (key !== previous) {
        tip.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)'
        tip.style.setProperty('--mist-tip', Math.round(offset) + 'px')
        tip.dataset.side = right ? 'right' : 'left'
        previous = key
      }
      frame = requestAnimationFrame(position)
    }
    position()
    return () => cancelAnimationFrame(frame)
  }, [anchor])
  const tr = (key: string, count?: number) => t('generationCommon.cost.' + key, { count })
  const price = value.state === 'price' ? value : null
  const waiting = ['loading', 'uploading', 'checking'].includes(value.state)
  const problem = value.state === 'unavailable' || price?.insufficient
  const amount = price && new Intl.NumberFormat(i18n.language, { maximumSignificantDigits: 8 }).format(price.amount)
  const note = [
    price?.listPriceOnly && tr('listPriceOnly'),
    price?.insufficient && tr('insufficient'),
    pinned && !waiting && (advisory || (price?.ticket && !price.insufficient)) && tr('submit'),
  ].filter(Boolean).join(' · ')
  return createPortal(
    <div
      ref={box}
      id={id}
      className="generation-cost"
      data-generation-cost={value.state}
      data-motion={animate}
      data-problem={!!problem}
      data-waiting={waiting}
      role="tooltip"
      aria-live="polite"
    >
      <div className="generation-cost__glass">
        <span className="generation-cost__mist" aria-hidden="true" />
        <div className="generation-cost__line">
          <svg className="generation-cost__spark" viewBox="0 0 20 20" width="17" height="17" aria-hidden="true">
            <path
              fill="currentColor"
              d="M8 2C9.4 8 10.2 9 16 10.5 10.2 12 9.4 13 8 19 6.6 13 5.8 12 0 10.5 5.8 9 6.6 8 8 2Z"
            />
            <path
              fill="currentColor"
              d="M16 0C16.7 2.7 17.3 3.3 20 4 17.3 4.7 16.7 5.3 16 8 15.3 5.3 14.7 4.7 12 4 14.7 3.3 15.3 2.7 16 0Z"
            />
          </svg>
          {price ? (
            price.free ? (
              <strong>{tr('free')}</strong>
            ) : (
              <>
                <span>{price.variants > 1 ? tr('times', price.variants) : tr('estimate')}</span>
                <strong>{price.upperBound ? '≤ ' : ''}{amount}</strong>
                <span className="generation-cost__unit">{price.unit === 'points' ? tr('points') : price.unit}</span>
              </>
            )
          ) : (
            <span>
              {value.state === 'inputs'
                ? value.images
                  ? tr('upload', value.images)
                  : tr('audio')
                : value.state === 'unavailable'
                  ? value.message || tr(advisory ? 'unquoted' : pinned ? 'retry' : 'unavailable')
                  : tr(value.state)}
            </span>
          )}
        </div>
        {note ? <div className="generation-cost__note">{note}</div> : null}
      </div>
    </div>,
    document.body,
  )
}
