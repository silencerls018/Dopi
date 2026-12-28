import type { MouseEventHandler } from 'react'
import { useTranslation } from 'react-i18next'
import { SemanticDotIcon } from '../../../ui/animation/SemanticDotIcon'
import { GenerateActionIcon } from '../../../ui/animation/GenerateActionIcon'
import { cn } from '../../../utils/cn'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { currentArchetypeMode } from './controls/archetypeMeta'
import { GENERATE_BUTTON_CLASS } from './nodeComposerStyles'
import { GenerationCostBubble } from './GenerationCostBubble'
import type { useGenerationCost } from './useGenerationCost'

type Props = {
  cost: ReturnType<typeof useGenerationCost>
  node: GenerationCanvasNode
  acceptsDrop: boolean
  hasPendingRefs: boolean
  enabled: boolean
  loading: boolean
  label?: string
  expanded?: boolean
  disabledReason?: string
  onClick: MouseEventHandler<HTMLButtonElement>
}

export function NodeGenerateButton({
  cost, node, acceptsDrop, hasPendingRefs, enabled, loading, label, expanded, disabledReason, onClick,
}: Props) {
  const { t } = useTranslation()
  const kind = getGenerationNodeExecutionKind(node.kind)
  const visual = kind === 'image' || kind === 'video'
  if (!enabled && !loading && !disabledReason) {
    if (kind === 'video') {
      const archetype = archetypeForNode(node)
      const mode = archetype ? currentArchetypeMode(archetype, node.meta ?? {}) : undefined
      const slots = mode?.slots
      const frameMode = mode?.intent === 'single' || mode?.intent === 'firstlast'
      if (!frameMode && slots?.some(slot => slot.kind === 'image_ref')) {
        disabledReason = t('generationCommon.composer.videoImageReferenceRequired')
      } else if (frameMode || slots?.some(slot => slot.kind === 'first_frame') || (!slots && !acceptsDrop)) {
        disabledReason = t('generationCommon.composer.videoFirstFrameRequired')
      } else {
        disabledReason = t('generationCommon.composer.videoReferenceRequired')
      }
    } else if (kind === 'image') {
      disabledReason = t(acceptsDrop ? 'generationCommon.composer.imageReferenceRequired' : 'generationCommon.composer.imageConnectionRequired')
    } else {
      disabledReason = t('generationCommon.composer.unsupportedKind', { kind: node.kind })
    }
  }
  const action = node.result?.url ? t('generationCommon.composer.regenerate') : t('generationCommon.composer.generate')
  const title = disabledReason || (loading ? t('generationCommon.composer.generating')
    : hasPendingRefs ? t('generationCommon.composer.generateReferencesFirst') : action)
  const hint = cost.active ? undefined : title
  const caption = label || action
  return (
    <span title={hint} style={{ display: 'contents' }}>
      <button
        type="button"
        data-inline-generate
        {...cost.events}
        title={hint}
        aria-description={disabledReason}
        aria-label={expanded ? caption : label || (node.result?.url ? action : t('generationCommon.composer.generateAsset'))}
        aria-busy={loading}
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
        {expanded && <span className="expanded-prompt__action-label">{loading ? t('generationCommon.composer.generating') : caption}</span>}
      </button>
      {cost.bubble && <GenerationCostBubble {...cost.bubble} />}
    </span>
  )
}
