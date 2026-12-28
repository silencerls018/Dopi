import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlus } from '@tabler/icons-react'
import { HIGHLIGHT_MS } from './newNodeVisibility'
import { NewNodeRegistration } from '../../nodes/nodeFrameContext'
import './newNodeHighlight.css'

export function NewNodeHighlight({ id, size }: { id: string; size?: { width: number; height: number } }) {
  const { t } = useTranslation()
  const register = React.useContext(NewNodeRegistration)
  const bind = React.useCallback(
    (el: HTMLSpanElement | null) => {
      if (el) return register?.(id, el)
    },
    [id, register],
  )
  return (
    <span
      className="canvas-new-node-highlight"
      ref={bind}
      aria-hidden="true"
      data-state="waiting"
      style={
        { width: size?.width, height: size?.height, '--notice-duration': HIGHLIGHT_MS + 'ms' } as React.CSSProperties
      }
    >
      <span className="text-micro">
        <IconPlus size={12} stroke={2} />
        {t('generationCommon.newNode.badge')}
      </span>
    </span>
  )
}
