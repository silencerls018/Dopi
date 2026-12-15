import type { MouseEventHandler } from 'react'
import { SemanticDotIcon } from '../../../ui/animation/SemanticDotIcon'
import { GenerateActionIcon } from '../../../ui/animation/GenerateActionIcon'
import { cn } from '../../../utils/cn'
import type { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { GENERATE_BUTTON_CLASS } from './nodeComposerStyles'
import { GenerationCostBubble } from './GenerationCostBubble'
import type { useGenerationCost } from './useGenerationCost'

type Props = {
  cost: ReturnType<typeof useGenerationCost>
  kind: ReturnType<typeof getGenerationNodeExecutionKind>
  enabled: boolean
  loading: boolean
  label: string
  title: string
  disabledReason?: string
  onClick: MouseEventHandler<HTMLButtonElement>
}

export function NodeGenerateButton({ cost, kind, enabled, loading, label, title, disabledReason, onClick }: Props) {
  const visual = kind === 'image' || kind === 'video'
  const hint = cost.active ? undefined : title
  return (
    <span title={hint} style={{ display: 'contents' }}>
      <button
        type="button"
        data-inline-generate
        {...cost.events}
        title={hint}
        aria-description={disabledReason}
        aria-label={label}
        className={cn(GENERATE_BUTTON_CLASS, 'ml-auto', visual && 'generate-action-button')}
        disabled={!enabled}
        onClick={onClick}
      >
        {loading ? (
          <SemanticDotIcon kind="loading" size={22} active />
        ) : visual ? (
          <GenerateActionIcon media={kind} enabled={enabled} />
        ) : (
          <SemanticDotIcon kind="rocket" size={22} active={enabled} />
        )}
      </button>
      {cost.bubble && <GenerationCostBubble {...cost.bubble} />}
    </span>
  )
}
