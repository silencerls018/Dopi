import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowUpRight, IconClock, IconCopy, IconLayersSubtract } from '@tabler/icons-react'
import { ShotDrawingCaptions, type ShotDrawingCaption } from '../components/shotDrawingGraph'
import { FOCUS_GENERATION_NODE_EVENT } from './nodeSizing'
import './shotDrawingLabel.css'

export function ShotDrawingLabel({ caption }: { caption: ShotDrawingCaption }) {
  const { t } = useTranslation()
  const captions = React.useContext(ShotDrawingCaptions)
  if (caption.missing) return <span className="drawing-source">{t('generationCommon.composer.blockingUse.missing')}</span>
  const { source, next } = caption
  if (!source && next.length > 1) {
    return <span className="drawing-source" title={next.map(id => captions.get(id)?.title).join('\n')}>
      {t('generationCommon.composer.blockingUse.branches', { count: next.length })}
    </span>
  }
  const target = source?.id ?? next[0]
  const other = captions.get(target)
  const link = source ?? other?.source
  if (!other || !link) return null
  const reuse = link.mode === 'reuse'
  const key = source
    ? link.pending ? reuse ? 'plannedReuse' : 'plannedBase' : reuse ? 'reuse' : 'base'
    : link.pending ? 'plannedFor' : reuse ? 'reusedBy' : 'baseFor'
  const text = t(`generationCommon.composer.blockingUse.${key}`, { shot: other.shot || other.title }) +
    (link.historical ? ' · ' + t('generationCommon.composer.blockingUse.historical') : '')
  const label = t('generationCommon.composer.blockingUse.focus', { target: other.title }) + ' · ' + text
  const Icon = link.pending ? IconClock : reuse ? IconCopy : IconLayersSubtract
  return <button type="button" className="drawing-source" data-drawing-target={target} aria-label={label} title={label}
    onDoubleClick={event => event.stopPropagation()}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => {
      event.stopPropagation()
      window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, { detail: { nodeId: target } }))
    }}>
    <Icon size={14} aria-hidden="true" />
    <span className="truncate">{text}</span>
    <IconArrowUpRight size={12} aria-hidden="true" />
  </button>
}
