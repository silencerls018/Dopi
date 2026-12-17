import React from 'react'
import { useTranslation } from 'react-i18next'
import { lazyWithChunkBoundary } from '../../../../ui/chunkBoundary'
import i18n from '../../../../i18n'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import './scriptDocumentNode.css'

const Reader = lazyWithChunkBoundary(i18n.t('generationCommon.scriptDocument.reader'), () => import('./ScriptDocumentReader'))

function badgeColor(format: string): string {
  if (/^(PDF|PPTX|PPTM|ODP|DPS)$/.test(format)) return '#cb5052'
  if (/^(DOCX?|DOCM|WPS|ODT|FODT|RTF)$/.test(format)) return '#4170cf'
  if (/^(XLS\w?|CSV|TSV|ODS|ET|SRT|VTT|ASS|SSA)$/.test(format)) return '#258273'
  if (/^(FOUNTAIN|SCREENPLAY|FDX|EPUB|MD|MARKDOWN)$/.test(format)) return '#8550b5'
  return '#52648c'
}

export function ScriptDocumentNode({ node, readOnly }: { node: GenerationCanvasNode; readOnly: boolean }) {
  const [open, setOpen] = React.useState(false)
  const id = React.useId()
  const { t } = useTranslation()
  const format = String(node.meta?.scriptFormat || 'TXT').toUpperCase()
  const badge = badgeColor(format)
  const action = t('generationCommon.scriptDocument.open')
  return <>
    <div className="script-document" role="button" tabIndex={0} aria-haspopup="dialog"
      aria-label={node.title + ' · ' + format + ' · ' + action} title={node.title + ' · ' + action}
      onDoubleClick={event => {
        event.stopPropagation()
        setOpen(true)
      }}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        event.stopPropagation()
        setOpen(true)
      }}>
      <svg data-script-icon="" viewBox="0 0 104 126" aria-hidden="true">
        <defs>
          <linearGradient id={id + '-sheet'} x1="0" x2=".6" y1="0" y2="1">
            <stop stopColor="#fff" /><stop offset="1" stopColor="#dfdfed" />
          </linearGradient>
          <linearGradient id={id + '-tab'} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="#f9faff" /><stop offset="1" stopColor="#c3c4d9" />
          </linearGradient>
        </defs>
        <path d="M23 5 H69 L98 34 V106 Q98 120 84 120 H23 Q9 120 9 106 V19 Q9 5 23 5" fill={'url(#' + id + '-sheet)'} stroke="#fff" strokeWidth="1.2" />
        <path d="M68 6 L97 34 H80 Q68 34 68 22Z" fill="#a0a0bc" opacity=".36" transform="translate(-1 2)" />
        <path d="M69 5 L98 34 H81 Q69 34 69 22Z" fill={'url(#' + id + '-tab)'} />
        <g stroke="#adadc4" strokeLinecap="round">
          <path d="M26 33H50" strokeWidth="5" />
          <path d="M26 47H78 M26 56H66 M26 65H76" strokeWidth="3" opacity=".7" />
        </g>
        <path d="M5 93 L10 101 V89Z" fill={badge} />
        <rect x="3" y="77" rx="6" width="69" height="27" fill={badge} />
        <text x="37.5" y="91" fill="#fff" textAnchor="middle" dominantBaseline="central" fontFamily="system-ui, sans-serif"
          fontWeight="750" fontSize={Math.min(16, 80 / format.length)} letterSpacing=".5">{format}</text>
      </svg>
      <strong>{node.title}</strong>
    </div>
    {open && <React.Suspense fallback={null}>
      <Reader node={node} readOnly={readOnly} onClose={() => setOpen(false)} />
    </React.Suspense>}
  </>
}
